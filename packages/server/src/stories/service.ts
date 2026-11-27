/**
 * StoryService: story CRUD and user intents (create, rename, move the reader, generate,
 * regenerate, understood, follow-ups, warm-up questions, assumption corrections, delete). Every
 * intent that changes a story is one transaction of the StoryRunner and returns its change set.
 * Knowledge profile writes run after the commit (so a rolled-back transaction writes nothing).
 */
import {
  allRunIds,
  canUseChapter,
  isRoundOpen,
  openRound,
  exportFileName,
  hasContent,
  isRunPending,
  STORY_LIMITS,
  summarizeStory,
  toStoryExport,
  truncate,
  type CalibrationAnswer,
  type CalibrationBody,
  type CalibrationQuestion,
  type CalibrationRound,
  type Chapter,
  type Concept,
  type CreateStoryBody,
  type Level,
  type RegenerateBody,
  type Story,
  type StoryAskBody,
  type StoryChangeSet,
  type StoryKind,
  type StoryRunOptions,
  type StorySummary,
  type StoryView,
  type UpdateStoryBody,
} from '@codesplainer/shared';
import { AUTO_TITLE_CHARS } from '../constants';
import { badRequest, conflict, notFound } from '../errors';
import type { EventBus } from '../events';
import { newId } from '../ids';
import type { KnowledgeService } from '../knowledge/service';
import type { Logger } from '../log';
import type { Download } from '../services/exchange';
import type { ProfileSpace, ProfileStore } from '../storage/profiles';
import type { SettingsStore } from '../storage/settings';
import type { WorkspaceStore } from '../storage/workspaces';
import { nowIso } from '../time';
import {
  afterRoundAnswered,
  chapterOf,
  endCalibration,
  newRun,
  runDefaults,
  setCurrent,
  startRound,
} from './apply';
import { lowerDetail, nextNotUnderstood } from './policy';
import type { StoryRunner } from './runner';

/** General (non-code) stories ship with M4. */
export const GENERAL_STORIES_ENABLED = false;
export const GENERAL_NOT_AVAILABLE = 'General stories are not available yet.';

export interface StoryServiceDeps {
  profiles: ProfileStore;
  workspaces: WorkspaceStore;
  settings: SettingsStore;
  runner: StoryRunner;
  knowledge: KnowledgeService;
  bus: EventBus;
  log: Logger;
}

type AnswerItem = { question: CalibrationQuestion; answer: CalibrationAnswer };
const NOT_OPEN = 'These questions are no longer open.';

/**
 * Validate the answers of a round: exactly one per question, known option ids (single choice:
 * at most one), and an option, an "Other" text or a skip for each.
 */
function validAnswers(round: CalibrationRound, body: CalibrationBody): AnswerItem[] {
  const at = nowIso();
  const given = new Map<string, CalibrationBody['answers'][number]>();
  for (const a of body.answers) {
    if (given.has(a.questionId)) throw badRequest('Answer each question once.');
    if (!round.questions.some((q) => q.id === a.questionId))
      throw badRequest(`Unknown question: ${a.questionId}.`);
    given.set(a.questionId, a);
  }
  return round.questions.map((question) => {
    const a = given.get(question.id);
    if (!a) throw badRequest('Answer or skip every question of the round.');
    const optionIds = [...new Set(a.optionIds ?? [])];
    for (const id of optionIds)
      if (!question.options.some((o) => o.id === id)) throw badRequest(`Unknown option: ${id}.`);
    if (question.kind === 'single' && optionIds.length > 1)
      throw badRequest('Pick one option for a single-choice question.');
    const other = a.other?.trim() || undefined;
    const skipped = a.skipped === true;
    if (!skipped && !optionIds.length && !other)
      throw badRequest('Pick an option, write an answer or skip the question.');
    const answer: CalibrationAnswer = skipped
      ? { questionId: question.id, optionIds: [], skipped: true, at }
      : { questionId: question.id, optionIds, ...(other ? { other } : {}), skipped: false, at };
    return { question, answer };
  });
}

type CreateInput = Omit<CreateStoryBody, 'kind' | 'calibrate'> & {
  kind: StoryKind;
  calibrate: boolean;
};

const byNewest = (a: { updatedAt: string }, b: { updatedAt: string }) =>
  a.updatedAt < b.updatedAt ? 1 : a.updatedAt > b.updatedAt ? -1 : 0;

export class StoryService {
  constructor(private readonly deps: StoryServiceDeps) {}

  private get runner(): StoryRunner {
    return this.deps.runner;
  }

  // ---- lookups -------------------------------------------------------------------------------

  /** A story of this profile (404 for other profiles' stories). */
  get(space: ProfileSpace, id: string): Story {
    const story = space.stories.get(id);
    if (!story || story.profileId !== space.id) throw notFound('Story');
    return story;
  }

  view(space: ProfileSpace, id: string): StoryView {
    return this.runner.view(this.get(space, id));
  }

  list(space: ProfileSpace, query: { workspaceId?: string; kind?: StoryKind }): StorySummary[] {
    return space.stories
      .all()
      .filter((s) => !query.workspaceId || s.workspaceId === query.workspaceId)
      .filter((s) => !query.kind || s.kind === query.kind)
      .map(summarizeStory)
      .sort(byNewest);
  }

  private chapter(story: Story, chapterId: string) {
    const ch = chapterOf(story, chapterId);
    if (!ch) throw notFound('Chapter');
    return ch;
  }

  private usable(story: Story, chapterId: string) {
    const ch = this.chapter(story, chapterId);
    if (isRunPending(ch.run) && hasContent(ch)) throw conflict('This chapter is being rewritten.');
    if (!canUseChapter(ch))
      throw conflict(
        isRunPending(ch.run)
          ? 'This chapter is still being generated.'
          : 'This chapter has no content yet.',
      );
    return ch;
  }

  // ---- create --------------------------------------------------------------------------------

  async create(space: ProfileSpace, body: CreateInput): Promise<StoryView> {
    this.runner.assertOpen();
    if (body.kind === 'general' && !GENERAL_STORIES_ENABLED)
      throw badRequest(GENERAL_NOT_AVAILABLE);
    const workspace = body.workspaceId ? this.deps.workspaces.get(body.workspaceId) : undefined;
    if (body.kind === 'code' && !workspace) throw notFound('Workspace');
    const settings = this.deps.settings.get();
    const now = nowIso();
    const model = body.model?.trim() ?? '';
    const effort = body.effort?.trim() ?? '';
    const defaults = {
      provider: body.provider ?? settings.defaultProvider,
      ...(model ? { model } : {}),
      detail: body.detail ?? settings.detail,
      ...(effort ? { effort } : {}),
      ...(body.fast !== undefined ? { fast: body.fast } : {}),
    };
    const story: Story = {
      id: newId(),
      profileId: space.id,
      kind: body.kind,
      workspaceId: workspace?.id ?? null,
      title: truncate(body.question, AUTO_TITLE_CHARS) || 'New story',
      titleEdited: false,
      question: body.question,
      createdAt: now,
      updatedAt: now,
      revision: 0,
      ...defaults,
      phase: body.calibrate ? 'calibrating' : 'outlining',
      calibration: { rounds: [], skipped: false },
      outline: { run: newRun('story-outline', defaults) },
      chapters: [],
      assumptions: [],
      currentChapterId: null,
    };
    await space.stories.add(story);
    this.runner.emitSummary(story);
    const tx = this.runner.begin(story);
    if (body.calibrate) startRound(tx, story);
    else tx.enqueue(story.outline.run!, 'user');
    tx.commit();
    return this.runner.view(story);
  }

  // ---- intents -------------------------------------------------------------------------------

  update(space: ProfileSpace, id: string, body: UpdateStoryBody): StoryChangeSet {
    const story = this.get(space, id);
    if (body.currentChapterId !== undefined) this.chapter(story, body.currentChapterId);
    const sameChapter =
      body.currentChapterId === undefined || body.currentChapterId === story.currentChapterId;
    const sameTitle = body.title === undefined || (body.title === story.title && story.titleEdited);
    if (sameChapter && sameTitle) return this.runner.snapshot(story);
    if (body.currentChapterId !== undefined && !sameChapter) this.runner.assertOpen();
    const tx = this.runner.begin(story);
    if (body.title !== undefined) {
      story.title = body.title;
      story.titleEdited = true;
    }
    if (body.currentChapterId !== undefined && !sameChapter)
      setCurrent(tx, story, body.currentChapterId);
    return tx.commit();
  }

  /** "Generate now": enqueue an idle chapter without making it current (no-op otherwise). */
  generate(
    space: ProfileSpace,
    id: string,
    chapterId: string,
    opts: StoryRunOptions,
  ): StoryChangeSet {
    this.runner.assertOpen();
    const story = this.get(space, id);
    const ch = this.chapter(story, chapterId);
    if (ch.run.status !== 'idle') return this.runner.snapshot(story);
    const tx = this.runner.begin(story);
    this.runner.applyOptions(ch.run, opts);
    tx.enqueue(ch.run, 'user');
    return tx.commit();
  }

  /** "Explain differently / more simply". */
  regenerate(
    space: ProfileSpace,
    id: string,
    chapterId: string,
    body: RegenerateBody,
  ): StoryChangeSet {
    this.runner.assertOpen();
    const story = this.get(space, id);
    const ch = this.chapter(story, chapterId);
    if (isRunPending(ch.run)) throw conflict('This chapter is still being generated.');
    if (ch.run.status === 'idle') throw conflict("This chapter hasn't been generated yet.");
    if (ch.needsInput && !ch.needsInput.answers && !ch.needsInput.skipped)
      throw conflict('Answer or skip the questions first.');
    const tx = this.runner.begin(story);
    const { variant, ...opts } = body;
    this.runner.applyOptions(ch.run, opts);
    if (variant === 'simpler' && !body.detail) ch.run.detail = lowerDetail(ch.run.detail);
    ch.variant = variant;
    tx.enqueue(ch.run, 'user');
    return tx.commit();
  }

  setUnderstood(
    space: ProfileSpace,
    id: string,
    chapterId: string,
    understood: boolean,
  ): StoryChangeSet {
    const story = this.get(space, id);
    const ch = this.usable(story, chapterId);
    if (understood === Boolean(ch.understoodAt)) return this.runner.snapshot(story);
    const tx = this.runner.begin(story);
    if (understood) {
      ch.understoodAt = nowIso();
      tx.afterCommit(() => this.deps.knowledge.markUnderstood(space, story, ch));
      if (story.chapters.every((c) => c.understoodAt)) story.completedAt ??= nowIso();
      else {
        const next = nextNotUnderstood(story, ch.id);
        if (next && !this.runner.isClosing) setCurrent(tx, story, next);
      }
    } else {
      delete ch.understoodAt;
      delete story.completedAt;
    }
    return tx.commit();
  }

  ask(space: ProfileSpace, id: string, chapterId: string, body: StoryAskBody): StoryChangeSet {
    this.runner.assertOpen();
    const story = this.get(space, id);
    const ch = this.usable(story, chapterId);
    if (ch.followUps.length >= STORY_LIMITS.followUpsPerChapter)
      throw conflict(
        `This chapter already has ${STORY_LIMITS.followUpsPerChapter} questions. Delete some to ask more.`,
      );
    const tx = this.runner.begin(story);
    const { question, ...opts } = body;
    const run = newRun('story-followup', runDefaults(story));
    this.runner.applyOptions(run, opts);
    const followUp = { id: newId(), question, run, chapterVersion: ch.version };
    ch.followUps.push(followUp);
    tx.touch({ kind: 'followUp', chapterId: ch.id, id: followUp.id });
    tx.enqueue(run, 'user');
    return tx.commit();
  }

  deleteFollowUp(space: ProfileSpace, id: string, followUpId: string): StoryChangeSet {
    const story = this.get(space, id);
    const ch = story.chapters.find((c) => c.followUps.some((f) => f.id === followUpId));
    const followUp = ch?.followUps.find((f) => f.id === followUpId);
    if (!ch || !followUp) throw notFound('Question');
    const tx = this.runner.begin(story);
    this.runner.stopRun(followUp.run);
    ch.followUps = ch.followUps.filter((f) => f.id !== followUpId);
    const runId = followUp.run.id;
    tx.afterCommit(() => tx.space.runs.delete(runId));
    return tx.commit();
  }

  deleteCatchUp(space: ProfileSpace, id: string, catchUpId: string): StoryChangeSet {
    const story = this.get(space, id);
    const ch = story.chapters.find((c) => c.catchUps.some((u) => u.id === catchUpId));
    const catchUp = ch?.catchUps.find((u) => u.id === catchUpId);
    if (!ch || !catchUp) throw notFound('Catch-up');
    const tx = this.runner.begin(story);
    this.runner.stopRun(catchUp.run);
    ch.catchUps = ch.catchUps.filter((u) => u.id !== catchUpId);
    const runId = catchUp.run.id;
    tx.afterCommit(() => tx.space.runs.delete(runId));
    return tx.commit();
  }

  // ---- warm-up questions (calibration) ------------------------------------------------------

  /** Answers of the story's open round → the next round or the outline (per the caps). */
  submitCalibration(space: ProfileSpace, id: string, body: CalibrationBody): StoryChangeSet {
    this.runner.assertOpen();
    const story = this.get(space, id);
    const round = story.calibration.rounds.find((r) => r.id === body.roundId);
    if (!round || round !== openRound(story)) throw conflict(NOT_OPEN);
    const items = validAnswers(round, body);
    const knowledge = this.deps.knowledge;
    knowledge.assertRoomFor(space, knowledge.calibrationKeys(items));
    const tx = this.runner.begin(story);
    round.answers = items.map((i) => i.answer);
    round.submittedAt = nowIso();
    afterRoundAnswered(tx, story);
    tx.afterCommit(() => knowledge.recordCalibration(space, story, items));
    return tx.commit();
  }

  /** "Skip, just explain": end calibration (a running round is cancelled), keep given answers. */
  skipCalibration(space: ProfileSpace, id: string): StoryChangeSet {
    this.runner.assertOpen();
    const story = this.get(space, id);
    if (story.phase !== 'calibrating') throw conflict('The warm-up questions are already over.');
    const tx = this.runner.begin(story);
    const last = story.calibration.rounds[story.calibration.rounds.length - 1];
    if (last) {
      this.runner.stopRun(last.run);
      if (!last.answers) last.skipped = true;
    }
    story.calibration.skipped = true;
    endCalibration(tx, story);
    return tx.commit();
  }

  private openChapterRound(story: Story, chapterId: string, roundId?: string) {
    const ch = this.chapter(story, chapterId);
    const round = ch.needsInput;
    if (!round || (roundId !== undefined && round.id !== roundId) || !isRoundOpen(round))
      throw conflict(NOT_OPEN);
    if (isRunPending(ch.run)) throw conflict('This chapter is still being generated.');
    return { ch, round };
  }

  /** Answers of a chapter's mid-story questions → the chapter is written again (no questions). */
  submitChapterCalibration(
    space: ProfileSpace,
    id: string,
    chapterId: string,
    body: CalibrationBody,
  ): StoryChangeSet {
    this.runner.assertOpen();
    const story = this.get(space, id);
    const { ch, round } = this.openChapterRound(story, chapterId, body.roundId);
    const items = validAnswers(round, body);
    const knowledge = this.deps.knowledge;
    knowledge.assertRoomFor(space, knowledge.calibrationKeys(items));
    const tx = this.runner.begin(story);
    round.answers = items.map((i) => i.answer);
    round.submittedAt = nowIso();
    tx.enqueue(ch.run, 'user');
    tx.afterCommit(() => knowledge.recordCalibration(space, story, items, ch));
    return tx.commit();
  }

  skipChapterCalibration(space: ProfileSpace, id: string, chapterId: string): StoryChangeSet {
    this.runner.assertOpen();
    const story = this.get(space, id);
    const { ch, round } = this.openChapterRound(story, chapterId);
    const tx = this.runner.begin(story);
    round.skipped = true;
    round.submittedAt = nowIso();
    tx.enqueue(ch.run, 'user');
    return tx.commit();
  }

  // ---- assumptions ---------------------------------------------------------------------------

  private assumption(story: Story, assumptionId: string) {
    const a = story.assumptions.find((x) => x.id === assumptionId);
    if (!a) throw notFound('Assumption');
    return a;
  }

  /**
   * "I don't actually know this": a confirmed entry at `level` (correction evidence), then
   * - chapter-scoped on a usable chapter: a catch-up run for the concept, `understoodAt` cleared;
   * - chapter not generated, or being rewritten: nothing else (its next run sees the profile);
   * - story-level: a prerequisite chapter "X in a nutshell" before the first chapter relying on it.
   */
  correctAssumption(
    space: ProfileSpace,
    id: string,
    assumptionId: string,
    level: Level,
  ): StoryChangeSet {
    this.runner.assertOpen();
    const story = this.get(space, id);
    const a = this.assumption(story, assumptionId);
    const concept: Concept = { key: a.key, label: a.label };
    const ch = a.scope === 'story' ? undefined : chapterOf(story, a.scope);
    const catchUp = !!ch && canUseChapter(ch);
    if (ch && catchUp) {
      const own = ch.catchUps.filter((c) => c.trigger === 'assumption').length;
      if (
        own >= STORY_LIMITS.assumptionCatchUpsPerChapter ||
        ch.catchUps.length >= STORY_LIMITS.catchUpsPerChapter
      )
        throw conflict(
          `This chapter already has ${STORY_LIMITS.assumptionCatchUpsPerChapter} catch-ups. Delete one to add another.`,
        );
    }
    const insertAt = a.scope === 'story' ? this.prerequisiteSlot(story, a.key) : undefined;
    this.deps.knowledge.assertRoomFor(space, [a.key]);
    const tx = this.runner.begin(story);
    a.correctedAt = nowIso();
    delete a.confirmedAt;
    if (ch && catchUp) {
      const run = newRun('story-catchup', runDefaults(story));
      const unit = { id: newId(), concept, trigger: 'assumption' as const, run };
      ch.catchUps.push(unit);
      delete ch.understoodAt;
      delete story.completedAt;
      tx.touch({ kind: 'catchUp', chapterId: ch.id, id: unit.id });
      tx.enqueue(run, 'user');
    } else if (insertAt !== undefined) {
      this.insertPrerequisite(tx, story, concept, insertAt);
    }
    tx.afterCommit(() => this.deps.knowledge.correct(space, story, concept, level, ch));
    return tx.commit();
  }

  /**
   * Where a prerequisite chapter for `key` goes (undefined: none needed). 409 beyond the caps.
   * It is inserted before the first chapter whose assumptions list the concept, else first.
   */
  private prerequisiteSlot(story: Story, key: string): number | undefined {
    if (story.phase !== 'reading' || !story.chapters.length) return undefined;
    const exists = story.chapters.some(
      (c) => c.kind === 'prerequisite' && c.explains.some((e) => e.key === key),
    );
    if (exists) return undefined;
    const inserted = story.chapters.filter((c) => c.kind === 'prerequisite').length;
    if (
      inserted >= STORY_LIMITS.chaptersTotal - STORY_LIMITS.chaptersMax ||
      story.chapters.length >= STORY_LIMITS.chaptersTotal
    )
      throw conflict('Too many chapters: this story already has its extra prerequisite chapters.');
    const index = story.chapters.findIndex((c) =>
      story.assumptions.some((x) => x.scope === c.id && x.key === key),
    );
    return Math.max(0, index);
  }

  /** Insert an "X in a nutshell" chapter; it becomes current only right before the current one. */
  private insertPrerequisite(
    tx: ReturnType<StoryRunner['begin']>,
    story: Story,
    concept: Concept,
    index: number,
  ): void {
    const chapter: Chapter = {
      id: newId(),
      title: truncate(`${concept.label} in a nutshell`, STORY_LIMITS.chapterTitleChars),
      goal: truncate(
        `Understand ${concept.label} well enough for the rest of this story`,
        STORY_LIMITS.goalChars,
      ),
      why: truncate(`The next chapters build on ${concept.label}`, STORY_LIMITS.goalChars),
      kind: 'prerequisite',
      run: newRun('story-chapter', runDefaults(story)),
      version: 0,
      explains: [concept],
      calibrated: true,
      followUps: [],
      catchUps: [],
      quizzes: [],
    };
    const currentIndex = story.chapters.findIndex((c) => c.id === story.currentChapterId);
    story.chapters.splice(index, 0, chapter);
    delete story.completedAt;
    if (currentIndex === index) setCurrent(tx, story, chapter.id);
    else tx.enqueue(chapter.run, 'user');
  }

  /** "Yes, I know this": confirm the concept in the profile, at least at the assumed level. */
  confirmAssumption(space: ProfileSpace, id: string, assumptionId: string): StoryChangeSet {
    const story = this.get(space, id);
    const a = this.assumption(story, assumptionId);
    this.deps.knowledge.assertRoomFor(space, [a.key]);
    const tx = this.runner.begin(story);
    a.confirmedAt = nowIso();
    const concept = { key: a.key, label: a.label };
    const level = a.level;
    tx.afterCommit(() => this.deps.knowledge.confirmConcept(space, story, concept, level));
    return tx.commit();
  }

  // ---- delete / export -----------------------------------------------------------------------

  async remove(space: ProfileSpace, id: string): Promise<void> {
    const story = this.get(space, id);
    // Removed from the map first, so every later current() check of its jobs fails.
    await space.stories.delete(id);
    this.runner.stopStory(story);
    await Promise.all(
      allRunIds(story).map((runId) => space.runs.delete(runId).catch(() => undefined)),
    );
    this.deps.bus.emit({
      type: 'story.deleted',
      profileId: space.id,
      storyId: story.id,
      workspaceId: story.workspaceId,
    });
  }

  /** Delete the code stories of a workspace in every profile. */
  async removeForWorkspace(workspaceId: string): Promise<number> {
    let count = 0;
    for (const space of this.deps.profiles.allSpaces()) {
      for (const story of space.stories.all()) {
        if (story.workspaceId !== workspaceId) continue;
        await this.remove(space, story.id);
        count++;
      }
    }
    return count;
  }

  export(space: ProfileSpace, id: string): Download {
    const story = this.get(space, id);
    const workspace = story.workspaceId ? this.deps.workspaces.get(story.workspaceId) : undefined;
    if (story.kind === 'code' && !workspace) throw notFound('Workspace');
    return {
      filename: exportFileName(story.title, 'story'),
      contentType: 'application/json; charset=utf-8',
      body: `${JSON.stringify(toStoryExport(story, workspace ?? null), null, 2)}\n`,
    };
  }
}

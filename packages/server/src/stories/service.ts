/**
 * StoryService: story CRUD and user intents (create, rename, move the reader, generate,
 * regenerate, understood, follow-ups, warm-up questions, assumption corrections, delete). Every
 * intent that changes a story is one transaction of the StoryRunner and returns its change set.
 * Knowledge profile writes run after the commit (so a rolled-back transaction writes nothing).
 */
import {
  allRunIds,
  canUseChapter,
  chapterSecretLabels,
  conceptKey,
  conceptSecret,
  noteLearnerText,
  chooseStoryLanguage,
  cleanLanguageName,
  findRun,
  languageQuestionOptions,
  gradeTyped,
  gradedAttempts,
  isQuestionClosed,
  latestChapterQuiz,
  mapRuns,
  revealOf,
  typedFeedback,
  type CreateQuizBody,
  type Quiz,
  type QuizAnswer,
  type QuizAttempt,
  quizRoomForMore,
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
  type StoryLanguageBody,
  type LanguageQuestion,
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
import {
  touchRun,
  afterQuizChange,
  closes,
  flushQuizEvidence,
  locateQuestion,
  quizPending,
  recordRemovedQuiz,
  revealIfCapped,
  touchQuiz,
} from './quizzes';
import type { StoryRunner, StoryTx } from './runner';
import { ensureScratch, removeScratch } from './scratch';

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

/**
 * One learner question (the story question or a follow-up) as answer-language evidence. Answers
 * (free-text quiz answers, "Other" warm-up answers) are not questions and never come here.
 * A confident text in another language switches
 * the story's language (with a "Switched to X · Undo" note at the trigger); when it leaves the
 * language uncertain, the story gets a language question (runs enqueued from now on wait for it).
 * Returns the runs a clear request released by answering an open question.
 */
function noteText(
  story: Story,
  text: string,
  answerLanguage: string,
  trigger: LanguageQuestion['trigger'],
): string[] {
  const before = story.language?.question;
  const ask = noteLearnerText(story, text, answerLanguage);
  if (ask?.kind === 'switched') {
    if (story.language)
      story.language.switched = {
        id: newId(),
        from: ask.from,
        to: ask.to,
        trigger,
        at: nowIso(),
      };
  } else if (ask && story.language && !story.language.question)
    story.language.question = {
      id: newId(),
      ...ask,
      options: languageQuestionOptions(ask),
      trigger,
      held: [],
      askedAt: nowIso(),
    };
  return before && !story.language?.question ? before.held : [];
}

/** Runs that waited for the language question start now (with their unit in the change set). */
function releaseHeld(tx: StoryTx, story: Story, held: string[]): void {
  for (const runId of held) {
    const found = findRun(story, runId);
    if (!found || found.run.status !== 'queued') continue;
    tx.enqueue(found.run, found.run.priority ?? 'user');
    touchRun(tx, story, found.where);
  }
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

  private get answerLanguage(): string {
    return this.deps.settings.get().answerLanguage;
  }

  /**
   * The answer language: an answer to the open language question (an option or a typed name), or
   * a change from the story header (a name, or null = automatic). Waiting runs start.
   */
  setLanguage(space: ProfileSpace, id: string, body: StoryLanguageBody): StoryChangeSet {
    this.runner.assertOpen();
    const story = this.get(space, id);
    let name: string | null;
    if (body.questionId !== undefined) {
      const question = story.language?.question;
      if (!question || question.id !== body.questionId)
        throw conflict('This language question is no longer open.');
      const option = body.optionId
        ? question.options.find((o) => o.id === body.optionId)
        : undefined;
      if (body.optionId && !option) throw badRequest(`Unknown option: ${body.optionId}.`);
      name = option?.language ?? cleanLanguageName(body.other ?? '') ?? null;
      if (!name) throw badRequest("That isn't a language name.");
    } else {
      const typed = body.language?.trim() ?? '';
      name = typed ? (cleanLanguageName(typed) ?? null) : null;
      if (typed && !name) throw badRequest("That isn't a language name.");
    }
    const tx = this.runner.begin(story);
    releaseHeld(tx, story, chooseStoryLanguage(story, name));
    return tx.commit();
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
    noteText(story, body.question, settings.answerLanguage, {});
    // General stories run in an empty scratch folder (created before anything is stored, and
    // removed again when creating it or storing the story fails).
    try {
      if (story.kind === 'general') await ensureScratch(space, story.id);
      await space.stories.add(story);
    } catch (err) {
      if (story.kind === 'general')
        await removeScratch(space, story.id).catch((e: unknown) =>
          this.deps.log.warn(
            `Could not delete the scratch folder of story ${story.id} (${e instanceof Error ? e.message : String(e)}).`,
          ),
        );
      throw err;
    }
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
    if (body.variant === 'language' && !hasContent(ch))
      throw conflict('This chapter has no content yet.');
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
    const released = noteText(story, question, this.answerLanguage, {
      chapterId: ch.id,
      followUpId: followUp.id,
    });
    ch.followUps.push(followUp);
    tx.touch({ kind: 'followUp', chapterId: ch.id, id: followUp.id });
    releaseHeld(tx, story, released);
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

  // ---- control questions (quizzes) ------------------------------------------------------------

  private question(story: Story, quizId: string, questionId: string) {
    const found = locateQuestion(story, quizId, questionId);
    if (!found) throw notFound('Quiz');
    const { chapter, quiz, question } = found;
    if (!question) throw notFound('Question');
    const key = quiz.keys[question.id];
    if (!key) throw notFound('Question');
    return { chapter, quiz, question, key };
  }

  /**
   * The quiz to drop when a chapter has 5: never the latest 'chapter' quiz of the current version,
   * a quiz with a pending run, or the "Try another" source. "Try another" quizzes and quizzes of
   * older versions go first, then older chapter quizzes; finished quizzes before open ones;
   * oldest first.
   */
  private evictable(chapter: Chapter, sourceQuizId?: string): Quiz | undefined {
    const latest = latestChapterQuiz(
      chapter.quizzes.filter((q) => q.chapterVersion === chapter.version),
    );
    const candidates = chapter.quizzes.filter(
      (q) => q !== latest && !quizPending(q) && q.id !== sourceQuizId,
    );
    const rank = (q: Quiz) =>
      (q.origin === 'another' || q.chapterVersion < chapter.version ? 0 : 2) +
      (q.questions.every(isQuestionClosed) ? 0 : 1);
    return candidates
      .map((q, i) => ({ q, i, r: rank(q) }))
      .sort((a, b) => a.r - b.r || a.i - b.i)[0]?.q;
  }

  /** "Test my understanding" ("Try another question" with `anotherOf`, "Add another question" with `extraFor`). */
  createQuiz(
    space: ProfileSpace,
    id: string,
    chapterId: string,
    body: CreateQuizBody,
  ): StoryChangeSet {
    this.runner.assertOpen();
    const story = this.get(space, id);
    const ch = this.usable(story, chapterId);
    if (ch.quizzes.some((q) => isRunPending(q.run)))
      throw conflict('A quiz for this chapter is still being written.');
    const { focus: wanted, anotherOf, extraFor, count, ...opts } = body;
    let source: ReturnType<StoryService['question']> | undefined;
    if (anotherOf) {
      source = this.question(story, anotherOf.quizId, anotherOf.questionId);
      if (source.chapter !== ch) throw notFound('Question');
      this.assertRevealable(source.question);
    }
    // "Add another question": one extra question for a question the quiz had to skip.
    const short = extraFor ? ch.quizzes.find((q) => q.id === extraFor) : undefined;
    if (extraFor && !short) throw notFound('Quiz');
    if (short && quizRoomForMore(short) < 1)
      throw conflict('This quiz has all the questions it can get.');
    let evict: Quiz | undefined;
    if (ch.quizzes.length >= STORY_LIMITS.quizzesPerChapter) {
      evict = this.evictable(ch, source?.quiz.id ?? short?.id);
      if (!evict) throw conflict('Finish the running quiz first.');
    }
    const knowledge = this.deps.knowledge;
    const tx = this.runner.begin(story);
    if (evict) {
      const gone = evict;
      recordRemovedQuiz(tx, knowledge, story, ch, gone);
      ch.quizzes = ch.quizzes.filter((q) => q !== gone);
      for (const c of ch.catchUps)
        if (c.quizQuestionId?.startsWith(`${gone.id}/`)) delete c.quizQuestionId;
      const runIds: string[] = [];
      mapRuns(
        {
          outline: { run: null },
          calibration: { rounds: [] },
          chapters: [{ ...ch, quizzes: [gone] }],
        },
        (r) => {
          if (r.purpose === 'story-quiz' || r.purpose === 'story-grade') runIds.push(r.id);
        },
      );
      for (const runId of runIds) tx.afterCommit(() => tx.space.runs.delete(runId));
    }
    if (source) {
      // "Try another question" shows this question's answer (like Move on) and asks a new one.
      source.question.revealed = revealOf(source.key);
    }
    if (short) short.added = (short.added ?? 0) + 1;
    const extra = Boolean(source || short);
    const focus = source
      ? source.question.concept
      : wanted
        ? { key: conceptKey(wanted.key || wanted.label), label: wanted.label }
        : undefined;
    const run = newRun('story-quiz', runDefaults(story));
    this.runner.applyOptions(run, opts);
    const quiz: Quiz = {
      id: newId(),
      run,
      ...(focus ? { focus } : {}),
      chapterVersion: ch.version,
      questions: [],
      origin: extra ? 'another' : 'chapter',
      keys: {},
      ...(extra ? { count: 1 } : count ? { count } : {}),
    };
    ch.quizzes.push(quiz);
    tx.enqueue(run, 'user');
    flushQuizEvidence(tx, knowledge, story, ch);
    touchQuiz(tx, ch);
    return tx.commit();
  }

  /** Reveal / Move on / Try another: needs an attempt and no grading in progress. */
  private assertRevealable(question: { attempts: QuizAttempt[] }): void {
    const last = question.attempts[question.attempts.length - 1];
    if (!last) throw conflict('Answer the question first.');
    if (last.grading.status === 'grading') throw conflict('Wait for the grading to finish.');
  }

  /**
   * Answer a question. Typed kinds are graded here (non-revealing feedback while attempts
   * remain); free text and agent-checked widgets start a grading run. An errored latest attempt
   * is replaced, so a question never has more than 3 attempts.
   */
  answer(
    space: ProfileSpace,
    id: string,
    quizId: string,
    questionId: string,
    answer: QuizAnswer,
  ): StoryChangeSet {
    this.runner.assertOpen();
    const story = this.get(space, id);
    const { chapter, quiz, question, key } = this.question(story, quizId, questionId);
    if (isQuestionClosed(question)) throw conflict('This question is closed.');
    const last = question.attempts[question.attempts.length - 1];
    if (last?.grading.status === 'grading') throw conflict('Wait for the grading to finish.');
    if (gradedAttempts(question) >= STORY_LIMITS.attemptsPerQuestion)
      throw conflict('No attempts left for this question.');
    const grade = gradeTyped(question, key, answer);
    if ('error' in grade) throw badRequest(grade.error);
    const knowledge = this.deps.knowledge;
    const tx = this.runner.begin(story);
    const base = { id: newId(), answer, at: nowIso(), recorded: false };
    // An answer is not a question: its language never switches the story or asks (the grader
    // grades the content and writes its feedback in the story's language).
    let attempt: QuizAttempt;
    let gradingRun: ReturnType<typeof newRun> | undefined;
    if ('agent' in grade) {
      gradingRun = newRun('story-grade', runDefaults(story));
      attempt = { ...base, grading: { status: 'grading', run: gradingRun } };
    } else {
      const closing = closes(question, grade.verdict);
      const hideConcept = conceptSecret(question, quiz, chapter);
      const feedback = typedFeedback(
        question,
        key,
        answer,
        grade.verdict,
        closing,
        hideConcept,
        hideConcept ? chapterSecretLabels(question, quiz, chapter) : [],
      );
      attempt = {
        ...base,
        grading: {
          status: 'graded',
          result: { verdict: grade.verdict, score: grade.score, feedback },
        },
      };
    }
    if (last?.grading.status === 'error') {
      const old = last.grading.run.id;
      question.attempts[question.attempts.length - 1] = attempt;
      tx.afterCommit(() => tx.space.runs.delete(old));
    } else question.attempts.push(attempt);
    if (gradingRun) tx.enqueue(gradingRun, 'user');
    else revealIfCapped(quiz, question);
    afterQuizChange(tx, knowledge, story, chapter);
    return tx.commit();
  }

  /** Show the answer (also "Move on"): the only path that exposes key data, for this question only. */
  reveal(space: ProfileSpace, id: string, quizId: string, questionId: string): StoryChangeSet {
    const story = this.get(space, id);
    const { chapter, question, key } = this.question(story, quizId, questionId);
    this.assertRevealable(question);
    if (isQuestionClosed(question)) return this.runner.snapshot(story);
    const tx = this.runner.begin(story);
    question.revealed = revealOf(key);
    afterQuizChange(tx, this.deps.knowledge, story, chapter);
    return tx.commit();
  }

  /** "Re-explain differently": a catch-up aimed at the misconception of the last wrong answer. */
  reexplain(
    space: ProfileSpace,
    id: string,
    quizId: string,
    questionId: string,
    opts: StoryRunOptions,
  ): StoryChangeSet {
    this.runner.assertOpen();
    const story = this.get(space, id);
    const { chapter, quiz, question } = this.question(story, quizId, questionId);
    this.usable(story, chapter.id);
    const wrong = [...question.attempts]
      .reverse()
      .find((a) => a.grading.status === 'graded' && a.grading.result.verdict !== 'correct');
    if (!wrong || wrong.grading.status !== 'graded')
      throw conflict('There is no wrong answer to re-explain yet.');
    const own = chapter.catchUps.filter((c) => c.trigger === 'quiz').length;
    if (
      own >= STORY_LIMITS.quizCatchUpsPerChapter ||
      chapter.catchUps.length >= STORY_LIMITS.catchUpsPerChapter
    )
      throw conflict(
        `This chapter already has ${STORY_LIMITS.quizCatchUpsPerChapter} re-explanations. Delete one to add another.`,
      );
    const tx = this.runner.begin(story);
    const run = newRun('story-catchup', runDefaults(story));
    this.runner.applyOptions(run, opts);
    const misconception = wrong.grading.result.misconception;
    const unit = {
      id: newId(),
      concept: question.concept,
      trigger: 'quiz' as const,
      ...(misconception ? { misconception } : {}),
      quizQuestionId: `${quiz.id}/${question.id}`,
      run,
    };
    chapter.catchUps.push(unit);
    tx.touch({ kind: 'catchUp', chapterId: chapter.id, id: unit.id });
    tx.enqueue(run, 'user');
    touchQuiz(tx, chapter);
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
    if (story.kind === 'general')
      await removeScratch(space, story.id).catch((e: unknown) =>
        this.deps.log.warn(
          `Could not delete the scratch folder of story ${story.id} (${e instanceof Error ? e.message : String(e)}).`,
        ),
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

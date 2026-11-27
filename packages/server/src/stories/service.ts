/**
 * StoryService: story CRUD and user intents (create, rename, move the reader, generate,
 * regenerate, understood, follow-ups, delete). Every intent that changes a story is one
 * transaction of the StoryRunner and returns its change set.
 */
import {
  allRunIds,
  canUseChapter,
  exportFileName,
  hasContent,
  isRunPending,
  STORY_LIMITS,
  summarizeStory,
  toStoryExport,
  truncate,
  type CreateStoryBody,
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
import type { Logger } from '../log';
import type { Download } from '../services/exchange';
import type { ProfileSpace, ProfileStore } from '../storage/profiles';
import type { SettingsStore } from '../storage/settings';
import type { WorkspaceStore } from '../storage/workspaces';
import { nowIso } from '../time';
import { chapterOf, newRun, runDefaults, setCurrent } from './apply';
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
  bus: EventBus;
  log: Logger;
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
      // Calibration (warm-up questions) ships with M2; until then the outline starts directly.
      phase: 'outlining',
      calibration: { rounds: [], skipped: false },
      outline: { run: newRun('story-outline', defaults) },
      chapters: [],
      assumptions: [],
      currentChapterId: null,
    };
    await space.stories.add(story);
    this.runner.emitSummary(story);
    const tx = this.runner.begin(story);
    tx.enqueue(story.outline.run!, 'user');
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

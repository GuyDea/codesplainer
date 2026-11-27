/**
 * Purpose handlers of the run engine (what each run asks, how its answer is normalised, verified
 * and applied) and the shared helpers that move the reader (setCurrent, prefetch). Helpers only
 * mutate the story inside an open transaction; they never commit.
 */
import {
  allRunIds,
  normalizeCatchUpAnswer,
  normalizeChapterAnswer,
  normalizeFollowUpAnswer,
  normalizeOutline,
  type Block,
  type BlocksAnswerDraft,
  type Chapter,
  type ChapterAnswerDraft,
  type NormalizeStoryResult,
  type OutlineDraft,
  type RunLocation,
  type Story,
  type StoryNormalizeContext,
  type StoryPurpose,
  type StoryRun,
  type Workspace,
} from '@codesplainer/shared';
import {
  CATCHUP_OUTPUT_SCHEMA,
  CHAPTER_OUTPUT_SCHEMA,
  FOLLOWUP_OUTPUT_SCHEMA,
  OUTLINE_OUTPUT_SCHEMA,
} from '../agents/story-schema';
import { newId } from '../ids';
import { nowIso } from '../time';
import { nextPrefetch } from './policy';
import { StoryRunError } from './errors';
import type { StoryRunner, StoryTx } from './runner';
import type { StoryTarget } from './task';
import { verifyBlocks } from './verify';

type RunDefaults = Pick<StoryRun, 'provider' | 'model' | 'detail' | 'effort' | 'fast'>;

/** A new idle run with the given defaults. */
export function newRun(purpose: StoryPurpose, defaults: RunDefaults): StoryRun {
  return {
    id: newId(),
    purpose,
    status: 'idle',
    attempt: 0,
    provider: defaults.provider,
    ...(defaults.model ? { model: defaults.model } : {}),
    detail: defaults.detail,
    ...(defaults.effort ? { effort: defaults.effort } : {}),
    ...(defaults.fast !== undefined ? { fast: defaults.fast } : {}),
    warnings: [],
    createdAt: nowIso(),
    activity: [],
  };
}

export const runDefaults = (story: Story): RunDefaults => ({
  provider: story.provider,
  model: story.model,
  detail: story.detail,
  effort: story.effort,
  fast: story.fast,
});

export function chapterOf(story: Story, id: string): Chapter | undefined {
  return story.chapters.find((c) => c.id === id);
}

/** Enqueue the chapter to prefetch, if any (at most one ahead). */
export function maybePrefetch(tx: StoryTx, story: Story): void {
  const id = nextPrefetch(story);
  const chapter = id ? chapterOf(story, id) : undefined;
  if (chapter) tx.enqueue(chapter.run, 'prefetch');
}

/**
 * The one rule for every change of the current chapter: an idle chapter is enqueued, a waiting
 * prefetch job is promoted, anything else is left alone; then prefetch is evaluated.
 */
export function setCurrent(tx: StoryTx, story: Story, chapterId: string): void {
  const chapter = chapterOf(story, chapterId);
  if (!chapter) return;
  story.currentChapterId = chapterId;
  if (chapter.run.status === 'idle') tx.enqueue(chapter.run, 'user');
  else if (chapter.run.status === 'queued') tx.promote(chapter.run);
  maybePrefetch(tx, story);
}

// ---- handlers --------------------------------------------------------------------------------

export interface Handler<T, V> {
  /** "outline", "chapter", … (used in "The answer is not a valid <name>"). */
  name: string;
  schema: Record<string, unknown>;
  target(story: Story, where: RunLocation): StoryTarget;
  context(story: Story, target: StoryTarget): StoryNormalizeContext;
  normalize(raw: unknown, ctx: StoryNormalizeContext): NormalizeStoryResult<T>;
  verify(value: T, workspace: Workspace | null): Promise<{ value: V; warnings: string[] }>;
  /** Apply a verified answer (the run is already marked done). */
  apply(tx: StoryTx, story: Story, where: RunLocation, value: V, runner: StoryRunner): void;
}

const ctxOf = (story: Story): StoryNormalizeContext => ({ kind: story.kind, detail: story.detail });

const outline: Handler<OutlineDraft, OutlineDraft> = {
  name: 'outline',
  schema: OUTLINE_OUTPUT_SCHEMA,
  target: () => ({ purpose: 'story-outline' }),
  context: ctxOf,
  normalize: normalizeOutline,
  verify: async (value) => ({ value, warnings: [] }),
  apply(tx, story, _where, value) {
    const discarded = story.chapters;
    const chapters: Chapter[] = value.chapters.map((c) => ({
      id: newId(),
      title: c.title,
      goal: c.goal,
      why: c.why,
      kind: 'regular',
      run: newRun('story-chapter', runDefaults(story)),
      version: 0,
      explains: c.explains,
      calibrated: false,
      followUps: [],
      catchUps: [],
      quizzes: [],
    }));
    story.chapters = chapters;
    story.outline.title = value.title;
    story.outline.summary = value.summary;
    if (!value.title) delete story.outline.title;
    if (!value.summary) delete story.outline.summary;
    if (value.title && !story.titleEdited) story.title = value.title;
    story.phase = 'reading';
    delete story.completedAt;
    for (const old of discarded)
      for (const id of allRunIds({
        outline: { run: null },
        calibration: { rounds: [] },
        chapters: [old],
      }))
        tx.afterCommit(() => tx.space.runs.delete(id));
    const first = chapters[0];
    if (first) setCurrent(tx, story, first.id);
  },
};

interface VerifiedChapter {
  draft: Extract<ChapterAnswerDraft, { status: 'content' }>;
  blocks: Block[];
}

const chapter: Handler<ChapterAnswerDraft, VerifiedChapter> = {
  name: 'chapter',
  schema: CHAPTER_OUTPUT_SCHEMA,
  target(story, where) {
    const id = where.kind === 'chapter' ? where.chapterId : '';
    const ch = chapterOf(story, id);
    return {
      purpose: 'story-chapter',
      chapterId: id,
      allowQuestions: false,
      ...(ch?.variant ? { variant: ch.variant } : {}),
    };
  },
  context: (story, target) => ({
    ...ctxOf(story),
    allowQuestions: target.purpose === 'story-chapter' && target.allowQuestions,
  }),
  normalize: normalizeChapterAnswer,
  async verify(value, workspace) {
    if (value.status !== 'content') throw new Error('Mid-story questions are not supported yet.');
    const { blocks, warnings } = await verifyBlocks(value.content.blocks, workspace);
    if (!blocks.length)
      throw new StoryRunError(
        'The answer is not a valid chapter: No usable block left after verification.',
      );
    return { value: { draft: value, blocks }, warnings };
  },
  apply(tx, story, where, value) {
    if (where.kind !== 'chapter') return;
    const ch = chapterOf(story, where.chapterId);
    if (!ch) return;
    const hadContent = ch.content !== undefined;
    const { content } = value.draft;
    ch.content = {
      ...(content.summary ? { summary: content.summary } : {}),
      keyPoints: content.keyPoints,
      blocks: value.blocks,
      suggestQuiz: content.suggestQuiz,
    };
    ch.version += 1;
    ch.explains = value.draft.explains;
    if (hadContent) {
      delete ch.understoodAt;
      delete ch.verifiedAt;
      delete story.completedAt;
    }
    tx.touch({ kind: 'content', chapterId: ch.id });
    maybePrefetch(tx, story);
  },
};

/** Verification of a block answer; an answer left without blocks is invalid. */
async function verifyAnswer(value: BlocksAnswerDraft, workspace: Workspace | null) {
  const { blocks, warnings } = await verifyBlocks(value.blocks, workspace);
  if (!blocks.length)
    throw new StoryRunError('The answer is not valid: No usable block left after verification.');
  return { value: blocks, warnings };
}

const followUp: Handler<BlocksAnswerDraft, Block[]> = {
  name: 'follow-up answer',
  schema: FOLLOWUP_OUTPUT_SCHEMA,
  target: (_story, where) => ({
    purpose: 'story-followup',
    chapterId: where.kind === 'followUp' ? where.chapterId : '',
    followUpId: where.kind === 'followUp' ? where.id : '',
  }),
  context: ctxOf,
  normalize: normalizeFollowUpAnswer,
  verify: verifyAnswer,
  apply(tx, story, where, blocks) {
    if (where.kind !== 'followUp') return;
    const f = chapterOf(story, where.chapterId)?.followUps.find((x) => x.id === where.id);
    if (!f) return;
    f.answer = { blocks };
    tx.touch({ kind: 'followUp', chapterId: where.chapterId, id: f.id });
  },
};

const catchUp: Handler<BlocksAnswerDraft, Block[]> = {
  name: 'catch-up',
  schema: CATCHUP_OUTPUT_SCHEMA,
  target: (_story, where) => ({
    purpose: 'story-catchup',
    chapterId: where.kind === 'catchUp' ? where.chapterId : '',
    catchUpId: where.kind === 'catchUp' ? where.id : '',
  }),
  context: ctxOf,
  normalize: normalizeCatchUpAnswer,
  verify: verifyAnswer,
  apply(tx, story, where, blocks) {
    if (where.kind !== 'catchUp') return;
    const c = chapterOf(story, where.chapterId)?.catchUps.find((x) => x.id === where.id);
    if (!c) return;
    c.blocks = blocks;
    tx.touch({ kind: 'catchUp', chapterId: where.chapterId, id: c.id });
  },
};

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export const HANDLERS: Partial<Record<StoryPurpose, Handler<any, any>>> = {
  'story-outline': outline,
  'story-chapter': chapter,
  'story-followup': followUp,
  'story-catchup': catchUp,
};

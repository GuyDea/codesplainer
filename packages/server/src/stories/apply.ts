/**
 * Purpose handlers of the run engine (what each run asks, how its answer is normalised, verified
 * and applied) and the shared helpers that move the reader (setCurrent, prefetch). Helpers only
 * mutate the story inside an open transaction; they never commit.
 */
import {
  STORY_LIMITS,
  allRunIds,
  askedQuestionCount,
  classifyAssumption,
  entriesByKey,
  normalizeCalibrationAnswer,
  normalizeCatchUpAnswer,
  normalizeChapterAnswer,
  normalizeFollowUpAnswer,
  normalizeGradeAnswer,
  normalizeOutline,
  normalizeQuizAnswer,
  QUIZ_ERRORS,
  KNOWN_LANGUAGES,
  LEVEL_LABELS,
  detectLanguage,
  resolveAnswerLanguage,
  conceptKey,
  revealOf,
  truncate,
  type GradeDraft,
  type QuizDraft,
  type QuizQuestion,
  type AssumptionDecl,
  type Assumption,
  type Block,
  type DraftBlock,
  type BlocksAnswerDraft,
  type CalibrationDraft,
  type CalibrationRound,
  type Chapter,
  type ChapterAnswerDraft,
  type InferenceDecl,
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
  CALIBRATION_OUTPUT_SCHEMA,
  CATCHUP_OUTPUT_SCHEMA,
  CHAPTER_OUTPUT_SCHEMA,
  FOLLOWUP_OUTPUT_SCHEMA,
  GRADE_OUTPUT_SCHEMA,
  OUTLINE_OUTPUT_SCHEMA,
  QUIZ_OUTPUT_SCHEMA,
} from '../agents/story-schema';
import { findPlaceholder } from '../agents/story-examples';
import { newId } from '../ids';
import { checkScripts } from './scripts';
import { labelResolver } from './labels';
import { storyEvidence, type InferenceInput } from '../knowledge/service';
import { nowIso } from '../time';
import { nextPrefetch } from './policy';
import { StoryRunError } from './errors';
import type { StoryRunner, StoryTx } from './runner';
import {
  afterQuizChange,
  closes,
  gradedFeedback,
  gradedMisconception,
  recordRemovedQuiz,
  revealIfCapped,
  touchQuiz,
} from './quizzes';
import { otherAnswersFor, type OtherAnswer, type StoryTarget, type StoryTask } from './task';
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

// ---- calibration ---------------------------------------------------------------------------

/** End the warm-up questions and plan the story (the outline is enqueued). */
export function endCalibration(tx: StoryTx, story: Story): void {
  story.calibration.endedAt = nowIso();
  story.phase = 'outlining';
  story.outline.run ??= newRun('story-outline', runDefaults(story));
  tx.enqueue(story.outline.run, 'user');
}

/** Add and enqueue the next calibration round of the story. */
export function startRound(tx: StoryTx, story: Story): CalibrationRound {
  const round: CalibrationRound = {
    id: newId(),
    run: newRun('story-calibration', runDefaults(story)),
    scope: 'story',
    questions: [],
  };
  story.calibration.rounds.push(round);
  tx.enqueue(round.run, 'user');
  return round;
}

/** After a round was answered: the next round, or the outline once a cap is reached. */
export function afterRoundAnswered(tx: StoryTx, story: Story): void {
  if (
    story.calibration.rounds.length >= STORY_LIMITS.calibrationRounds ||
    askedQuestionCount(story) >= STORY_LIMITS.calibrationQuestionsTotal
  )
    endCalibration(tx, story);
  else startRound(tx, story);
}

/**
 * Record agent inferences (after the commit, so a rolled-back transaction writes nothing). An
 * inference that interprets an "Other" answer carries that text as evidence; one naming a
 * question without such an answer is ignored. Returns run warnings.
 */
export function recordInferences(
  tx: StoryTx,
  runner: StoryRunner,
  story: Story,
  inferences: InferenceDecl[],
  others: OtherAnswer[],
  extra: InferenceInput[] = [],
  chapter?: Chapter,
): string[] {
  const warnings: string[] = [];
  const items: InferenceInput[] = [...extra];
  const label = labelResolver(story, tx.space.knowledge.get().entries);
  for (const declared of inferences) {
    const inf = label(declared);
    const base = storyEvidence(story, chapter);
    if (inf.otherOf) {
      const other = others.find((o) => o.questionId === inf.otherOf);
      if (!other) {
        warnings.push('Ignored an inference about a question without an "Other" answer.');
        continue;
      }
      items.push({
        concept: { key: inf.key, label: inf.label },
        level: inf.level,
        evidence: { ...base, question: other.question, answer: other.text },
      });
    } else
      items.push({ concept: { key: inf.key, label: inf.label }, level: inf.level, evidence: base });
  }
  if (!items.length) return warnings;
  const known = new Set(tx.space.knowledge.get().entries.map((e) => e.key));
  const fresh = new Set(items.map((i) => i.concept.key).filter((k) => !known.has(k))).size;
  if (fresh > runner.knowledge.freeSlots(tx.space))
    warnings.push('Your knowledge profile is full; some inferred entries were skipped.');
  tx.afterCommit(() => runner.knowledge.infer(tx.space, items));
  return warnings;
}

// ---- assumptions ---------------------------------------------------------------------------

/**
 * Replace the assumption records of the given scopes with new declarations. Records the learner
 * answered (corrected/confirmed) are kept, and a new record with the key of a kept one is skipped,
 * so chips never duplicate. Records of scopes that no longer exist (discarded chapters) go too.
 * The outline replaces every record of its scopes; a chapter answer replaces only its own
 * (`source: 'chapter'`) records and keeps the outline's, unless it declares or explains the same
 * key itself. Each new record is classified against the profile with a snapshot; unbacked ones
 * become inferred entries, conflicts become run warnings.
 */
export function replaceAssumptions(
  tx: StoryTx,
  story: Story,
  scopes: Set<string>,
  decls: { scope: string; decl: AssumptionDecl; chapter?: Chapter }[],
  source: 'outline' | 'chapter' = 'outline',
  explained: ReadonlySet<string> = new Set(),
): { warnings: string[]; inferences: InferenceInput[] } {
  const live = new Set(['story', ...story.chapters.map((c) => c.id)]);
  const declared = new Set(decls.map((d) => d.decl.key));
  const keepsOutline = (a: Assumption) =>
    source === 'chapter' &&
    (a.source ?? 'outline') === 'outline' &&
    !declared.has(a.key) &&
    !explained.has(a.key);
  const kept = story.assumptions.filter(
    (a) =>
      live.has(a.scope) &&
      (!scopes.has(a.scope) || a.correctedAt || a.confirmedAt || keepsOutline(a)),
  );
  const taken = new Set(kept.map((a) => `${a.scope}\u0000${a.key}`));
  const entries = tx.space.knowledge.get().entries;
  const byKey = entriesByKey(entries);
  const label = labelResolver(story, entries);
  const warnings: string[] = [];
  const inferences: InferenceInput[] = [];
  const fresh: Assumption[] = [];
  for (const { scope, decl: declared, chapter } of decls) {
    const decl = label(declared);
    const id = `${scope}\u0000${decl.key}`;
    if (taken.has(id)) continue;
    taken.add(id);
    const entry = byKey.get(decl.key);
    const cls = classifyAssumption(decl, byKey);
    fresh.push({
      id: newId(),
      key: decl.key,
      label: decl.label,
      level: decl.level,
      treatment: decl.treatment,
      scope,
      ...(source === 'chapter' ? { source } : {}),
      class: cls,
      snapshot: entry ? { level: entry.level, status: entry.status } : null,
    });
    if (cls === 'unbacked')
      inferences.push({
        concept: { key: decl.key, label: decl.label },
        level: decl.level,
        evidence: storyEvidence(story, chapter),
      });
    else if (cls === 'conflict' && entry)
      warnings.push(`Assumed "${decl.label}", but you said "${LEVEL_LABELS[entry.level]}".`);
  }
  story.assumptions = [...kept, ...fresh];
  return { warnings, inferences };
}

// ---- handlers --------------------------------------------------------------------------------

/** What the normalisers need to know about the learner. */
export interface LearnerContext {
  confirmedKeys: ReadonlySet<string>;
}

export interface Handler<T, V> {
  /** "outline", "chapter", … (used in "The answer is not a valid <name>"). */
  name: string;
  schema: Record<string, unknown>;
  target(story: Story, where: RunLocation): StoryTarget;
  context(story: Story, target: StoryTarget, learner: LearnerContext): StoryNormalizeContext;
  normalize(raw: unknown, ctx: StoryNormalizeContext): NormalizeStoryResult<T>;
  /**
   * A repair-worthy defect of a normalised answer (checked inside the provider's validate, so the
   * single repair round fixes it), or undefined. Not a failure once the provider returned. Quiz and
   * grading errors are fixed sentences: they reach run warnings.
   */
  lint?(value: T, task: StoryTask): string | undefined;
  verify(value: T, workspace: Workspace | null): Promise<{ value: V; warnings: string[] }>;
  /** Apply a verified answer (the run is already marked done). Returns extra run warnings. */
  apply(
    tx: StoryTx,
    story: Story,
    where: RunLocation,
    value: V,
    runner: StoryRunner,
  ): string[] | void;
}

const ctxOf = (story: Story): StoryNormalizeContext => ({ kind: story.kind, detail: story.detail });

/** Repair error of an answer that still contains example placeholders (# Answer shape). */
export const PLACEHOLDER_ERROR = 'Replace the <…> placeholders with real content.';

const placeholderLint = (value: unknown): string | undefined =>
  findPlaceholder(value) === undefined ? undefined : PLACEHOLDER_ERROR;

/** Repair error of the first visualisation or playground whose script doesn't parse. */
export function scriptLint(blocks: readonly DraftBlock[]): string | undefined {
  for (const [i, b] of blocks.entries()) {
    if (b.type !== 'html' && b.type !== 'playground') continue;
    const check = checkScripts(b.html);
    if (check.ok) continue;
    const kind = b.type === 'html' ? 'visualisation' : 'playground';
    return `Block ${i + 1} (${kind} "${b.title}"): its script has a syntax error at line ${check.line} (${check.message}). Inside JavaScript strings never put a raw line break: write \\n in the JSON (so the script gets \n) or use a template literal.`;
  }
  return undefined;
}

/** A quiz question whose widget or html illustration has a script that doesn't parse. */
export function quizScriptBroken(q: QuizQuestion): boolean {
  if (q.kind === 'interactive-html' && !checkScripts(q.html).ok) return true;
  return q.illustration?.type === 'html' && !checkScripts(q.illustration.html).ok;
}

/**
 * An outline clearly written in another language than the story's answer language (a drifting
 * outline would carry its language into every later run through the context).
 */
export function outlineLanguageLint(value: OutlineDraft, task: StoryTask): string | undefined {
  const lang = resolveAnswerLanguage(task.story, task.settings.answerLanguage);
  if (!('name' in lang)) return undefined;
  const wanted = KNOWN_LANGUAGES.find((l) => l.toLowerCase() === lang.name.toLowerCase());
  if (!wanted) return undefined;
  const text = [value.title ?? '', ...value.chapters.flatMap((c) => [c.title, c.goal, c.why])];
  const found = detectLanguage(text.join('. '));
  if (!found?.confident || found.name === wanted) return undefined;
  return `Write every title, goal and why in ${wanted}.`;
}

const calibration: Handler<CalibrationDraft, CalibrationDraft> = {
  name: 'calibration',
  schema: CALIBRATION_OUTPUT_SCHEMA,
  target: (_story, where) => ({
    purpose: 'story-calibration',
    roundId: where.kind === 'round' ? where.roundId : '',
  }),
  context(story, target, learner) {
    const rounds = story.calibration.rounds;
    const index =
      target.purpose === 'story-calibration'
        ? rounds.findIndex((r) => r.id === target.roundId)
        : -1;
    const earlier = rounds.slice(0, Math.max(0, index));
    return {
      ...ctxOf(story),
      confirmedKeys: learner.confirmedKeys,
      askedCount: earlier.reduce((n, r) => n + r.questions.length, 0),
      questionIdPrefix: `r${index + 1}`,
      knownQuestionIds: new Set(earlier.flatMap((r) => r.questions.map((q) => q.id))),
    };
  },
  normalize: normalizeCalibrationAnswer,
  lint: placeholderLint,
  verify: async (value) => ({ value, warnings: [] }),
  apply(tx, story, where, value, runner) {
    if (where.kind !== 'round') return;
    const round = story.calibration.rounds.find((r) => r.id === where.roundId);
    if (!round || story.phase !== 'calibrating') return;
    round.outcome = value.outcome;
    round.questions = value.questions;
    const warnings = recordInferences(
      tx,
      runner,
      story,
      value.inferences,
      otherAnswersFor(story, { purpose: 'story-calibration', roundId: round.id }),
    );
    if (value.outcome === 'ready') endCalibration(tx, story);
    return warnings;
  },
};

const outline: Handler<OutlineDraft, OutlineDraft> = {
  name: 'outline',
  schema: OUTLINE_OUTPUT_SCHEMA,
  target: () => ({ purpose: 'story-outline' }),
  context: ctxOf,
  normalize: normalizeOutline,
  lint: (value, task) => placeholderLint(value) ?? outlineLanguageLint(value, task),
  verify: async (value) => ({ value, warnings: [] }),
  apply(tx, story, _where, value, runner) {
    const discarded = story.chapters;
    const label = labelResolver(story, tx.space.knowledge.get().entries);
    const chapters: Chapter[] = value.chapters.map((c) => ({
      id: newId(),
      title: c.title,
      goal: c.goal,
      why: c.why,
      kind: 'regular',
      run: newRun('story-chapter', runDefaults(story)),
      version: 0,
      explains: c.explains.map(label),
      calibrated: false,
      followUps: [],
      catchUps: [],
      quizzes: [],
    }));
    story.chapters = chapters;
    const decls = [
      ...value.prerequisites.map((decl) => ({ scope: 'story', decl })),
      ...value.chapters.flatMap((c, i) => {
        const ch = chapters[i] as Chapter;
        // A concept the chapter explains is not assumed by it.
        const explains = new Set(c.explains.map((e) => e.key));
        return c.assumes
          .filter((decl) => !explains.has(decl.key))
          .map((decl) => ({ scope: ch.id, decl, chapter: ch }));
      }),
    ];
    const assumed = replaceAssumptions(
      tx,
      story,
      new Set(['story', ...chapters.map((c) => c.id)]),
      decls,
    );
    const warnings = [
      ...assumed.warnings,
      ...recordInferences(
        tx,
        runner,
        story,
        value.inferences,
        otherAnswersFor(story, { purpose: 'story-outline' }),
        assumed.inferences,
      ),
    ];
    story.outline.title = value.title;
    story.outline.summary = value.summary;
    if (!value.title) delete story.outline.title;
    if (!value.summary) delete story.outline.summary;
    if (value.title && !story.titleEdited) story.title = value.title;
    story.phase = 'reading';
    delete story.completedAt;
    for (const old of discarded)
      for (const quiz of old.quizzes) recordRemovedQuiz(tx, runner.knowledge, story, old, quiz);
    for (const old of discarded)
      for (const id of allRunIds({
        outline: { run: null },
        calibration: { rounds: [] },
        chapters: [old],
      }))
        tx.afterCommit(() => tx.space.runs.delete(id));
    const first = chapters[0];
    if (first) setCurrent(tx, story, first.id);
    return warnings;
  },
};

type VerifiedChapter =
  | { draft: Extract<ChapterAnswerDraft, { status: 'content' }>; blocks: Block[] }
  | { draft: Extract<ChapterAnswerDraft, { status: 'questions' }> };

/** Prefix of a chapter round's question ids (m1, m2, … across the story). */
const chapterRoundPrefix = (story: Story) =>
  `m${story.chapters.filter((c) => c.needsInput).length + 1}`;

const chapter: Handler<ChapterAnswerDraft, VerifiedChapter> = {
  name: 'chapter',
  schema: CHAPTER_OUTPUT_SCHEMA,
  target(story, where) {
    const id = where.kind === 'chapter' ? where.chapterId : '';
    const ch = chapterOf(story, id);
    const record = ch?.needsInput;
    // Every later run of the chapter (retry, Explain differently/simpler) quotes the answers.
    const afterQuestions = !!ch && !!record && (!!record.answers || !!record.skipped);
    return {
      purpose: 'story-chapter',
      chapterId: id,
      allowQuestions: !!ch && !ch.calibrated,
      ...(afterQuestions ? { afterQuestions } : {}),
      ...(ch?.variant ? { variant: ch.variant } : {}),
    };
  },
  context: (story, target, learner) => ({
    ...ctxOf(story),
    allowQuestions: target.purpose === 'story-chapter' && target.allowQuestions,
    confirmedKeys: learner.confirmedKeys,
    questionIdPrefix: chapterRoundPrefix(story),
  }),
  normalize: normalizeChapterAnswer,
  lint: (value) =>
    placeholderLint(value) ??
    (value.status === 'content' ? scriptLint(value.content.blocks) : undefined),
  async verify(value, workspace) {
    if (value.status !== 'content') return { value: { draft: value }, warnings: [] };
    const { blocks, warnings } = await verifyBlocks(value.content.blocks, workspace);
    if (!blocks.length)
      throw new StoryRunError(
        'The answer is not a valid chapter: No usable block left after verification.',
      );
    return { value: { draft: value, blocks }, warnings };
  },
  apply(tx, story, where, value, runner) {
    if (where.kind !== 'chapter') return;
    const ch = chapterOf(story, where.chapterId);
    if (!ch) return;
    const target = this.target(story, where);
    const others = otherAnswersFor(story, target);
    if (value.draft.status === 'questions') {
      // Mid-story questions: the run is done; a record of it (own id, session kept) asks them.
      ch.needsInput = {
        id: newId(),
        scope: 'chapter',
        run: { ...structuredClone(ch.run), id: newId() },
        outcome: 'ask',
        questions: value.draft.questions,
      };
      ch.calibrated = true;
      const warnings = recordInferences(tx, runner, story, value.draft.inferences, others, [], ch);
      maybePrefetch(tx, story);
      return warnings;
    }
    if (!('blocks' in value)) return;
    if (target.purpose === 'story-chapter' && target.afterQuestions && ch.needsInput)
      ch.needsInput.interpretedAt ??= nowIso();
    const hadContent = ch.content !== undefined;
    const { content } = value.draft;
    ch.content = {
      ...(content.summary ? { summary: content.summary } : {}),
      keyPoints: content.keyPoints,
      blocks: value.blocks,
      suggestQuiz: content.suggestQuiz,
    };
    ch.version += 1;
    ch.explains = value.draft.explains.map(labelResolver(story, tx.space.knowledge.get().entries));
    if (hadContent) {
      delete ch.understoodAt;
      delete ch.verifiedAt;
      delete story.completedAt;
    }
    const explained = new Set(ch.explains.map((e) => e.key));
    const assumed = replaceAssumptions(
      tx,
      story,
      new Set([ch.id]),
      value.draft.assumes
        .filter((decl) => !explained.has(decl.key))
        .map((decl) => ({ scope: ch.id, decl, chapter: ch })),
      'chapter',
      explained,
    );
    tx.touch({ kind: 'content', chapterId: ch.id });
    maybePrefetch(tx, story);
    return [
      ...assumed.warnings,
      ...recordInferences(
        tx,
        runner,
        story,
        value.draft.inferences,
        others,
        assumed.inferences,
        ch,
      ),
    ];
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
  lint: (value) => placeholderLint(value) ?? scriptLint(value.blocks),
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
  lint: (value) => placeholderLint(value) ?? scriptLint(value.blocks),
  verify: verifyAnswer,
  apply(tx, story, where, blocks) {
    if (where.kind !== 'catchUp') return;
    const c = chapterOf(story, where.chapterId)?.catchUps.find((x) => x.id === where.id);
    if (!c) return;
    c.blocks = blocks;
    tx.touch({ kind: 'catchUp', chapterId: where.chapterId, id: c.id });
  },
};

// ---- quizzes ----------------------------------------------------------------------------------

function quizOf(story: Story, where: RunLocation) {
  if (where.kind !== 'quiz' && where.kind !== 'grade') return undefined;
  const chapter = chapterOf(story, where.chapterId);
  const quiz = chapter?.quizzes.find((q) => q.id === where.quizId);
  return chapter && quiz ? { chapter, quiz } : undefined;
}

/** Diagrams of quiz questions go through the ref checks like diagram blocks (fixed warnings). */
async function verifyQuiz(value: QuizDraft, workspace: Workspace | null) {
  const warnings: string[] = [];
  const questions: QuizQuestion[] = [];
  const dropped = [...(value.dropped ?? [])];
  for (const [i, q] of value.questions.entries()) {
    if (quizScriptBroken(q)) {
      warnings.push(`Question ${i + 1}: dropped, ${QUIZ_ERRORS.reasons.widgetScript}.`);
      dropped.push(`Question ${i + 1}: ${QUIZ_ERRORS.reasons.widgetScript}.`);
      continue;
    }
    let next = q;
    let fixed = false;
    if (q.kind === 'diagram-click') {
      const r = await verifyBlocks([{ type: 'diagram', id: 'q', spec: q.spec }], workspace);
      const b = r.blocks[0];
      if (b?.type === 'diagram') next = { ...next, spec: b.spec } as QuizQuestion;
      fixed ||= r.warnings.length > 0;
    }
    if (q.illustration?.type === 'diagram') {
      const r = await verifyBlocks([q.illustration], workspace);
      const b = r.blocks[0];
      if (b?.type === 'diagram') next = { ...next, illustration: { ...b, id: 'illustration' } };
      fixed ||= r.warnings.length > 0;
    }
    if (fixed) warnings.push(`Question ${i + 1}: the diagram needed fixes.`);
    questions.push(next);
  }
  if (!questions.length)
    throw new StoryRunError(`The answer is not a valid quiz: ${QUIZ_ERRORS.none}`);
  const kept = new Set(questions.map((q) => q.id));
  const keys = Object.fromEntries(Object.entries(value.keys).filter(([id]) => kept.has(id)));
  return { value: { questions, keys, ...(dropped.length ? { dropped } : {}) }, warnings };
}

/**
 * Questions the normaliser dropped are a repair-worthy defect while the quiz has fewer questions
 * than asked for. The error is the normaliser's fixed sentences ("Question 2: the correct option
 * is missing.") plus a fixed request: no agent text, so it may reach the repair prompt and warnings.
 */
export function droppedQuestionsLint(value: QuizDraft, count: number): string | undefined {
  if (!value.dropped?.length || value.questions.length >= count) return undefined;
  return [...value.dropped, QUIZ_ERRORS.fixDropped].join(' ');
}

const quiz: Handler<QuizDraft, QuizDraft> = {
  name: 'quiz',
  schema: QUIZ_OUTPUT_SCHEMA,
  target(story, where) {
    const found = quizOf(story, where);
    const count =
      found?.quiz.origin === 'another' ? 1 : (found?.quiz.count ?? STORY_LIMITS.questionsPerQuiz);
    return {
      purpose: 'story-quiz',
      chapterId: found?.chapter.id ?? '',
      quizId: found?.quiz.id ?? '',
      count,
      ...(found?.quiz.focus ? { focus: found.quiz.focus } : {}),
    };
  },
  context(story, target) {
    const chapter = 'chapterId' in target ? chapterOf(story, target.chapterId) : undefined;
    const focus = target.purpose === 'story-quiz' ? target.focus : undefined;
    const title = truncate(chapter?.title ?? 'This chapter', STORY_LIMITS.conceptLabelChars);
    return {
      ...ctxOf(story),
      quiz: {
        fallbackConcept: focus ?? chapter?.explains[0] ?? { key: conceptKey(title), label: title },
        count: target.purpose === 'story-quiz' ? target.count : STORY_LIMITS.questionsPerQuiz,
      },
    };
  },
  normalize: normalizeQuizAnswer,
  lint(value, task) {
    // Fixed reasons only: the V8 message could quote source tokens of the widget.
    for (const [i, q] of value.questions.entries()) {
      if (findPlaceholder(q) !== undefined || findPlaceholder(value.keys[q.id]) !== undefined)
        return `Question ${i + 1}: ${QUIZ_ERRORS.reasons.placeholder}.`;
      if (quizScriptBroken(q)) return `Question ${i + 1}: ${QUIZ_ERRORS.reasons.widgetScript}.`;
    }
    const count =
      task.target.purpose === 'story-quiz' ? task.target.count : STORY_LIMITS.questionsPerQuiz;
    return droppedQuestionsLint(value, count);
  },
  verify: verifyQuiz,
  apply(tx, story, where, value) {
    const found = quizOf(story, where);
    if (!found) return;
    const { chapter, quiz: q } = found;
    q.questions = value.questions;
    q.keys = value.keys;
    const skipped = Math.min(value.dropped?.length ?? 0, STORY_LIMITS.questionsPerQuiz);
    if (skipped) q.skipped = skipped;
    else delete q.skipped;
    q.chapterVersion = chapter.version;
    touchQuiz(tx, chapter);
  },
};

const grade: Handler<GradeDraft, { draft: GradeDraft; blocks: Block[] }> = {
  name: 'grading',
  schema: GRADE_OUTPUT_SCHEMA,
  target: (_story, where) =>
    where.kind === 'grade'
      ? {
          purpose: 'story-grade',
          chapterId: where.chapterId,
          quizId: where.quizId,
          questionId: where.questionId,
          attemptId: where.attemptId,
        }
      : { purpose: 'story-grade', chapterId: '', quizId: '', questionId: '', attemptId: '' },
  context: ctxOf,
  normalize: normalizeGradeAnswer,
  lint: placeholderLint,
  async verify(value, workspace) {
    const { blocks } = await verifyBlocks(value.blocks, workspace);
    return { value: { draft: value, blocks }, warnings: [] };
  },
  apply(tx, story, where, value, runner) {
    if (where.kind !== 'grade') return;
    const found = quizOf(story, where);
    const question = found?.quiz.questions.find((q) => q.id === where.questionId);
    const index = question?.attempts.findIndex((a) => a.id === where.attemptId) ?? -1;
    const attempt = question?.attempts[index];
    if (!found || !question || !attempt || attempt.grading.status !== 'grading') return;
    const { chapter, quiz: z } = found;
    const { draft } = value;
    const closing = closes(question, draft.verdict);
    // Secrets are evaluated now, before this attempt changes what is open.
    const feedback = gradedFeedback(
      z,
      question,
      chapter,
      { verdict: draft.verdict, feedback: draft.feedback, blocks: value.blocks },
      closing,
    );
    const misconception = gradedMisconception(z, question, chapter, draft.misconception, closing);
    attempt.grading = {
      status: 'graded',
      result: {
        verdict: draft.verdict,
        score: draft.score,
        feedback,
        ...(misconception ? { misconception } : {}),
      },
      run: attempt.grading.run,
    };
    if (closing && draft.verdict !== 'correct') {
      const key = z.keys[question.id];
      if (key) question.revealed = revealOf(key);
    }
    revealIfCapped(z, question);
    afterQuizChange(tx, runner.knowledge, story, chapter);
  },
};

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export const HANDLERS: Partial<Record<StoryPurpose, Handler<any, any>>> = {
  'story-calibration': calibration,
  'story-outline': outline,
  'story-chapter': chapter,
  'story-followup': followUp,
  'story-catchup': catchUp,
  'story-quiz': quiz,
  'story-grade': grade,
};

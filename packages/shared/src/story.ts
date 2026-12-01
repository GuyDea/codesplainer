import { z } from 'zod';
import type { ActivityItem } from './conversation';
import { DETAIL_LEVELS } from './kinds';
import { ASSUMPTION_CLASSES, conceptSchema, levelSchema } from './knowledge';
import { providerIdSchema } from './providers';
import { catchUpView, isQuestionClosed, quizSchema, quizView, type QuizView } from './quiz';
import { LANGUAGE_NAME_RE } from './language';
import { blockListSchema } from './story-blocks';
import { STORY_LIMITS } from './story-limits';
import { isRunPending, storyRunSchema, type StoryRun } from './story-run';

export * from './story-run';

/**
 * Story mode: one question turned into a guided, chapter-by-chapter lesson. A story is owned by a
 * local user profile and is either code-grounded (attached to a workspace) or general (M4).
 * Generation is a sequence of agent runs (outline, chapters, follow-ups, catch-ups, …), each with
 * the same lifecycle as a diagram.
 *
 * zod 4 throws when `.omit/.pick/.partial` is used on a refined object, so every object that needs
 * a cross-field check exists twice: a plain `xxxObject` and a refined `xxxSchema`. Variants are
 * always derived from the plain object and get the same named check again.
 */

// ---------------------------------------------------------------------------------------------
// Calibration and assumptions (schemas complete from M1; the flows arrive with M2)
// ---------------------------------------------------------------------------------------------

export const calibrationOptionSchema = z.object({
  id: z.string().min(1).max(40),
  label: z.string().min(1).max(STORY_LIMITS.calibrationOptionChars),
  level: levelSchema.optional(),
  concept: conceptSchema.optional(),
});

export const calibrationQuestionSchema = z.object({
  id: z.string().min(1).max(40),
  concept: conceptSchema,
  text: z.string().min(1).max(STORY_LIMITS.calibrationQuestionChars),
  kind: z.enum(['single', 'multi']),
  options: z
    .array(calibrationOptionSchema)
    .min(STORY_LIMITS.calibrationOptionsMin)
    .max(STORY_LIMITS.calibrationOptionsMax),
  parentQuestionId: z.string().nullable().default(null),
  why: z.string().max(STORY_LIMITS.calibrationWhyChars).optional(),
});
export type CalibrationQuestion = z.infer<typeof calibrationQuestionSchema>;

export const calibrationAnswerSchema = z.object({
  questionId: z.string().min(1),
  optionIds: z.array(z.string()).max(STORY_LIMITS.calibrationOptionsMax).default([]),
  other: z.string().max(STORY_LIMITS.otherChars).optional(),
  skipped: z.boolean().default(false),
  at: z.string(),
});
export type CalibrationAnswer = z.infer<typeof calibrationAnswerSchema>;

export const calibrationRoundSchema = z.object({
  id: z.string().min(1),
  run: storyRunSchema,
  scope: z.enum(['story', 'chapter']),
  outcome: z.enum(['ask', 'ready']).optional(),
  questions: z.array(calibrationQuestionSchema).max(STORY_LIMITS.calibrationQuestionsPerRound),
  answers: z.array(calibrationAnswerSchema).optional(),
  submittedAt: z.string().optional(),
  skipped: z.boolean().optional(),
  /**
   * Chapter rounds: set when a run after the answers finished with content, so its "Other"
   * answers were handed over for interpretation (later runs still quote the answers).
   */
  interpretedAt: z.string().optional(),
});
export type CalibrationRound = z.infer<typeof calibrationRoundSchema>;

/** A language name as it goes into prompts: a known name or a short name of letters. */
export const languageNameSchema = z.string().min(1).max(40).regex(LANGUAGE_NAME_RE);

/**
 * "Which language should I answer in?" (start: an ambiguous request in the question) or "Continue
 * in X or switch to Y?" (a later text in another language). Not a knowledge question: it never
 * reaches the agent, the calibration caps or the knowledge profile. Runs enqueued while it is
 * open wait (`held`) and start when it is answered.
 */
export const languageQuestionSchema = z.object({
  id: z.string().min(1).max(40),
  kind: z.enum(['start', 'switch']),
  suggested: languageNameSchema,
  current: languageNameSchema,
  /** The learner text that raised it. */
  text: z.string().max(160),
  options: z
    .array(
      z.object({
        id: z.string().min(1).max(40),
        label: z.string().min(1).max(80),
        language: languageNameSchema,
      }),
    )
    .min(2)
    .max(3),
  /** Where it is shown inline (a follow-up or a quiz question); else at the top of the story. */
  trigger: z
    .object({
      chapterId: z.string().optional(),
      followUpId: z.string().optional(),
      quizId: z.string().optional(),
      questionId: z.string().optional(),
    })
    .default({}),
  held: z.array(z.string()).max(200).default([]),
  askedAt: z.string(),
});
export type LanguageQuestion = z.infer<typeof languageQuestionSchema>;

/**
 * The last automatic switch of the answer language: a learner text was confidently in another
 * language, so the story follows it. Shown as "Switched to Czech · Undo" on the answer to that
 * text (the trigger) until the language changes again.
 */
export const languageSwitchSchema = z.object({
  id: z.string().min(1).max(40),
  from: languageNameSchema,
  to: languageNameSchema,
  trigger: languageQuestionSchema.shape.trigger,
  at: z.string(),
});
export type LanguageSwitch = z.infer<typeof languageSwitchSchema>;

export const assumptionSchema = z.object({
  id: z.string().min(1),
  key: z.string().min(1).max(STORY_LIMITS.conceptKeyChars),
  label: z.string().min(1).max(STORY_LIMITS.conceptLabelChars),
  level: levelSchema,
  treatment: z.enum(['skipped', 'abbreviated']),
  /** 'story' or a chapter id. */
  scope: z.string().min(1),
  /** Declared by the outline (also when absent: stories from before) or by the chapter's answer. */
  source: z.enum(['outline', 'chapter']).optional(),
  class: z.enum(ASSUMPTION_CLASSES),
  snapshot: z
    .object({ level: levelSchema, status: z.enum(['confirmed', 'inferred']) })
    .nullable()
    .default(null),
  correctedAt: z.string().optional(),
  confirmedAt: z.string().optional(),
});
export type Assumption = z.infer<typeof assumptionSchema>;

// ---------------------------------------------------------------------------------------------
// Chapters and their units
// ---------------------------------------------------------------------------------------------

export const chapterContentSchema = z.object({
  summary: z.string().max(STORY_LIMITS.summaryChars).optional(),
  keyPoints: z
    .array(z.string().min(1).max(STORY_LIMITS.keyPointChars))
    .max(STORY_LIMITS.keyPoints)
    .default([]),
  blocks: blockListSchema('chapter'),
  suggestQuiz: z.boolean().default(false),
});
export type ChapterContent = z.infer<typeof chapterContentSchema>;

export const followUpSchema = z.object({
  id: z.string().min(1),
  question: z.string().min(1).max(STORY_LIMITS.questionChars),
  run: storyRunSchema,
  answer: z.object({ blocks: blockListSchema('answer') }).optional(),
  /** Chapter version the question was asked about ("earlier version" when smaller). */
  chapterVersion: z.number().int().nonnegative(),
});
export type FollowUp = z.infer<typeof followUpSchema>;

export const catchUpSchema = z.object({
  id: z.string().min(1),
  concept: conceptSchema,
  trigger: z.enum(['assumption', 'quiz']),
  misconception: z.string().max(STORY_LIMITS.misconceptionChars).optional(),
  quizQuestionId: z.string().optional(),
  run: storyRunSchema,
  blocks: blockListSchema('catchUp').optional(),
});
export type CatchUp = z.infer<typeof catchUpSchema>;

/** Explain differently / more simply / the same again in the story's answer language. */
export const CHAPTER_VARIANTS = ['different', 'simpler', 'language'] as const;
export type ChapterVariant = (typeof CHAPTER_VARIANTS)[number];

export const chapterObject = z.object({
  id: z.string().min(1),
  title: z.string().min(1).max(STORY_LIMITS.chapterTitleChars),
  goal: z.string().min(1).max(STORY_LIMITS.goalChars),
  why: z.string().min(1).max(STORY_LIMITS.goalChars),
  kind: z.enum(['regular', 'prerequisite']).default('regular'),
  /** Status 'idle' until first enqueued. */
  run: storyRunSchema,
  /** +1 on every successful (re)generation. */
  version: z.number().int().nonnegative().default(0),
  variant: z.enum(CHAPTER_VARIANTS).optional(),
  content: chapterContentSchema.optional(),
  explains: z.array(conceptSchema).max(STORY_LIMITS.explains).default([]),
  /** Mid-story questions (M2); `.run` is a record of the run that asked, with its own id. */
  needsInput: calibrationRoundSchema.optional(),
  calibrated: z.boolean().default(false),
  understoodAt: z.string().optional(),
  verifiedAt: z.string().optional(),
  followUps: z.array(followUpSchema).max(STORY_LIMITS.followUpsPerChapter).default([]),
  catchUps: z.array(catchUpSchema).max(STORY_LIMITS.catchUpsPerChapter).default([]),
  quizzes: z.array(quizSchema).max(STORY_LIMITS.quizzesPerChapter).default([]),
});
export const chapterSchema = chapterObject;
export type Chapter = z.infer<typeof chapterSchema>;

export const STORY_KINDS = ['code', 'general'] as const;
export type StoryKind = (typeof STORY_KINDS)[number];
export const STORY_PHASES = ['calibrating', 'outlining', 'reading'] as const;
export type StoryPhase = (typeof STORY_PHASES)[number];

export const storyObject = z.object({
  id: z.string().min(1),
  profileId: z.string().min(1),
  kind: z.enum(STORY_KINDS).default('code'),
  /** null ⇔ kind 'general'. */
  workspaceId: z.string().nullable(),
  title: z.string().min(1).max(STORY_LIMITS.titleChars),
  titleEdited: z.boolean().default(false),
  question: z.string().min(1).max(STORY_LIMITS.questionChars),
  createdAt: z.string(),
  updatedAt: z.string(),
  /** +1 on every server commit of this story (client ordering and gap detection). */
  revision: z.number().int().nonnegative().default(0),
  completedAt: z.string().optional(),
  // Defaults for its runs.
  provider: providerIdSchema,
  model: z.string().optional(),
  detail: z.enum(DETAIL_LEVELS),
  effort: z.string().optional(),
  fast: z.boolean().optional(),
  phase: z.enum(STORY_PHASES),
  calibration: z
    .object({
      rounds: z.array(calibrationRoundSchema).max(STORY_LIMITS.calibrationRounds).default([]),
      skipped: z.boolean().default(false),
      endedAt: z.string().optional(),
    })
    .prefault({}),
  outline: z.object({
    run: storyRunSchema.nullable(),
    title: z.string().max(STORY_LIMITS.titleChars).optional(),
    summary: z.string().max(STORY_LIMITS.outlineSummaryChars).optional(),
  }),
  chapters: z.array(chapterSchema).max(STORY_LIMITS.chaptersTotal).default([]),
  assumptions: z.array(assumptionSchema).default([]),
  currentChapterId: z.string().nullable().default(null),
  /**
   * The answer language evidence of the story's learner texts (noteLearnerText): the latest
   * explicit request, the language of the latest text that gave evidence and that text (quoted
   * when nothing is certain). Absent in stories from before; the question decides then.
   */
  language: z
    .object({
      explicit: languageNameSchema.optional(),
      detected: languageNameSchema.optional(),
      latest: z.string().max(160).optional(),
      /** The learner chose the language (question, header or a clear request): never ask again. */
      confirmed: z.boolean().optional(),
      /** The open "Which language should I answer in?" question; new runs wait for it. */
      question: languageQuestionSchema.optional(),
      /** The last automatic switch (a confident text in another language), with its Undo. */
      switched: languageSwitchSchema.optional(),
    })
    .optional(),
});

export function kindMatchesWorkspace(
  s: { kind: StoryKind; workspaceId: string | null },
  ctx: z.RefinementCtx,
): void {
  if ((s.kind === 'general') !== (s.workspaceId === null))
    ctx.addIssue({
      code: 'custom',
      path: ['workspaceId'],
      message: 'workspaceId must be null exactly for general stories.',
    });
}

export const storySchema = storyObject.superRefine(kindMatchesWorkspace);
export type Story = z.infer<typeof storySchema>;

/** A story as written to an export file (no owning profile). */
export const storyExportSchema = storyObject
  .omit({ profileId: true })
  .superRefine(kindMatchesWorkspace);
export type StoryExport = z.infer<typeof storyExportSchema>;

export const chapterHeadSchema = chapterObject
  .omit({ content: true, followUps: true, catchUps: true, quizzes: true })
  .extend({
    followUpIds: z.array(z.string()),
    catchUpIds: z.array(z.string()),
    quizIds: z.array(z.string()),
  });
export type ChapterHead = z.infer<typeof chapterHeadSchema>;

export const storyHeadSchema = storyObject
  .extend({ chapters: z.array(chapterHeadSchema).max(STORY_LIMITS.chaptersTotal) })
  .superRefine(kindMatchesWorkspace);
export type StoryHead = z.infer<typeof storyHeadSchema>;

/**
 * What clients receive: sessions removed everywhere, activity empty (or the live log), quiz keys
 * removed and secret hints hidden (`quizView`, `catchUpView`).
 */
export type ChapterView = Omit<Chapter, 'quizzes'> & { quizzes: QuizView[] };
export type StoryView = Omit<Story, 'chapters'> & { chapters: ChapterView[] };
export type FollowUpView = FollowUp;
export type CatchUpView = CatchUp;
export type { QuizView };

// ---------------------------------------------------------------------------------------------
// Status helpers
// ---------------------------------------------------------------------------------------------

export const hasContent = (c: Pick<Chapter, 'content'>): boolean => c.content !== undefined;

/** Chapter actions (understood, follow-ups, …) need content and no pending rewrite. */
export const canUseChapter = (c: Pick<Chapter, 'content' | 'run'>): boolean =>
  hasContent(c) && !isRunPending(c.run);

export type ChapterDisplayState =
  'needs-input' | 'generating' | 'verified' | 'understood' | 'ready' | 'failed' | 'not-started';

/** The single source of rail labels, reader modes and enabled actions (first match wins). */
export function chapterDisplayState(
  c: Pick<Chapter, 'content' | 'run' | 'needsInput' | 'understoodAt' | 'verifiedAt'>,
): { state: ChapterDisplayState; rewriteFailed: boolean } {
  const failed = c.run.status === 'error' || c.run.status === 'cancelled';
  if (c.needsInput && !c.needsInput.answers && !c.needsInput.skipped)
    return { state: 'needs-input', rewriteFailed: false };
  if (isRunPending(c.run)) return { state: 'generating', rewriteFailed: false };
  if (hasContent(c)) {
    const state = c.verifiedAt ? 'verified' : c.understoodAt ? 'understood' : 'ready';
    return { state, rewriteFailed: failed };
  }
  return { state: failed ? 'failed' : 'not-started', rewriteFailed: false };
}

export const CHAPTER_STATE_LABELS: Record<ChapterDisplayState, string> = {
  'needs-input': 'Needs your input',
  generating: 'Generating',
  verified: 'Verified',
  understood: 'Understood',
  ready: 'Ready',
  failed: 'Failed',
  'not-started': 'Not started',
};

/**
 * Rail label incl. "Rewriting", "Understood · verified" (FR-92: a verified chapter also marked
 * understood) and the "· rewrite failed" suffix.
 */
export function chapterStateLabel(
  c: Pick<Chapter, 'content' | 'run' | 'needsInput' | 'understoodAt' | 'verifiedAt'>,
): string {
  const { state, rewriteFailed } = chapterDisplayState(c);
  const base =
    state === 'generating' && hasContent(c)
      ? 'Rewriting'
      : state === 'verified' && c.understoodAt
        ? 'Understood · verified'
        : CHAPTER_STATE_LABELS[state];
  return rewriteFailed ? `${base} · rewrite failed` : base;
}

// ---------------------------------------------------------------------------------------------
// Calibration helpers
// ---------------------------------------------------------------------------------------------

/** A round waits for answers: its run is done, it asked, and it was neither answered nor skipped. */
export const isRoundOpen = (
  r: Pick<CalibrationRound, 'run' | 'outcome' | 'answers' | 'skipped' | 'questions'>,
): boolean =>
  r.run.status === 'done' &&
  r.outcome === 'ask' &&
  r.questions.length > 0 &&
  !r.answers &&
  !r.skipped;

/** The story's open calibration round (the latest round while calibrating), if any. */
export function openRound(
  story: Pick<Story, 'phase' | 'calibration'>,
): CalibrationRound | undefined {
  if (story.phase !== 'calibrating') return undefined;
  const last = story.calibration.rounds[story.calibration.rounds.length - 1];
  return last && isRoundOpen(last) ? last : undefined;
}

/** Questions asked so far by the story's calibration rounds (the 12-question cap counts these). */
export const askedQuestionCount = (story: Pick<Story, 'calibration'>): number =>
  story.calibration.rounds.reduce((n, r) => n + r.questions.length, 0);

/** Human text of one answer ("Used it", "Other: …", "Skipped"). */
export function calibrationAnswerText(
  question: CalibrationQuestion,
  answer: CalibrationAnswer,
): string {
  if (answer.skipped) return 'Skipped';
  const labels = answer.optionIds
    .map((id) => question.options.find((o) => o.id === id)?.label)
    .filter((l): l is string => !!l);
  const other = answer.other?.trim();
  return [...labels, ...(other ? [`Other: ${other}`] : [])].join(', ') || 'No answer';
}

// ---------------------------------------------------------------------------------------------
// Walking runs
// ---------------------------------------------------------------------------------------------

export type RunLocation =
  | { kind: 'outline' }
  | { kind: 'round'; roundId: string }
  | { kind: 'chapter'; chapterId: string }
  | { kind: 'record'; chapterId: string }
  | { kind: 'followUp'; chapterId: string; id: string }
  | { kind: 'catchUp'; chapterId: string; id: string }
  | { kind: 'quiz'; chapterId: string; quizId: string }
  | { kind: 'grade'; chapterId: string; quizId: string; questionId: string; attemptId: string };

type RunHost = { run: StoryRun };
type AttemptLike = { id: string; grading: { status: string; run?: StoryRun } };
type StoryLike = {
  outline: { run: StoryRun | null };
  calibration: { rounds: (RunHost & { id: string })[] };
  chapters: {
    id: string;
    run: StoryRun;
    needsInput?: RunHost;
    followUps?: (RunHost & { id: string })[];
    catchUps?: (RunHost & { id: string })[];
    quizzes?: (RunHost & { id: string; questions: { id: string; attempts: AttemptLike[] }[] })[];
  }[];
};

/**
 * Visit every run object of a story. When `fn` returns a run, it replaces the visited one (used
 * on clones by the strip helpers). `includeRecords` (default true) also visits the
 * `chapter.needsInput.run` records; every lookup by run id passes `false`.
 */
export function mapRuns(
  story: StoryLike,
  fn: (run: StoryRun, where: RunLocation) => StoryRun | void,
  opts: { includeRecords?: boolean } = {},
): void {
  const includeRecords = opts.includeRecords ?? true;
  const visit = (host: RunHost, where: RunLocation) => {
    const next = fn(host.run, where);
    if (next) host.run = next;
  };
  if (story.outline.run) {
    const next = fn(story.outline.run, { kind: 'outline' });
    if (next) story.outline.run = next;
  }
  for (const round of story.calibration.rounds) visit(round, { kind: 'round', roundId: round.id });
  for (const ch of story.chapters) {
    visit(ch, { kind: 'chapter', chapterId: ch.id });
    if (includeRecords && ch.needsInput) visit(ch.needsInput, { kind: 'record', chapterId: ch.id });
    for (const f of ch.followUps ?? []) visit(f, { kind: 'followUp', chapterId: ch.id, id: f.id });
    for (const c of ch.catchUps ?? []) visit(c, { kind: 'catchUp', chapterId: ch.id, id: c.id });
    for (const quiz of ch.quizzes ?? []) {
      visit(quiz, { kind: 'quiz', chapterId: ch.id, quizId: quiz.id });
      for (const q of quiz.questions)
        for (const a of q.attempts) {
          // Grading and errored attempts have a run; agent-graded attempts keep theirs.
          const run = a.grading.run;
          if (!run) continue;
          const next = fn(run, {
            kind: 'grade',
            chapterId: ch.id,
            quizId: quiz.id,
            questionId: q.id,
            attemptId: a.id,
          });
          if (next) a.grading.run = next;
        }
    }
  }
}

/** Locate a live run by id (never a `needsInput.run` record). */
export function findRun(
  story: StoryLike,
  runId: string,
): { run: StoryRun; where: RunLocation } | undefined {
  let found: { run: StoryRun; where: RunLocation } | undefined;
  mapRuns(
    story,
    (run, where) => {
      if (!found && run.id === runId) found = { run, where };
    },
    { includeRecords: false },
  );
  return found;
}

/** Every run id of a story (records included), e.g. to delete raw outputs. */
export function allRunIds(story: StoryLike): string[] {
  const ids: string[] = [];
  mapRuns(story, (run) => void ids.push(run.id));
  return ids;
}

// ---------------------------------------------------------------------------------------------
// Views, exports, summaries
// ---------------------------------------------------------------------------------------------

function stripRun(run: StoryRun, activity?: ActivityItem[]): StoryRun {
  const copy: StoryRun = { ...run, activity: activity ?? [] };
  delete copy.session;
  return copy;
}

/**
 * The client view: no sessions on any run, activity empty unless a live log is given for a
 * pending run, no quiz keys, and every hint that could give an open question away hidden
 * (`quizView`, `catchUpView` over the stored chapter). Every outbound path (responses, SSE,
 * mutation results, agent task snapshots) uses this.
 */
export function stripStoryForView(
  story: Story,
  opts: { liveActivity?: (runId: string) => ActivityItem[] | undefined } = {},
): StoryView {
  const copy = structuredClone(story);
  mapRuns(copy, (run) =>
    stripRun(run, isRunPending(run) ? opts.liveActivity?.(run.id) : undefined),
  );
  return {
    ...copy,
    chapters: copy.chapters.map((ch) => ({
      ...ch,
      catchUps: ch.catchUps.map((c) => catchUpView(c, ch)),
      quizzes: ch.quizzes.map((q) => quizView(q, ch)),
    })),
  };
}

export const NOT_FINISHED_WHEN_EXPORTED = 'Not finished when exported.';

/** Export shape: no sessions/activity, pending runs cancelled, no owning profile, no quizzes. */
export function stripStoryForExport(story: Story): StoryExport {
  const copy: Omit<Story, 'profileId'> & { profileId?: string } = structuredClone(story);
  mapRuns(copy, (run) => {
    const next = stripRun(run);
    if (isRunPending(next)) {
      next.status = 'cancelled';
      next.error = NOT_FINISHED_WHEN_EXPORTED;
    }
    return next;
  });
  for (const ch of copy.chapters) {
    // No answer key ever leaves in a file; the history of a quiz-triggered catch-up stays.
    ch.quizzes = [];
    for (const c of ch.catchUps) delete c.quizQuestionId;
  }
  delete copy.profileId;
  // The latest learner text can quote a free-text quiz answer.
  if (copy.language) {
    delete copy.language.latest;
    delete copy.language.question;
    delete copy.language.switched;
  }
  return copy as StoryExport;
}

export const STORY_SUMMARY_STATUSES = [
  'calibrating',
  'outlining',
  'in-progress',
  'complete',
  'error',
] as const;
export type StorySummaryStatus = (typeof STORY_SUMMARY_STATUSES)[number];

export interface StorySummary {
  id: string;
  profileId: string;
  kind: StoryKind;
  workspaceId: string | null;
  title: string;
  question: string;
  createdAt: string;
  updatedAt: string;
  chapterCount: number;
  understoodCount: number;
  verifiedCount: number;
  runningCount: number;
  status: StorySummaryStatus;
}

export function summarizeStory(story: StoryView): StorySummary {
  let runningCount = 0;
  mapRuns(story, (run) => void (isRunPending(run) && runningCount++), { includeRecords: false });
  const chapters = story.chapters;
  const understoodCount = chapters.filter((c) => c.understoodAt).length;
  const outlineRun = story.outline.run;
  const status: StorySummaryStatus =
    story.phase === 'calibrating'
      ? 'calibrating'
      : outlineRun && (outlineRun.status === 'error' || outlineRun.status === 'cancelled')
        ? 'error'
        : story.phase === 'outlining' || chapters.length === 0
          ? 'outlining'
          : understoodCount === chapters.length
            ? 'complete'
            : 'in-progress';
  return {
    id: story.id,
    profileId: story.profileId,
    kind: story.kind,
    workspaceId: story.workspaceId,
    title: story.title,
    question: story.question,
    createdAt: story.createdAt,
    updatedAt: story.updatedAt,
    chapterCount: chapters.length,
    understoodCount,
    verifiedCount: chapters.filter((c) => c.verifiedAt).length,
    runningCount,
    status,
  };
}

// ---------------------------------------------------------------------------------------------
// Change sets (SSE and mutation-response payload)
// ---------------------------------------------------------------------------------------------

export type StoryChange =
  | { kind: 'head'; head: StoryHead }
  | { kind: 'content'; chapterId: string; version: number; content: ChapterContent | null }
  | { kind: 'followUp'; chapterId: string; followUp: FollowUpView }
  | { kind: 'catchUp'; chapterId: string; catchUp: CatchUpView }
  | { kind: 'quiz'; chapterId: string; quiz: QuizView };

export interface StoryChangeSet {
  profileId: string;
  storyId: string;
  revision: number;
  changes: StoryChange[];
}

/** A heavy unit that changed in a transaction. */
export type UnitRef =
  | { kind: 'content'; chapterId: string }
  | { kind: 'followUp'; chapterId: string; id: string }
  | { kind: 'catchUp'; chapterId: string; id: string }
  | { kind: 'quiz'; chapterId: string; id: string };

export function storyHeadOf(
  view: Pick<StoryView, 'chapters'> & Omit<Story, 'chapters'>,
): StoryHead {
  const { chapters, ...rest } = view;
  return {
    ...rest,
    chapters: chapters.map((c) => {
      const { content: _c, followUps, catchUps, quizzes, ...head } = c;
      return {
        ...head,
        followUpIds: followUps.map((f) => f.id),
        catchUpIds: catchUps.map((u) => u.id),
        quizIds: quizzes.map((q) => q.id),
      };
    }),
  };
}

/** The change set of one commit: the head plus the units it touched. */
export function changeSetOf(view: StoryView, touched: UnitRef[]): StoryChangeSet {
  const changes: StoryChange[] = [{ kind: 'head', head: storyHeadOf(view) }];
  const seen = new Set<string>();
  for (const t of touched) {
    const key = `${t.kind}:${t.chapterId}:${'id' in t ? t.id : ''}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const ch = view.chapters.find((c) => c.id === t.chapterId);
    if (!ch) continue;
    if (t.kind === 'content')
      changes.push({
        kind: 'content',
        chapterId: ch.id,
        version: ch.version,
        content: ch.content ?? null,
      });
    else if (t.kind === 'followUp') {
      const followUp = ch.followUps.find((f) => f.id === t.id);
      if (followUp) changes.push({ kind: 'followUp', chapterId: ch.id, followUp });
    } else if (t.kind === 'catchUp') {
      const catchUp = ch.catchUps.find((c) => c.id === t.id);
      if (catchUp) changes.push({ kind: 'catchUp', chapterId: ch.id, catchUp });
    } else {
      const quiz = ch.quizzes.find((q) => q.id === t.id);
      if (quiz) changes.push({ kind: 'quiz', chapterId: ch.id, quiz });
    }
  }
  return { profileId: view.profileId, storyId: view.id, revision: view.revision, changes };
}

/** The full change set of a view (every unit). */
export function storyToChanges(view: StoryView): StoryChangeSet {
  const touched: UnitRef[] = [];
  for (const c of view.chapters) {
    touched.push({ kind: 'content', chapterId: c.id });
    for (const f of c.followUps) touched.push({ kind: 'followUp', chapterId: c.id, id: f.id });
    for (const u of c.catchUps) touched.push({ kind: 'catchUp', chapterId: c.id, id: u.id });
    for (const q of c.quizzes) touched.push({ kind: 'quiz', chapterId: c.id, id: q.id });
  }
  return changeSetOf(view, touched);
}

/**
 * Rebuild the nested view from a change set. Chapters follow the head's order; units not listed
 * in the head's id arrays are dropped; listed units that aren't in the set keep their previous
 * value.
 */
export function applyStoryChanges(prev: StoryView | null, set: StoryChangeSet): StoryView {
  const headChange = set.changes.find((c) => c.kind === 'head');
  if (!headChange || headChange.kind !== 'head') {
    if (!prev) throw new Error('A change set without a head needs a previous story.');
    return prev;
  }
  const head = headChange.head;
  const content = new Map<string, ChapterContent | null>();
  const followUps = new Map<string, FollowUpView>();
  const catchUps = new Map<string, CatchUpView>();
  const quizzes = new Map<string, QuizView>();
  for (const c of set.changes) {
    if (c.kind === 'content') content.set(c.chapterId, c.content);
    else if (c.kind === 'followUp') followUps.set(c.followUp.id, c.followUp);
    else if (c.kind === 'catchUp') catchUps.set(c.catchUp.id, c.catchUp);
    else if (c.kind === 'quiz') quizzes.set(c.quiz.id, c.quiz);
  }
  const prevChapters = new Map((prev?.chapters ?? []).map((c) => [c.id, c]));
  const { chapters, ...rest } = head;
  return {
    ...rest,
    chapters: chapters.map((h) => {
      const { followUpIds, catchUpIds, quizIds, ...chapterHead } = h;
      const old = prevChapters.get(h.id);
      const nextContent = content.has(h.id) ? content.get(h.id) : old?.content;
      const pick = <T extends { id: string }>(ids: string[], fresh: Map<string, T>, olds: T[]) => {
        const byId = new Map(olds.map((u) => [u.id, u]));
        return ids.flatMap((id) => {
          const u = fresh.get(id) ?? byId.get(id);
          return u ? [u] : [];
        });
      };
      return {
        ...chapterHead,
        ...(nextContent ? { content: nextContent } : {}),
        followUps: pick(followUpIds, followUps, old?.followUps ?? []),
        catchUps: pick(catchUpIds, catchUps, old?.catchUps ?? []),
        quizzes: pick(quizIds, quizzes, old?.quizzes ?? []),
      };
    }),
  };
}

/**
 * Commit-time test guard: a follow-up/catch-up gets content only when its run is done, and a done
 * run can't be retried, so content and a pending/failed run never coexist.
 */
export function checkUnitInvariants(story: Story): void {
  for (const ch of story.chapters) {
    for (const f of ch.followUps)
      if (f.answer && f.run.status !== 'done')
        throw new Error(`Follow-up ${f.id} has an answer but its run is ${f.run.status}.`);
    for (const c of ch.catchUps)
      if (c.blocks && c.run.status !== 'done')
        throw new Error(`Catch-up ${c.id} has blocks but its run is ${c.run.status}.`);
    for (const q of ch.quizzes) {
      if (q.questions.length && q.run.status !== 'done')
        throw new Error(`Quiz ${q.id} has questions but its run is ${q.run.status}.`);
      for (const question of q.questions) {
        if (!q.keys[question.id]) throw new Error(`Quiz ${q.id} has no key for ${question.id}.`);
        const graded = question.attempts.filter((a) => a.grading.status === 'graded').length;
        if (graded >= STORY_LIMITS.attemptsPerQuestion && !isQuestionClosed(question))
          throw new Error(`Question ${question.id} of quiz ${q.id} is capped but not closed.`);
      }
    }
  }
}

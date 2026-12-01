/**
 * StoryTask: a deep-cloned snapshot of everything a story run needs (prompt building and the
 * offline mock read only this, so later mutations of the story never leak into a running job).
 */
import {
  answerText,
  quizView,
  stripStoryForView,
  type ChapterVariant,
  type Concept,
  type QuizQuestionView,
  type DetailLevel,
  type KnowledgeEntry,
  type Settings,
  type Story,
  type StoryKind,
  type StoryView,
  type Workspace,
  type WorkspaceOverview,
} from '@codesplainer/shared';
import type { OverviewCache } from '../fs/overview';
import { calibrationQa, profileDigest, type DigestLine, type QaLine } from '../knowledge/digest';
import type { Logger } from '../log';

export type { DigestLine, QaLine };

/** What the run is about. */
export type StoryTarget =
  | { purpose: 'story-calibration'; roundId: string }
  | { purpose: 'story-outline' }
  | {
      purpose: 'story-chapter';
      chapterId: string;
      /** Mid-story questions are allowed (the chapter hasn't asked before). */
      allowQuestions: boolean;
      /** This run follows the chapter's answered (or skipped) mid-story questions. */
      afterQuestions?: boolean;
      /** Set for "Explain differently / more simply". */
      variant?: ChapterVariant;
    }
  | { purpose: 'story-followup'; chapterId: string; followUpId: string }
  | { purpose: 'story-catchup'; chapterId: string; catchUpId: string }
  | { purpose: 'story-quiz'; chapterId: string; quizId: string; count: number; focus?: Concept }
  | {
      purpose: 'story-grade';
      chapterId: string;
      quizId: string;
      questionId: string;
      attemptId: string;
    };

/**
 * What a grading run needs of the stored question: the public question, its rubric and sample
 * (from the server-only key) and the learner's answer. Only the grading target's key is copied
 * into a task; every other quiz is in the task as its view (no keys).
 */
export interface GradingContext {
  question: QuizQuestionView;
  rubric: string;
  sample: string;
  /** The learner's answer as text (free text, or the widget value as JSON). */
  answer: string;
}

/** What a quiz-triggered catch-up quotes: never the key, the question may still be open. */
export interface QuizCatchUpContext {
  prompt: string;
  /** The learner's last answer (answer labels for typed kinds). */
  answer?: string;
  misconception?: string;
}

/** An "Other" free-text answer the run should interpret (`inferences` with `otherOf`). */
export interface OtherAnswer {
  questionId: string;
  concept: { key: string; label: string };
  question: string;
  text: string;
}

export interface StoryTask {
  story: StoryView;
  kind: StoryKind;
  /** null for general stories. */
  workspace: Workspace | null;
  target: StoryTarget;
  /** Detail level of this run. */
  detail: DetailLevel;
  settings: Settings;
  overview?: WorkspaceOverview;
  tree?: string;
  /** Learner digest (≤ 150 profile entries, relevant first). */
  knowledge: DigestLine[];
  /** The story's calibration questions and answers. */
  calibrationQa: QaLine[];
  /** "Other" answers this run interprets. */
  otherAnswers: OtherAnswer[];
  /** Grading runs only. */
  grading?: GradingContext;
  /** Quiz-triggered catch-ups only. */
  quizCatchUp?: QuizCatchUpContext;
}

/** The stored question and attempt a grading run grades (with its key). */
export function gradingContext(story: Story, target: StoryTarget): GradingContext | undefined {
  if (target.purpose !== 'story-grade') return undefined;
  const ch = story.chapters.find((c) => c.id === target.chapterId);
  const quiz = ch?.quizzes.find((q) => q.id === target.quizId);
  const question = quiz?.questions.find((q) => q.id === target.questionId);
  const attempt = question?.attempts.find((a) => a.id === target.attemptId);
  const key = question ? quiz?.keys[question.id] : undefined;
  if (!ch || !quiz || !question || !attempt || !key) return undefined;
  const rubric =
    key.kind === 'free-text'
      ? key.rubric
      : key.kind === 'interactive-html' && key.check.type === 'agent'
        ? key.check.rubric
        : '';
  const view = quizView(quiz, ch).questions.find((q) => q.id === question.id);
  if (!view) return undefined;
  return {
    question: view,
    rubric,
    sample: key.kind === 'free-text' ? key.sample : '',
    answer:
      attempt.answer.kind === 'free-text'
        ? attempt.answer.text
        : answerText(question, attempt.answer, 4096),
  };
}

/** The question a quiz-triggered catch-up is about (prompt, last answer, misconception). */
export function quizCatchUpContext(
  story: Story,
  target: StoryTarget,
): QuizCatchUpContext | undefined {
  if (target.purpose !== 'story-catchup') return undefined;
  const ch = story.chapters.find((c) => c.id === target.chapterId);
  const cu = ch?.catchUps.find((c) => c.id === target.catchUpId);
  if (!ch || !cu || cu.trigger !== 'quiz' || !cu.quizQuestionId) return undefined;
  const [quizId, questionId] = cu.quizQuestionId.split('/');
  const quiz = ch.quizzes.find((q) => q.id === quizId);
  const question = quiz?.questions.find((q) => q.id === questionId);
  if (!question)
    return cu.misconception ? { prompt: '', misconception: cu.misconception } : undefined;
  const last = question.attempts[question.attempts.length - 1];
  return {
    prompt: question.prompt,
    ...(last ? { answer: answerText(question, last.answer) } : {}),
    ...(cu.misconception ? { misconception: cu.misconception } : {}),
  };
}

/** The "Other" answers a run should interpret (each is interpreted by the first run that sees it). */
export function otherAnswersFor(story: Story, target: StoryTarget): OtherAnswer[] {
  let round: Story['calibration']['rounds'][number] | undefined;
  const rounds = story.calibration.rounds;
  if (target.purpose === 'story-calibration') {
    const index = rounds.findIndex((r) => r.id === target.roundId);
    round = index > 0 ? rounds[index - 1] : undefined;
  } else if (target.purpose === 'story-outline') {
    // The last answered round, unless a later round ran (and interpreted it) already.
    const index = rounds.findLastIndex((r) => r.answers);
    const interpreted = rounds.slice(index + 1).some((r) => r.run.status === 'done');
    round = index >= 0 && !interpreted ? rounds[index] : undefined;
  } else if (target.purpose === 'story-chapter' && target.afterQuestions) {
    // Every run after the answers until one of them finished with content (retries included).
    const record = story.chapters.find((c) => c.id === target.chapterId)?.needsInput;
    round = record?.interpretedAt ? undefined : record;
  }
  if (!round?.answers) return [];
  return round.answers.flatMap((a) => {
    const q = round.questions.find((x) => x.id === a.questionId);
    const text = a.other?.trim();
    return q && text && !a.skipped
      ? [{ questionId: q.id, concept: q.concept, question: q.text, text }]
      : [];
  });
}

export async function buildStoryTask(
  story: Story,
  target: StoryTarget,
  opts: {
    detail: DetailLevel;
    workspace: Workspace | null;
    settings: Settings;
    overview: OverviewCache;
    log: Logger;
    knowledge: readonly KnowledgeEntry[];
  },
): Promise<StoryTask> {
  const task: StoryTask = {
    story: stripStoryForView(story),
    kind: story.kind,
    workspace: opts.workspace ? structuredClone(opts.workspace) : null,
    target: structuredClone(target),
    detail: opts.detail,
    settings: opts.settings,
    knowledge: profileDigest(opts.knowledge, story),
    calibrationQa: calibrationQa(story),
    otherAnswers: otherAnswersFor(story, target),
  };
  const grading = gradingContext(story, target);
  if (grading) task.grading = grading;
  const quizCatchUp = quizCatchUpContext(story, target);
  if (quizCatchUp) task.quizCatchUp = quizCatchUp;
  if (opts.workspace && story.kind === 'code') {
    try {
      const scan = await opts.overview.get(opts.workspace);
      task.overview = scan.overview;
      task.tree = scan.tree;
    } catch (e) {
      opts.log.warn(`Workspace scan failed (${e instanceof Error ? e.message : String(e)}).`);
    }
  }
  return task;
}

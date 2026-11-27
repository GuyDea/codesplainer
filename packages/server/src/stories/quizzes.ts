/**
 * Quiz helpers shared by the quiz intents (StoryService) and the run engine (grade results,
 * failed gradings). Like every story helper they only mutate the story inside an open
 * transaction; knowledge writes are scheduled with `tx.afterCommit`, so a rolled-back transaction
 * writes nothing.
 *
 * Secrets are evaluated per chapter (quiz.ts): only that question's quiz evidence is withheld
 * while its secret is open. The same concept label can still reach the knowledge profile through
 * calibration, `explains` on mark understood, assumptions, or quizzes in other chapters, because
 * the profile is global and secrets are per chapter.
 */
import {
  chapterSecretLabels,
  conceptSecret,
  gradedAttempts,
  isQuestionClosed,
  isQuizVerifying,
  isRunPending,
  latestChapterQuiz,
  redactRevealing,
  releasableAttempts,
  revealOf,
  STORY_LIMITS,
  type Block,
  type Chapter,
  type Quiz,
  type QuizAttempt,
  type QuizQuestion,
  type QuizResult,
  type RunLocation,
  type Story,
} from '@codesplainer/shared';
import type { KnowledgeService } from '../knowledge/service';
import { nowIso } from '../time';
import type { StoryTx } from './runner';

/** Re-emit every quiz and quiz-triggered catch-up of the chapter (their views depend on each other). */
export function touchQuiz(tx: StoryTx, chapter: Chapter): void {
  for (const q of chapter.quizzes) tx.touch({ kind: 'quiz', chapterId: chapter.id, id: q.id });
  for (const c of chapter.catchUps)
    if (c.trigger === 'quiz') tx.touch({ kind: 'catchUp', chapterId: chapter.id, id: c.id });
}

/** Touch the unit that owns a run (its status lives inside the unit, not in the head). */
export function touchRun(tx: StoryTx, story: Story, where: RunLocation): void {
  const chapter =
    'chapterId' in where ? story.chapters.find((c) => c.id === where.chapterId) : undefined;
  if (!chapter) return;
  if (where.kind === 'followUp' || where.kind === 'catchUp')
    tx.touch({ kind: where.kind, chapterId: chapter.id, id: where.id });
  else if (where.kind === 'quiz' || where.kind === 'grade') touchQuiz(tx, chapter);
}

/** Locate a quiz question of a story. */
export function locateQuestion(story: Story, quizId: string, questionId?: string) {
  for (const chapter of story.chapters) {
    const quiz = chapter.quizzes.find((q) => q.id === quizId);
    if (!quiz) continue;
    const question = questionId ? quiz.questions.find((q) => q.id === questionId) : undefined;
    return { chapter, quiz, question };
  }
  return undefined;
}

/** An attempt whose grading run ended without a result becomes an errored attempt. */
export function syncAttempts(chapter: Chapter): void {
  for (const quiz of chapter.quizzes)
    for (const q of quiz.questions)
      for (const a of q.attempts) {
        const g = a.grading;
        if (g.status !== 'grading' || isRunPending(g.run) || g.run.status === 'done') continue;
        a.grading = { status: 'error', run: g.run, error: g.run.error ?? 'Cancelled.' };
      }
}

/** `chapter.verifiedAt` from the chapter's latest 'chapter' quiz (FR-92). */
export function updateVerified(chapter: Chapter): void {
  const latest = latestChapterQuiz(chapter.quizzes);
  if (latest && isQuizVerifying(latest, chapter)) chapter.verifiedAt ??= nowIso();
}

type Space = StoryTx['space'];

function scheduleRecord(
  tx: StoryTx,
  knowledge: KnowledgeService,
  story: Story,
  chapter: Chapter,
  question: QuizQuestion,
  attempts: QuizAttempt[],
): void {
  if (!attempts.length) return;
  for (const a of attempts) a.recorded = true;
  // Snapshots: nothing may hold on to story objects across the commit.
  const input = {
    story: { id: story.id, title: story.title },
    chapter: { title: chapter.title },
    question: structuredClone(question),
    attempts: structuredClone(attempts),
  };
  const space: Space = tx.space;
  tx.afterCommit(() => knowledge.recordQuiz(space, input));
}

/**
 * Release graded attempts to the knowledge profile: every unrecorded graded attempt of a question
 * whose concept isn't secret (`releasableAttempts`). The flag is set in this transaction, so each
 * attempt is recorded exactly once.
 */
export function flushQuizEvidence(
  tx: StoryTx,
  knowledge: KnowledgeService,
  story: Story,
  chapter: Chapter,
): void {
  for (const { question, attemptIds } of releasableAttempts(chapter))
    scheduleRecord(
      tx,
      knowledge,
      story,
      chapter,
      question,
      question.attempts.filter((a) => attemptIds.includes(a.id)),
    );
}

/** A quiz that leaves the story records its unreleased graded attempts first. */
export function recordRemovedQuiz(
  tx: StoryTx,
  knowledge: KnowledgeService,
  story: Story,
  chapter: Chapter,
  quiz: Quiz,
): void {
  for (const question of quiz.questions)
    scheduleRecord(
      tx,
      knowledge,
      story,
      chapter,
      question,
      question.attempts.filter((a) => a.grading.status === 'graded' && !a.recorded),
    );
}

/** After a grading or closing: verified state, evidence and every quiz view of the chapter. */
export function afterQuizChange(
  tx: StoryTx,
  knowledge: KnowledgeService,
  story: Story,
  chapter: Chapter,
): void {
  updateVerified(chapter);
  flushQuizEvidence(tx, knowledge, story, chapter);
  touchQuiz(tx, chapter);
}

/** Does this attempt close the question (correct, or the last graded attempt)? */
export const closes = (question: QuizQuestion, verdict: QuizResult['verdict']): boolean =>
  verdict === 'correct' || gradedAttempts(question) + 1 >= STORY_LIMITS.attemptsPerQuestion;

/** The key texts an agent grader sees (sample, rubric) and must not repeat while the question is open. */
function gradingSecrets(quiz: Quiz, question: QuizQuestion): string[] {
  const key = quiz.keys[question.id];
  return key?.kind === 'free-text'
    ? [key.sample, key.rubric]
    : key?.kind === 'interactive-html' && key.check.type === 'agent'
      ? [key.check.rubric]
      : [];
}

/**
 * The grader's misconception, filtered like its feedback prose (review M3 #1): minus every
 * sentence repeating the sample or rubric while the question stays open, and also naming another
 * open answer while the concept is secret. Undefined when nothing is left. Views hide it anyway
 * until the question closes; this keeps the quiz catch-up prompt from echoing the answer.
 */
export function gradedMisconception(
  quiz: Quiz,
  question: QuizQuestion,
  chapter: Chapter,
  misconception: string | undefined,
  closing: boolean,
): string | undefined {
  if (!misconception) return undefined;
  const secret = conceptSecret(question, quiz, chapter);
  const kept = secret
    ? redactRevealing(misconception, [
        ...gradingSecrets(quiz, question),
        ...chapterSecretLabels(question, quiz, chapter),
      ])
    : closing
      ? misconception
      : redactRevealing(misconception, gradingSecrets(quiz, question));
  return kept.trim() ? kept : undefined;
}

/**
 * Feedback of an agent grading. While the question stays open only the prose is kept, minus every
 * sentence that repeats the sample or the rubric; when the concept is secret (finding #2) also
 * minus every sentence naming another open question's answer, and blocks are dropped on every
 * attempt. A closing attempt of a non-secret question keeps the grader's prose and blocks.
 */
export function gradedFeedback(
  quiz: Quiz,
  question: QuizQuestion,
  chapter: Chapter,
  grade: { verdict: QuizResult['verdict']; feedback: string; blocks: Block[] },
  closing: boolean,
): QuizResult['feedback'] {
  const secret = conceptSecret(question, quiz, chapter);
  const keySecrets = gradingSecrets(quiz, question);
  let prose = grade.feedback;
  let blocks = grade.blocks;
  if (secret) {
    prose = redactRevealing(prose, [
      ...keySecrets,
      ...chapterSecretLabels(question, quiz, chapter),
    ]);
    blocks = [];
  } else if (!closing) {
    prose = redactRevealing(prose, keySecrets);
    blocks = [];
  }
  if (!prose.trim())
    prose =
      grade.verdict === 'correct'
        ? 'Correct.'
        : `Not quite. Look again at ${secret ? 'what the question asks' : question.concept.label}.`;
  const feedback: QuizResult['feedback'] = [
    { type: 'prose', id: 'f1', markdown: prose.slice(0, STORY_LIMITS.proseChars) },
  ];
  for (const b of blocks.slice(0, 2))
    if (b.type === 'diagram' || b.type === 'snippet')
      feedback.push({ ...b, id: `f${feedback.length + 1}` });
  return feedback;
}

/** A question closes on its last wrong attempt: the reveal is attached automatically. */
export function revealIfCapped(quiz: Quiz, question: QuizQuestion): void {
  const key = quiz.keys[question.id];
  if (!key || isQuestionClosed(question)) return;
  if (gradedAttempts(question) >= STORY_LIMITS.attemptsPerQuestion)
    question.revealed = revealOf(key);
}

/** Does a quiz have a pending run (its own, or any attempt's grading)? */
export function quizPending(quiz: Quiz): boolean {
  if (isRunPending(quiz.run)) return true;
  return quiz.questions.some((q) =>
    q.attempts.some((a) => a.grading.run && isRunPending(a.grading.run)),
  );
}

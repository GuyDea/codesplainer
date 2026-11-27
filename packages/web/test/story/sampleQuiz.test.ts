/** The dev playground's sample quizzes: all seven kinds, graded locally like the server would. */
import { describe, expect, it } from 'vitest';
import { QUIZ_KINDS, isQuestionClosed, quizSchema } from '@codesplainer/shared';
import { answerSample, revealSample, sampleQuizzes } from '../../src/graph/dev/sampleQuiz';

describe('sample quizzes', () => {
  it('are valid stored quizzes covering every kind', () => {
    for (const q of sampleQuizzes) expect(quizSchema.safeParse(q).success).toBe(true);
    const kinds = new Set(sampleQuizzes.flatMap((z) => z.questions.map((q) => q.kind)));
    expect([...kinds].sort()).toEqual([...QUIZ_KINDS].sort());
  });
  it('grade typed and open answers locally; reveal closes a question', () => {
    const z = sampleQuizzes[1]!;
    const free = z.questions[1]!;
    const short = answerSample(sampleQuizzes, z.id, free.id, { kind: 'free-text', text: 'tools' });
    const a = short[1]!.questions[1]!.attempts[0]!;
    expect(a.grading.status === 'graded' && a.grading.result.verdict).toBe('partial');
    const revealed = revealSample(short, z.id, free.id);
    expect(isQuestionClosed(revealed[1]!.questions[1]!)).toBe(true);
  });
});

/** Pure story policies: prefetch, next chapter, fork sources, detail steps. */
import {
  DETAIL_LEVELS,
  conceptSecret,
  findRun,
  hasContent,
  isQuestionClosed,
  isRunPending,
  openSecrets,
  revealsSecret,
  type AgentSession,
  type DetailLevel,
  type RunLocation,
  type Story,
} from '@codesplainer/shared';

/**
 * The chapter to prefetch: the one right after the current chapter (at most one ahead), when it is
 * idle, the story is being read, no chapter run is pending and the current chapter has been
 * generated (a failed rewrite still counts as read material). Never re-runs failed chapters.
 */
export function nextPrefetch(story: Story): string | undefined {
  if (story.phase !== 'reading') return undefined;
  if (story.chapters.some((c) => isRunPending(c.run))) return undefined;
  const index = story.chapters.findIndex((c) => c.id === story.currentChapterId);
  const current = story.chapters[index];
  if (!current) return undefined;
  if (current.run.status !== 'done' && !hasContent(current)) return undefined;
  const next = story.chapters[index + 1];
  return next && next.run.status === 'idle' ? next.id : undefined;
}

/** The next chapter that isn't understood after `fromId`, wrapping around (undefined: none). */
export function nextNotUnderstood(story: Story, fromId: string): string | undefined {
  const index = story.chapters.findIndex((c) => c.id === fromId);
  const order = [
    ...story.chapters.slice(index + 1),
    ...story.chapters.slice(0, Math.max(0, index)),
  ];
  return order.find((c) => !c.understoodAt)?.id;
}

/** The session a run would fork from (provider and settings checks are the runner's). */
export function forkSource(story: Story, where: RunLocation): AgentSession | undefined {
  switch (where.kind) {
    case 'outline': {
      const rounds = story.calibration.rounds.filter(
        (r) => r.run.status === 'done' && r.run.session,
      );
      return rounds[rounds.length - 1]?.run.session;
    }
    case 'round': {
      const index = story.calibration.rounds.findIndex((r) => r.id === where.roundId);
      return index > 0 ? story.calibration.rounds[index - 1]?.run.session : undefined;
    }
    case 'chapter': {
      const chapter = story.chapters.find((c) => c.id === where.chapterId);
      if (chapter?.needsInput?.answers && chapter.needsInput.run.session)
        return chapter.needsInput.run.session;
      return story.outline.run?.session;
    }
    // Grading forks the chapter, not the quiz run: that session has seen every question's key.
    case 'followUp':
    case 'catchUp':
    case 'quiz':
    case 'grade':
      return story.chapters.find((c) => c.id === where.chapterId)?.run.session;
    case 'record':
      return undefined;
  }
}

export const QUIZ_RAW_LOCKED =
  'Raw output of a quiz is available once all its questions are closed.';

/**
 * Can the raw output of this run be read? A quiz run is locked while any of its questions is
 * open or still secret, or its focus still names an open question's secret; a grading run while
 * its question is open or secret (grader text can quote the rubric or the sample).
 */
export function rawAccess(story: Story, runId: string): 'ok' | 'quiz_open' {
  const found = findRun(story, runId);
  if (!found) return 'ok';
  const { where } = found;
  if (where.kind !== 'quiz' && where.kind !== 'grade') return 'ok';
  const chapter = story.chapters.find((c) => c.id === where.chapterId);
  const quiz = chapter?.quizzes.find((q) => q.id === where.quizId);
  if (!chapter || !quiz) return 'ok';
  const open = (q: (typeof quiz.questions)[number]) =>
    !isQuestionClosed(q) || conceptSecret(q, quiz, chapter);
  if (where.kind === 'quiz') {
    if (quiz.questions.some(open)) return 'quiz_open';
    if (quiz.focus && revealsSecret(quiz.focus, openSecrets(chapter))) return 'quiz_open';
    return 'ok';
  }
  const question = quiz.questions.find((q) => q.id === where.questionId);
  return question && open(question) ? 'quiz_open' : 'ok';
}

/** One detail level lower ("Explain more simply"). */
export function lowerDetail(detail: DetailLevel): DetailLevel {
  const index = DETAIL_LEVELS.indexOf(detail);
  return DETAIL_LEVELS[Math.max(0, index - 1)] as DetailLevel;
}

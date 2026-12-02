/**
 * Globally unique ids for story blocks. Block ids (b1…) repeat in every chapter and answer, but
 * GraphCanvas caches layouts by graph id and SandboxFrame builds its document once per mount, so
 * the scope (chapter + version, unit + attempt, or quiz + run attempt + question) is part of every
 * id and React key. Question ids (q1…) repeat across quizzes, so quiz scopes include the quiz id.
 */
export type BlockScope =
  | { kind: 'chapter'; chapterId: string; version: number }
  | { kind: 'unit'; unitId: string; attempt: number }
  | {
      kind: 'quiz';
      chapterId: string;
      quizId: string;
      quizAttempt: number;
      questionId: string;
      /** Feedback of one attempt. */
      attemptId?: string;
      part?: 'illustration';
    };

export function storyGraphId(scope: BlockScope, blockId: string): string {
  if (scope.kind === 'chapter') return `${scope.chapterId}:v${scope.version}:${blockId}`;
  if (scope.kind === 'unit') return `${scope.unitId}:a${scope.attempt}:${blockId}`;
  const base = `${scope.chapterId}:${scope.quizId}:a${scope.quizAttempt}:${scope.questionId}`;
  if (scope.part === 'illustration') return `${base}:illustration`;
  return scope.attemptId ? `${base}:${scope.attemptId}:${blockId}` : base;
}

/** DOM id of a chapter's catch-up section (the scroll target of "Jump to it"). */
export const catchUpAnchorId = (catchUpId: string): string => `catchup-${catchUpId}`;

/** DOM id of the `n`-th heading (0-based) of a chapter's prose block ("On this page" target). */
export const headingAnchorId = (blockId: string, n: number): string => `sec-${blockId}-h${n}`;
/** DOM id of a chapter's diagram, visualisation or playground ("On this page" target). */
export const blockAnchorId = (blockId: string): string => `sec-${blockId}`;
/** React key prefix of a sandboxed frame (the HTML hash and the mount count are appended). */
export const storyBlockKey = storyGraphId;

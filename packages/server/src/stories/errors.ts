/** Errors of the story run engine. */
import type { AgentRunResult } from '../agents/types';
import { HttpError } from '../errors';

/** A failure with a fixed, user-facing message (the story counterpart of GenerationError). */
export class StoryRunError extends Error {
  constructor(
    message: string,
    readonly partial?: Partial<AgentRunResult>,
  ) {
    super(message);
    this.name = 'StoryRunError';
  }
}

/** A commit whose touched units failed validation (a bug); the transaction was rolled back. */
export class StoryCommitError extends HttpError {
  constructor(readonly issue: string) {
    super(500, 'internal_error', `Internal error: invalid result (${issue})`);
    this.name = 'StoryCommitError';
  }
}

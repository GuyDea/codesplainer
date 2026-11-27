/** Runs of a story (outline, chapters, follow-ups, …): cancel, retry, activity, raw output. */
import type { FastifyInstance } from 'fastify';
import { storyRetryBodySchema, type RawOutputResponse } from '@codesplainer/shared';
import type { AppContext } from '../context';
import { requireProfile } from '../http/profile';
import { HttpError } from '../errors';
import { parseWith } from '../http/validate';
import { QUIZ_RAW_LOCKED, rawAccess } from '../stories/policy';

type RunParams = { Params: { id: string; runId: string } };

export function registerStoryRunRoutes(app: FastifyInstance, ctx: AppContext): void {
  app.post<RunParams>('/api/stories/:id/runs/:runId/cancel', async (request) => {
    const story = ctx.stories.get(requireProfile(request, ctx), request.params.id);
    return ctx.storyRunner.cancel(story, request.params.runId);
  });
  app.post<RunParams>('/api/stories/:id/runs/:runId/retry', async (request) => {
    const story = ctx.stories.get(requireProfile(request, ctx), request.params.id);
    const body = parseWith(storyRetryBodySchema, request.body);
    return ctx.storyRunner.retry(story, request.params.runId, body);
  });
  app.get<RunParams>('/api/stories/:id/runs/:runId/activity', async (request) => {
    const story = ctx.stories.get(requireProfile(request, ctx), request.params.id);
    return { activity: ctx.storyRunner.activity(story, request.params.runId) };
  });
  app.get<RunParams>(
    '/api/stories/:id/runs/:runId/raw',
    async (request): Promise<RawOutputResponse> => {
      const space = requireProfile(request, ctx);
      const story = ctx.stories.get(space, request.params.id);
      const { run } = ctx.storyRunner.runOf(story, request.params.runId);
      // Quiz and grading raw text holds the intended answers / the grader's view of the rubric.
      if (rawAccess(story, run.id) !== 'ok') throw new HttpError(409, 'conflict', QUIZ_RAW_LOCKED);
      return { text: await space.runs.read(run.id) };
    },
  );
}

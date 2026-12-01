/**
 * Stories of the header's profile: list, create, read, rename/move, delete, export, chapters,
 * warm-up questions (story and chapter rounds), assumption corrections and catch-ups.
 */
import type { FastifyInstance } from 'fastify';
import {
  calibrationBodySchema,
  correctAssumptionBodySchema,
  createStoryBodySchema,
  listStoriesQuerySchema,
  regenerateBodySchema,
  storyAskBodySchema,
  storyLanguageBodySchema,
  storyRunOptionsSchema,
  updateChapterBodySchema,
  updateStoryBodySchema,
  type StoriesResponse,
} from '@codesplainer/shared';
import type { AppContext } from '../context';
import { requireProfile } from '../http/profile';
import { parseWith } from '../http/validate';
import { sendDownload } from './download';

type IdParams = { Params: { id: string } };
type ChapterParams = { Params: { id: string; cid: string } };
type FollowUpParams = { Params: { id: string; fid: string } };
type CatchUpParams = { Params: { id: string; cuid: string } };
type AssumptionParams = { Params: { id: string; aid: string } };

export function registerStoryRoutes(app: FastifyInstance, ctx: AppContext): void {
  app.get('/api/stories', async (request): Promise<StoriesResponse> => {
    const space = requireProfile(request, ctx);
    const query = parseWith(listStoriesQuerySchema, request.query, 'query');
    return { stories: ctx.stories.list(space, query) };
  });
  app.post('/api/stories', async (request, reply) => {
    const space = requireProfile(request, ctx);
    const body = parseWith(createStoryBodySchema, request.body);
    return reply.status(201).send(await ctx.stories.create(space, body));
  });
  app.get<IdParams>('/api/stories/:id', async (request) =>
    ctx.stories.view(requireProfile(request, ctx), request.params.id),
  );
  app.patch<IdParams>('/api/stories/:id', async (request) => {
    const space = requireProfile(request, ctx);
    const body = parseWith(updateStoryBodySchema, request.body);
    return ctx.stories.update(space, request.params.id, body);
  });
  app.delete<IdParams>('/api/stories/:id', async (request) => {
    await ctx.stories.remove(requireProfile(request, ctx), request.params.id);
    return { ok: true as const };
  });
  app.get<IdParams>('/api/stories/:id/export', async (request, reply) =>
    sendDownload(reply, ctx.stories.export(requireProfile(request, ctx), request.params.id)),
  );
  app.post<ChapterParams>('/api/stories/:id/chapters/:cid/generate', async (request) => {
    const space = requireProfile(request, ctx);
    const body = parseWith(storyRunOptionsSchema, request.body);
    return ctx.stories.generate(space, request.params.id, request.params.cid, body);
  });
  app.post<ChapterParams>('/api/stories/:id/chapters/:cid/regenerate', async (request) => {
    const space = requireProfile(request, ctx);
    const body = parseWith(regenerateBodySchema, request.body);
    return ctx.stories.regenerate(space, request.params.id, request.params.cid, body);
  });
  app.patch<ChapterParams>('/api/stories/:id/chapters/:cid', async (request) => {
    const space = requireProfile(request, ctx);
    const body = parseWith(updateChapterBodySchema, request.body);
    return ctx.stories.setUnderstood(space, request.params.id, request.params.cid, body.understood);
  });
  app.post<ChapterParams>('/api/stories/:id/chapters/:cid/ask', async (request) => {
    const space = requireProfile(request, ctx);
    const body = parseWith(storyAskBodySchema, request.body);
    return ctx.stories.ask(space, request.params.id, request.params.cid, body);
  });
  app.delete<FollowUpParams>('/api/stories/:id/followups/:fid', async (request) =>
    ctx.stories.deleteFollowUp(requireProfile(request, ctx), request.params.id, request.params.fid),
  );
  app.delete<CatchUpParams>('/api/stories/:id/catchups/:cuid', async (request) =>
    ctx.stories.deleteCatchUp(requireProfile(request, ctx), request.params.id, request.params.cuid),
  );

  // Warm-up questions.
  app.post<IdParams>('/api/stories/:id/calibration', async (request) => {
    const space = requireProfile(request, ctx);
    const body = parseWith(calibrationBodySchema, request.body);
    return ctx.stories.submitCalibration(space, request.params.id, body);
  });
  app.post<IdParams>('/api/stories/:id/calibration/skip', async (request) =>
    ctx.stories.skipCalibration(requireProfile(request, ctx), request.params.id),
  );
  app.post<ChapterParams>('/api/stories/:id/chapters/:cid/calibration', async (request) => {
    const space = requireProfile(request, ctx);
    const body = parseWith(calibrationBodySchema, request.body);
    return ctx.stories.submitChapterCalibration(space, request.params.id, request.params.cid, body);
  });
  app.post<ChapterParams>('/api/stories/:id/chapters/:cid/calibration/skip', async (request) =>
    ctx.stories.skipChapterCalibration(
      requireProfile(request, ctx),
      request.params.id,
      request.params.cid,
    ),
  );

  // Answer language (the language question, the header control).
  app.post<IdParams>('/api/stories/:id/language', async (request) => {
    const space = requireProfile(request, ctx);
    const body = parseWith(storyLanguageBodySchema, request.body);
    return ctx.stories.setLanguage(space, request.params.id, body);
  });
  // Assumed knowledge.
  app.post<AssumptionParams>('/api/stories/:id/assumptions/:aid/correct', async (request) => {
    const space = requireProfile(request, ctx);
    const body = parseWith(correctAssumptionBodySchema, request.body ?? {});
    return ctx.stories.correctAssumption(space, request.params.id, request.params.aid, body.level);
  });
  app.post<AssumptionParams>('/api/stories/:id/assumptions/:aid/confirm', async (request) =>
    ctx.stories.confirmAssumption(
      requireProfile(request, ctx),
      request.params.id,
      request.params.aid,
    ),
  );
}

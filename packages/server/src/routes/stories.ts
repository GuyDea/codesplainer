/** Stories of the header's profile: list, create, read, rename/move, delete, export, chapters. */
import type { FastifyInstance } from 'fastify';
import {
  createStoryBodySchema,
  listStoriesQuerySchema,
  regenerateBodySchema,
  storyAskBodySchema,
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
}

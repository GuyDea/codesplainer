/** The knowledge profile of the header's profile (view, manual edits, reset). */
import type { FastifyInstance } from 'fastify';
import {
  knowledgeEntryBodySchema,
  knowledgePatchBodySchema,
  type KnowledgeEntry,
  type KnowledgeView,
} from '@codesplainer/shared';
import type { AppContext } from '../context';
import { requireProfile } from '../http/profile';
import { parseWith } from '../http/validate';

type EntryParams = { Params: { eid: string } };

export function registerKnowledgeRoutes(app: FastifyInstance, ctx: AppContext): void {
  app.get('/api/knowledge', async (request): Promise<KnowledgeView> =>
    ctx.knowledge.view(requireProfile(request, ctx)),
  );
  app.post('/api/knowledge/entries', async (request): Promise<KnowledgeEntry> => {
    const space = requireProfile(request, ctx);
    const body = parseWith(knowledgeEntryBodySchema, request.body);
    return ctx.knowledge.manualAdd(space, body.label, body.level);
  });
  app.patch<EntryParams>(
    '/api/knowledge/entries/:eid',
    async (request): Promise<KnowledgeEntry> => {
      const space = requireProfile(request, ctx);
      const body = parseWith(knowledgePatchBodySchema, request.body);
      return ctx.knowledge.update(space, request.params.eid, body);
    },
  );
  app.delete<EntryParams>('/api/knowledge/entries/:eid', async (request) => {
    ctx.knowledge.remove(requireProfile(request, ctx), request.params.eid);
    return { ok: true as const };
  });
  app.post('/api/knowledge/reset', async (request) => {
    ctx.knowledge.reset(requireProfile(request, ctx));
    return { ok: true as const };
  });
}

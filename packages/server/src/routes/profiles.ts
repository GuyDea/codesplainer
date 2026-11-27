/** Local user profiles (no password; see profiles/service.ts). */
import type { FastifyInstance } from 'fastify';
import { profileBodySchema, type ProfilesResponse, type UserProfile } from '@codesplainer/shared';
import type { AppContext } from '../context';
import { parseWith } from '../http/validate';

type PidParams = { Params: { pid: string } };

export function registerProfileRoutes(app: FastifyInstance, ctx: AppContext): void {
  app.get('/api/profiles', async (): Promise<ProfilesResponse> => ctx.profiles.list());
  app.post('/api/profiles', async (request, reply) => {
    const body = parseWith(profileBodySchema, request.body);
    const profile: UserProfile = await ctx.profiles.create(body.name);
    return reply.status(201).send(profile);
  });
  app.patch<PidParams>('/api/profiles/:pid', async (request) => {
    const body = parseWith(profileBodySchema, request.body);
    return ctx.profiles.rename(request.params.pid, body.name);
  });
  app.delete<PidParams>('/api/profiles/:pid', async (request) => {
    await ctx.profiles.remove(request.params.pid);
    return { ok: true as const };
  });
  app.post<PidParams>('/api/profiles/:pid/activate', async (request) => {
    await ctx.profiles.activate(request.params.pid);
    return { ok: true as const };
  });
}

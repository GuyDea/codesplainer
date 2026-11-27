/** Local profiles: registry, header scoping, isolation, SSE filtering, delete cascade. */
import { get } from 'node:http';
import type { AddressInfo } from 'node:net';
import { access, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  PROFILE_HEADER,
  type ProfilesResponse,
  type ServerEvent,
  type StoriesResponse,
  type UserProfile,
  type Workspace,
} from '@codesplainer/shared';
import { AgentError } from '../src/agents/types';
import type { ProfileService } from '../src/profiles/service';
import {
  call,
  createStory,
  createWorkspace,
  expectStatus,
  fakeProvider,
  getStory,
  makeProject,
  removeDir,
  startServer,
  storyCall,
  waitFor,
  waitForStory,
  type Method,
  type TestServer,
} from './support';

const claude = fakeProvider('claude', { fork: false });
let server: TestServer;
let project: string;
let ws: Workspace;

beforeAll(async () => {
  project = await makeProject();
  server = await startServer({ fakes: { claude } });
  ws = await createWorkspace(server, [project]);
});

afterAll(async () => {
  await server.close();
  await removeDir(server.dataDir);
  await removeDir(project);
});

const profiles = async () =>
  expectStatus(await call<ProfilesResponse>(server, 'GET', '/api/profiles'), 200);
const createProfile = async (name: string) =>
  expectStatus(await call<UserProfile>(server, 'POST', '/api/profiles', { name }), 201);

describe('profile registry', () => {
  it('has a Default profile on first start', async () => {
    const res = await profiles();
    expect(res.profiles.map((p) => p.name)).toEqual(['Default']);
    expect(res.lastUsedId).toBe('default');
  });

  it('creates, renames, activates and deletes profiles', async () => {
    const p = await createProfile('  Alice  ');
    expect(p.name).toBe('Alice');
    expect((await call(server, 'POST', '/api/profiles', { name: '' })).status).toBe(400);
    const renamed = expectStatus(
      await call<UserProfile>(server, 'PATCH', `/api/profiles/${p.id}`, { name: 'Alicia' }),
      200,
    );
    expect(renamed.name).toBe('Alicia');
    expect((await call(server, 'PATCH', '/api/profiles/nope', { name: 'x' })).status).toBe(404);
    expectStatus(await call(server, 'POST', `/api/profiles/${p.id}/activate`), 200);
    expect((await profiles()).lastUsedId).toBe(p.id);
    expectStatus(await call(server, 'DELETE', `/api/profiles/${p.id}`), 200);
    expect((await profiles()).lastUsedId).toBe('default');
    expect((await call(server, 'DELETE', `/api/profiles/${p.id}`)).status).toBe(404);
  });

  it('refuses to delete the last profile and caps the count at 20', async () => {
    const res = await call<{ error: { code: string } }>(server, 'DELETE', '/api/profiles/default');
    expect(res.status).toBe(409);
    const made: UserProfile[] = [];
    for (let i = (await profiles()).profiles.length; i < 20; i++)
      made.push(await createProfile(`P${i}`));
    expect((await call(server, 'POST', '/api/profiles', { name: 'One too many' })).status).toBe(
      409,
    );
    for (const p of made) expectStatus(await call(server, 'DELETE', `/api/profiles/${p.id}`), 200);
  });

  it('requires x-codesplainer on mutations', async () => {
    const res = await call(
      server,
      'POST',
      '/api/profiles',
      { name: 'X' },
      { 'x-codesplainer': '0' },
    );
    expect(res.status).toBe(403);
  });
});

describe('profile header scoping', () => {
  it('400 for a missing, invalid or unknown header', async () => {
    const missing = await call<{ error: { code: string; message: string } }>(
      server,
      'GET',
      '/api/stories',
    );
    expect(missing.status).toBe(400);
    expect(missing.json.error).toMatchObject({
      code: 'invalid_request',
      message: 'Missing profile.',
    });
    const invalid = await call(server, 'GET', '/api/stories', undefined, {
      [PROFILE_HEADER]: 'a b',
    });
    expect(invalid.status).toBe(400);
    const unknown = await call<{ error: { code: string } }>(
      server,
      'GET',
      '/api/stories',
      undefined,
      {
        [PROFILE_HEADER]: 'ghost',
      },
    );
    expect(unknown.status).toBe(400);
    expect(unknown.json.error.code).toBe('unknown_profile');
  });

  it("other profiles' stories are 404 and not listed", async () => {
    const bob = await createProfile('Bob');
    const s = await createStory(server, { workspaceId: ws.id, question: 'Q?', provider: 'claude' });
    expect((await storyCall(server, 'GET', `/api/stories/${s.id}`, undefined, bob.id)).status).toBe(
      404,
    );
    expect(
      (await storyCall(server, 'DELETE', `/api/stories/${s.id}`, undefined, bob.id)).status,
    ).toBe(404);
    const list = expectStatus(
      await storyCall<StoriesResponse>(server, 'GET', '/api/stories', undefined, bob.id),
      200,
    );
    expect(list.stories).toEqual([]);
    const mine = expectStatus(await storyCall<StoriesResponse>(server, 'GET', '/api/stories'), 200);
    expect(mine.stories.map((x) => x.id)).toContain(s.id);
    expectStatus(await call(server, 'DELETE', `/api/profiles/${bob.id}`), 200);
  });

  it("every run, chapter, follow-up and export route is 404 for another profile's story", async () => {
    const bob = await createProfile('Bob');
    const created = await createStory(server, {
      workspaceId: ws.id,
      question: 'Q?',
      provider: 'claude',
    });
    const ready = await waitForStory(
      server,
      created.id,
      (v) => v.chapters[0]?.run.status === 'done',
    );
    const ch = ready.chapters[0]!;
    expectStatus(
      await storyCall(server, 'POST', `/api/stories/${ready.id}/chapters/${ch.id}/ask`, {
        question: 'Where is it stored?',
      }),
      200,
    );
    const s = await waitForStory(
      server,
      ready.id,
      (v) => v.chapters[0]!.followUps[0]?.run.status === 'done',
    );
    const fu = s.chapters[0]!.followUps[0]!;
    const base = `/api/stories/${s.id}`;
    const runIds = [s.outline.run!.id, ch.run.id, fu.run.id];
    const routes: [Method, string, unknown?][] = [
      ['GET', `${base}/export`],
      ['PATCH', base, { title: 'Stolen' }],
      ...runIds.flatMap((id): [Method, string, unknown?][] => [
        ['GET', `${base}/runs/${id}/raw`],
        ['GET', `${base}/runs/${id}/activity`],
        ['POST', `${base}/runs/${id}/cancel`, {}],
        ['POST', `${base}/runs/${id}/retry`, {}],
      ]),
      ['POST', `${base}/chapters/${ch.id}/generate`, {}],
      ['POST', `${base}/chapters/${ch.id}/regenerate`, { variant: 'simpler' }],
      ['POST', `${base}/chapters/${ch.id}/ask`, { question: 'Hi?' }],
      ['PATCH', `${base}/chapters/${ch.id}`, { understood: true }],
      ['DELETE', `${base}/followups/${fu.id}`],
    ];
    for (const [method, path, body] of routes) {
      const res = await storyCall<{ error: { code: string } }>(server, method, path, body, bob.id);
      expect({ method, path, status: res.status }).toEqual({ method, path, status: 404 });
    }
    // Nothing changed for the owner.
    const after = await getStory(server, s.id);
    expect(after.title).toBe(s.title);
    expect(after.chapters[0]!.understoodAt).toBeUndefined();
    expect(after.chapters[0]!.version).toBe(ch.version);
    expect(after.chapters[0]!.followUps.map((f) => f.id)).toEqual([fu.id]);
    expectStatus(await call(server, 'DELETE', `/api/profiles/${bob.id}`), 200);
  });
});

/** Open /api/events with a query and collect the parsed events. */
async function stream(port: number, query: string) {
  const events: ServerEvent[] = [];
  const req = get({ host: '127.0.0.1', port, path: `/api/events${query}` }, (res) => {
    let buffer = '';
    res.setEncoding('utf8');
    res.on('data', (chunk: string) => {
      buffer += chunk;
      for (let i = buffer.indexOf('\n\n'); i >= 0; i = buffer.indexOf('\n\n')) {
        const block = buffer.slice(0, i);
        buffer = buffer.slice(i + 2);
        const data = block.split('\n').find((l) => l.startsWith('data: '));
        if (data) events.push(JSON.parse(data.slice(6)) as ServerEvent);
      }
    });
  });
  await waitFor(() => events.length > 0);
  return { events, close: () => req.destroy() };
}

describe('SSE filtering', () => {
  it('delivers story events only to streams of the same profile', async () => {
    const live = await startServer({ fakes: { claude } });
    await live.app.listen({ port: 0, host: '127.0.0.1' });
    const port = (live.app.server.address() as AddressInfo).port;
    try {
      const lws = await createWorkspace(live, [project]);
      const carol = expectStatus(
        await call<UserProfile>(live, 'POST', '/api/profiles', { name: 'Carol' }),
        201,
      );
      const a = await stream(port, '?profile=default');
      const b = await stream(port, `?profile=${carol.id}`);
      const none = await stream(port, '');
      const bogus = await stream(port, '?profile=../etc');
      const s = await createStory(live, {
        workspaceId: lws.id,
        question: 'Q?',
        provider: 'claude',
      });
      await waitFor(() => a.events.some((e) => e.type === 'story.changed' && e.storyId === s.id));
      await waitForStory(live, s.id, (v) => v.outline.run?.status === 'done');
      await new Promise((r) => setTimeout(r, 50));
      const storyEvents = (list: ServerEvent[]) => list.filter((e) => e.type.startsWith('story.'));
      expect(storyEvents(a.events).length).toBeGreaterThan(0);
      expect(storyEvents(b.events)).toEqual([]);
      expect(storyEvents(none.events)).toEqual([]);
      expect(storyEvents(bogus.events)).toEqual([]);
      // Events without a profile reach every stream.
      expect(b.events.some((e) => e.type === 'workspace.updated' || e.type === 'hello')).toBe(true);
      for (const x of [a, b, none, bogus]) x.close();
    } finally {
      await live.close();
      await removeDir(live.dataDir);
    }
  });
});

describe('profile deletion', () => {
  it('stops running stories, deletes every file and makes the id unknown', async () => {
    const dave = await createProfile('Dave');
    claude.behaveStory(
      (req) =>
        new Promise((_resolve, reject) => {
          // Reject only after the abort, with a partial raw text (would recreate runs/).
          req.signal.addEventListener(
            'abort',
            () =>
              setTimeout(
                () => reject(new AgentError('cancelled', 'Cancelled.', { rawText: 'late raw' })),
                5,
              ),
            { once: true },
          );
        }),
    );
    const s = await createStory(
      server,
      { workspaceId: ws.id, question: 'Q?', provider: 'claude' },
      dave.id,
    );
    await waitForStory(server, s.id, (v) => v.outline.run?.status === 'running', dave.id);
    const dir = join(server.dataDir, 'profiles', dave.id);
    await access(dir);
    expectStatus(await call(server, 'DELETE', `/api/profiles/${dave.id}`), 200);
    await server.ctx.queue.drain(2000);
    await new Promise((r) => setTimeout(r, 20));
    await expect(access(dir)).rejects.toThrow();
    const res = await storyCall<{ error: { code: string } }>(
      server,
      'GET',
      `/api/stories/${s.id}`,
      undefined,
      dave.id,
    );
    expect(res.status).toBe(400);
    expect(res.json.error.code).toBe('unknown_profile');
    expect(await readdir(join(server.dataDir, 'profiles'))).not.toContain(dave.id);
    claude.reset();
  });

  it('a failing rm reopens the profile (500, still listed, stories readable)', async () => {
    const eve = await createProfile('Eve');
    const s = await createStory(
      server,
      { workspaceId: ws.id, question: 'Q?', provider: 'claude' },
      eve.id,
    );
    await waitForStory(server, s.id, (v) => v.outline.run?.status === 'done', eve.id);
    const service = server.ctx.profiles as unknown as {
      deps: ConstructorParameters<typeof ProfileService>[0];
    };
    service.deps.removeDir = async () => {
      throw new Error('EBUSY');
    };
    try {
      expect((await call(server, 'DELETE', `/api/profiles/${eve.id}`)).status).toBe(500);
      expect((await profiles()).profiles.map((p) => p.id)).toContain(eve.id);
      expect((await getStory(server, s.id, eve.id)).id).toBe(s.id);
    } finally {
      delete service.deps.removeDir;
    }
    expectStatus(await call(server, 'DELETE', `/api/profiles/${eve.id}`), 200);
  });
});

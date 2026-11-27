/** Story mode end to end with the offline Demo provider. */
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  blockSchema,
  storySchema,
  type Block,
  type StoryChangeSet,
  type StoriesResponse,
  type StoryView,
  type Workspace,
} from '@codesplainer/shared';
import {
  call,
  createConversation,
  createStory,
  createWorkspace,
  expectStatus,
  getStory,
  makeProject,
  recordEvents,
  removeDir,
  startServer,
  storyCall,
  waitForStory,
  type TestServer,
} from './support';

let server: TestServer;
let project: string;
let ws: Workspace;

beforeAll(async () => {
  project = await makeProject();
  server = await startServer();
  ws = await createWorkspace(server, [project]);
  await call(server, 'PUT', '/api/settings', { defaultProvider: 'mock' });
});

afterAll(async () => {
  await server.close();
  await removeDir(server.dataDir);
  await removeDir(project);
});

const url = (s: { id: string }, rest = '') => `/api/stories/${s.id}${rest}`;
const newStory = (question = 'How does saving data work?') =>
  createStory(server, { workspaceId: ws.id, question });
const twoReady = async () =>
  waitForStory(server, (await newStory()).id, (v) => v.chapters[1]?.run.status === 'done');
const blocksOf = (s: StoryView, i: number): Block[] => s.chapters[i]?.content?.blocks ?? [];

describe('creating stories', () => {
  it('201 with a queued outline and a story.summary event', async () => {
    const log = recordEvents(server);
    const res = await storyCall<StoryView>(server, 'POST', '/api/stories', {
      workspaceId: ws.id,
      question: 'How does it work?',
      calibrate: false,
    });
    log.stop();
    const s = expectStatus(res, 201);
    expect(s.outline.run?.status).toMatch(/queued|running|done/);
    expect(s.phase).toBe('outlining');
    expect(s.provider).toBe('mock');
    expect(log.of('story.summary').some((e) => e.summary.id === s.id)).toBe(true);
  });

  it('400 / 400 / 404 / 403 for bad requests, and nothing is stored', async () => {
    const before = expectStatus(
      await storyCall<StoriesResponse>(server, 'GET', '/api/stories'),
      200,
    ).stories.length;
    expect(
      (await storyCall(server, 'POST', '/api/stories', { workspaceId: ws.id, question: '' }))
        .status,
    ).toBe(400);
    expect(
      (
        await storyCall(server, 'POST', '/api/stories', {
          workspaceId: ws.id,
          question: 'x'.repeat(4001),
        })
      ).status,
    ).toBe(400);
    expect(
      (await storyCall(server, 'POST', '/api/stories', { workspaceId: 'nope', question: 'Q' }))
        .status,
    ).toBe(404);
    const noHeader = await call(
      server,
      'POST',
      '/api/stories',
      { workspaceId: ws.id, question: 'Q' },
      { 'x-codesplainer': '', 'x-codesplainer-profile': 'default' },
    );
    expect(noHeader.status).toBe(403);
    const general = await storyCall(server, 'POST', '/api/stories', {
      kind: 'general',
      workspaceId: ws.id,
      question: 'How does a jet engine work?',
    });
    expect(general.status).toBe(400);
    const code = await storyCall(server, 'POST', '/api/stories', {
      kind: 'code',
      question: 'How does saving work?',
    });
    expect(code.status).toBe(400);
    const after = expectStatus(await storyCall<StoriesResponse>(server, 'GET', '/api/stories'), 200)
      .stories.length;
    expect(after).toBe(before);
  });
});

describe('outline and chapters', () => {
  it('outline: 4-6 chapters with title, goal and why; the story takes the outline title', async () => {
    const s = await waitForStory(
      server,
      (await newStory()).id,
      (v) => v.outline.run?.status === 'done',
    );
    expect(s.chapters.length).toBeGreaterThanOrEqual(4);
    expect(s.chapters.length).toBeLessThanOrEqual(6);
    for (const c of s.chapters) {
      expect(c.title).not.toBe('');
      expect(c.goal).not.toBe('');
      expect(c.why).not.toBe('');
    }
    expect(s.title).toBe(s.outline.title);
  });

  it('a title renamed by the user is kept', async () => {
    process.env.CODESPLAINER_MOCK_DELAY_MS = '40';
    try {
      const s = await newStory();
      expectStatus(await storyCall(server, 'PATCH', url(s), { title: 'My own title' }), 200);
      const done = await waitForStory(server, s.id, (v) => v.outline.run?.status === 'done');
      expect(done.title).toBe('My own title');
      expect(done.titleEdited).toBe(true);
    } finally {
      process.env.CODESPLAINER_MOCK_DELAY_MS = '0';
    }
  });

  it('chapter 1 runs automatically, chapter 2 is prefetched, nothing else starts', async () => {
    const s = await twoReady();
    await new Promise((r) => setTimeout(r, 50));
    const now = await getStory(server, s.id);
    expect(now.chapters.slice(2).every((c) => c.run.status === 'idle')).toBe(true);
    expect(now.chapters[1]!.run.priority).toBe('prefetch');
  });

  it('generate is idempotent while pending or done', async () => {
    process.env.CODESPLAINER_MOCK_DELAY_MS = '30';
    try {
      const s = await twoReady();
      const ch5 = s.chapters[4]!;
      const first = expectStatus(
        await storyCall<StoryChangeSet>(server, 'POST', url(s, `/chapters/${ch5.id}/generate`), {}),
        200,
      );
      const second = expectStatus(
        await storyCall<StoryChangeSet>(server, 'POST', url(s, `/chapters/${ch5.id}/generate`), {}),
        200,
      );
      const head = (set: StoryChangeSet) => {
        const h = set.changes[0];
        return h?.kind === 'head' ? h.head : undefined;
      };
      expect(head(first)!.chapters[4]!.run.attempt).toBe(1);
      expect(head(second)!.chapters[4]!.run.attempt).toBe(1);
      expect(second.revision).toBeGreaterThanOrEqual(first.revision);
      const done = await waitForStory(server, s.id, (v) => v.chapters[4]!.run.status === 'done');
      const third = expectStatus(
        await storyCall<StoryChangeSet>(server, 'POST', url(s, `/chapters/${ch5.id}/generate`), {}),
        200,
      );
      expect(third.revision).toBe(done.revision);
    } finally {
      process.env.CODESPLAINER_MOCK_DELAY_MS = '0';
    }
  });

  it('chapters 1-2 contain all six block types; the playground is small and offline', async () => {
    const s = await twoReady();
    const blocks = [...blocksOf(s, 0), ...blocksOf(s, 1)];
    expect(new Set(blocks.map((b) => b.type))).toEqual(
      new Set(['prose', 'diagram', 'code', 'snippet', 'html', 'playground']),
    );
    for (const b of blocks) expect(blockSchema.safeParse(b).success).toBe(true);
    const play = blocks.find((b) => b.type === 'playground');
    expect(play?.type).toBe('playground');
    if (play?.type !== 'playground') return;
    expect(new TextEncoder().encode(play.html).length).toBeLessThanOrEqual(4096);
    expect(play.html).not.toMatch(/eval|Function\(|https?:/);
    expect(play.instructions).toBeTruthy();
    const html = blocks.find((b) => b.type === 'html');
    if (html?.type === 'html')
      expect(new TextEncoder().encode(html.html).length).toBeLessThan(6144);
    const code = blocks.find((b) => b.type === 'code');
    if (code?.type === 'code') {
      expect(code.ref.folder).toBe(ws.folders[0]!.alias);
      expect(code.ref.startLine).toBe(1);
      expect(code.ref.endLine).toBeLessThanOrEqual(20);
    }
    expect(s.chapters[1]!.content?.suggestQuiz).toBe(true);
    expect(s.chapters.every((c) => c.explains.length > 0)).toBe(true);
  });
});

describe('progress', () => {
  it('understood moves to the next gap; undo; completion', async () => {
    const s = await twoReady();
    const ids = s.chapters.map((c) => c.id);
    let set = expectStatus(
      await storyCall<StoryChangeSet>(server, 'PATCH', url(s, `/chapters/${ids[0]}`), {
        understood: true,
      }),
      200,
    );
    const head = () => (set.changes[0]?.kind === 'head' ? set.changes[0].head : undefined);
    expect(head()!.currentChapterId).toBe(ids[1]);
    expectStatus(
      await storyCall(server, 'PATCH', url(s, `/chapters/${ids[0]}`), { understood: false }),
      200,
    );
    expect((await getStory(server, s.id)).chapters[0]!.understoodAt).toBeUndefined();
    for (const id of ids) {
      await waitForStory(
        server,
        s.id,
        (v) =>
          v.chapters.find((c) => c.id === id)!.run.status === 'done' ||
          v.chapters.find((c) => c.id === id)!.run.status === 'idle',
      );
      const st = await getStory(server, s.id);
      const ch = st.chapters.find((c) => c.id === id)!;
      if (ch.run.status === 'idle')
        expectStatus(await storyCall(server, 'POST', url(s, `/chapters/${id}/generate`), {}), 200);
      const ready = await waitForStory(
        server,
        s.id,
        (v) => v.chapters.find((c) => c.id === id)!.run.status === 'done',
      );
      if (!ready.chapters.find((c) => c.id === id)!.content) {
        // Mid-story questions (the mock's chapter 3): skip them, the chapter is written anyway.
        expectStatus(
          await storyCall(server, 'POST', url(s, `/chapters/${id}/calibration/skip`)),
          200,
        );
        await waitForStory(server, s.id, (v) => !!v.chapters.find((c) => c.id === id)!.content);
      }
      set = expectStatus(
        await storyCall<StoryChangeSet>(server, 'PATCH', url(s, `/chapters/${id}`), {
          understood: true,
        }),
        200,
      );
    }
    const done = await getStory(server, s.id);
    expect(done.completedAt).toBeDefined();
    const list = expectStatus(await storyCall<StoriesResponse>(server, 'GET', '/api/stories'), 200);
    expect(list.stories.find((x) => x.id === s.id)).toMatchObject({
      status: 'complete',
      understoodCount: ids.length,
      chapterCount: ids.length,
    });
  });
});

describe('follow-ups and regeneration', () => {
  it('a follow-up answer quotes the question; explain more simply lowers the detail and keeps follow-ups', async () => {
    const s = await twoReady();
    const ch = s.chapters[0]!;
    expectStatus(
      await storyCall(server, 'POST', url(s, `/chapters/${ch.id}/ask`), {
        question: 'Which part stores the data on disk?',
      }),
      200,
    );
    const answered = await waitForStory(
      server,
      s.id,
      (v) => v.chapters[0]!.followUps[0]?.run.status === 'done',
    );
    const fu = answered.chapters[0]!.followUps[0]!;
    expect(fu.answer!.blocks[0]).toMatchObject({ type: 'prose' });
    expect(JSON.stringify(fu.answer)).toContain('Which part stores the data on disk?');
    expectStatus(
      await storyCall(server, 'PATCH', url(s, `/chapters/${ch.id}`), { understood: true }),
      200,
    );
    expectStatus(
      await storyCall(server, 'POST', url(s, `/chapters/${ch.id}/regenerate`), {
        variant: 'simpler',
      }),
      200,
    );
    const regen = await waitForStory(
      server,
      s.id,
      (v) => v.chapters[0]!.version === 2 && v.chapters[0]!.run.status === 'done',
    );
    const c = regen.chapters[0]!;
    expect(c.run.detail).toBe('simple');
    expect(c.variant).toBe('simpler');
    expect(c.understoodAt).toBeUndefined();
    expect(c.followUps).toHaveLength(1);
    expect(c.followUps[0]!.chapterVersion).toBeLessThan(c.version);
    expect(JSON.stringify(c.content)).toContain('In simple terms');
  });
});

describe('persistence', () => {
  it('a second app on the same data dir keeps progress and marks running runs interrupted', async () => {
    const s = await twoReady();
    expectStatus(
      await storyCall(server, 'PATCH', url(s, `/chapters/${s.chapters[0]!.id}`), {
        understood: true,
      }),
      200,
    );
    const conv = await createConversation(server, ws.id, 'Keep me');
    // Simulate a crash with a running run: write the state, then start another app.
    const space = server.ctx.stores.profiles.space('default')!;
    const stored = space.stories.get(s.id)!;
    stored.chapters[3]!.run.status = 'running';
    stored.chapters[3]!.run.attempt = 1;
    await space.stories.saveNow(s.id);
    await server.ctx.stores.conversations.flush();
    const convFile = join(server.dataDir, 'conversations', `${conv.id}.json`);
    const convBytes = await readFile(convFile);
    const second = await startServer({ dataDir: server.dataDir });
    try {
      const again = await getStory(second, s.id);
      expect(again.chapters[0]!.understoodAt).toBeDefined();
      expect(again.currentChapterId).toBe(s.chapters[1]!.id);
      expect(again.chapters[3]!.run).toMatchObject({
        status: 'error',
        error: 'Interrupted (server restarted)',
      });
      expect(
        storySchema.safeParse(second.ctx.stores.profiles.space('default')!.stories.get(s.id))
          .success,
      ).toBe(true);
    } finally {
      await second.close();
    }
    expect(await readFile(convFile)).toEqual(convBytes);
    stored.chapters[3]!.run.status = 'error';
  });
});

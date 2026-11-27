/** StoryTx: one commit per intent, lock release before jobs start, rollback, silent commits. */
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import type { ServerEvent, StoryChangeSet, Workspace } from '@codesplainer/shared';
import { memoryLogger } from '../src/log';
import { StoryCommitError } from '../src/stories/errors';
import {
  call,
  createStory,
  createWorkspace,
  expectStatus,
  fakeProvider,
  hang,
  makeProject,
  removeDir,
  startServer,
  storyCall,
  waitForStory,
  type TestServer,
} from './support';

const claude = fakeProvider('claude', { fork: false });
const log = memoryLogger();
let server: TestServer;
let project: string;
let ws: Workspace;

beforeAll(async () => {
  project = await makeProject();
  server = await startServer({ fakes: { claude }, overrides: { log } });
  ws = await createWorkspace(server, [project]);
});

afterEach(async () => {
  claude.reset();
  server.ctx.queue.cancelAll('cancelled');
  await server.ctx.queue.drain(2000);
});

afterAll(async () => {
  await server.close();
  await removeDir(server.dataDir);
  await removeDir(project);
});

const space = () => server.ctx.stores.profiles.space('default')!;
const newStory = () =>
  createStory(server, { workspaceId: ws.id, question: 'How?', provider: 'claude' });

/** A story with chapters 1 and 2 done (2 prefetched) and chapter 3 idle. */
async function readyStory() {
  const s = await newStory();
  return waitForStory(server, s.id, (v) => v.chapters[1]?.run.status === 'done');
}

describe('one commit per intent', () => {
  it('mark understood → one event, revision + 1, response = change set, jobs start after the event', async () => {
    const s = await readyStory();
    claude.behaveStory(hang);
    const order: string[] = [];
    const off = server.ctx.bus.on((e: ServerEvent) => {
      if (e.type === 'story.changed' && e.storyId === s.id) order.push(`event:${e.revision}`);
    });
    const queue = server.ctx.queue;
    const original = queue.enqueue.bind(queue);
    queue.enqueue = (key, run, priority) => {
      order.push(`job:${priority}`);
      original(key, run, priority);
    };
    try {
      const before = s.revision;
      const res = expectStatus(
        await storyCall<StoryChangeSet>(
          server,
          'PATCH',
          `/api/stories/${s.id}/chapters/${s.chapters[0]!.id}`,
          {
            understood: true,
          },
        ),
        200,
      );
      expect(res.revision).toBe(before + 1);
      const head = res.changes.find((c) => c.kind === 'head');
      expect(head?.kind === 'head' && head.head.currentChapterId).toBe(s.chapters[1]!.id);
      // understood → current moves to chapter 2 (done) → chapter 3 prefetched, then it runs.
      expect(order.slice(0, 3)).toEqual([
        `event:${before + 1}`,
        'job:prefetch',
        `event:${before + 2}`,
      ]);
    } finally {
      queue.enqueue = original;
      off();
    }
    expect(log.lines.filter((l) => l.includes('crashed'))).toEqual([]);
  });
});

describe('StoryTx', () => {
  it('rolls back an invalid unit: nothing saved or emitted, no jobs, no after-commit tasks', async () => {
    const s = await readyStory();
    const story = space().stories.get(s.id)!;
    const events: ServerEvent[] = [];
    const off = server.ctx.bus.on((e) => events.push(e));
    const tx = server.ctx.storyRunner.begin(story);
    let ran = false;
    tx.afterCommit(() => (ran = true));
    story.chapters[0]!.followUps.push({
      id: 'bad',
      question: '',
      run: story.chapters[0]!.run,
      chapterVersion: 1,
    });
    tx.touch({ kind: 'followUp', chapterId: story.chapters[0]!.id, id: 'bad' });
    expect(() => tx.commit()).toThrow(StoryCommitError);
    off();
    expect(events).toEqual([]);
    expect(ran).toBe(false);
    const restored = space().stories.get(s.id)!;
    expect(restored.chapters[0]!.followUps).toEqual([]);
    expect(restored.revision).toBe(story.revision);
    // The lock is released: a new transaction works.
    server.ctx.storyRunner.begin(restored).commit();
  });

  it('begin() twice throws; after-commit runs on success', async () => {
    const s = await readyStory();
    const story = space().stories.get(s.id)!;
    const tx = server.ctx.storyRunner.begin(story);
    expect(() => server.ctx.storyRunner.begin(story)).toThrow(/open transaction/);
    let ran = false;
    tx.afterCommit(() => (ran = true));
    tx.commit();
    expect(ran).toBe(true);
  });

  it('a silent commit emits nothing and refuses jobs', async () => {
    const s = await readyStory();
    const story = space().stories.get(s.id)!;
    const events: ServerEvent[] = [];
    const off = server.ctx.bus.on((e) => events.push(e));
    const before = story.revision;
    server.ctx.storyRunner.begin(story).commit({ silent: true });
    expect(events).toEqual([]);
    expect(story.revision).toBe(before + 1);
    const tx = server.ctx.storyRunner.begin(story);
    tx.enqueue(story.chapters[2]!.run, 'user');
    expect(() => tx.commit({ silent: true })).toThrow(/silent/);
    tx.abort();
    off();
  });

  it('a job that starts synchronously gets the next revision (concurrency 1)', async () => {
    await call(server, 'PUT', '/api/settings', { maxConcurrentJobs: 1 });
    const revisions: { id: string; revision: number }[] = [];
    const off = server.ctx.bus.on((e) => {
      if (e.type === 'story.changed') revisions.push({ id: e.storyId, revision: e.revision });
    });
    const s = await newStory();
    await waitForStory(server, s.id, (v) => v.chapters[0]?.run.status === 'done');
    off();
    await call(server, 'PUT', '/api/settings', { maxConcurrentJobs: 2 });
    const mine = revisions.filter((r) => r.id === s.id).map((r) => r.revision);
    expect(mine.length).toBeGreaterThan(3);
    mine.forEach((r, i) => expect(r).toBe(i + 1));
    expect(log.lines.filter((l) => l.includes('crashed'))).toEqual([]);
  });
});

/** Deleting stories, follow-ups and discarded chapters removes their jobs and raw outputs. */
import { access, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { allRunIds, type StoryChangeSet, type Workspace } from '@codesplainer/shared';
import {
  call,
  createStory,
  createWorkspace,
  expectStatus,
  fakeProvider,
  getStory,
  hang,
  makeProject,
  recordEvents,
  removeDir,
  startServer,
  storyAnswer,
  storyCall,
  waitFor,
  waitForStory,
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

const runsDir = () => join(server.dataDir, 'profiles', 'default', 'runs');
const rawFiles = async () => readdir(runsDir()).catch(() => [] as string[]);
const exists = (p: string) =>
  access(p).then(
    () => true,
    () => false,
  );

/** Every answer is "repaired", so a raw file is saved for every run. */
function repairedAnswers() {
  claude.behaveStory(async (req) => {
    const r = storyAnswer(req, 1, 'claude');
    return { ...r, warnings: ['First answer was invalid (x); asked for a fix.'] };
  });
}

describe('deleting', () => {
  it('a story: aborts its jobs, removes its raw outputs and file, emits story.deleted once', async () => {
    repairedAnswers();
    const s = await createStory(server, { workspaceId: ws.id, question: 'Q?', provider: 'claude' });
    const done = await waitForStory(server, s.id, (v) => v.chapters[1]?.run.status === 'done');
    claude.behaveStory(hang);
    expectStatus(
      await storyCall(server, 'PATCH', `/api/stories/${s.id}`, {
        currentChapterId: done.chapters[2]!.id,
      }),
      200,
    );
    await waitForStory(server, s.id, (v) => v.chapters[2]!.run.status === 'running');
    expect((await rawFiles()).length).toBeGreaterThanOrEqual(3);
    const log = recordEvents(server);
    expectStatus(await storyCall(server, 'DELETE', `/api/stories/${s.id}`), 200);
    await server.ctx.queue.drain(2000);
    log.stop();
    expect(log.of('story.deleted')).toEqual([
      { type: 'story.deleted', profileId: 'default', storyId: s.id, workspaceId: ws.id },
    ]);
    expect(log.of('story.changed').filter((e) => e.storyId === s.id)).toEqual([]);
    expect(await rawFiles()).toEqual([]);
    expect(
      await exists(join(server.dataDir, 'profiles', 'default', 'stories', `${s.id}.json`)),
    ).toBe(false);
    expect((await storyCall(server, 'GET', `/api/stories/${s.id}`)).status).toBe(404);
  });

  it('a follow-up with a pending run: cancels it, removes its raw output, one change set', async () => {
    repairedAnswers();
    const s = await createStory(server, { workspaceId: ws.id, question: 'Q?', provider: 'claude' });
    const done = await waitForStory(server, s.id, (v) => v.chapters[1]?.run.status === 'done');
    const ch = done.chapters[0]!;
    claude.behaveStory(hang);
    const asked = expectStatus(
      await storyCall<StoryChangeSet>(
        server,
        'POST',
        `/api/stories/${s.id}/chapters/${ch.id}/ask`,
        { question: 'Why?' },
      ),
      200,
    );
    const fu = asked.changes.find((c) => c.kind === 'followUp');
    const fid = fu?.kind === 'followUp' ? fu.followUp.id : '';
    await waitForStory(server, s.id, (v) => v.chapters[0]!.followUps[0]?.run.status === 'running');
    const log = recordEvents(server);
    const res = expectStatus(
      await storyCall<StoryChangeSet>(server, 'DELETE', `/api/stories/${s.id}/followups/${fid}`),
      200,
    );
    log.stop();
    const head = res.changes[0];
    expect(head?.kind === 'head' && head.head.chapters[0]!.followUpIds).toEqual([]);
    expect(log.of('story.changed').filter((e) => e.storyId === s.id)).toHaveLength(1);
    expect((await getStory(server, s.id)).chapters[0]!.followUps).toEqual([]);
    expect(
      (await storyCall(server, 'DELETE', `/api/stories/${s.id}/followups/${fid}`)).status,
    ).toBe(404);
  });

  it('discarded chapters of an outline retry lose their raw outputs; deleting leaves runs/ empty', async () => {
    repairedAnswers();
    const s = await createStory(server, { workspaceId: ws.id, question: 'Q?', provider: 'claude' });
    const done = await waitForStory(server, s.id, (v) => v.chapters[1]?.run.status === 'done');
    const oldRuns = done.chapters.slice(0, 2).map((c) => `${c.run.id}.txt`);
    for (const f of oldRuns) expect(await rawFiles()).toContain(f);
    expectStatus(
      await storyCall(server, 'POST', `/api/stories/${s.id}/runs/${done.outline.run!.id}/retry`, {
        discardChapters: true,
      }),
      200,
    );
    await waitForStory(
      server,
      s.id,
      (v) => v.outline.run?.attempt === 2 && v.outline.run.status === 'done',
    );
    await waitFor(async () => {
      const files = await rawFiles();
      return oldRuns.every((f) => !files.includes(f));
    }).catch(async (e) => {
      throw new Error(`${String(e)}: ${(await rawFiles()).join(',')} vs ${oldRuns.join(',')}`);
    });
    await server.ctx.queue.drain(2000);
    const stored = server.ctx.stores.profiles.space('default')!.stories.get(s.id)!;
    const mine = allRunIds(stored).map((id) => `${id}.txt`);
    expect((await rawFiles()).some((f) => mine.includes(f))).toBe(true);
    expectStatus(await storyCall(server, 'DELETE', `/api/stories/${s.id}`), 200);
    expect((await rawFiles()).filter((f) => mine.includes(f) || oldRuns.includes(f))).toEqual([]);
  });

  it('a workspace cascades to its stories in every profile', async () => {
    const other = await createWorkspace(server, [await makeProject()]);
    const p = expectStatus(
      await call<{ id: string }>(server, 'POST', '/api/profiles', { name: 'Zed' }),
      201,
    );
    const a = await createStory(server, {
      workspaceId: other.id,
      question: 'A?',
      provider: 'claude',
    });
    const b = await createStory(
      server,
      { workspaceId: other.id, question: 'B?', provider: 'claude' },
      p.id,
    );
    const log = recordEvents(server);
    expectStatus(await call(server, 'DELETE', `/api/workspaces/${other.id}`), 200);
    log.stop();
    expect(
      log
        .of('story.deleted')
        .map((e) => e.storyId)
        .sort(),
    ).toEqual([a.id, b.id].sort());
    expect((await storyCall(server, 'GET', `/api/stories/${a.id}`)).status).toBe(404);
    expect((await storyCall(server, 'GET', `/api/stories/${b.id}`, undefined, p.id)).status).toBe(
      404,
    );
  });
});

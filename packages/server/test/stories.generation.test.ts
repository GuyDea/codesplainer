/** Story runs with scripted fake providers: lifecycle, prefetch, repair, forking, concurrency. */
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import type { StoryChangeSet, Workspace } from '@codesplainer/shared';
import { AgentError } from '../src/agents/types';
import {
  ask,
  call,
  createConversation,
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
  storyOutput,
  waitForGraph,
  waitForRun,
  waitForStory,
  type TestServer,
} from './support';

const claude = fakeProvider('claude', { fork: true });
const codex = fakeProvider('codex', { fork: false });
let server: TestServer;
let project: string;
let ws: Workspace;

beforeAll(async () => {
  project = await makeProject();
  server = await startServer({ fakes: { claude, codex } });
  ws = await createWorkspace(server, [project]);
});

afterEach(async () => {
  claude.reset();
  codex.reset();
  await call(server, 'PUT', '/api/settings', {
    maxConcurrentJobs: 2,
    providers: { claude: { reuseSessions: true } },
  });
});

afterAll(async () => {
  await server.close();
  await removeDir(server.dataDir);
  await removeDir(project);
});

const stored = (id: string) => server.ctx.stores.profiles.space('default')!.stories.get(id)!;
const newStory = (patch: Record<string, unknown> = {}) =>
  createStory(server, {
    workspaceId: ws.id,
    question: 'How does saving work?',
    provider: 'claude',
    ...patch,
  });
const outlineDone = (id: string) => waitForRun(server, id, (s) => s.outline.run);
const chapterDone = (id: string, i: number) => waitForRun(server, id, (s) => s.chapters[i]?.run);

describe('story generation', () => {
  it('outline → chapter 1 → chapter 2 prefetched, nothing else', async () => {
    const created = await newStory();
    expect(created.outline.run?.status).toMatch(/queued|running/);
    const s = await waitForStory(server, created.id, (v) => v.chapters[1]?.run.status === 'done');
    expect(s.title).toBe(s.outline.title);
    expect(s.chapters).toHaveLength(3);
    expect(s.currentChapterId).toBe(s.chapters[0]!.id);
    expect(s.chapters[0]!.content?.blocks[0]).toMatchObject({ type: 'prose' });
    expect(s.chapters[1]!.run.priority).toBe('prefetch');
    expect(s.chapters[2]!.run.status).toBe('idle');
    expect(s.chapters[0]!.run.queuedAt).toBeDefined();
    // Sessions never leave the server.
    expect(JSON.stringify(s)).not.toContain('session-');
  });

  it('repairs once: invalid then valid → done, raw text saved; still invalid → error', async () => {
    let calls = 0;
    claude.behaveStory(async (req) => {
      calls++;
      if (req.purpose !== 'story-outline') return storyAnswer(req, calls, 'claude');
      const bad = { chapters: [{ title: 'Only one', goal: 'x' }] };
      const v1 = req.validate(bad);
      expect(v1.ok).toBe(false);
      const good = storyOutput(req, calls);
      expect(req.validate(good).ok).toBe(true);
      return {
        output: good,
        rawText: JSON.stringify(good),
        warnings: [
          `First answer was invalid (${(v1 as { error: string }).error}); asked for a fix.`,
        ],
      };
    });
    const s = await outlineDone((await newStory()).id);
    expect(s.outline.run?.status).toBe('done');
    expect(s.outline.run?.warnings[0]).toMatch(/asked for a fix/);
    const raw = await storyCall<{ text: string }>(
      server,
      'GET',
      `/api/stories/${s.id}/runs/${s.outline.run!.id}/raw`,
    );
    expect(expectStatus(raw, 200).text).toContain('chapter');

    claude.behaveStory(async () => {
      const bad = { chapters: [] };
      return { output: bad, rawText: JSON.stringify(bad), warnings: [] };
    });
    const failed = await outlineDone((await newStory()).id);
    expect(failed.outline.run?.status).toBe('error');
    expect(failed.outline.run?.error).toMatch(/^The answer is not a valid outline/);
    const raw2 = await storyCall<{ text: string }>(
      server,
      'GET',
      `/api/stories/${failed.id}/runs/${failed.outline.run!.id}/raw`,
    );
    expect(expectStatus(raw2, 200).text).toBe('{"chapters":[]}');
  });

  it('fork matrix: chapters fork the outline, follow-ups the chapter; fresh and reuseSessions off do not', async () => {
    const s = await chapterDone((await newStory()).id, 0);
    const reqs = claude.storyRequests.filter((r) => r.storyTask.story.id === s.id);
    const outline = reqs.find((r) => r.purpose === 'story-outline')!;
    const ch1 = reqs.find((r) => r.purpose === 'story-chapter')!;
    expect(outline.forkSessionId).toBeUndefined();
    expect(ch1.forkSessionId).toMatch(/^session-/);
    expect(ch1.prompt.agent).toBe('story');

    const set = expectStatus(
      await storyCall<StoryChangeSet>(
        server,
        'POST',
        `/api/stories/${s.id}/chapters/${s.chapters[0]!.id}/ask`,
        {
          question: 'Why?',
        },
      ),
      200,
    );
    expect(set.changes.some((c) => c.kind === 'followUp')).toBe(true);
    const after = await waitForRun(server, s.id, (v) => v.chapters[0]!.followUps[0]?.run);
    expect(after.chapters[0]!.followUps[0]!.answer?.blocks.length).toBeGreaterThan(0);
    const fu = claude.storyRequests.filter((r) => r.purpose === 'story-followup').pop()!;
    expect(fu.forkSessionId).toBe(stored(s.id).chapters[0]!.run.session?.id);
    expect(ch1.forkSessionId).toBe(stored(s.id).outline.run?.session?.id);

    // Regenerate forks the outline session (not the rejected version).
    expectStatus(
      await storyCall(
        server,
        'POST',
        `/api/stories/${s.id}/chapters/${s.chapters[0]!.id}/regenerate`,
        {
          variant: 'simpler',
        },
      ),
      200,
    );
    await waitForStory(server, s.id, (v) => v.chapters[0]!.version === 2);
    const regen = claude.storyRequests.filter((r) => r.purpose === 'story-chapter').pop()!;
    expect(regen.forkSessionId).toBe(ch1.forkSessionId);
    expect(regen.prompt.user).toContain('# Previous version');

    await call(server, 'PUT', '/api/settings', { providers: { claude: { reuseSessions: false } } });
    const s2 = await chapterDone((await newStory()).id, 0);
    const ch = claude.storyRequests.filter(
      (r) => r.storyTask.story.id === s2.id && r.purpose === 'story-chapter',
    )[0]!;
    expect(ch.forkSessionId).toBeUndefined();

    // A provider without fork support never forks.
    const s3 = await chapterDone((await newStory({ provider: 'codex' })).id, 0);
    expect(
      codex.storyRequests
        .filter((r) => r.storyTask.story.id === s3.id)
        .every((r) => !r.forkSessionId),
    ).toBe(true);
  });

  it('a fresh retry does not fork', async () => {
    let fail = true;
    claude.behaveStory(async (req) => {
      if (req.purpose === 'story-chapter' && fail) {
        fail = false;
        throw new AgentError('process', 'boom');
      }
      return storyAnswer(req, 1, 'claude');
    });
    const s = await chapterDone((await newStory()).id, 0);
    expect(s.chapters[0]!.run.status).toBe('error');
    expectStatus(
      await storyCall(server, 'POST', `/api/stories/${s.id}/runs/${s.chapters[0]!.run.id}/retry`, {
        fresh: true,
      }),
      200,
    );
    await waitForStory(server, s.id, (v) => v.chapters[0]!.run.status === 'done');
    const last = claude.storyRequests
      .filter(
        (r) =>
          'chapterId' in r.storyTask.target && r.storyTask.target.chapterId === s.chapters[0]!.id,
      )
      .pop()!;
    expect(last.forkSessionId).toBeUndefined();
    expect(last.prompt.user).toContain('Tree (generated');
  });

  it('shares the concurrency limit with diagrams', async () => {
    await call(server, 'PUT', '/api/settings', { maxConcurrentJobs: 1 });
    claude.behave(hang);
    const conv = await createConversation(server, ws.id);
    const graph = await ask(server, conv.id, {
      question: 'Q',
      origin: { type: 'question' },
      provider: 'claude',
    });
    await waitForGraph(server, conv.id, graph.id, (g) => g.status === 'running');
    const s = await newStory();
    await new Promise((r) => setTimeout(r, 50));
    expect((await getStory(server, s.id)).outline.run?.status).toBe('queued');
    expectStatus(
      await call(server, 'POST', `/api/conversations/${conv.id}/graphs/${graph.id}/cancel`),
      200,
    );
    const done = await outlineDone(s.id);
    expect(done.outline.run?.status).toBe('done');
  });

  it('cancel, then retry with another provider; a stale attempt is discarded', async () => {
    claude.behaveStory(hang);
    const s = await newStory();
    await waitForStory(server, s.id, (v) => v.outline.run?.status === 'running');
    const log = recordEvents(server);
    const cancelled = expectStatus(
      await storyCall<StoryChangeSet>(
        server,
        'POST',
        `/api/stories/${s.id}/runs/${s.outline.run!.id}/cancel`,
      ),
      200,
    );
    log.stop();
    expect(log.of('story.changed').map((e) => e.revision)).toEqual([cancelled.revision]);
    const after = await getStory(server, s.id);
    expect(after.outline.run?.status).toBe('cancelled');
    expectStatus(
      await storyCall(server, 'POST', `/api/stories/${s.id}/runs/${s.outline.run!.id}/retry`, {
        provider: 'codex',
      }),
      200,
    );
    const done = await outlineDone(s.id);
    expect(done.outline.run).toMatchObject({ status: 'done', provider: 'codex', attempt: 2 });
  });
});

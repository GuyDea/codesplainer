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

describe('warm-up and mid-story runs (fake provider)', () => {
  const levels = ['none', 'idea', 'used', 'expert'];
  /** A raw calibration question about `label` with the four level options. */
  const rawQuestion = (id: string, label: string, parent: string | null = null) => ({
    id,
    concept: { key: label.toLowerCase(), label },
    text: `How well do you know ${label}?`,
    kind: 'single',
    options: levels.map((level, i) => ({
      id: `o${i}`,
      label: level,
      level,
      conceptKey: null,
      conceptLabel: null,
    })),
    parentQuestionId: parent,
    why: '',
  });
  const skipAll = (round: { id: string; questions: { id: string }[] }) => ({
    roundId: round.id,
    answers: round.questions.map((q) => ({ questionId: q.id, optionIds: [], skipped: true })),
  });

  it('caps: 5 + 5 + 2 questions in 3 rounds, then the outline (no 4th round); rounds fork the previous one', async () => {
    let round = 0;
    claude.behaveStory(async (req) => {
      if (req.purpose !== 'story-calibration') return storyAnswer(req, 0, 'claude');
      round++;
      const output = {
        status: 'ask',
        questions: Array.from({ length: 6 }, (_, i) => rawQuestion(`a${i}`, `Topic ${round}-${i}`)),
        inferences: [],
      };
      return {
        output,
        rawText: JSON.stringify(output),
        session: { provider: 'claude', id: `cal-${round}` },
        warnings: [],
      };
    });
    const s = await newStory({ calibrate: true });
    for (let i = 0; i < 3; i++) {
      const v = await waitForStory(
        server,
        s.id,
        (x) => x.calibration.rounds[i]?.run.status === 'done',
      );
      const r = v.calibration.rounds[i]!;
      expect(r.questions).toHaveLength(i < 2 ? 5 : 2);
      expect(r.questions[0]!.id).toBe(`r${i + 1}q1`);
      expectStatus(
        await storyCall(server, 'POST', `/api/stories/${s.id}/calibration`, skipAll(r)),
        200,
      );
    }
    const planned = await outlineDone(s.id);
    expect(planned.calibration.rounds).toHaveLength(3);
    expect(planned.calibration.rounds[0]!.run.warnings).toContain(
      'Kept the first 5 of 6 questions.',
    );
    expect(planned.calibration.rounds[2]!.run.warnings).toContain(
      'The warm-up question limit was reached.',
    );
    const reqs = claude.storyRequests.filter((r) => r.storyTask.story.id === s.id);
    const cal = reqs.filter((r) => r.purpose === 'story-calibration');
    expect(cal.map((r) => r.forkSessionId)).toEqual([undefined, 'cal-1', 'cal-2']);
    expect(reqs.find((r) => r.purpose === 'story-outline')!.forkSessionId).toBe('cal-3');
  });

  it('retry: only the latest unanswered round; a failed round can be retried', async () => {
    let fail = true;
    claude.behaveStory(async (req) => {
      if (req.purpose === 'story-calibration' && fail) throw new AgentError('process', 'boom');
      if (req.purpose !== 'story-calibration') return storyAnswer(req, 0, 'claude');
      const output = { status: 'ask', questions: [rawQuestion('a', 'Rust')], inferences: [] };
      return { output, rawText: JSON.stringify(output), warnings: [] };
    });
    const s = await newStory({ calibrate: true });
    const failed = await waitForStory(
      server,
      s.id,
      (v) => v.calibration.rounds[0]?.run.status === 'error',
    );
    const r1 = failed.calibration.rounds[0]!;
    fail = false;
    expectStatus(
      await storyCall(server, 'POST', `/api/stories/${s.id}/runs/${r1.run.id}/retry`, {}),
      200,
    );
    const asked = await waitForStory(
      server,
      s.id,
      (v) => v.calibration.rounds[0]?.run.status === 'done',
    );
    const done = await storyCall<{ error: { message: string } }>(
      server,
      'POST',
      `/api/stories/${s.id}/runs/${r1.run.id}/retry`,
      {},
    );
    expect(done.status).toBe(409);
    expectStatus(
      await storyCall(
        server,
        'POST',
        `/api/stories/${s.id}/calibration`,
        skipAll(asked.calibration.rounds[0]!),
      ),
      200,
    );
    const two = await waitForStory(
      server,
      s.id,
      (v) => v.calibration.rounds[1]?.run.status === 'done',
    );
    const answered = await storyCall<{ error: { message: string } }>(
      server,
      'POST',
      `/api/stories/${s.id}/runs/${r1.run.id}/retry`,
      {},
    );
    expect(answered.status).toBe(409);
    expect(answered.json.error.message).toBe(
      'Only the latest unanswered warm-up round can be retried.',
    );
    expect(two.calibration.rounds).toHaveLength(2);
  });

  it('AC 43: outline, chapter, follow-up and catch-up prompts carry the learner digest and the Q&A', async () => {
    claude.behaveStory(async (req) => {
      if (req.purpose !== 'story-calibration') return storyAnswer(req, 0, 'claude');
      const output =
        req.storyTask.story.calibration.rounds.length > 1
          ? { status: 'ready', questions: [], inferences: [] }
          : { status: 'ask', questions: [rawQuestion('a', 'Rust')], inferences: [] };
      return { output, rawText: JSON.stringify(output), warnings: [] };
    });
    const s = await newStory({ calibrate: true });
    const r1 = (
      await waitForStory(server, s.id, (v) => v.calibration.rounds[0]?.run.status === 'done')
    ).calibration.rounds[0]!;
    const q = r1.questions[0]!;
    expectStatus(
      await storyCall(server, 'POST', `/api/stories/${s.id}/calibration`, {
        roundId: r1.id,
        answers: [{ questionId: q.id, optionIds: [q.options[2]!.id] }],
      }),
      200,
    );
    const ready = await chapterDone(s.id, 0);
    const ch = ready.chapters[0]!;
    expectStatus(
      await storyCall(server, 'POST', `/api/stories/${s.id}/chapters/${ch.id}/ask`, {
        question: 'Why?',
      }),
      200,
    );
    await waitForRun(server, s.id, (v) => v.chapters[0]!.followUps[0]?.run);
    const reqs = claude.storyRequests.filter((r) => r.storyTask.story.id === s.id);
    for (const purpose of ['story-outline', 'story-chapter', 'story-followup'] as const) {
      const prompt = reqs.find((r) => r.purpose === purpose)!.prompt.user;
      expect(prompt).toContain('# Learner');
      expect(prompt).toContain(`- rust | "Rust" | used | confirmed`);
      expect(prompt).toContain(`Calibration Q&A:\n- "How well do you know Rust?" → "used"`);
    }
  });

  it('mid-story: the chapter re-run forks the record, quotes the answers and may not ask again', async () => {
    let chapterCalls = 0;
    claude.behaveStory(async (req) => {
      if (req.purpose !== 'story-chapter') return storyAnswer(req, 0, 'claude');
      chapterCalls++;
      if (req.storyTask.target.purpose === 'story-chapter' && req.storyTask.target.allowQuestions) {
        const output = {
          ...(storyOutput(req, 0) as object),
          status: 'questions',
          blocks: [],
          questions: [rawQuestion('a', 'Generics')],
        };
        return {
          output,
          rawText: JSON.stringify(output),
          session: { provider: 'claude', id: 'asked' },
          warnings: [],
        };
      }
      // A second questions answer is invalid now.
      const again = {
        ...(storyOutput(req, 0) as object),
        status: 'questions',
        blocks: [],
        questions: [rawQuestion('a', 'Generics')],
      };
      expect(req.validate(again)).toMatchObject({
        ok: false,
        error: 'Questions are not allowed now; reply with content.',
      });
      return storyAnswer(req, 0, 'claude');
    });
    const s = await newStory();
    const asked = await waitForStory(server, s.id, (v) => !!v.chapters[0]?.needsInput);
    const ch = asked.chapters[0]!;
    const q = ch.needsInput!.questions[0]!;
    expectStatus(
      await storyCall(server, 'POST', `/api/stories/${s.id}/chapters/${ch.id}/calibration`, {
        roundId: ch.needsInput!.id,
        answers: [{ questionId: q.id, optionIds: [q.options[1]!.id], other: 'Only in Java' }],
      }),
      200,
    );
    const written = await waitForStory(server, s.id, (v) => !!v.chapters[0]!.content);
    expect(written.chapters[0]!.calibrated).toBe(true);
    const rerun = claude.storyRequests
      .filter((r) => r.storyTask.story.id === s.id && r.purpose === 'story-chapter')
      .pop()!;
    expect(chapterCalls).toBeGreaterThanOrEqual(2);
    expect(rerun.forkSessionId).toBe('asked');
    expect(rerun.prompt.user).toContain(
      'You asked the learner these questions; here are the answers:',
    );
    expect(rerun.prompt.user).toContain('"idea, Other: Only in Java"');
    expect(rerun.prompt.user).toContain('# Free-text answers to interpret');
    expect(rerun.prompt.user).toContain(
      'Reply with status "content". Questions are not allowed now.',
    );
  });

  it('mid-story: a retry after a failed post-answer run and a later rewrite still quote the answers; "Other" only until interpreted', async () => {
    let failAfterAnswers = true;
    claude.behaveStory(async (req) => {
      const target = req.storyTask.target;
      if (target.purpose !== 'story-chapter') return storyAnswer(req, 0, 'claude');
      if (target.allowQuestions) {
        const output = {
          ...(storyOutput(req, 0) as object),
          status: 'questions',
          blocks: [],
          // Not "Generics": the previous test confirmed it in this profile.
          questions: [rawQuestion('a', 'Lifetimes')],
        };
        return {
          output,
          rawText: JSON.stringify(output),
          session: { provider: 'claude', id: 'asked' },
          warnings: [],
        };
      }
      if (target.afterQuestions && failAfterAnswers) {
        failAfterAnswers = false;
        throw new AgentError('process', 'boom');
      }
      return storyAnswer(req, 0, 'claude');
    });
    const s = await newStory();
    const asked = await waitForStory(server, s.id, (v) => !!v.chapters[0]?.needsInput);
    const ch = asked.chapters[0]!;
    const q = ch.needsInput!.questions[0]!;
    expectStatus(
      await storyCall(server, 'POST', `/api/stories/${s.id}/chapters/${ch.id}/calibration`, {
        roundId: ch.needsInput!.id,
        answers: [{ questionId: q.id, optionIds: [q.options[1]!.id], other: 'Only in Java' }],
      }),
      200,
    );
    const failed = await waitForStory(server, s.id, (v) => v.chapters[0]!.run.status === 'error');
    expect(failed.chapters[0]!.needsInput!.interpretedAt).toBeUndefined();
    expectStatus(
      await storyCall(
        server,
        'POST',
        `/api/stories/${s.id}/runs/${failed.chapters[0]!.run.id}/retry`,
        {},
      ),
      200,
    );
    const written = await waitForStory(
      server,
      s.id,
      (v) => !!v.chapters[0]!.content && v.chapters[0]!.run.status === 'done',
    );
    expect(written.chapters[0]!.needsInput!.interpretedAt).toEqual(expect.any(String));
    expectStatus(
      await storyCall(server, 'POST', `/api/stories/${s.id}/chapters/${ch.id}/regenerate`, {
        variant: 'different',
      }),
      200,
    );
    await waitForStory(
      server,
      s.id,
      (v) => v.chapters[0]!.version === 2 && v.chapters[0]!.run.status === 'done',
    );
    const runs = claude.storyRequests.filter(
      (r) =>
        r.storyTask.story.id === s.id &&
        r.storyTask.target.purpose === 'story-chapter' &&
        r.storyTask.target.chapterId === ch.id,
    );
    // asked, failed post-answer run, retry, rewrite
    expect(runs).toHaveLength(4);
    const [, first, retry, rewrite] = runs.map((r) => r.prompt.user);
    for (const prompt of [first, retry, rewrite])
      expect(prompt).toContain('You asked the learner these questions; here are the answers:');
    expect(first).toContain('# Free-text answers to interpret');
    expect(retry).toContain('# Free-text answers to interpret');
    expect(rewrite).toContain('"idea, Other: Only in Java"');
    expect(rewrite).not.toContain('# Free-text answers to interpret');
  });
});

/**
 * General (non-code) stories end to end (ACs 52-53): creation without a workspace, the scratch
 * working folder, general prompts, general normalisation (code blocks → snippets or dropped,
 * diagram refs removed), the Demo provider's general story with warm-up questions and quizzes,
 * and cleanup with the story and the profile.
 */
import { readdir, stat } from 'node:fs/promises';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import {
  type Block,
  type CalibrationRound,
  type QuizKey,
  type StoryChangeSet,
  type StoriesResponse,
  type StoryView,
  type UserProfile,
  type Workspace,
} from '@codesplainer/shared';
import type { StoryRunRequest } from '../src/agents/types';
import { SCRATCH_ALIAS, SCRATCH_README, scratchDir } from '../src/stories/scratch';
import {
  call,
  createStory,
  createWorkspace,
  expectStatus,
  fakeProvider,
  makeProject,
  removeDir,
  startServer,
  storyAnswer,
  storyCall,
  waitFor,
  waitForStory,
  type TestServer,
} from './support';

const claude = fakeProvider('claude', { fork: true });
let server: TestServer;
let project: string;
let ws: Workspace;

beforeAll(async () => {
  project = await makeProject();
  server = await startServer({ fakes: { claude } });
  ws = await createWorkspace(server, [project]);
  await call(server, 'PUT', '/api/settings', { defaultProvider: 'mock' });
});
afterAll(async () => {
  await server.close();
  await removeDir(server.dataDir);
  await removeDir(project);
});
afterEach(() => claude.reset());

const QUESTION = 'How does a jet engine work?';
const space = (p = 'default') => server.ctx.stores.profiles.space(p)!;
const blocksOf = (s: StoryView, i: number): Block[] => s.chapters[i]?.content?.blocks ?? [];
const exists = (path: string) =>
  stat(path).then(
    () => true,
    () => false,
  );

const newGeneral = (body: Record<string, unknown> = {}, profile?: string) =>
  createStory(server, { question: QUESTION, ...body }, profile);

describe('creating a general story (AC 52)', () => {
  it('needs no workspace and gets a scratch folder holding only a README', async () => {
    const s = await newGeneral();
    expect(s).toMatchObject({ kind: 'general', workspaceId: null });
    const dir = scratchDir(space(), s.id);
    expect(dir.startsWith(space().dir)).toBe(true);
    expect(await readdir(dir)).toEqual(['README.md']);
    const listed = expectStatus(
      await storyCall<StoriesResponse>(server, 'GET', '/api/stories?kind=general'),
      200,
    ).stories;
    expect(listed.some((x) => x.id === s.id)).toBe(true);
    expect(listed.every((x) => x.kind === 'general')).toBe(true);
    const code = expectStatus(
      await storyCall<StoriesResponse>(server, 'GET', '/api/stories?kind=code'),
      200,
    ).stories;
    expect(code.some((x) => x.id === s.id)).toBe(false);
  });

  it('runs in the scratch folder with prompts that say there is no codebase', async () => {
    const s = await newGeneral({ provider: 'claude' });
    await waitForStory(server, s.id, (v) => v.chapters[0]?.run.status === 'done');
    const reqs = claude.storyRequests.filter((r) => r.storyTask.story.id === s.id);
    expect(reqs.map((r) => r.purpose)).toEqual(
      expect.arrayContaining(['story-outline', 'story-chapter']),
    );
    const dir = scratchDir(space(), s.id);
    for (const r of reqs) {
      expect(r.folders).toEqual([{ alias: SCRATCH_ALIAS, path: dir }]);
      expect(r.storyTask.kind).toBe('general');
      expect(r.storyTask.workspace).toBeNull();
      expect(r.storyTask.tree).toBeUndefined();
      expect(r.storyTask.overview).toBeUndefined();
      for (const text of [r.prompt.user, r.prompt.followUp]) {
        expect(text).not.toContain('# Workspace');
        expect(text).not.toContain('Ref folders');
        expect(text).toContain('General story: there is no codebase.');
        expect(text).toContain(
          "The rules marked 'In code stories' and the Refs section don't apply.",
        );
      }
    }
    // Every code-only line of the shared system prompt is marked as such.
    const system = reqs[0]!.prompt.system;
    expect(system).toContain('## Refs (code stories only)');
    expect(system).toContain('- In code stories: be efficient');
    expect(await readdir(dir)).toEqual(['README.md']);
  });

  it('code blocks become snippets or are dropped, diagram refs are removed', async () => {
    const ref = { folder: 'notes', path: 'README.md', startLine: 1, endLine: 2, symbol: null };
    claude.behaveStory(async (req: StoryRunRequest) => {
      if (req.purpose !== 'story-chapter') return storyAnswer(req, 1, 'claude');
      const output = {
        status: 'content',
        summary: 'Parts',
        keyPoints: [],
        blocks: [
          { type: 'prose', markdown: 'Intro.' },
          { type: 'code', ref, code: 'thrust = mass * acceleration', language: 'python' },
          { type: 'code', ref },
          {
            type: 'diagram',
            diagram: {
              title: 'Engine',
              kind: 'flow',
              nodes: [
                { id: 'a', label: 'Intake', kind: 'step', refs: [ref] },
                { id: 'b', label: 'Exhaust', kind: 'step', refs: [] },
              ],
              edges: [{ from: 'a', to: 'b', label: 'then', kind: 'flow', refs: [ref] }],
            },
          },
        ],
        assumes: [],
        explains: [],
        suggestQuiz: false,
        questions: [],
        inferences: [],
      };
      return { output, rawText: JSON.stringify(output), warnings: [] };
    });
    const s = await newGeneral({ provider: 'claude' });
    const v = await waitForStory(server, s.id, (x) => x.chapters[0]?.run.status === 'done');
    const blocks = blocksOf(v, 0);
    expect(blocks.map((b) => b.type)).toEqual(['prose', 'snippet', 'diagram']);
    const snippet = blocks[1]!;
    expect(snippet.type === 'snippet' && snippet.code).toBe('thrust = mass * acceleration');
    expect(snippet.type === 'snippet' && snippet.language).toBe('python');
    const diagram = blocks[2]!;
    if (diagram.type !== 'diagram') throw new Error('no diagram');
    expect(diagram.spec.nodes.every((n) => n.refs.length === 0)).toBe(true);
    expect(diagram.spec.edges.every((e) => e.refs === undefined)).toBe(true);
    const warnings = v.chapters[0]!.run.warnings;
    expect(warnings).toContain(
      'Code block: shown as an illustrative snippet, a general story has no codebase.',
    );
    expect(warnings).toContain('Code block: dropped, a general story has no codebase.');
    expect(warnings.filter((w) => w === 'Removed code refs (general story)')).toHaveLength(1);
  });

  it('deleting the story deletes its scratch folder; deleting the profile deletes everything', async () => {
    const s = await newGeneral();
    const dir = scratchDir(space(), s.id);
    expect(await exists(dir)).toBe(true);
    expectStatus(await storyCall(server, 'DELETE', `/api/stories/${s.id}`), 200);
    expect(await exists(dir)).toBe(false);

    const p = expectStatus(
      await call<UserProfile>(server, 'POST', '/api/profiles', { name: 'Learner' }),
      201,
    );
    const other = await newGeneral({}, p.id);
    const otherDir = scratchDir(space(p.id), other.id);
    await waitForStory(server, other.id, (v) => v.outline.run?.status === 'done', p.id);
    expect(await exists(otherDir)).toBe(true);
    expectStatus(await call(server, 'DELETE', `/api/profiles/${p.id}`), 200);
    expect(await exists(otherDir)).toBe(false);
    // Deleting a workspace leaves general stories alone.
    const keep = await newGeneral();
    expectStatus(await call(server, 'DELETE', `/api/workspaces/${ws.id}`), 200);
    expectStatus(await storyCall(server, 'GET', `/api/stories/${keep.id}`), 200);
    expect(await exists(scratchDir(space(), keep.id))).toBe(true);
  });

  it('the README text says the folder is intentionally empty', async () => {
    expect(SCRATCH_README).toContain('This folder is intentionally empty.');
  });
  it('a story that cannot be stored leaves no scratch folder behind', async () => {
    const scratchRoot = `${space().dir}/scratch`;
    const before = await readdir(scratchRoot);
    const add = vi.spyOn(space().stories, 'add').mockRejectedValueOnce(new Error('disk full'));
    try {
      const failed = await storyCall(server, 'POST', '/api/stories', {
        kind: 'general',
        question: QUESTION,
        calibrate: false,
      });
      expect(failed.status).toBe(500);
      expect(add).toHaveBeenCalledTimes(1);
      const stored = add.mock.calls[0]![0];
      expect(await exists(scratchDir(space(), stored.id))).toBe(false);
      expect(await readdir(scratchRoot)).toEqual(before);
      // The next one works and has its folder.
      const next = await newGeneral();
      expect(await readdir(scratchDir(space(), next.id))).toEqual(['README.md']);
      // A code story never gets a scratch folder, also when storing it fails.
      const code = await createWorkspace(server, [project], 'Scratch check');
      const afterNext = await readdir(scratchRoot);
      add.mockRejectedValueOnce(new Error('disk full'));
      const failedCode = await storyCall(server, 'POST', '/api/stories', {
        kind: 'code',
        workspaceId: code.id,
        question: 'How does login work?',
        calibrate: false,
      });
      expect(failedCode.status).toBe(500);
      expect(await readdir(scratchRoot)).toEqual(afterNext);
    } finally {
      add.mockRestore();
    }
  });
});

describe('the Demo provider tells a general story (AC 53)', () => {
  it('outline, chapters with a visualisation and a playground, no code blocks and no refs', async () => {
    const s = await newGeneral();
    const v = await waitForStory(
      server,
      s.id,
      (x) =>
        x.chapters.length === 4 && x.chapters.slice(0, 2).every((c) => c.run.status === 'done'),
    );
    expect(v.title).toBe('How a jet engine works');
    expect(v.chapters.map((c) => c.title)).toEqual([
      'The big idea',
      'The moving parts',
      'Watch it work',
      'Common pitfalls',
    ]);
    const first = blocksOf(v, 0).map((b) => b.type);
    expect(first).toEqual(['prose', 'html', 'playground']);
    expect(blocksOf(v, 1).map((b) => b.type)).toEqual(['prose', 'diagram', 'html', 'playground']);
    expect(v.chapters[1]!.content!.suggestQuiz).toBe(true);
    for (const b of [...blocksOf(v, 0), ...blocksOf(v, 1)]) {
      expect(b.type).not.toBe('code');
      if (b.type === 'diagram') expect(b.spec.nodes.every((n) => !n.refs.length)).toBe(true);
      if (b.type === 'html' || b.type === 'playground') {
        expect(b.html).not.toMatch(/https?:|eval\(|Function\(/);
        expect(Buffer.byteLength(b.html)).toBeLessThan(b.type === 'html' ? 6144 : 4096);
      }
    }
    expect(v.chapters[0]!.run.warnings).toEqual([]);
    // "Common pitfalls" has the pseudo-code snippet.
    await storyCall(server, 'PATCH', `/api/stories/${s.id}`, {
      currentChapterId: v.chapters[3]!.id,
    });
    const done = await waitForStory(server, s.id, (x) => x.chapters[3]?.run.status === 'done');
    expect(blocksOf(done, 3).map((b) => b.type)).toEqual([
      'prose',
      'html',
      'snippet',
      'playground',
    ]);
    expect(done.assumptions.some((a) => a.key === 'reading-diagrams')).toBe(true);
  });

  it('warm-up questions adapt: "never heard of it" adds a drill-down and a nutshell chapter', async () => {
    const s = await newGeneral({ calibrate: true });
    const r1 = (
      await waitForStory(server, s.id, (v) => v.calibration.rounds[0]?.run.status === 'done')
    ).calibration.rounds[0] as CalibrationRound;
    expect(r1.questions.map((q) => q.text)).toEqual([
      'How much do you already know about a jet engine?',
      'Which of these sound familiar?',
    ]);
    const [q1, q2] = r1.questions;
    expect(q2!.kind).toBe('multi');
    expect(q2!.options.map((o) => o.label)).toEqual([
      'Its basic terms',
      'How its parts fit together',
      'Where it is used',
      'None of these',
    ]);
    const none = q1!.options.find((o) => o.level === 'none')!;
    expectStatus(
      await storyCall<StoryChangeSet>(server, 'POST', `/api/stories/${s.id}/calibration`, {
        roundId: r1.id,
        answers: [
          { questionId: q1!.id, optionIds: [none.id] },
          { questionId: q2!.id, optionIds: [], skipped: true },
        ],
      }),
      200,
    );
    const r2 = (
      await waitForStory(server, s.id, (v) => v.calibration.rounds[1]?.run.status === 'done')
    ).calibration.rounds[1] as CalibrationRound;
    expect(r2.questions).toHaveLength(1);
    expect(r2.questions[0]!.parentQuestionId).toBe(q1!.id);
    expect(r2.questions[0]!.concept.key).toBe('cause-and-effect');
    expectStatus(await storyCall(server, 'POST', `/api/stories/${s.id}/calibration/skip`, {}), 200);
    const v = await waitForStory(server, s.id, (x) => x.outline.run?.status === 'done');
    expect(v.chapters[0]!.title).toBe('Jet engine in a nutshell');
    expect(v.chapters).toHaveLength(5);
  });

  it('quizzes on general concepts are graded like code ones', async () => {
    const s = await newGeneral();
    const v = await waitForStory(server, s.id, (x) => x.chapters[1]?.run.status === 'done');
    const ch = v.chapters[1]!;
    const set = expectStatus(
      await storyCall<StoryChangeSet>(
        server,
        'POST',
        `/api/stories/${s.id}/chapters/${ch.id}/quizzes`,
        {},
      ),
      200,
    );
    const head = set.changes.find((c) => c.kind === 'head');
    if (head?.kind !== 'head') throw new Error('no head');
    const quizId = head.head.chapters.find((c) => c.id === ch.id)!.quizIds.at(-1)!;
    const quiz = await waitFor(() => {
      const z = space()
        .stories.get(s.id)!
        .chapters[1]!.quizzes.find((q) => q.id === quizId);
      return z && z.run.status === 'done' ? z : undefined;
    });
    expect(quiz.questions.map((q) => q.kind)).toEqual(['choice', 'order', 'interactive-html']);
    for (const q of quiz.questions) {
      const key = quiz.keys[q.id] as QuizKey;
      const answer =
        key.kind === 'choice'
          ? { kind: 'choice', optionId: key.correct }
          : key.kind === 'order'
            ? { kind: 'order', itemIds: key.order }
            : key.kind === 'interactive-html' && key.check.type === 'equals'
              ? { kind: 'interactive-html', value: key.check.value }
              : undefined;
      expect(answer).toBeDefined();
      expectStatus(
        await storyCall(
          server,
          'POST',
          `/api/stories/${s.id}/quizzes/${quizId}/questions/${q.id}/answer`,
          { answer },
        ),
        200,
      );
    }
    const stored = space().stories.get(s.id)!.chapters[1]!;
    for (const q of stored.quizzes.find((z) => z.id === quizId)!.questions) {
      const a = q.attempts[0]!;
      expect(a.grading.status === 'graded' && a.grading.result.verdict).toBe('correct');
    }
    expect(stored.verifiedAt).toBeDefined();
    // The general quiz has no code: no diagram refs anywhere.
    expect(JSON.stringify(stored.quizzes)).not.toContain('"path"');
  });
});

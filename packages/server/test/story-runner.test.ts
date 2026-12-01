/** StoryRunner / StoryService intents: retry table, setCurrent, gating with kept content, priorities. */
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { QUIZ_ERRORS, quizRoomForMore } from '@codesplainer/shared';
import type { StoryChangeSet, StoryView, Workspace } from '@codesplainer/shared';
import { AgentError, type AgentRunResult } from '../src/agents/types';
import { StoryRunError } from '../src/stories/errors';
import { maskRunError, maskWarning } from '../src/stories/runner';
import { unsupportedKiroError } from '../src/agents/providers/kiro';
import { outlineLanguageLint, PLACEHOLDER_ERROR } from '../src/stories/apply';
import type { StoryTask } from '../src/stories/task';
import { STORY_EXAMPLES } from '../src/agents/story-examples';
import { buildRepairPrompt } from '../src/agents/prompt';
import { kiroSample } from '../../shared/test/fixtures/kiro';
import {
  call,
  createStory,
  createWorkspace,
  expectStatus,
  fakeProvider,
  getStory,
  hang,
  makeProject,
  removeDir,
  startServer,
  storyAnswer,
  storyCall,
  storyOutput,
  waitFor,
  waitForStory,
  withRepair,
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
  await call(server, 'PUT', '/api/settings', { maxConcurrentJobs: 2 });
});

afterAll(async () => {
  await server.close();
  await removeDir(server.dataDir);
  await removeDir(project);
});

const newStory = () =>
  createStory(server, { workspaceId: ws.id, question: 'How?', provider: 'claude' });
const url = (s: StoryView, rest: string) => `/api/stories/${s.id}${rest}`;
const ready = async () =>
  waitForStory(server, (await newStory()).id, (v) => v.chapters[1]?.run.status === 'done');
type ErrorBody = { error: { code: string; message: string } };

describe('retry rules', () => {
  it('a done chapter → 409; the outline needs discardChapters when chapters exist', async () => {
    const s = await ready();
    const ch = s.chapters[0]!;
    const res = await storyCall<ErrorBody>(server, 'POST', url(s, `/runs/${ch.run.id}/retry`), {});
    expect(res.status).toBe(409);
    expect(res.json.error.message).toBe('Use Explain differently to regenerate.');
    const outline = await storyCall<ErrorBody>(
      server,
      'POST',
      url(s, `/runs/${s.outline.run!.id}/retry`),
      {},
    );
    expect(outline.status).toBe(409);
    expect(outline.json.error.code).toBe('chapters_exist');
    expect((await storyCall(server, 'POST', url(s, '/runs/nope/retry'), {})).status).toBe(404);
    expectStatus(
      await storyCall(server, 'POST', url(s, `/runs/${s.outline.run!.id}/retry`), {
        discardChapters: true,
      }),
      200,
    );
    const after = await waitForStory(
      server,
      s.id,
      (v) => v.outline.run?.attempt === 2 && v.outline.run.status === 'done',
    );
    expect(after.chapters.map((c) => c.id)).not.toContain(ch.id);
    expect(after.currentChapterId).toBe(after.chapters[0]!.id);
  });

  it('a failed follow-up retries and gets its answer; a done one → 409', async () => {
    const s = await ready();
    let fail = true;
    claude.behaveStory(async (req) => {
      if (req.purpose === 'story-followup' && fail) {
        fail = false;
        throw new AgentError('process', 'nope');
      }
      return storyAnswer(req, 9, 'claude');
    });
    const ch = s.chapters[0]!;
    expectStatus(
      await storyCall(server, 'POST', url(s, `/chapters/${ch.id}/ask`), { question: 'Why?' }),
      200,
    );
    const failed = await waitForStory(
      server,
      s.id,
      (v) => v.chapters[0]!.followUps[0]?.run.status === 'error',
    );
    const fu = failed.chapters[0]!.followUps[0]!;
    expect(fu.answer).toBeUndefined();
    expectStatus(await storyCall(server, 'POST', url(s, `/runs/${fu.run.id}/retry`), {}), 200);
    const done = await waitForStory(
      server,
      s.id,
      (v) => v.chapters[0]!.followUps[0]?.run.status === 'done',
    );
    expect(done.chapters[0]!.followUps[0]!.answer?.blocks.length).toBe(1);
    expect((await storyCall(server, 'POST', url(s, `/runs/${fu.run.id}/retry`), {})).status).toBe(
      409,
    );
  });

  it('regenerate: allowed for a failed chapter without content, 409 for an idle one', async () => {
    claude.behaveStory(async (req) => {
      if (req.purpose === 'story-chapter') throw new AgentError('process', 'nope');
      return storyAnswer(req, 1, 'claude');
    });
    const s = await waitForStory(
      server,
      (await newStory()).id,
      (v) => v.chapters[0]?.run.status === 'error',
    );
    const noContent = await storyCall<ErrorBody>(
      server,
      'PATCH',
      url(s, `/chapters/${s.chapters[0]!.id}`),
      {
        understood: true,
      },
    );
    expect(noContent.status).toBe(409);
    expect(noContent.json.error.message).toBe('This chapter has no content yet.');
    const idle = await storyCall<ErrorBody>(
      server,
      'POST',
      url(s, `/chapters/${s.chapters[2]!.id}/regenerate`),
      {
        variant: 'different',
      },
    );
    expect(idle.status).toBe(409);
    expect(idle.json.error.message).toBe("This chapter hasn't been generated yet.");
    claude.reset();
    expectStatus(
      await storyCall(server, 'POST', url(s, `/chapters/${s.chapters[0]!.id}/regenerate`), {
        variant: 'simpler',
      }),
      200,
    );
    const done = await waitForStory(server, s.id, (v) => v.chapters[0]!.run.status === 'done');
    expect(done.chapters[0]!.run.detail).toBe('simple');
    const last = claude.storyRequests
      .filter(
        (r) =>
          'chapterId' in r.storyTask.target && r.storyTask.target.chapterId === s.chapters[0]!.id,
      )
      .pop()!;
    expect(last.prompt.user).toContain('# Previous version\nExplain it more simply');
  });
});

describe('moving the reader', () => {
  it('PATCH to an idle chapter enqueues it; PATCH to the current one is a no-op; {} → 400', async () => {
    const s = await ready();
    const same = expectStatus(
      await storyCall<StoryChangeSet>(server, 'PATCH', url(s, ''), {
        currentChapterId: s.chapters[0]!.id,
      }),
      200,
    );
    expect(same.revision).toBe((await getStory(server, s.id)).revision);
    const res = await storyCall<ErrorBody>(server, 'PATCH', url(s, ''), {});
    expect(res.status).toBe(400);
    expect(res.json.error.message).toMatch(/Nothing to change/);
    expect(
      (await storyCall(server, 'PATCH', url(s, ''), { currentChapterId: 'nope' })).status,
    ).toBe(404);
    const moved = expectStatus(
      await storyCall<StoryChangeSet>(server, 'PATCH', url(s, ''), {
        currentChapterId: s.chapters[2]!.id,
      }),
      200,
    );
    const head = moved.changes[0];
    expect(head?.kind === 'head' && head.head.chapters[2]!.run.status).toBe('queued');
    expect(head?.kind === 'head' && head.head.chapters[2]!.run.priority).toBe('user');
    await waitForStory(server, s.id, (v) => v.chapters[2]!.run.status === 'done');
  });

  it('mark understood → the next chapter that is not understood; undo', async () => {
    const s = await ready();
    const res = expectStatus(
      await storyCall<StoryChangeSet>(server, 'PATCH', url(s, `/chapters/${s.chapters[0]!.id}`), {
        understood: true,
      }),
      200,
    );
    const head = res.changes[0];
    expect(head?.kind === 'head' && head.head.currentChapterId).toBe(s.chapters[1]!.id);
    expectStatus(
      await storyCall(server, 'PATCH', url(s, `/chapters/${s.chapters[0]!.id}`), {
        understood: false,
      }),
      200,
    );
    expect((await getStory(server, s.id)).chapters[0]!.understoodAt).toBeUndefined();
  });

  it('a waiting prefetch job is promoted when its chapter becomes current', async () => {
    await call(server, 'PUT', '/api/settings', { maxConcurrentJobs: 1 });
    let block = false;
    claude.behaveStory(async (req) => {
      if (block) return hang(req);
      return storyAnswer(req, 1, 'claude');
    });
    const s = await waitForStory(
      server,
      (await newStory()).id,
      (v) => v.chapters[1]?.run.status === 'done',
    );
    block = true;
    // Occupy the only slot, then queue chapter 3 as prefetch behind it.
    const other = await newStory();
    await waitForStory(server, other.id, (v) => v.outline.run?.status === 'running');
    expectStatus(
      await storyCall(server, 'PATCH', url(s, `/chapters/${s.chapters[0]!.id}`), {
        understood: true,
      }),
      200,
    );
    const queued = await getStory(server, s.id);
    expect(queued.chapters[2]!.run).toMatchObject({ status: 'queued', priority: 'prefetch' });
    expect(queued.chapters[2]!.run.queuedAt).toBeDefined();
    expectStatus(
      await storyCall(server, 'PATCH', url(s, ''), { currentChapterId: s.chapters[2]!.id }),
      200,
    );
    expect((await getStory(server, s.id)).chapters[2]!.run.priority).toBe('user');
  });
});

describe('gating while a rewrite is pending', () => {
  it('blocks chapter actions while rewriting, keeps old content and allows them after a failure', async () => {
    const s = await ready();
    const ch = s.chapters[0]!;
    const before = ch.content;
    claude.behaveStory(hang);
    expectStatus(
      await storyCall(server, 'POST', url(s, `/chapters/${ch.id}/regenerate`), {
        variant: 'different',
      }),
      200,
    );
    const pending = await getStory(server, s.id);
    expect(pending.chapters[0]!.content).toEqual(before);
    const u = await storyCall<ErrorBody>(server, 'PATCH', url(s, `/chapters/${ch.id}`), {
      understood: true,
    });
    expect(u.status).toBe(409);
    expect(u.json.error.message).toBe('This chapter is being rewritten.');
    expect(
      (await storyCall(server, 'POST', url(s, `/chapters/${ch.id}/ask`), { question: 'Q' })).status,
    ).toBe(409);
    expect(
      (
        await storyCall(server, 'POST', url(s, `/chapters/${ch.id}/regenerate`), {
          variant: 'simpler',
        })
      ).status,
    ).toBe(409);
    claude.behaveStory(async () => {
      throw new AgentError('process', 'rewrite failed');
    });
    expectStatus(
      await storyCall(server, 'POST', url(s, `/runs/${pending.chapters[0]!.run.id}/cancel`)),
      200,
    );
    const failed = await getStory(server, s.id);
    expect(failed.chapters[0]!.run.status).toBe('cancelled');
    expect(failed.chapters[0]!.content).toEqual(before);
    expectStatus(
      await storyCall(server, 'PATCH', url(s, `/chapters/${ch.id}`), { understood: true }),
      200,
    );
    expectStatus(
      await storyCall(server, 'POST', url(s, `/chapters/${ch.id}/ask`), { question: 'Q' }),
      200,
    );
  });

  it('caps follow-ups at 50 and rejects empty questions', async () => {
    const s = await ready();
    const ch = s.chapters[0]!;
    expect(
      (await storyCall(server, 'POST', url(s, `/chapters/${ch.id}/ask`), { question: '  ' }))
        .status,
    ).toBe(400);
    const story = server.ctx.stores.profiles.space('default')!.stories.get(s.id)!;
    const tx = server.ctx.storyRunner.begin(story);
    for (let i = 0; i < 50; i++)
      story.chapters[0]!.followUps.push({
        id: `f${i}`,
        question: 'Q',
        run: { ...story.chapters[0]!.run, id: `fr${i}`, purpose: 'story-followup' },
        answer: { blocks: [{ type: 'prose', id: 'b1', markdown: 'A' }] },
        chapterVersion: 1,
      });
    tx.commit();
    const res = await storyCall<ErrorBody>(server, 'POST', url(s, `/chapters/${ch.id}/ask`), {
      question: 'One more',
    });
    expect(res.status).toBe(409);
  });
});

describe('masking of quiz and grading runs (R4#1, R5#1)', () => {
  const quote = 'Question 1: option "zod schemas" is marked correct twice';
  const repairWarnings = [
    `First answer was invalid (${quote}); asked for a fix.`,
    'Answer still invalid after the repair round: zod schemas',
  ];

  it('maskWarning masks both repair formats and nothing else', () => {
    expect(maskWarning(repairWarnings[0]!)).toBe('First answer was invalid; asked for a fix.');
    expect(maskWarning(repairWarnings[1]!)).toBe('Answer still invalid after the repair round.');
    const other = 'Could not fork the parent session; started a fresh one.';
    expect(maskWarning(other)).toBe(other);
  });

  it('maskRunError replaces provider texts for quiz and grading runs only', () => {
    const e = new AgentError('process', 'Claude Code failed: x');
    expect(maskRunError('story-chapter', e, 'Claude Code')).toBe('Claude Code failed: x');
    expect(maskRunError('story-quiz', e, 'Claude Code')).toBe(
      'Claude Code failed (process). Retry, or try another provider.',
    );
    for (const safe of [
      new AgentError('timeout', 'Timed out'),
      new AgentError('unavailable', 'Not installed'),
      new StoryRunError('The answer is not a valid quiz: No valid question.'),
    ])
      expect(maskRunError('story-quiz', safe, 'Claude Code')).toBe(safe.message);
    // An outdated Kiro CLI: built from the version only, shown unmasked (L2).
    const outdated = unsupportedKiroError('1.27.1');
    expect(maskRunError('story-quiz', outdated, 'Kiro CLI')).toBe(outdated.message);
    expect(outdated.message).toContain('kiro-cli update');
    expect(maskRunError('story-grade', new Error('boom'), 'Codex')).toBe(
      'Codex failed (internal). Retry, or try another provider.',
    );
  });

  it('a quiz run failing with partial warnings stores only masked ones; a chapter run keeps them', async () => {
    const reject = () =>
      Promise.reject(
        new AgentError('parse', 'Bad answer with zod schemas', { warnings: repairWarnings }),
      );
    claude.behaveStory((req) =>
      req.purpose === 'story-quiz' ? reject() : Promise.resolve(storyAnswer(req, 1, 'claude')),
    );
    const s = await waitForStory(
      server,
      (await newStory()).id,
      (v) => v.chapters[0]?.run.status === 'done',
    );
    const ch = s.chapters[0]!;
    expectStatus(await storyCall(server, 'POST', url(s, `/chapters/${ch.id}/quizzes`), {}), 200);
    const failed = await waitForStory(server, s.id, (v) =>
      ['error', 'cancelled'].includes(v.chapters[0]?.quizzes[0]?.run.status ?? ''),
    );
    const run = failed.chapters[0]!.quizzes[0]!.run;
    expect(run.warnings).toEqual([
      'First answer was invalid; asked for a fix.',
      'Answer still invalid after the repair round.',
    ]);
    expect(run.error).toBe(
      'Claude Code returned an unreadable answer (parse). Retry, or try another provider.',
    );
    // The full message is kept behind the raw gate (a failed quiz has no questions: readable).
    const raw = expectStatus(
      await storyCall<{ text: string }>(server, 'GET', url(s, `/runs/${run.id}/raw`)),
      200,
    );
    expect(raw.text.startsWith('Error: Bad answer with zod schemas')).toBe(true);
    // A chapter run failing the same way keeps its warnings.
    claude.behaveStory(() => reject());
    expectStatus(
      await storyCall(server, 'POST', url(s, `/chapters/${ch.id}/regenerate`), {
        variant: 'different',
      }),
      200,
    );
    const ch0 = await waitForStory(server, s.id, (v) => v.chapters[0]?.run.status === 'error');
    expect(ch0.chapters[0]!.run.warnings).toEqual(repairWarnings);
    expect(ch0.chapters[0]!.run.error).toBe('Bad answer with zod schemas');
  });

  it('a quiz run with questions (done) and a revealed grading can’t be retried', async () => {
    claude.behaveStory((req) =>
      Promise.resolve(
        req.purpose === 'story-quiz'
          ? ({
              output: {
                questions: [
                  {
                    kind: 'choice',
                    concept: 'X',
                    whyHard: 'Tricky.',
                    prompt: 'Pick one.',
                    options: [
                      { label: 'yes', correct: true },
                      { label: 'no', correct: false },
                    ],
                    explanation: 'Because.',
                  },
                ],
              },
              usage: {},
              warnings: [],
            } as unknown as AgentRunResult)
          : storyAnswer(req, 1, 'claude'),
      ),
    );
    const s = await waitForStory(
      server,
      (await newStory()).id,
      (v) => v.chapters[0]?.run.status === 'done',
    );
    const ch = s.chapters[0]!;
    expectStatus(await storyCall(server, 'POST', url(s, `/chapters/${ch.id}/quizzes`), {}), 200);
    const done = await waitForStory(
      server,
      s.id,
      (v) => v.chapters[0]?.quizzes[0]?.run.status === 'done',
    );
    const quiz = done.chapters[0]!.quizzes[0]!;
    const retry = await storyCall<ErrorBody>(
      server,
      'POST',
      url(s, `/runs/${quiz.run.id}/retry`),
      {},
    );
    expect(retry.status).toBe(409);
  });
});

describe('lint: placeholders left from # Answer shape', () => {
  it('an outline copying the example gets one repair round; the fixed answer is applied', async () => {
    const errors: string[] = [];
    const repair = withRepair(
      () => structuredClone(STORY_EXAMPLES['story-outline']),
      (req) => storyOutput(req, 1),
      errors,
    );
    claude.behaveStory((req) =>
      req.purpose === 'story-outline'
        ? repair(req)
        : Promise.resolve(storyAnswer(req, 1, 'claude')),
    );
    const s = await waitForStory(
      server,
      (await newStory()).id,
      (v) => v.outline.run?.status === 'done' && v.chapters.length > 0,
    );
    expect(errors).toEqual([PLACEHOLDER_ERROR]);
    expect(s.chapters.map((c) => c.title)).toEqual([
      'First chapter',
      'Second chapter',
      'Third chapter',
    ]);
    expect(s.outline.run?.warnings).toContain(
      `First answer was invalid (${PLACEHOLDER_ERROR}); asked for a fix.`,
    );
  });

  it('a quiz copying the example gets the fixed reason; the stored warning is masked', async () => {
    const errors: string[] = [];
    const valid = {
      questions: [
        {
          kind: 'choice',
          concept: { key: 'x', label: 'X' },
          whyHard: 'Tricky.',
          prompt: 'Pick one.',
          options: [
            { label: 'yes', correct: true },
            { label: 'no', correct: false },
          ],
          explanation: 'Because.',
        },
      ],
    };
    const repair = withRepair(
      () => structuredClone(STORY_EXAMPLES['story-quiz']),
      () => valid,
      errors,
    );
    claude.behaveStory((req) =>
      req.purpose === 'story-quiz' ? repair(req) : Promise.resolve(storyAnswer(req, 1, 'claude')),
    );
    const s = await waitForStory(
      server,
      (await newStory()).id,
      (v) => v.chapters[0]?.run.status === 'done',
    );
    const ch = s.chapters[0]!;
    expectStatus(await storyCall(server, 'POST', url(s, `/chapters/${ch.id}/quizzes`), {}), 200);
    const done = await waitForStory(
      server,
      s.id,
      (v) => v.chapters[0]?.quizzes[0]?.run.status === 'done',
    );
    expect(errors).toEqual(['Question 1: it still contains a placeholder.']);
    const quiz = done.chapters[0]!.quizzes[0]!;
    expect(quiz.run.warnings).toEqual(['First answer was invalid; asked for a fix.']);
    expect(quiz.questions[0]?.prompt).toBe('Pick one.');
  });
});

describe('answer language (H2)', () => {
  const QUESTION = 'How does a question become a diagram, from the ask bar to the stored entry?';
  const languageLine = (text: string) =>
    text.match(/# Language\nWrite every learner-facing string in ([^:]+):/)?.[1];

  it('names English for the English question; a German follow-up never switches it silently', async () => {
    const s = await waitForStory(
      server,
      (await createStory(server, { workspaceId: ws.id, question: QUESTION, provider: 'claude' }))
        .id,
      (v) => v.chapters[0]?.run.status === 'done',
    );
    const outline = claude.storyRequests.find(
      (r) => r.purpose === 'story-outline' && r.storyTask.story.id === s.id,
    )!;
    expect(languageLine(outline.prompt.user)).toBe('English');
    expect(outline.prompt.user).toContain('- Answer language: English.');
    const ch = s.chapters[0]!;
    const ask = async (question: string) => {
      expectStatus(
        await storyCall(server, 'POST', url(s, `/chapters/${ch.id}/ask`), { question }),
        200,
      );
      const done = await waitForStory(server, s.id, (v) =>
        v.chapters[0]!.followUps.every((f) => f.run.status === 'done'),
      );
      const req = claude.storyRequests.filter(
        (r) => r.purpose === 'story-followup' && r.storyTask.story.id === s.id,
      );
      return { done, prompt: req[req.length - 1]!.prompt.user };
    };
    expect(languageLine((await ask('Why?')).prompt)).toBe('English');
    const last = await ask('How does the queue pick the next job?');
    expect(languageLine(last.prompt)).toBe('English');
    expect(last.done.language?.detected).toBe('English');
  });

  it('an explicit request wins over the setting and stays in force', async () => {
    await call(server, 'PUT', '/api/settings', { answerLanguage: 'French' });
    try {
      const s = await waitForStory(
        server,
        (
          await createStory(server, {
            workspaceId: ws.id,
            question: 'Explain how saving works, in Czech',
            provider: 'claude',
          })
        ).id,
        (v) => v.chapters[0]?.run.status === 'done',
      );
      const chapterReq = claude.storyRequests.find(
        (r) => r.purpose === 'story-chapter' && r.storyTask.story.id === s.id,
      )!;
      expect(languageLine(chapterReq.prompt.user)).toBe('Czech');
    } finally {
      await call(server, 'PUT', '/api/settings', { answerLanguage: '' });
    }
  });

  it('a German outline for an English question gets one repair round (real Kiro sample)', async () => {
    const errors: string[] = [];
    const repair = withRepair(
      () => kiroSample('outline-code-de.json'),
      (req) => storyOutput(req, 1),
      errors,
    );
    claude.behaveStory((req) =>
      req.purpose === 'story-outline'
        ? repair(req)
        : Promise.resolve(storyAnswer(req, 1, 'claude')),
    );
    const s = await waitForStory(
      server,
      (await createStory(server, { workspaceId: ws.id, question: QUESTION, provider: 'claude' }))
        .id,
      (v) => v.outline.run?.status === 'done' && v.chapters.length > 0,
    );
    expect(errors).toEqual(['Write every title, goal and why in English.']);
    expect(s.chapters[0]?.title).toBe('First chapter');
  });

  it('an English outline with articles and possessives passes the language lint', () => {
    const task = {
      story: { question: QUESTION, language: { detected: 'English' } },
      settings: { answerLanguage: '' },
    } as unknown as StoryTask;
    const outline = {
      title: "The big picture: a question's journey",
      chapters: [
        {
          title: "A server's role in a client's request",
          goal: 'Is a socket a file or a port?',
          why: 'A request is a message, not a call.',
        },
      ],
    } as Parameters<typeof outlineLanguageLint>[0];
    expect(outlineLanguageLint(outline, task)).toBeUndefined();
  });
});

describe('broken playground scripts (H3)', () => {
  type Sample = { blocks: { type: string; html: string }[] };
  const broken = () => kiroSample<Sample>('followup-playground-broken.json');
  const fixed = () => {
    const sample = broken();
    for (const b of sample.blocks)
      if (b.html)
        b.html = b.html.replace(
          /'([^'\n]*)\n([^']*)'/g,
          (_x, a: string, c: string) => `'${a}\\n${c}'`,
        );
    return sample;
  };
  const withChapter = async () =>
    waitForStory(server, (await newStory()).id, (v) => v.chapters[0]?.run.status === 'done');
  const askOnce = async (s: StoryView) => {
    const ch = s.chapters[0]!;
    expectStatus(
      await storyCall(server, 'POST', url(s, `/chapters/${ch.id}/ask`), {
        question: 'Can I step an entry through its statuses?',
      }),
      200,
    );
    return (
      await waitForStory(server, s.id, (v) => v.chapters[0]!.followUps[0]?.run.status === 'done')
    ).chapters[0]!.followUps[0]!;
  };

  it('a follow-up with the real broken playground gets a repair round; the fix is applied', async () => {
    const errors: string[] = [];
    const repair = withRepair(broken, fixed, errors);
    claude.behaveStory((req) =>
      req.purpose === 'story-followup'
        ? repair(req)
        : Promise.resolve(storyAnswer(req, 1, 'claude')),
    );
    const f = await askOnce(await withChapter());
    expect(errors).toHaveLength(1);
    expect(errors[0]).toMatch(
      /^Block 2 \(playground "[^"]+"\): its script has a syntax error at line \d+ \(Invalid or unexpected token\)\. Inside JavaScript strings never put a raw line break/,
    );
    // The code block points at a file of the real repo, absent here.
    expect(f.answer?.blocks.map((b) => b.type)).toEqual(['prose', 'playground', 'prose']);
  });

  it('a playground still broken after the repair is dropped with a warning; the prose stays', async () => {
    claude.behaveStory((req) =>
      req.purpose === 'story-followup'
        ? withRepair(broken, broken)(req)
        : Promise.resolve(storyAnswer(req, 1, 'claude')),
    );
    const f = await askOnce(await withChapter());
    // The sample's playground has no title: the normaliser's default.
    expect(f.run.warnings).toContain(
      'Visualisation "Playground": removed, its script has a syntax error.',
    );
    expect(f.answer?.blocks.map((b) => b.type)).not.toContain('playground');
    expect(f.answer?.blocks[0]?.type).toBe('prose');
  });

  it('a quiz widget that does not parse gets the fixed reason only, never the V8 text', async () => {
    const widget = (html: string) => ({
      questions: [
        {
          kind: 'interactive-html',
          concept: { key: 'w', label: 'Widget' },
          whyHard: 'Tricky.',
          prompt: 'Set the slider.',
          html,
          title: 'Slider',
          check: { type: 'equals', value: '3' },
          explanation: 'Because.',
        },
        {
          kind: 'choice',
          concept: { key: 'x', label: 'X' },
          whyHard: 'Tricky.',
          prompt: 'Pick one.',
          options: [
            { label: 'yes', correct: true },
            { label: 'no', correct: false },
          ],
          explanation: 'Because.',
        },
      ],
    });
    const bad = "<script>var secretToken = 'a\nb';</script>";
    const errors: string[] = [];
    claude.behaveStory((req) =>
      req.purpose === 'story-quiz'
        ? withRepair(
            () => widget(bad),
            () => widget(bad),
            errors,
          )(req)
        : Promise.resolve(storyAnswer(req, 1, 'claude')),
    );
    const s = await withChapter();
    const ch = s.chapters[0]!;
    expectStatus(await storyCall(server, 'POST', url(s, `/chapters/${ch.id}/quizzes`), {}), 200);
    const done = await waitForStory(
      server,
      s.id,
      (v) => v.chapters[0]?.quizzes[0]?.run.status === 'done',
    );
    expect(errors).toEqual([
      'Question 1: the widget script has a syntax error.',
      'Question 1: the widget script has a syntax error.',
    ]);
    const quiz = done.chapters[0]!.quizzes[0]!;
    expect(quiz.questions.map((q) => q.kind)).toEqual(['choice']);
    expect(quiz.run.warnings).toContain(
      'Question 1: dropped, the widget script has a syntax error.',
    );
    const text = JSON.stringify(quiz.run);
    expect(text).not.toContain('Invalid or unexpected token');
    expect(text).not.toContain('secretToken');
  });
});

describe('dropped quiz questions (polish 2)', () => {
  const SECRET = ['Zebra-prompt-417', 'omega-correct-label', 'omega-wrong-label', 'kept-answer-88'];
  const choice = (n: number, label: string) => ({
    kind: 'choice',
    concept: { key: `c${n}`, label: `Concept ${n}` },
    whyHard: 'Tricky.',
    prompt: `Pick option ${n}.`,
    options: [
      { label, correct: true },
      { label: `wrong ${n}`, correct: false, whyWrong: 'Not this one.' },
    ],
    explanation: 'Because.',
  });
  // Question 2 has no correct option: the normaliser can't use it.
  const broken = {
    kind: 'choice',
    concept: { key: 'omega', label: 'Omega' },
    whyHard: 'Tricky.',
    prompt: SECRET[0],
    options: [
      { label: SECRET[1], correct: false },
      { label: SECRET[2], correct: false },
    ],
    explanation: 'Because.',
  };
  const withBroken = () => ({ questions: [choice(1, SECRET[3]!), broken, choice(3, 'third')] });
  const allValid = () => ({
    questions: [choice(1, SECRET[3]!), choice(2, 'second'), choice(3, 'third')],
  });
  const REPAIR = `Question 2: ${QUIZ_ERRORS.reasons.noCorrect}. ${QUIZ_ERRORS.fixDropped}`;
  const quizReady = async () => {
    const s = await waitForStory(
      server,
      (await newStory()).id,
      (v) => v.chapters[0]?.run.status === 'done',
    );
    const ch = s.chapters[0]!;
    expectStatus(await storyCall(server, 'POST', url(s, `/chapters/${ch.id}/quizzes`), {}), 200);
    const done = await waitForStory(
      server,
      s.id,
      (v) => v.chapters[0]?.quizzes[0]?.run.status === 'done',
    );
    return { s: done, ch, quiz: done.chapters[0]!.quizzes[0]! };
  };
  /** Text of the dropped question, or the key of a kept one (its option labels are public). */
  const leaks = (text: string, kept = false) =>
    SECRET.filter((t) => text.includes(t) && !(kept && t === SECRET[3]));

  it('a broken question is repairable: the repair round asks with fixed sentences only', async () => {
    const errors: string[] = [];
    claude.behaveStory((req) =>
      req.purpose === 'story-quiz'
        ? withRepair(withBroken, allValid, errors)(req)
        : Promise.resolve(storyAnswer(req, 1, 'claude')),
    );
    const { s, quiz } = await quizReady();
    expect(errors).toEqual([REPAIR]);
    expect(leaks(errors.join(' '))).toEqual([]);
    expect(quiz.questions).toHaveLength(3);
    expect(quiz.skipped).toBeUndefined();
    expect(quiz.run.warnings).toEqual(['First answer was invalid; asked for a fix.']);
    // The quiz prompt's repair request would quote exactly this error (buildRepairPrompt).
    expect(buildRepairPrompt(REPAIR)).not.toMatch(/Zebra|omega|kept-answer/);
    expect(leaks(JSON.stringify(quiz.run.warnings))).toEqual([]);
    expect(leaks(JSON.stringify(await getStory(server, s.id)), true)).toEqual([]);
  });

  it('still broken after the repair: skipped (counted), masked warnings, Add another question once', async () => {
    const errors: string[] = [];
    claude.behaveStory((req) =>
      req.purpose === 'story-quiz'
        ? withRepair(withBroken, withBroken, errors)(req)
        : Promise.resolve(storyAnswer(req, 1, 'claude')),
    );
    const { s, ch, quiz } = await quizReady();
    expect(errors).toEqual([REPAIR, REPAIR]);
    expect(quiz.questions).toHaveLength(2);
    expect(quiz.skipped).toBe(1);
    expect(quizRoomForMore(quiz)).toBe(1);
    expect(quiz.run.warnings).toEqual([
      'Question 2: the correct option is missing; dropped.',
      'First answer was invalid; asked for a fix.',
      'Answer still invalid after the repair round.',
    ]);
    // No warning names a question's text or key; the dropped question is in no view text.
    expect(leaks(JSON.stringify(quiz.run.warnings))).toEqual([]);
    expect(leaks(JSON.stringify(await getStory(server, s.id)), true)).toEqual([]);

    const set = expectStatus(
      await storyCall<StoryChangeSet>(server, 'POST', url(s, `/chapters/${ch.id}/quizzes`), {
        extraFor: quiz.id,
      }),
      200,
    );
    const quizzes = set.changes.flatMap((c) => (c.kind === 'quiz' ? [c.quiz] : []));
    expect(quizzes.find((z) => z.id === quiz.id)?.added).toBe(1);
    const extra = quizzes.find((z) => z.id !== quiz.id)!;
    expect(extra).toMatchObject({ origin: 'another', count: 1 });
    await waitForStory(server, s.id, (v) =>
      v.chapters[0]!.quizzes.some((z) => z.id === extra.id && z.run.status === 'done'),
    );
    // One extra question per skipped one.
    const again = await storyCall<ErrorBody>(server, 'POST', url(s, `/chapters/${ch.id}/quizzes`), {
      extraFor: quiz.id,
    });
    expect(again.status).toBe(409);
    const unknown = await storyCall(server, 'POST', url(s, `/chapters/${ch.id}/quizzes`), {
      extraFor: 'nope',
    });
    expect(unknown.status).toBe(404);
    const both = await storyCall(server, 'POST', url(s, `/chapters/${ch.id}/quizzes`), {
      extraFor: quiz.id,
      focus: { key: 'x', label: 'X' },
    });
    expect(both.status).toBe(400);
  });

  it('no repair when the quiz still has every question it asked for', async () => {
    const errors: string[] = [];
    claude.behaveStory((req) =>
      req.purpose === 'story-quiz'
        ? withRepair(
            () => ({ questions: [...withBroken().questions, choice(4, 'fourth'), choice(5, 'x')] }),
            allValid,
            errors,
          )(req)
        : Promise.resolve(storyAnswer(req, 1, 'claude')),
    );
    const { quiz } = await quizReady();
    expect(errors).toEqual([]);
    expect(quiz.questions).toHaveLength(4);
    expect(quiz.skipped).toBe(1);
    expect(quizRoomForMore(quiz)).toBe(0);
  });
});

describe('multi-select calibration of a real Kiro round (M2)', () => {
  it('"Which of these terms have you met?" records every picked concept', async () => {
    const profile = expectStatus(
      await call<{ id: string }>(server, 'POST', '/api/profiles', { name: 'Multi learner' }),
      201,
    ).id;
    try {
      let rounds = 0;
      claude.behaveStory((req) =>
        Promise.resolve(
          req.purpose === 'story-calibration' && rounds++ === 0
            ? {
                output: kiroSample('calibration-multi-tcp.json'),
                rawText: '',
                usage: {},
                warnings: [],
              }
            : storyAnswer(req, 1, 'claude'),
        ),
      );
      const created = expectStatus(
        await storyCall<StoryView>(
          server,
          'POST',
          '/api/stories',
          {
            kind: 'general',
            question: 'How does TCP congestion control work?',
            provider: 'claude',
            calibrate: true,
          },
          profile,
        ),
        201,
      );
      const s = await waitForStory(
        server,
        created.id,
        (v) => v.calibration.rounds[0]?.run.status === 'done',
        profile,
      );
      const round = s.calibration.rounds[0]!;
      const multi = round.questions[2]!;
      expect(multi.kind).toBe('multi');
      const ids = [
        'Congestion window (cwnd)',
        'AIMD (additive increase, multiplicative decrease)',
        'CUBIC or BBR',
      ].map((label) => multi.options.find((o) => o.label === label)!.id);
      expectStatus(
        await storyCall(
          server,
          'POST',
          url(s, '/calibration'),
          {
            roundId: round.id,
            answers: round.questions.map((q) =>
              q.id === multi.id
                ? { questionId: q.id, optionIds: ids, skipped: false }
                : { questionId: q.id, optionIds: [], skipped: true },
            ),
          },
          profile,
        ),
        200,
      );
      const knowledge = await waitFor(async () => {
        const k = expectStatus(
          await storyCall<{ entries: { key: string; level: string }[] }>(
            server,
            'GET',
            '/api/knowledge',
            undefined,
            profile,
          ),
          200,
        );
        return k.entries.length >= 3 ? k : undefined;
      });
      expect(knowledge.entries.map((e) => `${e.key}:${e.level}`).sort()).toEqual([
        'aimd:idea',
        'cubic-bbr:idea',
        'cwnd:idea',
      ]);
    } finally {
      expectStatus(await call(server, 'DELETE', `/api/profiles/${profile}`), 200);
    }
  });
});

const QUESTION_M3 = 'How does a question become a diagram, from the ask bar to the stored entry?';

describe('concepts declared by key only (M3)', () => {
  it('chips, explains and inferred entries get real labels (real Kiro chapter)', async () => {
    const profile = expectStatus(
      await call<{ id: string }>(server, 'POST', '/api/profiles', { name: 'Label learner' }),
      201,
    ).id;
    try {
      let rounds = 0;
      claude.behaveStory((req) => {
        const sample =
          req.purpose === 'story-calibration' && rounds++ === 0
            ? kiroSample('calibration-round1.json')
            : req.storyTask.target.purpose === 'story-chapter' &&
                req.storyTask.story.chapters[0]?.id === req.storyTask.target.chapterId
              ? kiroSample('chapter-code-3.json')
              : undefined;
        return Promise.resolve(
          sample
            ? { output: sample, rawText: '', usage: {}, warnings: [] }
            : storyAnswer(req, 1, 'claude'),
        );
      });
      const created = expectStatus(
        await storyCall<StoryView>(
          server,
          'POST',
          '/api/stories',
          { workspaceId: ws.id, question: QUESTION_M3, provider: 'claude', calibrate: true },
          profile,
        ),
        201,
      );
      const asked = await waitForStory(
        server,
        created.id,
        (v) => v.calibration.rounds[0]?.run.status === 'done',
        profile,
      );
      const round = asked.calibration.rounds[0]!;
      const http = round.questions.find((q) => q.concept.key === 'http-api')!;
      expect(http.concept.label).toBe('HTTP/REST APIs');
      expectStatus(
        await storyCall(
          server,
          'POST',
          url(asked, '/calibration'),
          {
            roundId: round.id,
            answers: round.questions.map((q) =>
              q.id === http.id
                ? { questionId: q.id, optionIds: [q.options[3]!.id], skipped: false }
                : { questionId: q.id, optionIds: [], skipped: true },
            ),
          },
          profile,
        ),
        200,
      );
      const s = await waitForStory(
        server,
        created.id,
        (v) => v.chapters[0]?.run.status === 'done',
        profile,
      );
      const ch = s.chapters[0]!;
      const chips = s.assumptions.filter((a) => a.scope === ch.id);
      expect(Object.fromEntries(chips.map((a) => [a.key, a.label]))).toEqual({
        'http-api': 'HTTP/REST APIs',
        'async-promises': 'async promises',
        sse: 'Server-Sent Events',
        // task-list-workers is also in the chapter's explains: explained, not assumed (M8).
        'request-origin': 'request origin',
      });
      // job-queue: the label of the calibration question; task-list-workers: the slug in words.
      expect(ch.explains).toEqual([
        { key: 'job-queue', label: 'Job queues' },
        { key: 'task-list-workers', label: 'task list workers' },
      ]);
      const k = await waitFor(async () => {
        const v = expectStatus(
          await storyCall<{ entries: { key: string; label: string }[] }>(
            server,
            'GET',
            '/api/knowledge',
            undefined,
            profile,
          ),
          200,
        );
        return v.entries.some((e) => e.key === 'async-promises') ? v : undefined;
      });
      const labels = Object.fromEntries(k.entries.map((e) => [e.key, e.label]));
      expect(labels['http-api']).toBe('HTTP/REST APIs');
      expect(labels['async-promises']).toBe('async promises');
    } finally {
      expectStatus(await call(server, 'DELETE', `/api/profiles/${profile}`), 200);
    }
  });
});

describe('assumption chips of outline and chapter (M8)', () => {
  const outlineWith = () => ({
    title: 'TCP congestion control',
    summary: 'How senders slow down.',
    prerequisites: [],
    chapters: [
      {
        title: 'Why congestion happens',
        goal: 'See why senders must slow down',
        why: 'It is the problem',
        assumes: [
          {
            key: 'tcp-reliability',
            label: 'TCP reliability',
            level: 'used',
            treatment: 'abbreviated',
          },
        ],
        explains: [{ key: 'congestion', label: 'Congestion' }],
      },
      {
        title: 'Validating answers',
        goal: 'See how answers are checked',
        why: 'Trust',
        assumes: [
          {
            key: 'runtime-validation-zod',
            label: 'Runtime validation',
            level: 'used',
            treatment: 'skipped',
          },
        ],
        explains: [{ key: 'runtime-validation-zod', label: 'Runtime validation' }],
      },
      {
        title: 'Third',
        goal: 'Learn the third thing',
        why: 'It matters',
        assumes: [],
        explains: [],
      },
    ],
    inferences: [],
  });
  let chapterAssumes: unknown[] = [];
  const chapterAnswer = () => ({
    status: 'content',
    summary: 'S',
    keyPoints: [],
    blocks: [{ type: 'prose', markdown: 'Text.' }],
    assumes: chapterAssumes,
    explains: [],
    suggestQuiz: false,
    questions: [],
    inferences: [],
  });
  const behave = () =>
    claude.behaveStory((req) =>
      Promise.resolve(
        req.purpose === 'story-outline'
          ? { output: outlineWith(), rawText: '', usage: {}, warnings: [] }
          : req.purpose === 'story-chapter'
            ? { output: chapterAnswer(), rawText: '', usage: {}, warnings: [] }
            : storyAnswer(req, 1, 'claude'),
      ),
    );
  const chipsOf = (s: StoryView, i: number) =>
    s.assumptions
      .filter((a) => a.scope === s.chapters[i]!.id)
      .map((a) => `${a.key}:${a.source ?? 'outline'}`)
      .sort();

  it('a chapter answering assumes [] keeps the outline chips; explained concepts are no chips', async () => {
    chapterAssumes = [];
    behave();
    const s = await waitForStory(
      server,
      (await newStory()).id,
      (v) => v.chapters[1]?.run.status === 'done',
    );
    expect(chipsOf(s, 0)).toEqual(['tcp-reliability:outline']);
    expect(chipsOf(s, 1)).toEqual([]);
    expect(s.outline.run?.warnings.join(' ')).not.toContain('runtime-validation-zod');
    expect(s.outline.run?.warnings.join(' ')).not.toContain('Runtime validation');
  });

  it('a regenerated chapter replaces its own records and keeps the outline ones', async () => {
    chapterAssumes = [
      { key: 'slow-start', label: 'Slow start', level: 'used', treatment: 'skipped' },
    ];
    behave();
    const s = await waitForStory(
      server,
      (await newStory()).id,
      (v) => v.chapters[0]?.run.status === 'done',
    );
    expect(chipsOf(s, 0)).toEqual(['slow-start:chapter', 'tcp-reliability:outline']);
    chapterAssumes = [
      { key: 'aimd', label: 'AIMD', level: 'used', treatment: 'skipped' },
      { key: 'tcp-reliability', label: 'TCP reliability', level: 'expert', treatment: 'skipped' },
    ];
    const ch = s.chapters[0]!;
    expectStatus(
      await storyCall(server, 'POST', url(s, `/chapters/${ch.id}/regenerate`), {
        variant: 'different',
      }),
      200,
    );
    const again = await waitForStory(
      server,
      s.id,
      (v) => v.chapters[0]?.run.status === 'done' && v.chapters[0]!.version === 2,
    );
    // The chapter re-declared tcp-reliability: its own declaration wins.
    expect(chipsOf(again, 0)).toEqual(['aimd:chapter', 'tcp-reliability:chapter']);
  });
});

/**
 * Control questions end to end (ACs 54-60): quizzes with the offline Demo provider and with
 * scripted fakes, typed and agent grading, re-explain / try another / move on, quiz evidence, and
 * the key-leak recorder (AC 55) over every response (downloads included), every SSE event, the
 * activity and raw routes and the knowledge route.
 */
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import {
  answerText,
  correctLabels,
  isQuestionClosed,
  namesAny,
  PROVIDER_LABELS,
  type KnowledgeView,
  type Quiz,
  type QuizAnswer,
  type QuizKey,
  type QuizQuestion,
  type Story,
  type StoryChangeSet,
  type StoryView,
  type UserProfile,
  type Workspace,
} from '@codesplainer/shared';
import { AgentError, type AgentRunResult, type StoryRunRequest } from '../src/agents/types';
import {
  call,
  createStory,
  createWorkspace,
  expectStatus,
  fakeProvider,
  hang,
  makeProject,
  recordEvents,
  removeDir,
  startServer,
  storyAnswer,
  storyCall,
  waitFor,
  waitForRun,
  type Res,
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

let profileCount = 0;
let testProfiles: string[] = [];
async function freshProfile(): Promise<string> {
  const res = await call<UserProfile>(server, 'POST', '/api/profiles', {
    name: `Quizzer ${++profileCount}`,
  });
  const id = expectStatus(res, 201).id;
  testProfiles.push(id);
  return id;
}
afterEach(async () => {
  claude.reset();
  for (const id of testProfiles)
    expectStatus(await call(server, 'DELETE', `/api/profiles/${id}`), 200);
  testProfiles = [];
});

type ErrorBody = { error: { code: string; message: string } };
const space = (p: string) => server.ctx.stores.profiles.space(p)!;
const stored = (p: string, id: string): Story => space(p).stories.get(id)!;

// ---- the recorder (AC 55) ------------------------------------------------------------------------

interface Recorder {
  /** storyCall that records the response body. */
  call<T = unknown>(
    method: 'GET' | 'POST' | 'PATCH' | 'DELETE',
    url: string,
    body?: unknown,
  ): Promise<Res<T>>;
  /** Scan everything recorded since the last checkpoint against the questions open now. */
  checkpoint(): Promise<void>;
  stop(): void;
  payloads: string[];
}

function recorder(p: string, storyId: () => string): Recorder {
  const events = recordEvents(server);
  const payloads: string[] = [];
  const knowledge: string[] = [];
  let scanned = 0;
  let scannedEvents = 0;
  const rec: Recorder = {
    payloads,
    async call<T>(method: 'GET' | 'POST' | 'PATCH' | 'DELETE', url: string, body?: unknown) {
      const res = await storyCall<T>(server, method, url, body, p);
      payloads.push(res.body);
      if (/\/answer$/.test(url)) {
        const k = await storyCall(server, 'GET', '/api/knowledge', undefined, p);
        knowledge.push(k.body);
      }
      return res;
    },
    async checkpoint() {
      const fresh = events.events.slice(scannedEvents);
      scannedEvents = events.events.length;
      const updates = fresh.filter((e) => e.type === 'knowledge.updated');
      if (updates.length) {
        const k = await storyCall(server, 'GET', '/api/knowledge', undefined, p);
        knowledge.push(k.body);
      }
      const texts = [
        ...payloads.slice(scanned),
        ...fresh.filter((e) => e.type.startsWith('story.')).map((e) => JSON.stringify(e)),
      ];
      scanned = payloads.length;
      // The stored activity and the activity route of every quiz and grading run.
      const story = stored(p, storyId());
      for (const ch of story.chapters)
        for (const quiz of ch.quizzes) {
          const runs = [
            quiz.run,
            ...quiz.questions.flatMap((q) =>
              q.attempts.flatMap((a) => (a.grading.run ? [a.grading.run] : [])),
            ),
          ];
          for (const r of runs) {
            const act = await storyCall(
              server,
              'GET',
              `/api/stories/${story.id}/runs/${r.id}/activity`,
              undefined,
              p,
            );
            texts.push(act.body, JSON.stringify(r.activity));
          }
        }
      assertNoLeak(story, texts, knowledge.splice(0));
    },
    stop: () => events.stop(),
  };
  return rec;
}

/** Every open question's secrets stay out of the texts; the knowledge texts follow R4#2. */
function assertNoLeak(story: Story, texts: string[], knowledgeTexts: string[]): void {
  for (const t of texts) expect(t).not.toContain('"keys"');
  for (const ch of story.chapters)
    for (const quiz of ch.quizzes)
      for (const q of quiz.questions) {
        if (isQuestionClosed(q)) continue;
        const key = quiz.keys[q.id] as QuizKey;
        const secrets = [key.explanation];
        if (key.kind === 'free-text') secrets.push(key.rubric, ...(key.sample ? [key.sample] : []));
        if (key.kind === 'interactive-html' && key.check.type === 'agent')
          secrets.push(key.check.rubric);
        for (const t of [...texts, ...knowledgeTexts])
          for (const s of secrets) expect(t, `secret of ${quiz.id}/${q.id}`).not.toContain(s);
        // Knowledge: no correct label of an open question outside the learner's own answers.
        const labels = correctLabels(q, key).filter((l) => !/^(true|false)$/i.test(l));
        for (const t of knowledgeTexts) {
          const view = JSON.parse(t) as KnowledgeView;
          for (const e of view.entries) {
            const { evidence, ...rest } = e;
            const outside = JSON.stringify([rest, evidence.map(({ answer: _a, ...ev }) => ev)]);
            for (const l of labels) expect(namesAny(outside, [l]), `label ${l}`).toBe(false);
            for (const ev of evidence)
              if (ev.source === 'quiz' && ev.answer !== undefined) {
                const ok = story.chapters.some((c) =>
                  c.quizzes.some((z) =>
                    z.questions.some((x) =>
                      x.attempts.some((a) => a.recorded && answerText(x, a.answer) === ev.answer),
                    ),
                  ),
                );
                expect(ok, `evidence answer ${ev.answer}`).toBe(true);
              }
          }
        }
      }
  // Views: no diagram answer, never the key order, no giveaway in open feedback.
  for (const t of texts) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(t);
    } catch {
      continue;
    }
    walkQuizViews(parsed, (view) => {
      const storedQuiz = story.chapters.flatMap((c) => c.quizzes).find((z) => z.id === view.id);
      if (!storedQuiz) return;
      for (const qv of view.questions) {
        const q = storedQuiz.questions.find((x) => x.id === qv.id);
        if (!q || isQuestionClosed(q)) continue;
        const key = storedQuiz.keys[q.id] as QuizKey;
        if (qv.kind === 'diagram-click') {
          expect(qv.spec.nodes.some((n) => n.highlight)).toBe(false);
          expect(qv.spec.summary ?? '').toBe('');
        }
        if (qv.kind === 'order' && key.kind === 'order')
          expect(qv.items.map((i) => i.id)).not.toEqual(key.order);
        if (qv.kind === 'match' && key.kind === 'match')
          expect(qv.right.map((r) => r.id)).not.toEqual(qv.left.map((l) => key.pairs[l.id]));
        expect(qv.revealed).toBeUndefined();
        for (const a of qv.attempts)
          if (a.grading.status === 'graded') {
            for (const l of correctLabels(q, key))
              expect(namesAny(JSON.stringify(a.grading.result.feedback), [l])).toBe(false);
            // The grader's misconception stays server-side while the question is open (review M3 #1).
            expect(a.grading.result.misconception, `misconception of ${q.id}`).toBeUndefined();
          }
      }
    });
    walkQuizCatchUps(parsed, (cu) => {
      const [quizId, questionId] = cu.quizQuestionId.split('/');
      const source = story.chapters
        .flatMap((c) => c.quizzes)
        .find((z) => z.id === quizId)
        ?.questions.find((x) => x.id === questionId);
      if (source && !isQuestionClosed(source))
        expect(cu.misconception, `catch-up misconception of ${questionId}`).toBeUndefined();
    });
  }
}

function walkQuizCatchUps(
  value: unknown,
  fn: (cu: { quizQuestionId: string; misconception?: string }) => void,
): void {
  if (Array.isArray(value)) return value.forEach((v) => walkQuizCatchUps(v, fn));
  if (!value || typeof value !== 'object') return;
  const o = value as Record<string, unknown>;
  if (o.trigger === 'quiz' && typeof o.quizQuestionId === 'string')
    fn(o as { quizQuestionId: string; misconception?: string });
  for (const v of Object.values(o)) walkQuizCatchUps(v, fn);
}

function walkQuizViews(value: unknown, fn: (q: Quiz) => void): void {
  if (Array.isArray(value)) return value.forEach((v) => walkQuizViews(v, fn));
  if (!value || typeof value !== 'object') return;
  const o = value as Record<string, unknown>;
  if (Array.isArray(o.questions) && o.run && typeof o.id === 'string' && 'chapterVersion' in o)
    fn(o as unknown as Quiz);
  for (const v of Object.values(o)) walkQuizViews(v, fn);
}

// ---- helpers ---------------------------------------------------------------------------------------

async function readyStory(p: string, provider: 'mock' | 'claude' = 'mock'): Promise<StoryView> {
  const s = await createStory(
    server,
    { workspaceId: ws.id, question: 'How does saving data work?', provider },
    p,
  );
  return waitForRun(server, s.id, (v) => v.chapters[0]?.run, p);
}

const quizDone = (p: string, storyId: string, quizId: string) =>
  waitFor(() => {
    const quiz = stored(p, storyId)
      .chapters.flatMap((c) => c.quizzes)
      .find((z) => z.id === quizId);
    return quiz && quiz.run.status !== 'queued' && quiz.run.status !== 'running' ? quiz : undefined;
  });

function newQuizId(set: StoryChangeSet, chapterId: string): string {
  const head = set.changes.find((c) => c.kind === 'head');
  if (head?.kind !== 'head') throw new Error('no head');
  const ids = head.head.chapters.find((c) => c.id === chapterId)!.quizIds;
  return ids[ids.length - 1]!;
}

const question = (z: Quiz, i: number) => z.questions[i] as QuizQuestion;
const keyOf = (z: Quiz, q: QuizQuestion) => z.keys[q.id] as QuizKey;

/** The correct answer of a typed question (from the stored key). */
function rightAnswer(q: QuizQuestion, key: QuizKey): QuizAnswer {
  switch (key.kind) {
    case 'choice':
      return { kind: 'choice', optionId: key.correct };
    case 'multi':
      return { kind: 'multi', optionIds: key.correct };
    case 'order':
      return { kind: 'order', itemIds: key.order };
    case 'match':
      return { kind: 'match', pairs: key.pairs };
    case 'diagram-click':
      return { kind: 'diagram-click', nodeId: key.nodeId };
    case 'interactive-html':
      return {
        kind: 'interactive-html',
        value:
          key.check.type === 'equals'
            ? key.check.value
            : key.check.type === 'range'
              ? key.check.min
              : 0,
      };
    case 'free-text':
      return { kind: 'free-text', text: q.prompt };
  }
}

function wrongChoice(q: QuizQuestion, key: QuizKey): QuizAnswer {
  if (q.kind !== 'choice' || key.kind !== 'choice') throw new Error('not a choice');
  return { kind: 'choice', optionId: q.options.find((o) => o.id !== key.correct)!.id };
}

const answerUrl = (sid: string, quizId: string, qn: string, what = 'answer') =>
  `/api/stories/${sid}/quizzes/${quizId}/questions/${qn}/${what}`;

/** A raw quiz question for the fakes (all strict fields optional: the normaliser is lenient). */
const choiceRaw = (patch: Record<string, unknown> = {}) => ({
  kind: 'choice',
  concept: { key: 'validation', label: 'Validation' },
  whyHard: 'Two libraries look alike.',
  prompt: 'Which library validates request bodies?',
  options: [
    { id: 'a', label: 'zod schemas', correct: true, whyWrong: '' },
    { id: 'b', label: 'lodash', correct: false, whyWrong: 'lodash only helps with arrays.' },
    { id: 'c', label: 'chalk', correct: false, whyWrong: 'chalk colours terminal output.' },
  ],
  explanation: 'The handlers parse every body with a schema before using it.',
  ...patch,
});
const freeRaw = (patch: Record<string, unknown> = {}) => ({
  kind: 'free-text',
  concept: { key: 'persistence', label: 'Persistence' },
  whyHard: 'Saving and caching look similar.',
  prompt: 'Explain how data is saved.',
  rubric: 'mentions the atomic rename of a temp file',
  sample: 'It writes a temporary file and renames it over the old one atomically',
  explanation: 'Writes go to a temp file that is renamed, so a crash never leaves half a file.',
  ...patch,
});

type QuizScript = (req: StoryRunRequest) => Promise<AgentRunResult>;
const ok = (output: unknown, patch: Partial<AgentRunResult> = {}): AgentRunResult => ({
  output,
  rawText: JSON.stringify(output),
  session: { provider: 'claude', id: 'quiz-session' },
  usage: {},
  warnings: [],
  ...patch,
});

/** Fake claude: quizzes from `quizzes` (in order), gradings from `grade`, the rest default. */
function script(quizzes: unknown[][], grade?: QuizScript) {
  let n = 0;
  claude.behaveStory(async (req) => {
    if (req.purpose === 'story-quiz')
      return ok({ questions: quizzes[Math.min(n++, quizzes.length - 1)] });
    if (req.purpose === 'story-grade' && grade) return grade(req);
    return storyAnswer(req, 1, 'claude');
  });
}

async function gradeDone(p: string, sid: string, quizId: string, qn: string) {
  return waitFor(() => {
    const quiz = stored(p, sid)
      .chapters.flatMap((c) => c.quizzes)
      .find((z) => z.id === quizId);
    const q = quiz?.questions.find((x) => x.id === qn);
    const last = q?.attempts[q.attempts.length - 1];
    return last && last.grading.status !== 'grading' ? last : undefined;
  });
}

// ---- the Demo flow --------------------------------------------------------------------------------

describe('control questions with the Demo provider', () => {
  it('every kind, typed and agent grading, re-explain, try another, evidence and no key leaks (AC 54-60)', async () => {
    const p = await freshProfile();
    const s = await readyStory(p);
    const ch = s.chapters[0]!;
    const rec = recorder(p, () => s.id);
    // Fixture precondition (finding #6): the quiz secrets below don't come from other paths.
    expect(JSON.stringify(stored(p, s.id).assumptions)).not.toMatch(/Module connections/);

    // An inferred "used" entry (lowered to idea by a wrong answer) and a confirmed one.
    const k = space(p).knowledge;
    k.set({
      ...k.get(),
      entries: [
        {
          id: 'inf1',
          key: 'module-connections',
          label: 'Module connections',
          level: 'used',
          status: 'inferred',
          createdAt: '2025-01-01T00:00:00.000Z',
          updatedAt: '2025-01-01T00:00:00.000Z',
          evidence: [],
        },
      ],
    });
    expectStatus(
      await rec.call('POST', '/api/knowledge/entries', { label: 'Program flow', level: 'expert' }),
      200,
    );

    // Quiz 1: choice + order + interactive-html (AC 54).
    const c1 = expectStatus(
      await rec.call<StoryChangeSet>('POST', `/api/stories/${s.id}/chapters/${ch.id}/quizzes`, {}),
      200,
    );
    const q1id = newQuizId(c1, ch.id);
    let z1 = await quizDone(p, s.id, q1id);
    await rec.checkpoint();
    expect(z1.questions.map((q) => q.kind)).toEqual(['choice', 'order', 'interactive-html']);
    for (const q of z1.questions) {
      expect(q.concept.label).toBeTruthy();
      expect(q.whyHard).toBeTruthy();
    }
    // The fork source of a quiz is the chapter.
    const choice = question(z1, 0);
    const choiceKey = keyOf(z1, choice);

    // Malformed → 400, nothing stored.
    const bad = await rec.call<ErrorBody>('POST', answerUrl(s.id, q1id, choice.id), {
      answer: { kind: 'choice', optionId: 'nope' },
    });
    expect(bad.status).toBe(400);
    expect(stored(p, s.id).chapters[0]!.quizzes[0]!.questions[0]!.attempts).toHaveLength(0);

    // Wrong answer with attempts left: whyWrong, no correct label, evidence at once (R5#2).
    const wrong = await rec.call<StoryChangeSet>('POST', answerUrl(s.id, q1id, choice.id), {
      answer: wrongChoice(choice, choiceKey),
    });
    expectStatus(wrong, 200);
    await rec.checkpoint();
    z1 = stored(p, s.id).chapters[0]!.quizzes[0]!;
    const att = question(z1, 0).attempts[0]!;
    expect(att.grading.status === 'graded' && att.grading.result.verdict).toBe('incorrect');
    expect(
      JSON.stringify(att.grading.status === 'graded' && att.grading.result.feedback),
    ).toContain('has few connections');
    expect(att.recorded).toBe(true);
    const kv = expectStatus(await rec.call<KnowledgeView>('GET', '/api/knowledge'), 200);
    const inf = kv.entries.find((e) => e.key === 'module-connections')!;
    expect(inf.level).toBe('idea');
    expect(inf.quiz?.state).toBe('failed');
    expect(inf.evidence.filter((e) => e.source === 'quiz')).toHaveLength(1);

    // Re-explain differently → a catch-up with blocks (AC 59).
    const re = expectStatus(
      await rec.call<StoryChangeSet>('POST', answerUrl(s.id, q1id, choice.id, 'reexplain'), {}),
      200,
    );
    expect(re.changes.some((c) => c.kind === 'catchUp')).toBe(true);
    const cu = await waitFor(() => {
      const c = stored(p, s.id).chapters[0]!.catchUps.find((x) => x.trigger === 'quiz');
      return c?.blocks ? c : undefined;
    });
    expect(cu.misconception).toBeUndefined();
    expect(JSON.stringify(cu.blocks)).toContain('another angle');
    await rec.checkpoint();

    // Order: wrong first (confirmed entry keeps its level), then right.
    const order = question(z1, 1);
    const orderKey = keyOf(z1, order);
    if (orderKey.kind !== 'order') throw new Error('kind');
    const reversed = { kind: 'order' as const, itemIds: [...orderKey.order].reverse() };
    expectStatus(
      await rec.call('POST', answerUrl(s.id, q1id, order.id), { answer: reversed }),
      200,
    );
    await rec.checkpoint();
    let kv2 = expectStatus(await rec.call<KnowledgeView>('GET', '/api/knowledge'), 200);
    const flow = kv2.entries.find((e) => e.key === 'program-flow')!;
    expect(flow.level).toBe('expert');
    expect(flow.status).toBe('confirmed');
    expect(flow.quiz?.state).toBe('failed');
    expectStatus(
      await rec.call('POST', answerUrl(s.id, q1id, order.id), {
        answer: rightAnswer(order, orderKey),
      }),
      200,
    );
    await rec.checkpoint();
    kv2 = expectStatus(await rec.call<KnowledgeView>('GET', '/api/knowledge'), 200);
    expect(kv2.entries.find((e) => e.key === 'program-flow')!.quiz?.state).toBe('passed');
    expect(
      kv2.entries
        .find((e) => e.key === 'program-flow')!
        .evidence.filter((e) => e.source === 'quiz'),
    ).toHaveLength(2);

    // Widget: deterministic check.
    const widget = question(z1, 2);
    expectStatus(
      await rec.call('POST', answerUrl(s.id, q1id, widget.id), {
        answer: rightAnswer(widget, keyOf(z1, widget)),
      }),
      200,
    );
    await rec.checkpoint();

    // Try another question on Q1 → Q1 revealed in the same commit, one new choice question (finding #1, AC 59).
    const another = expectStatus(
      await rec.call<StoryChangeSet>('POST', `/api/stories/${s.id}/chapters/${ch.id}/quizzes`, {
        anotherOf: { quizId: q1id, questionId: choice.id },
      }),
      200,
    );
    const src = another.changes.find((c) => c.kind === 'quiz' && c.quiz.id === q1id);
    expect(src?.kind === 'quiz' && src.quiz.questions[0]?.revealed).toBeTruthy();
    const anotherId = newQuizId(another, ch.id);
    const za = await quizDone(p, s.id, anotherId);
    expect(za.origin).toBe('another');
    expect(za.questions).toHaveLength(1);
    expect(za.questions[0]?.concept.key).toBe('module-connections');
    await rec.checkpoint();
    // Revealing Q1 added no evidence of its own.
    const kv3 = expectStatus(await rec.call<KnowledgeView>('GET', '/api/knowledge'), 200);
    expect(
      kv3.entries
        .find((e) => e.key === 'module-connections')!
        .evidence.filter((e) => e.source === 'quiz'),
    ).toHaveLength(1);
    // A correct answer on the new question: verified by quiz, exactly one more item.
    const aq = question(za, 0);
    expectStatus(
      await rec.call('POST', answerUrl(s.id, anotherId, aq.id), {
        answer: rightAnswer(aq, keyOf(za, aq)),
      }),
      200,
    );
    await rec.checkpoint();
    const kv4 = expectStatus(await rec.call<KnowledgeView>('GET', '/api/knowledge'), 200);
    const mc = kv4.entries.find((e) => e.key === 'module-connections')!;
    expect(mc.quiz?.state).toBe('passed');
    expect(mc.evidence.filter((e) => e.source === 'quiz')).toHaveLength(2);
    // A "Try another" quiz never verifies.
    expect(stored(p, s.id).chapters[0]!.verifiedAt).toBeUndefined();

    // Quiz 2: multi + match + diagram-click.
    const c2 = expectStatus(
      await rec.call<StoryChangeSet>('POST', `/api/stories/${s.id}/chapters/${ch.id}/quizzes`, {}),
      200,
    );
    const q2id = newQuizId(c2, ch.id);
    const z2 = await quizDone(p, s.id, q2id);
    await rec.checkpoint();
    expect(z2.questions.map((q) => q.kind)).toEqual(['multi', 'match', 'diagram-click']);
    // A partial multi answer (R6#2): recorded at once with its labels.
    const multi = question(z2, 0);
    const multiKey = keyOf(z2, multi);
    if (multi.kind !== 'multi' || multiKey.kind !== 'multi') throw new Error('kind');
    const partial: QuizAnswer = {
      kind: 'multi',
      optionIds: [
        multiKey.correct[0]!,
        multi.options.find((o) => !multiKey.correct.includes(o.id))!.id,
      ],
    };
    expectStatus(await rec.call('POST', answerUrl(s.id, q2id, multi.id), { answer: partial }), 200);
    await rec.checkpoint();
    const kv5 = expectStatus(await rec.call<KnowledgeView>('GET', '/api/knowledge'), 200);
    const sf = kv5.entries.find((e) => e.key === 'source-files')!;
    expect(sf.evidence[0]).toMatchObject({
      source: 'quiz',
      result: 'partial',
      answer: answerText(multi, partial),
    });
    for (const q of z2.questions.slice(1))
      expectStatus(
        await rec.call('POST', answerUrl(s.id, q2id, q.id), {
          answer: rightAnswer(q, keyOf(z2, q)),
        }),
        200,
      );
    await rec.checkpoint();

    // Quiz 3: free text (agent grading, AC 57) + true/false → choice.
    const c3 = expectStatus(
      await rec.call<StoryChangeSet>('POST', `/api/stories/${s.id}/chapters/${ch.id}/quizzes`, {}),
      200,
    );
    const q3id = newQuizId(c3, ch.id);
    const z3 = await quizDone(p, s.id, q3id);
    await rec.checkpoint();
    expect(z3.questions.map((q) => q.kind)).toEqual(['free-text', 'choice']);
    const kinds = new Set([...z1.questions, ...z2.questions, ...z3.questions].map((q) => q.kind));
    expect([...kinds].sort()).toEqual([
      'choice',
      'diagram-click',
      'free-text',
      'interactive-html',
      'match',
      'multi',
      'order',
    ]);
    const free = question(z3, 0);
    expectStatus(
      await rec.call('POST', answerUrl(s.id, q3id, free.id), {
        answer: { kind: 'free-text', text: 'They are files.' },
      }),
      200,
    );
    const graded1 = await gradeDone(p, s.id, q3id, free.id);
    await rec.checkpoint();
    expect(graded1.grading.status === 'graded' && graded1.grading.result).toMatchObject({
      verdict: 'incorrect',
      score: 0,
      misconception: 'Confuses files with modules',
    });
    // The grading run is kept on the attempt; its raw output is gated while the question is open.
    expect(graded1.grading.run?.status).toBe('done');
    expectStatus(
      await rec.call('POST', answerUrl(s.id, q3id, free.id), {
        answer: { kind: 'free-text', text: 'The file imports the other one.' },
      }),
      200,
    );
    const graded2 = await gradeDone(p, s.id, q3id, free.id);
    await rec.checkpoint();
    expect(graded2.grading.status === 'graded' && graded2.grading.result.verdict).toBe('correct');
    const tf = question(z3, 1);
    expect(tf.kind === 'choice' && tf.options.map((o) => o.label)).toEqual(['True', 'False']);
    expectStatus(
      await rec.call('POST', answerUrl(s.id, q3id, tf.id), {
        answer: rightAnswer(tf, keyOf(z3, tf)),
      }),
      200,
    );
    await rec.checkpoint();
    // The latest chapter quiz is fully correct with ≥ 2 questions: verified.
    expect(stored(p, s.id).chapters[0]!.verifiedAt).toBeDefined();

    // Exports carry no quiz (with no exemptions, R#9).
    const exp = await rec.call('GET', `/api/stories/${s.id}/export`);
    expect(
      JSON.parse(exp.body).story.chapters.every(
        (c: { quizzes: unknown[] }) => c.quizzes.length === 0,
      ),
    ).toBe(true);
    await rec.call('GET', `/api/workspaces/${ws.id}/export`);
    await rec.checkpoint();
    // Exactly the graded attempts were recorded.
    for (const z of stored(p, s.id).chapters[0]!.quizzes)
      for (const q of z.questions)
        for (const a of q.attempts) expect(a.recorded).toBe(a.grading.status === 'graded');
    rec.stop();
  });

  it('a capped question reveals itself; the attempt cap holds', async () => {
    const p = await freshProfile();
    const s = await readyStory(p);
    const ch = s.chapters[0]!;
    const set = expectStatus(
      await storyCall<StoryChangeSet>(
        server,
        'POST',
        `/api/stories/${s.id}/chapters/${ch.id}/quizzes`,
        {},
        p,
      ),
      200,
    );
    const zid = newQuizId(set, ch.id);
    const z = await quizDone(p, s.id, zid);
    const q = question(z, 0);
    for (let i = 0; i < 3; i++)
      expectStatus(
        await storyCall(
          server,
          'POST',
          answerUrl(s.id, zid, q.id),
          { answer: wrongChoice(q, keyOf(z, q)) },
          p,
        ),
        200,
      );
    const after = stored(p, s.id).chapters[0]!.quizzes[0]!.questions[0]!;
    expect(after.attempts).toHaveLength(3);
    expect(after.revealed).toBeDefined();
    const fourth = await storyCall<ErrorBody>(
      server,
      'POST',
      answerUrl(s.id, zid, q.id),
      { answer: wrongChoice(q, keyOf(z, q)) },
      p,
    );
    expect(fourth.status).toBe(409);
  });
});

// ---- scripted fakes ------------------------------------------------------------------------------

describe('control questions with scripted agents', () => {
  it('a repaired quiz: activity, warnings and raw output keep the answer hidden (R2#1, R4#1)', async () => {
    const p = await freshProfile();
    claude.behaveStory(async (req) => {
      if (req.purpose === 'story-quiz') {
        req.onActivity({ kind: 'thinking', text: 'the correct answer is zod schemas' });
        req.onActivity({ kind: 'message', text: 'zod schemas is right' });
        req.onActivity({ kind: 'tool', text: 'Reading src/app.ts', path: 'src/app.ts' });
        return ok(
          {
            questions: [
              choiceRaw(),
              choiceRaw({
                prompt: 'And which one again?',
                concept: { key: 'v2', label: 'Second check' },
              }),
            ],
          },
          {
            warnings: [
              'First answer was invalid (Question 1: option "zod schemas" is marked correct twice); asked for a fix.',
              'Answer still invalid after the repair round: zod schemas',
            ],
            rawText: 'zod schemas is the answer',
          },
        );
      }
      return storyAnswer(req, 1, 'claude');
    });
    const s = await readyStory(p, 'claude');
    const ch = s.chapters[0]!;
    const rec = recorder(p, () => s.id);
    const set = expectStatus(
      await rec.call<StoryChangeSet>('POST', `/api/stories/${s.id}/chapters/${ch.id}/quizzes`, {}),
      200,
    );
    const zid = newQuizId(set, ch.id);
    const z = await quizDone(p, s.id, zid);
    await rec.checkpoint();
    expect(z.run.warnings).toContain('First answer was invalid; asked for a fix.');
    expect(z.run.warnings).toContain('Answer still invalid after the repair round.');
    expect(JSON.stringify(z.run.warnings)).not.toContain('zod');
    const texts = [...rec.payloads, JSON.stringify(z.run.activity)];
    const act = await storyCall(
      server,
      'GET',
      `/api/stories/${s.id}/runs/${z.run.id}/activity`,
      undefined,
      p,
    );
    texts.push(act.body);
    for (const t of texts) expect(t).not.toContain('zod schemas');
    expect(act.body).toContain('Thinking…');
    expect(act.body).toContain('Writing…');
    expect(act.body).toContain('Reading src/app.ts');
    const raw = await storyCall<ErrorBody>(
      server,
      'GET',
      `/api/stories/${s.id}/runs/${z.run.id}/raw`,
      undefined,
      p,
    );
    expect(raw.status).toBe(409);
    expect(raw.json.error.message).toBe(
      'Raw output of a quiz is available once all its questions are closed.',
    );
    for (const q of z.questions) {
      expectStatus(
        await storyCall(
          server,
          'POST',
          answerUrl(s.id, zid, q.id),
          { answer: wrongChoice(q, keyOf(z, q)) },
          p,
        ),
        200,
      );
      expectStatus(
        await storyCall(server, 'POST', answerUrl(s.id, zid, q.id, 'reveal'), undefined, p),
        200,
      );
    }
    const open = await storyCall<{ text: string }>(
      server,
      'GET',
      `/api/stories/${s.id}/runs/${z.run.id}/raw`,
      undefined,
      p,
    );
    expect(expectStatus(open, 200).text).toContain('zod schemas');
    rec.stop();
  });

  it('a failed grading never shows the sample; the raw output keeps the full error (R5#1)', async () => {
    const p = await freshProfile();
    script([[freeRaw()]], async () => {
      throw new AgentError(
        'process',
        'Claude Code failed: the sample answer is It writes a temporary file and renames it over the old one atomically',
        {
          warnings: [
            'First answer was invalid (Question 1: mentions the atomic rename of a temp file); asked for a fix.',
          ],
          rawText: 'It writes a temporary file and renames it over the old one atomically',
        },
      );
    });
    const s = await readyStory(p, 'claude');
    const ch = s.chapters[0]!;
    const rec = recorder(p, () => s.id);
    const set = expectStatus(
      await rec.call<StoryChangeSet>('POST', `/api/stories/${s.id}/chapters/${ch.id}/quizzes`, {}),
      200,
    );
    const zid = newQuizId(set, ch.id);
    const z = await quizDone(p, s.id, zid);
    const q = question(z, 0);
    expectStatus(
      await rec.call('POST', answerUrl(s.id, zid, q.id), {
        answer: { kind: 'free-text', text: 'No idea.' },
      }),
      200,
    );
    const att = await gradeDone(p, s.id, zid, q.id);
    await rec.checkpoint();
    const label = PROVIDER_LABELS.claude;
    expect(att.grading).toMatchObject({
      status: 'error',
      error: `${label} failed (process). Retry, or try another provider.`,
    });
    expect(att.grading.run?.error).toBe(
      `${label} failed (process). Retry, or try another provider.`,
    );
    expect(att.grading.run?.warnings).toEqual(['First answer was invalid; asked for a fix.']);
    const gradeRun = att.grading.run!;
    expect(
      (await storyCall(server, 'GET', `/api/stories/${s.id}/runs/${gradeRun.id}/raw`, undefined, p))
        .status,
    ).toBe(409);
    expectStatus(
      await storyCall(server, 'POST', answerUrl(s.id, zid, q.id, 'reveal'), undefined, p),
      200,
    );
    const raw = expectStatus(
      await storyCall<{ text: string }>(
        server,
        'GET',
        `/api/stories/${s.id}/runs/${gradeRun.id}/raw`,
        undefined,
        p,
      ),
      200,
    );
    expect(raw.text.startsWith('Error: Claude Code failed: the sample answer is')).toBe(true);
    // Finding #5: a revealed question is never graded again.
    const retry = await storyCall<ErrorBody>(
      server,
      'POST',
      `/api/stories/${s.id}/runs/${gradeRun.id}/retry`,
      {},
      p,
    );
    expect(retry.status).toBe(409);
    expect(retry.json.error.message).toBe('This question is closed.');
    rec.stop();
  });

  it('a hidden concept, try another on it, and the cross-question secret (R3#5, R6#1, finding #1)', async () => {
    const p = await freshProfile();
    // Q1's concept is its own answer; Q2's concept is Q1's answer.
    script(
      [
        [
          choiceRaw({
            concept: { key: 'zod-schemas', label: 'zod schemas' },
            whyHard: 'People forget zod schemas.',
          }),
          { ...freeRaw(), concept: { key: 'zod-schemas-usage', label: 'zod schemas' } },
        ],
        [
          choiceRaw({
            concept: { key: 'zod-schemas', label: 'zod schemas' },
            prompt: 'Which runs first?',
            options: [
              { id: 'x', label: 'parsing', correct: true },
              { id: 'y', label: 'rendering', correct: false, whyWrong: 'Rendering comes last.' },
            ],
          }),
        ],
      ],
      async () =>
        ok({
          verdict: 'correct',
          score: 1,
          feedback:
            'Right: zod schemas do that. It writes a temporary file and renames it over the old one atomically.',
          misconception: 'Forgets that zod schemas run first',
          blocks: [
            {
              type: 'diagram',
              diagram: { title: 'x', kind: 'flow', nodes: [{ id: 'a', label: 'a', kind: 'step' }] },
            },
          ],
        }),
    );
    const s = await readyStory(p, 'claude');
    const ch = s.chapters[0]!;
    const rec = recorder(p, () => s.id);
    const set = expectStatus(
      await rec.call<StoryChangeSet>('POST', `/api/stories/${s.id}/chapters/${ch.id}/quizzes`, {}),
      200,
    );
    const zid = newQuizId(set, ch.id);
    const z = await quizDone(p, s.id, zid);
    await rec.checkpoint();
    const [q1, q2] = z.questions as [QuizQuestion, QuizQuestion];
    expect(q1.conceptHidden).toBe(true);
    // Fixture precondition (finding #6, not a product guarantee): the secret label reaches the
    // profile through no other path (calibration, explains, assumptions, other chapters).
    const st = stored(p, s.id);
    expect(
      JSON.stringify([st.calibration, st.assumptions, st.chapters.map((c) => c.explains)]),
    ).not.toMatch(/zod/i);
    // No pre-answer payload names the hidden concept (in concept, focus or whyHard).
    const openViews = () => {
      for (const t of rec.payloads) {
        let parsed: unknown;
        try {
          parsed = JSON.parse(t);
        } catch {
          continue;
        }
        walkQuizViews(parsed, (view) => {
          if (view.id !== zid) return;
          for (const qv of view.questions) {
            expect(qv.concept.label).not.toBe('zod schemas');
            expect(qv.whyHard).toBeUndefined();
          }
        });
      }
    };
    openViews();
    // Q2 (free text, secret because of Q1): the grader names Q1's answer on the closing attempt.
    expectStatus(
      await rec.call('POST', answerUrl(s.id, zid, q2.id), {
        answer: { kind: 'free-text', text: 'It renames a temp file.' },
      }),
      200,
    );
    const g = await gradeDone(p, s.id, zid, q2.id);
    expect(g.grading.status).toBe('graded');
    if (g.grading.status !== 'graded') return;
    expect(JSON.stringify(g.grading.result.feedback)).not.toMatch(/zod schemas/i);
    expect(g.grading.result.feedback).toHaveLength(1);
    // A misconception naming the secret is dropped like the feedback sentence (review M3 #1).
    expect(g.grading.result.misconception).toBeUndefined();
    // Q2 is closed, but no evidence while Q1 (sharing its secret) is open.
    let kv = expectStatus(await rec.call<KnowledgeView>('GET', '/api/knowledge'), 200);
    expect(JSON.stringify(kv)).not.toMatch(/zod/i);
    await rec.checkpoint();
    // Try another on the hidden Q1 after a wrong attempt: Q1 is revealed in that commit (finding #1).
    expectStatus(
      await rec.call('POST', answerUrl(s.id, zid, q1.id), {
        answer: wrongChoice(q1, keyOf(z, q1)),
      }),
      200,
    );
    kv = expectStatus(await rec.call<KnowledgeView>('GET', '/api/knowledge'), 200);
    expect(JSON.stringify(kv)).not.toMatch(/zod/i);
    const another = expectStatus(
      await rec.call<StoryChangeSet>('POST', `/api/stories/${s.id}/chapters/${ch.id}/quizzes`, {
        anotherOf: { quizId: zid, questionId: q1.id },
      }),
      200,
    );
    const srcView = another.changes.find((c) => c.kind === 'quiz' && c.quiz.id === zid);
    expect(srcView?.kind === 'quiz' && srcView.quiz.questions[0]?.revealed).toBeTruthy();
    // Both quizzes now show their concepts; the attempts of Q1 and Q2 were released once each.
    expect(srcView?.kind === 'quiz' && srcView.quiz.questions[0]?.concept.label).toBe(
      'zod schemas',
    );
    const after = stored(p, s.id).chapters[0]!.quizzes[0]!;
    for (const q of after.questions) for (const a of q.attempts) expect(a.recorded).toBe(true);
    await waitFor(async () => {
      const k = expectStatus(
        await storyCall<KnowledgeView>(server, 'GET', '/api/knowledge', undefined, p),
        200,
      );
      return k.entries.some(
        (e) => e.key === 'zod-schemas' && e.evidence.some((x) => x.source === 'quiz'),
      );
    });
    const newId = newQuizId(another, ch.id);
    const za = await quizDone(p, s.id, newId);
    expect(za.origin).toBe('another');
    // A "Try another" source can't be retried into the cap: Try another without an attempt → 409.
    const noAttempt = await storyCall<ErrorBody>(
      server,
      'POST',
      `/api/stories/${s.id}/chapters/${ch.id}/quizzes`,
      { anotherOf: { quizId: newId, questionId: 'q1' } },
      p,
    );
    expect(noAttempt.status).toBe(409);
    rec.stop();
  });

  it('grading pending: reveal waits; cancel → "Cancelled."; a new answer replaces it; retry re-grades (R6#4, R3#12, R2#3)', async () => {
    const p = await freshProfile();
    let hold = true;
    script([[freeRaw()]], async (req) => {
      if (hold) return hang(req);
      return ok({
        verdict: 'incorrect',
        score: 0,
        feedback: 'Not yet.',
        misconception: '',
        blocks: [],
      });
    });
    const s = await readyStory(p, 'claude');
    const ch = s.chapters[0]!;
    const set = expectStatus(
      await storyCall<StoryChangeSet>(
        server,
        'POST',
        `/api/stories/${s.id}/chapters/${ch.id}/quizzes`,
        {},
        p,
      ),
      200,
    );
    const zid = newQuizId(set, ch.id);
    const z = await quizDone(p, s.id, zid);
    const q = question(z, 0);
    const none = await storyCall<ErrorBody>(
      server,
      'POST',
      answerUrl(s.id, zid, q.id, 'reveal'),
      undefined,
      p,
    );
    expect(none.status).toBe(409);
    expect(none.json.error.message).toBe('Answer the question first.');
    expectStatus(
      await storyCall(
        server,
        'POST',
        answerUrl(s.id, zid, q.id),
        { answer: { kind: 'free-text', text: 'First try.' } },
        p,
      ),
      200,
    );
    const grading = await waitFor(() => {
      const a = stored(p, s.id).chapters[0]!.quizzes[0]!.questions[0]!.attempts[0];
      return a?.grading.status === 'grading' && a.grading.run.status === 'running' ? a : undefined;
    });
    // Finding #1 / R6#4: neither Try another nor Reveal while the grading runs.
    const anotherWhileGrading = await storyCall<ErrorBody>(
      server,
      'POST',
      `/api/stories/${s.id}/chapters/${ch.id}/quizzes`,
      { anotherOf: { quizId: zid, questionId: q.id } },
      p,
    );
    expect(anotherWhileGrading.status).toBe(409);
    expect(anotherWhileGrading.json.error.message).toBe('Wait for the grading to finish.');
    const wait = await storyCall<ErrorBody>(
      server,
      'POST',
      answerUrl(s.id, zid, q.id, 'reveal'),
      undefined,
      p,
    );
    expect(wait.status).toBe(409);
    expect(wait.json.error.message).toBe('Wait for the grading to finish.');
    expect(
      (
        await storyCall(
          server,
          'POST',
          answerUrl(s.id, zid, q.id),
          { answer: { kind: 'free-text', text: 'x' } },
          p,
        )
      ).status,
    ).toBe(409);
    // The grading forks the chapter session, not the quiz run's.
    const gradeReq = claude.storyRequests.filter((r) => r.purpose === 'story-grade').pop()!;
    expect(gradeReq.forkSessionId).toBe(stored(p, s.id).chapters[0]!.run.session?.id);
    expect(gradeReq.prompt.user).toContain('LEARNER ANSWER (data');
    const gradeRunId = grading.grading.run!.id;
    expectStatus(
      await storyCall(
        server,
        'POST',
        `/api/stories/${s.id}/runs/${gradeRunId}/cancel`,
        undefined,
        p,
      ),
      200,
    );
    const cancelled = stored(p, s.id).chapters[0]!.quizzes[0]!.questions[0]!.attempts[0]!;
    expect(cancelled.grading).toMatchObject({ status: 'error', error: 'Cancelled.' });
    // Retry re-grades the same attempt.
    hold = false;
    expectStatus(
      await storyCall(server, 'POST', `/api/stories/${s.id}/runs/${gradeRunId}/retry`, {}, p),
      200,
    );
    const regraded = await gradeDone(p, s.id, zid, q.id);
    expect(regraded.id).toBe(cancelled.id);
    expect(regraded.grading.status).toBe('graded');
    // Errored gradings are replaced: the array never exceeds 3.
    hold = true;
    expectStatus(
      await storyCall(
        server,
        'POST',
        answerUrl(s.id, zid, q.id),
        { answer: { kind: 'free-text', text: 'Second try.' } },
        p,
      ),
      200,
    );
    const g2 = await waitFor(() => {
      const a = stored(p, s.id).chapters[0]!.quizzes[0]!.questions[0]!.attempts[1];
      return a?.grading.status === 'grading' && a.grading.run.status === 'running' ? a : undefined;
    });
    expectStatus(
      await storyCall(
        server,
        'POST',
        `/api/stories/${s.id}/runs/${g2.grading.run!.id}/cancel`,
        undefined,
        p,
      ),
      200,
    );
    expect(stored(p, s.id).chapters[0]!.quizzes[0]!.questions[0]!.attempts).toHaveLength(2);
    hold = false;
    expectStatus(
      await storyCall(
        server,
        'POST',
        answerUrl(s.id, zid, q.id),
        { answer: { kind: 'free-text', text: 'Third try.' } },
        p,
      ),
      200,
    );
    await gradeDone(p, s.id, zid, q.id);
    const attempts = stored(p, s.id).chapters[0]!.quizzes[0]!.questions[0]!.attempts;
    expect(attempts).toHaveLength(2);
    expect(attempts[1]!.id).not.toBe(g2.id);
    // Reveal now works; every graded attempt is recorded once.
    expectStatus(
      await storyCall(server, 'POST', answerUrl(s.id, zid, q.id, 'reveal'), undefined, p),
      200,
    );
    for (const a of stored(p, s.id).chapters[0]!.quizzes[0]!.questions[0]!.attempts)
      expect(a.recorded).toBe(a.grading.status === 'graded');
    // A second app instance on the same data dir loads the story (not quarantined).
    await space(p).stories.flush();
    const other = await startServer({ dataDir: server.dataDir });
    try {
      expect(other.ctx.stores.profiles.space(p)?.stories.get(s.id)).toBeDefined();
    } finally {
      await other.close();
    }
  });

  it('grader redaction: no sample sentence and no blocks while attempts remain (R2#4)', async () => {
    const p = await freshProfile();
    let verdict = 'incorrect';
    script([[freeRaw()]], async () =>
      ok({
        verdict,
        score: verdict === 'correct' ? 1 : 0,
        feedback:
          'Good effort. The sample says: It writes a temporary file and renames it over the old one atomically. Think about crashes.',
        misconception: 'Thinks writes are atomic by default',
        blocks: [{ type: 'snippet', language: 'ts', code: 'rename(tmp, file)' }],
      }),
    );
    const s = await readyStory(p, 'claude');
    const ch = s.chapters[0]!;
    const set = expectStatus(
      await storyCall<StoryChangeSet>(
        server,
        'POST',
        `/api/stories/${s.id}/chapters/${ch.id}/quizzes`,
        {},
        p,
      ),
      200,
    );
    const zid = newQuizId(set, ch.id);
    const z = await quizDone(p, s.id, zid);
    const q = question(z, 0);
    expectStatus(
      await storyCall(
        server,
        'POST',
        answerUrl(s.id, zid, q.id),
        { answer: { kind: 'free-text', text: 'It saves.' } },
        p,
      ),
      200,
    );
    const a1 = await gradeDone(p, s.id, zid, q.id);
    if (a1.grading.status !== 'graded') throw new Error('not graded');
    expect(a1.grading.result.feedback).toEqual([
      { type: 'prose', id: 'f1', markdown: 'Good effort. Think about crashes.' },
    ]);
    expect(a1.grading.result.misconception).toBe('Thinks writes are atomic by default');
    verdict = 'correct';
    expectStatus(
      await storyCall(
        server,
        'POST',
        answerUrl(s.id, zid, q.id),
        { answer: { kind: 'free-text', text: 'Temp file + rename.' } },
        p,
      ),
      200,
    );
    const a2 = await gradeDone(p, s.id, zid, q.id);
    if (a2.grading.status !== 'graded') throw new Error('not graded');
    expect(a2.grading.result.feedback.map((b) => b.type)).toEqual(['prose', 'snippet']);
    expect(JSON.stringify(a2.grading.result.feedback)).toContain('renames it over the old one');
  });

  it('grader misconception: redacted, hidden while open, kept out of the catch-up prompt (review M3 #1)', async () => {
    const p = await freshProfile();
    const leaky =
      'Mixes up saving and caching. It writes a temporary file and renames it over the old one atomically';
    const kept = 'Mixes up saving and caching.';
    let verdict = 'incorrect';
    const catchUpTasks: string[] = [];
    claude.behaveStory(async (req) => {
      if (req.purpose === 'story-quiz') return ok({ questions: [freeRaw()] });
      if (req.purpose === 'story-grade')
        return ok({
          verdict,
          score: verdict === 'correct' ? 1 : 0,
          feedback: verdict === 'correct' ? 'Right.' : 'Not yet.',
          misconception: verdict === 'correct' ? '' : leaky,
          blocks: [],
        });
      if (req.purpose === 'story-catchup') catchUpTasks.push(JSON.stringify(req.storyTask));
      return storyAnswer(req, 1, 'claude');
    });
    const s = await readyStory(p, 'claude');
    const ch = s.chapters[0]!;
    const rec = recorder(p, () => s.id);
    const set = expectStatus(
      await rec.call<StoryChangeSet>('POST', `/api/stories/${s.id}/chapters/${ch.id}/quizzes`, {}),
      200,
    );
    const zid = newQuizId(set, ch.id);
    const z = await quizDone(p, s.id, zid);
    const q = question(z, 0);
    expectStatus(
      await rec.call('POST', answerUrl(s.id, zid, q.id), {
        answer: { kind: 'free-text', text: 'It saves.' },
      }),
      200,
    );
    const a1 = await gradeDone(p, s.id, zid, q.id);
    if (a1.grading.status !== 'graded') throw new Error('not graded');
    // The sentence quoting the sample is dropped before it is stored.
    expect(a1.grading.result.misconception).toBe(kept);
    expectStatus(await rec.call('GET', `/api/stories/${s.id}`), 200);
    await rec.checkpoint();
    // Re-explain: the catch-up prompt gets the redacted text; no view carries it while open.
    expectStatus(await rec.call('POST', answerUrl(s.id, zid, q.id, 'reexplain'), {}), 200);
    await waitFor(() => {
      const c = stored(p, s.id).chapters[0]!.catchUps.find((x) => x.trigger === 'quiz');
      return c?.blocks ? c : undefined;
    });
    expect(
      stored(p, s.id).chapters[0]!.catchUps.find((x) => x.trigger === 'quiz')?.misconception,
    ).toBe(kept);
    expect(catchUpTasks).toHaveLength(1);
    expect(catchUpTasks[0]).toContain(kept);
    expect(catchUpTasks[0]).not.toContain('renames it over the old one');
    expectStatus(await rec.call('GET', `/api/stories/${s.id}`), 200);
    await rec.checkpoint();
    for (const t of rec.payloads) expect(t).not.toContain(kept);
    // Once the question closes, both views show it.
    verdict = 'correct';
    expectStatus(
      await rec.call('POST', answerUrl(s.id, zid, q.id), {
        answer: { kind: 'free-text', text: 'Temp file + rename.' },
      }),
      200,
    );
    await gradeDone(p, s.id, zid, q.id);
    const view = expectStatus(await rec.call<StoryView>('GET', `/api/stories/${s.id}`), 200);
    await rec.checkpoint();
    const first = view.chapters[0]!.quizzes.find((x) => x.id === zid)!.questions[0]!.attempts[0]!;
    expect(first.grading.status === 'graded' && first.grading.result.misconception).toBe(kept);
    expect(view.chapters[0]!.catchUps.find((c) => c.trigger === 'quiz')?.misconception).toBe(kept);
    rec.stop();
  });

  it('quiz cap: eviction preferences, the source survives, all pending → 409 (R3#13, R4#8)', async () => {
    const p = await freshProfile();
    const two = [
      choiceRaw(),
      choiceRaw({ concept: { key: 'second', label: 'Second idea' }, prompt: 'Second?' }),
    ];
    script([two]);
    const s = await readyStory(p, 'claude');
    const ch = s.chapters[0]!;
    const make = async (body: Record<string, unknown> = {}) => {
      const set = expectStatus(
        await storyCall<StoryChangeSet>(
          server,
          'POST',
          `/api/stories/${s.id}/chapters/${ch.id}/quizzes`,
          body,
          p,
        ),
        200,
      );
      const id = newQuizId(set, ch.id);
      return quizDone(p, s.id, id);
    };
    const chapterQuiz = await make();
    const wrongOn = async (z: Quiz, i: number) =>
      expectStatus(
        await storyCall(
          server,
          'POST',
          answerUrl(s.id, z.id, question(z, i).id),
          { answer: wrongChoice(question(z, i), keyOf(z, question(z, i))) },
          p,
        ),
        200,
      );
    // Four "Try another" quizzes (each needs an answered source).
    await wrongOn(chapterQuiz, 0);
    const a1 = await make({ anotherOf: { quizId: chapterQuiz.id, questionId: 'q1' } });
    await wrongOn(chapterQuiz, 1);
    const a2 = await make({ anotherOf: { quizId: chapterQuiz.id, questionId: 'q2' } });
    await wrongOn(a1, 0);
    const a3 = await make({ anotherOf: { quizId: a1.id, questionId: 'q1' } });
    await wrongOn(a2, 0);
    const a4 = await make({ anotherOf: { quizId: a2.id, questionId: 'q1' } });
    let ids = stored(p, s.id).chapters[0]!.quizzes.map((q) => q.id);
    expect(ids).toEqual([chapterQuiz.id, a1.id, a2.id, a3.id, a4.id]);
    // a1 and a2 are closed (revealed by their "Try another"), a3 and a4 are open.
    // "Try another" pointing into a3 evicts the oldest closed one (a1), never the source.
    await wrongOn(a3, 0);
    const a5 = await make({ anotherOf: { quizId: a3.id, questionId: 'q1' } });
    ids = stored(p, s.id).chapters[0]!.quizzes.map((q) => q.id);
    expect(ids).toEqual([chapterQuiz.id, a2.id, a3.id, a4.id, a5.id]);
    // A new chapter quiz evicts the next closed "another" quiz (a2, then a3), not the open a4.
    const c2 = await make();
    ids = stored(p, s.id).chapters[0]!.quizzes.map((q) => q.id);
    expect(ids).toEqual([chapterQuiz.id, a3.id, a4.id, a5.id, c2.id]);
    // The evicted quizzes' raw outputs are gone, unrecorded attempts were recorded.
    // Every other quiz pending → 409.
    claude.behaveStory((req) =>
      req.purpose === 'story-quiz' ? hang(req) : Promise.resolve(storyAnswer(req, 1, 'claude')),
    );
    const st = stored(p, s.id);
    for (const z of st.chapters[0]!.quizzes) expect(z.run.status).toBe('done');
    expectStatus(
      await storyCall(server, 'POST', `/api/stories/${s.id}/chapters/${ch.id}/quizzes`, {}, p),
      200,
    );
    const busy = await storyCall<ErrorBody>(
      server,
      'POST',
      `/api/stories/${s.id}/chapters/${ch.id}/quizzes`,
      {},
      p,
    );
    expect(busy.status).toBe(409);
    const pending = stored(p, s.id).chapters[0]!.quizzes.find((z) => z.run.status !== 'done')!;
    expectStatus(
      await storyCall(
        server,
        'POST',
        `/api/stories/${s.id}/runs/${pending.run.id}/cancel`,
        undefined,
        p,
      ),
      200,
    );
  });

  it('touchQuiz on a quiz run: an earlier quiz chip is hidden in the same event (finding #3)', async () => {
    const p = await freshProfile();
    script([
      [
        choiceRaw({
          concept: { key: 'parsing', label: 'parsing' },
          options: [
            { id: 'a', label: 'before handlers', correct: true },
            { id: 'b', label: 'after handlers', correct: false },
          ],
        }),
      ],
      [
        choiceRaw({
          options: [
            { id: 'a', label: 'parsing', correct: true },
            { id: 'b', label: 'rendering', correct: false },
          ],
          concept: { key: 'order-of-work', label: 'Order of work' },
        }),
      ],
    ]);
    const s = await readyStory(p, 'claude');
    const ch = s.chapters[0]!;
    const make = async () => {
      const set = expectStatus(
        await storyCall<StoryChangeSet>(
          server,
          'POST',
          `/api/stories/${s.id}/chapters/${ch.id}/quizzes`,
          {},
          p,
        ),
        200,
      );
      return quizDone(p, s.id, newQuizId(set, ch.id));
    };
    const a = await make();
    const events = recordEvents(server);
    const b = await make();
    await waitFor(() =>
      events
        .of('story.changed')
        .some((e) =>
          e.changes.some(
            (c) => c.kind === 'quiz' && c.quiz.id === b.id && c.quiz.questions.length > 0,
          ),
        ),
    );
    const done = events
      .of('story.changed')
      .find((e) =>
        e.changes.some(
          (c) => c.kind === 'quiz' && c.quiz.id === b.id && c.quiz.questions.length > 0,
        ),
      )!;
    const aView = done.changes.find((c) => c.kind === 'quiz' && c.quiz.id === a.id);
    expect(aView?.kind === 'quiz' && aView.quiz.questions[0]?.concept.key).toBe('hidden');
    events.stop();
  });

  it('verified only by a fully correct ≥ 2-question chapter quiz of the current version (R2#14)', async () => {
    const p = await freshProfile();
    const two = [
      choiceRaw(),
      choiceRaw({ concept: { key: 'second', label: 'Second idea' }, prompt: 'Second?' }),
    ];
    script([two]);
    const s = await readyStory(p, 'claude');
    const ch = s.chapters[0]!;
    const set = expectStatus(
      await storyCall<StoryChangeSet>(
        server,
        'POST',
        `/api/stories/${s.id}/chapters/${ch.id}/quizzes`,
        {},
        p,
      ),
      200,
    );
    const z = await quizDone(p, s.id, newQuizId(set, ch.id));
    // Regenerate the chapter before answering: the old quiz can't verify it any more.
    expectStatus(
      await storyCall(
        server,
        'POST',
        `/api/stories/${s.id}/chapters/${ch.id}/regenerate`,
        { variant: 'different' },
        p,
      ),
      200,
    );
    await waitForRun(server, s.id, (v) => v.chapters[0]?.run, p);
    for (const q of z.questions)
      expectStatus(
        await storyCall(
          server,
          'POST',
          answerUrl(s.id, z.id, q.id),
          { answer: rightAnswer(q, keyOf(z, q)) },
          p,
        ),
        200,
      );
    expect(stored(p, s.id).chapters[0]!.verifiedAt).toBeUndefined();
    const set2 = expectStatus(
      await storyCall<StoryChangeSet>(
        server,
        'POST',
        `/api/stories/${s.id}/chapters/${ch.id}/quizzes`,
        {},
        p,
      ),
      200,
    );
    const z2 = await quizDone(p, s.id, newQuizId(set2, ch.id));
    for (const q of z2.questions)
      expectStatus(
        await storyCall(
          server,
          'POST',
          answerUrl(s.id, z2.id, q.id),
          { answer: rightAnswer(q, keyOf(z2, q)) },
          p,
        ),
        200,
      );
    expect(stored(p, s.id).chapters[0]!.verifiedAt).toBeDefined();
    expect(stored(p, s.id).chapters[0]!.understoodAt).toBeUndefined();
  });
});

/** KnowledgeService merge rules (AC 42) and the knowledge API (AC 47). */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  STORY_LIMITS,
  type KnowledgeEntry,
  type KnowledgeView,
  type QuizAttempt,
  type QuizQuestion,
  type UserProfile,
} from '@codesplainer/shared';
import { EventBus } from '../src/events';
import { KnowledgeService, PROFILE_FULL } from '../src/knowledge/service';
import { silentLogger } from '../src/log';
import { KnowledgeStore } from '../src/storage/knowledge';
import type { ProfileSpace } from '../src/storage/profiles';
import {
  call,
  expectStatus,
  recordEvents,
  removeDir,
  startServer,
  storyCall,
  tempDir,
  type TestServer,
} from './support';

const story = { id: 's1', title: 'How does auth work?' };
const concept = (label: string) => ({ key: label.toLowerCase(), label });

async function setup() {
  const dir = await tempDir('cs-knowledge-');
  const space = {
    id: 'p1',
    dir,
    knowledge: await KnowledgeStore.open(dir, silentLogger, { debounceMs: 5 }),
  } as unknown as ProfileSpace;
  const bus = new EventBus();
  const events: unknown[] = [];
  bus.on((e) => events.push(e));
  return { dir, space, events, service: new KnowledgeService({ bus, log: silentLogger }) };
}

const entries = (space: ProfileSpace) => space.knowledge.get().entries;
const byKey = (space: ProfileSpace, key: string) => entries(space).find((e) => e.key === key);

describe('KnowledgeService', () => {
  it('an inference never changes a confirmed entry; it replaces an inferred level', async () => {
    const { dir, space, service, events } = await setup();
    service.correct(space, story, concept('Closures'), 'none');
    service.infer(space, [{ concept: concept('Closures'), level: 'expert', evidence: {} }]);
    expect(byKey(space, 'closures')).toMatchObject({ level: 'none', status: 'confirmed' });
    expect(byKey(space, 'closures')!.evidence.map((e) => e.source)).toEqual([
      'inferred',
      'correction',
    ]);
    service.infer(space, [{ concept: concept('Promises'), level: 'used', evidence: {} }]);
    service.infer(space, [{ concept: concept('Promises'), level: 'idea', evidence: {} }]);
    expect(byKey(space, 'promises')).toMatchObject({ level: 'idea', status: 'inferred' });
    expect(events).toHaveLength(4);
    expect(space.knowledge.get().revision).toBe(4);
    await space.knowledge.close();
    await removeDir(dir);
  });

  it('a slug label takes the real label the key arrives with later (never the other way)', async () => {
    const { dir, space, service } = await setup();
    const slug = { key: 'http-api', label: 'http-api' };
    service.infer(space, [{ concept: slug, level: 'used', evidence: {} }]);
    expect(byKey(space, 'http-api')?.label).toBe('http-api');
    service.infer(space, [
      { concept: { key: 'http-api', label: 'HTTP/REST APIs' }, level: 'used', evidence: {} },
    ]);
    expect(byKey(space, 'http-api')?.label).toBe('HTTP/REST APIs');
    service.infer(space, [{ concept: slug, level: 'used', evidence: {} }]);
    service.infer(space, [
      { concept: { key: 'http-api', label: 'Web APIs' }, level: 'used', evidence: {} },
    ]);
    expect(byKey(space, 'http-api')?.label).toBe('HTTP/REST APIs');
    // A hyphenated term with a capital is a real label and keeps it.
    service.infer(space, [
      { concept: { key: 'sha-256', label: 'SHA-256' }, level: 'used', evidence: {} },
    ]);
    service.infer(space, [
      { concept: { key: 'sha-256', label: 'Hash functions' }, level: 'used', evidence: {} },
    ]);
    expect(byKey(space, 'sha-256')?.label).toBe('SHA-256');
    await space.knowledge.close();
    await removeDir(dir);
  });
  it('keeps the newest 10 evidence items, newest first', async () => {
    const { dir, space, service } = await setup();
    for (let i = 0; i < 12; i++)
      service.infer(space, [
        { concept: concept('Hooks'), level: 'idea', evidence: { answer: `n${i}` } },
      ]);
    const e = byKey(space, 'hooks')!;
    expect(e.evidence).toHaveLength(STORY_LIMITS.evidencePerEntry);
    expect(e.evidence[0]!.answer).toBe('n11');
    expect(e.evidence[9]!.answer).toBe('n2');
    await space.knowledge.close();
    await removeDir(dir);
  });

  it('when full: inferences are skipped, confirmed entries evict the oldest inferred one, else 409', async () => {
    const { dir, space, service } = await setup();
    const now = '2025-01-01T00:00:00.000Z';
    const fill = (status: KnowledgeEntry['status']) =>
      Array.from({ length: STORY_LIMITS.profileEntries }, (_, i) => ({
        id: `e${i}`,
        key: `k${i}`,
        label: `K${i}`,
        level: 'idea' as const,
        status,
        createdAt: now,
        updatedAt: `2025-01-01T00:00:${String(i % 60).padStart(2, '0')}.${String(i).padStart(3, '0')}Z`,
        evidence: [],
      }));
    space.knowledge.set({ ...space.knowledge.get(), entries: fill('inferred') });
    service.infer(space, [{ concept: concept('New'), level: 'idea', evidence: {} }]);
    expect(byKey(space, 'new')).toBeUndefined();
    service.correct(space, story, concept('New'), 'used');
    expect(entries(space)).toHaveLength(STORY_LIMITS.profileEntries);
    expect(byKey(space, 'k0')).toBeUndefined();
    expect(byKey(space, 'new')).toMatchObject({ status: 'confirmed' });
    space.knowledge.set({ ...space.knowledge.get(), entries: fill('confirmed') });
    expect(() => service.correct(space, story, concept('Other'), 'used')).toThrow(PROFILE_FULL);
    expect(() => service.assertRoomFor(space, ['other'])).toThrow(PROFILE_FULL);
    expect(() => service.assertRoomFor(space, ['k1'])).not.toThrow();
    await space.knowledge.close();
    await removeDir(dir);
  });

  it('calibration: level options confirm, options without a level and unselected ones record nothing', async () => {
    const { dir, space, service } = await setup();
    const question = {
      id: 'r1q2',
      concept: concept('Tools'),
      text: 'Which of these have you used?',
      kind: 'multi' as const,
      parentQuestionId: null,
      options: [
        { id: 'o1', label: 'Vite', level: 'used' as const, concept: concept('Vite') },
        { id: 'o2', label: 'Jest', level: 'used' as const, concept: concept('Jest') },
        { id: 'o3', label: 'None of these' },
      ],
    };
    service.recordCalibration(space, story, [
      {
        question,
        answer: { questionId: 'r1q2', optionIds: ['o1', 'o3'], skipped: false, at: 'x' },
      },
    ]);
    expect(entries(space).map((e) => e.key)).toEqual(['vite']);
    expect(byKey(space, 'vite')!.evidence[0]).toMatchObject({
      source: 'calibration',
      storyId: 's1',
      storyTitle: 'How does auth work?',
      question: 'Which of these have you used?',
      answer: 'Vite',
    });
    await space.knowledge.close();
    await removeDir(dir);
  });

  it('mark as understood: only missing (or lower inferred) concepts become inferred "idea"', async () => {
    const { dir, space, service } = await setup();
    service.correct(space, story, concept('Known'), 'none');
    service.infer(space, [{ concept: concept('Used'), level: 'used', evidence: {} }]);
    service.markUnderstood(space, story, {
      title: 'Chapter 1',
      explains: [concept('Known'), concept('Used'), concept('Fresh')],
    });
    expect(byKey(space, 'known')).toMatchObject({ level: 'none', status: 'confirmed' });
    expect(byKey(space, 'used')).toMatchObject({ level: 'used', status: 'inferred' });
    expect(byKey(space, 'fresh')).toMatchObject({ level: 'idea', status: 'inferred' });
    expect(byKey(space, 'fresh')!.evidence[0]).toMatchObject({
      source: 'understood',
      chapterTitle: 'Chapter 1',
    });
    await space.knowledge.close();
    await removeDir(dir);
  });
});

describe('KnowledgeService.recordQuiz (FR-91)', () => {
  const question = (label: string): QuizQuestion => ({
    id: 'q1',
    kind: 'choice',
    concept: concept(label),
    conceptHidden: false,
    whyHard: 'Tricky.',
    prompt: 'Which one?',
    options: [
      { id: 'a', label: 'yes' },
      { id: 'b', label: 'no' },
    ],
    attempts: [],
  });
  const attempt = (verdict: 'correct' | 'incorrect' | 'partial', at: string): QuizAttempt => ({
    id: `a-${at}`,
    answer: { kind: 'choice', optionId: verdict === 'correct' ? 'a' : 'b' },
    at,
    recorded: false,
    grading: {
      status: 'graded',
      result: {
        verdict,
        score: verdict === 'correct' ? 1 : 0,
        feedback: [{ type: 'prose', id: 'f1', markdown: 'x' }],
      },
    },
  });
  it('creates an inferred idea entry, lowers inferred levels, keeps confirmed ones, one revision per call', async () => {
    const { dir, space, service, events } = await setup();
    const chapter = { title: 'Ch 1' };
    service.recordQuiz(space, {
      story,
      chapter,
      question: question('Hooks'),
      attempts: [
        attempt('incorrect', '2025-01-02T00:00:00.000Z'),
        attempt('correct', '2025-01-03T00:00:00.000Z'),
      ],
    });
    const hooks = byKey(space, 'hooks')!;
    expect(hooks).toMatchObject({ status: 'inferred', level: 'idea', quiz: { state: 'passed' } });
    expect(hooks.evidence.map((e) => [e.source, e.result, e.answer])).toEqual([
      ['quiz', 'correct', 'yes'],
      ['quiz', 'incorrect', 'no'],
    ]);
    expect(events).toHaveLength(1);
    service.infer(space, [{ concept: concept('Effects'), level: 'expert', evidence: {} }]);
    service.recordQuiz(space, {
      story,
      chapter,
      question: question('Effects'),
      attempts: [attempt('partial', '2025-01-04T00:00:00.000Z')],
    });
    expect(byKey(space, 'effects')).toMatchObject({ level: 'idea', quiz: { state: 'failed' } });
    service.correct(space, story, concept('Refs'), 'expert');
    service.recordQuiz(space, {
      story,
      chapter,
      question: question('Refs'),
      attempts: [attempt('incorrect', '2025-01-05T00:00:00.000Z')],
    });
    expect(byKey(space, 'refs')).toMatchObject({
      level: 'expert',
      status: 'confirmed',
      quiz: { state: 'failed' },
    });
    await space.knowledge.close();
    await removeDir(dir);
  });
});

describe('knowledge API', () => {
  let server: TestServer;
  let p: string;

  beforeAll(async () => {
    server = await startServer();
    p = expectStatus(
      await call<UserProfile>(server, 'POST', '/api/profiles', { name: 'API learner' }),
      201,
    ).id;
  });

  afterAll(async () => {
    await server.close();
    await removeDir(server.dataDir);
  });

  const view = async (profile = p) =>
    expectStatus(
      await storyCall<KnowledgeView>(server, 'GET', '/api/knowledge', undefined, profile),
      200,
    );

  it('AC 47: edit level, confirm, delete, add (existing key updated) and reset, one event each', async () => {
    const log = recordEvents(server);
    const added = expectStatus(
      await storyCall<KnowledgeEntry>(
        server,
        'POST',
        '/api/knowledge/entries',
        { label: '  Event   loop ', level: 'idea' },
        p,
      ),
      200,
    );
    expect(added).toMatchObject({ key: 'event-loop', label: 'Event loop', status: 'confirmed' });
    const again = expectStatus(
      await storyCall<KnowledgeEntry>(
        server,
        'POST',
        '/api/knowledge/entries',
        { label: 'Event loop', level: 'expert' },
        p,
      ),
      200,
    );
    expect(again).toMatchObject({ id: added.id, level: 'expert' });
    expect((await view()).entries).toHaveLength(1);

    const space = server.ctx.stores.profiles.space(p)!;
    server.ctx.knowledge.infer(space, [
      { concept: { key: 'streams', label: 'Streams' }, level: 'used', evidence: {} },
    ]);
    const inferred = (await view()).entries.find((e) => e.key === 'streams')!;
    const confirmed = expectStatus(
      await storyCall<KnowledgeEntry>(
        server,
        'PATCH',
        `/api/knowledge/entries/${inferred.id}`,
        { confirm: true },
        p,
      ),
      200,
    );
    expect(confirmed).toMatchObject({ level: 'used', status: 'confirmed' });
    const leveled = expectStatus(
      await storyCall<KnowledgeEntry>(
        server,
        'PATCH',
        `/api/knowledge/entries/${inferred.id}`,
        { level: 'none' },
        p,
      ),
      200,
    );
    expect(leveled).toMatchObject({ level: 'none', status: 'confirmed' });
    expect(leveled.evidence[0]).toMatchObject({ source: 'manual', level: 'none' });

    expectStatus(
      await storyCall(server, 'DELETE', `/api/knowledge/entries/${inferred.id}`, undefined, p),
      200,
    );
    expect((await view()).entries.map((e) => e.key)).toEqual(['event-loop']);
    expectStatus(await storyCall(server, 'POST', '/api/knowledge/reset', undefined, p), 200);
    const empty = await view();
    expect(empty.entries).toEqual([]);
    log.stop();
    const revisions = log.of('knowledge.updated').map((e) => e.revision);
    expect(revisions).toEqual([1, 2, 3, 4, 5, 6, 7]);
    expect(empty.revision).toBe(7);
    expect(log.of('knowledge.updated').every((e) => e.profileId === p)).toBe(true);
  });

  it('validates input, scopes by profile and requires the client header', async () => {
    const post = (body: unknown, headers: Record<string, string> = {}) =>
      call(server, 'POST', '/api/knowledge/entries', body, {
        'x-codesplainer-profile': p,
        ...headers,
      });
    expect((await post({ label: 'one two three four five six seven', level: 'idea' })).status).toBe(
      400,
    );
    expect((await post({ label: '', level: 'idea' })).status).toBe(400);
    expect((await post({ label: 'Ok', level: 'guru' })).status).toBe(400);
    expect((await post({ label: 'Ok', level: 'idea' }, { 'x-codesplainer': '' })).status).toBe(403);
    expect(
      (
        await call(server, 'POST', '/api/knowledge/reset', undefined, {
          'x-codesplainer-profile': p,
          'x-codesplainer': '',
        })
      ).status,
    ).toBe(403);
    expect((await call(server, 'GET', '/api/knowledge')).status).toBe(400);
    expect(
      (await call(server, 'GET', '/api/knowledge', undefined, { 'x-codesplainer-profile': 'nope' }))
        .status,
    ).toBe(400);
    expectStatus(await post({ label: 'Mine', level: 'idea' }), 200);
    expect((await view('default')).entries.some((e) => e.key === 'mine')).toBe(false);
    const mine = (await view()).entries.find((e) => e.key === 'mine')!;
    expect(
      (await storyCall(server, 'PATCH', `/api/knowledge/entries/${mine.id}`, {}, p)).status,
    ).toBe(400);
    expect(
      (await storyCall(server, 'DELETE', `/api/knowledge/entries/${mine.id}`, undefined, 'default'))
        .status,
    ).toBe(404);
  });
});

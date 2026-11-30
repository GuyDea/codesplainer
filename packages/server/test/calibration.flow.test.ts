/**
 * Warm-up questions, the knowledge profile and assumed knowledge end to end with the offline Demo
 * provider (ACs 37-49). Every test works in its own user profile, so knowledge never leaks
 * between tests.
 */
import { readdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import {
  chapterDisplayState,
  classifyAssumption,
  entriesByKey,
  type CalibrationRound,
  type KnowledgeView,
  type StoryChangeSet,
  type StoryView,
  type UserProfile,
  type Workspace,
} from '@codesplainer/shared';
import {
  call,
  createWorkspace,
  expectStatus,
  getStory,
  makeProject,
  recordEvents,
  removeDir,
  startServer,
  storyCall,
  waitFor,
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

type ErrorBody = { error: { code: string; message: string } };

let profileCount = 0;
let testProfiles: string[] = [];
async function freshProfile(): Promise<string> {
  const res = await call<UserProfile>(server, 'POST', '/api/profiles', {
    name: `Learner ${++profileCount}`,
  });
  const id = expectStatus(res, 201).id;
  testProfiles.push(id);
  return id;
}
// The server allows 20 profiles: every test removes the ones it made.
afterEach(async () => {
  for (const id of testProfiles)
    expectStatus(await call(server, 'DELETE', `/api/profiles/${id}`), 200);
  testProfiles = [];
});

const url = (s: { id: string }, rest = '') => `/api/stories/${s.id}${rest}`;

async function create(p: string, body: Record<string, unknown> = {}): Promise<StoryView> {
  const res = await storyCall<StoryView>(
    server,
    'POST',
    '/api/stories',
    { workspaceId: ws.id, question: 'How does saving data work?', ...body },
    p,
  );
  return expectStatus(res, 201);
}

const roundDone = (p: string, id: string, i: number) =>
  waitForStory(server, id, (v) => v.calibration.rounds[i]?.run.status === 'done', p);

/** Answers by option label; questions without picks are skipped. */
function answers(
  round: CalibrationRound,
  picks: Record<string, string[]>,
  other: Record<string, string> = {},
) {
  return round.questions.map((q) => {
    const optionIds = q.options.filter((o) => picks[q.id]?.includes(o.label)).map((o) => o.id);
    const text = other[q.id];
    return optionIds.length || text
      ? { questionId: q.id, optionIds, ...(text ? { other: text } : {}) }
      : { questionId: q.id, optionIds: [], skipped: true };
  });
}

async function answer(
  p: string,
  s: { id: string },
  round: CalibrationRound,
  picks: Record<string, string[]>,
  other?: Record<string, string>,
) {
  return storyCall<StoryChangeSet>(
    server,
    'POST',
    url(s, '/calibration'),
    { roundId: round.id, answers: answers(round, picks, other) },
    p,
  );
}

const knowledge = async (p: string) =>
  expectStatus(await storyCall<KnowledgeView>(server, 'GET', '/api/knowledge', undefined, p), 200);
const entry = async (p: string, key: string) =>
  (await knowledge(p)).entries.find((e) => e.key === key);

const outlineDone = (p: string, id: string) =>
  waitForStory(server, id, (v) => v.outline.run?.status === 'done', p);

describe('warm-up rounds', () => {
  it('AC 37: a new story starts with round 1 (two questions) and no outline run', async () => {
    const p = await freshProfile();
    const s = await create(p);
    expect(s.phase).toBe('calibrating');
    expect(s.calibration.rounds).toHaveLength(1);
    expect(s.outline.run?.status).toBe('idle');
    const done = await roundDone(p, s.id, 0);
    const round = done.calibration.rounds[0]!;
    expect(round.outcome).toBe('ask');
    expect(round.questions.map((q) => q.kind)).toEqual(['single', 'multi']);
    expect(round.questions[0]!.options.map((o) => o.level)).toEqual([
      'none',
      'idea',
      'used',
      'expert',
    ]);
    expect(round.questions[1]!.options.some((o) => o.label === 'None of these')).toBe(true);
    expect(done.phase).toBe('calibrating');
    expect(done.outline.run?.status).toBe('idle');
  });

  it('AC 38/44: "Never heard of it" → a drill-down round; the outline starts with a nutshell chapter', async () => {
    const p = await freshProfile();
    const s = await create(p);
    const r1 = (await roundDone(p, s.id, 0)).calibration.rounds[0]!;
    const q1 = r1.questions[0]!;
    expectStatus(await answer(p, s, r1, { [q1.id]: ['Never heard of it'] }), 200);
    const r2 = (await roundDone(p, s.id, 1)).calibration.rounds[1]!;
    expect(r2.outcome).toBe('ask');
    expect(r2.questions).toHaveLength(1);
    expect(r2.questions[0]).toMatchObject({
      parentQuestionId: q1.id,
      concept: { key: 'modules-and-imports' },
    });
    expectStatus(await answer(p, s, r2, { [r2.questions[0]!.id]: ['Know it well'] }), 200);
    const planned = await outlineDone(p, s.id);
    expect(planned.calibration.endedAt).toBeDefined();
    expect(planned.chapters[0]!.title).toBe(`${q1.concept.label} in a nutshell`);
    // AC 42: the level answers are confirmed entries with calibration evidence.
    const lang = await entry(p, q1.concept.key);
    expect(lang).toMatchObject({ level: 'none', status: 'confirmed' });
    expect(lang!.evidence[0]).toMatchObject({
      source: 'calibration',
      storyId: s.id,
      storyTitle: expect.any(String),
      question: q1.text,
      answer: 'Never heard of it',
      at: expect.any(String),
    });
    expect(await entry(p, 'modules-and-imports')).toMatchObject({
      level: 'expert',
      status: 'confirmed',
    });
  });

  it('AC 38/44/45: "Know it well" → ready, no nutshell chapter, the language assumed (skipped)', async () => {
    const p = await freshProfile();
    const s = await create(p);
    const r1 = (await roundDone(p, s.id, 0)).calibration.rounds[0]!;
    const [q1, q2] = r1.questions;
    expectStatus(
      await answer(p, s, r1, { [q1!.id]: ['Know it well'], [q2!.id]: ['A test runner'] }),
      200,
    );
    const planned = await outlineDone(p, s.id);
    expect(planned.calibration.rounds).toHaveLength(2);
    expect(planned.calibration.rounds[1]).toMatchObject({ outcome: 'ready', questions: [] });
    expect(planned.chapters).toHaveLength(5);
    expect(planned.chapters.some((c) => /nutshell/.test(c.title))).toBe(false);
    expect(planned.assumptions).toContainEqual(
      expect.objectContaining({
        key: q1!.concept.key,
        scope: 'story',
        treatment: 'skipped',
        class: 'backed',
      }),
    );
    // The unbacked Git assumption became an inferred entry (AC 45).
    const git = planned.assumptions.find((a) => a.key === 'version-control' && a.scope === 'story');
    expect(git).toMatchObject({ class: 'unbacked', snapshot: null });
    await waitFor(async () => (await entry(p, 'version-control'))?.status === 'inferred');
    expect((await entry(p, 'version-control'))!.evidence[0]).toMatchObject({
      source: 'inferred',
      storyId: s.id,
    });
    expect(await entry(p, 'test-runners')).toMatchObject({ level: 'used', status: 'confirmed' });
  });

  it('AC 45: a conflicting assumption adds a run warning', async () => {
    const p = await freshProfile();
    // The mock assumes "Git" with the key version-control.
    expectStatus(
      await storyCall(
        server,
        'POST',
        '/api/knowledge/entries',
        { label: 'Version control', level: 'none' },
        p,
      ),
      200,
    );
    const s = await create(p, { calibrate: false });
    const planned = await outlineDone(p, s.id);
    const git = planned.assumptions.find((a) => a.key === 'version-control' && a.scope === 'story');
    expect(git).toMatchObject({
      class: 'conflict',
      snapshot: { level: 'none', status: 'confirmed' },
    });
    expect(planned.outline.run!.warnings).toContain(
      'Assumed "Git", but you said "Never heard of it".',
    );
    // The confirmed entry keeps its level: the assumption added evidence at most.
    expect(await entry(p, 'version-control')).toMatchObject({ level: 'none', status: 'confirmed' });
  });

  it('AC 40: skip before the first answer, between rounds, and calibrate: false', async () => {
    const p = await freshProfile();
    process.env.CODESPLAINER_MOCK_DELAY_MS = '100';
    let early: StoryView;
    try {
      early = await create(p);
      expectStatus(
        await storyCall(server, 'POST', url(early, '/calibration/skip'), undefined, p),
        200,
      );
    } finally {
      process.env.CODESPLAINER_MOCK_DELAY_MS = '0';
    }
    const skipped = await getStory(server, early.id, p);
    expect(skipped.phase).toBe('outlining');
    expect(skipped.calibration.skipped).toBe(true);
    expect(skipped.calibration.rounds[0]).toMatchObject({
      skipped: true,
      run: { status: 'cancelled' },
    });
    await outlineDone(p, early.id);

    const between = await create(p);
    const r1 = (await roundDone(p, between.id, 0)).calibration.rounds[0]!;
    expectStatus(await answer(p, between, r1, { [r1.questions[0]!.id]: ['Know the idea'] }), 200);
    expectStatus(
      await storyCall(server, 'POST', url(between, '/calibration/skip'), undefined, p),
      200,
    );
    const kept = await outlineDone(p, between.id);
    expect(kept.calibration.rounds[0]!.answers).toHaveLength(2);
    expect(kept.calibration.rounds[1]!.skipped).toBe(true);
    const again = await storyCall<ErrorBody>(
      server,
      'POST',
      url(between, '/calibration/skip'),
      undefined,
      p,
    );
    expect(again.status).toBe(409);

    const direct = await create(p, { calibrate: false });
    expect(direct.phase).toBe('outlining');
    expect(direct.calibration.rounds).toEqual([]);
    expect(direct.outline.run?.status).toMatch(/queued|running|done/);
  });

  it('AC 41: invalid answers are rejected and leave the profile unchanged', async () => {
    const p = await freshProfile();
    const s = await create(p);
    const r1 = (await roundDone(p, s.id, 0)).calibration.rounds[0]!;
    const [q1, q2] = r1.questions;
    const before = await knowledge(p);
    const post = (body: unknown) =>
      storyCall<ErrorBody>(server, 'POST', url(s, '/calibration'), body, p);
    const ok = (q: string) => ({ questionId: q, optionIds: [], skipped: true });
    expect(
      (
        await post({
          roundId: r1.id,
          answers: [{ questionId: q1!.id, optionIds: ['nope'] }, ok(q2!.id)],
        })
      ).status,
    ).toBe(400);
    expect(
      (await post({ roundId: r1.id, answers: [ok(q1!.id), ok(q2!.id), ok('r9q9')] })).status,
    ).toBe(400);
    expect((await post({ roundId: r1.id, answers: [ok(q1!.id)] })).status).toBe(400);
    expect(
      (
        await post({
          roundId: r1.id,
          answers: [{ questionId: q1!.id, optionIds: [], other: 'x'.repeat(501) }, ok(q2!.id)],
        })
      ).status,
    ).toBe(400);
    expect(
      (
        await post({
          roundId: r1.id,
          answers: [
            { questionId: q1!.id, optionIds: q1!.options.slice(0, 2).map((o) => o.id) },
            ok(q2!.id),
          ],
        })
      ).status,
    ).toBe(400);
    expect(
      (await post({ roundId: r1.id, answers: [{ questionId: q1!.id, optionIds: [] }, ok(q2!.id)] }))
        .status,
    ).toBe(400);
    expect((await post({ roundId: 'nope', answers: [ok(q1!.id), ok(q2!.id)] })).status).toBe(409);
    expect(await knowledge(p)).toEqual(before);
    expectStatus(await post({ roundId: r1.id, answers: [ok(q1!.id), ok(q2!.id)] }), 200);
    expect((await post({ roundId: r1.id, answers: [ok(q1!.id), ok(q2!.id)] })).status).toBe(409);
  });

  it('R#13: "Other" texts become evidence at once and inferred entries from the next run', async () => {
    const p = await freshProfile();
    const s = await create(p);
    const r1 = (await roundDone(p, s.id, 0)).calibration.rounds[0]!;
    const [q1, q2] = r1.questions;
    expectStatus(
      await answer(
        p,
        s,
        r1,
        { [q1!.id]: ['Used it'] },
        { [q1!.id]: 'Mostly small scripts', [q2!.id]: 'I use pnpm every day' },
      ),
      200,
    );
    // Existing entry (the level answer of the same question): the text is evidence right away.
    const lang = await entry(p, q1!.concept.key);
    expect(lang).toMatchObject({ level: 'used', status: 'confirmed' });
    expect(lang!.evidence.filter((e) => e.source === 'calibration').map((e) => e.answer)).toEqual([
      'Mostly small scripts',
      'Used it',
    ]);
    // No entry yet for question 2's concept: round 2 (ready) interprets the text.
    await outlineDone(p, s.id);
    const tools = await waitFor(() => entry(p, q2!.concept.key));
    expect(tools).toMatchObject({ status: 'inferred', level: 'idea' });
    expect(tools!.evidence[0]).toMatchObject({
      source: 'inferred',
      answer: 'I use pnpm every day',
      question: q2!.text,
    });

    // The learner skipping after the last answered round: the outline interprets the text.
    const p2 = await freshProfile();
    const t = await create(p2);
    const t1 = (await roundDone(p2, t.id, 0)).calibration.rounds[0]!;
    process.env.CODESPLAINER_MOCK_DELAY_MS = '100';
    try {
      expectStatus(
        await answer(
          p2,
          t,
          t1,
          { [t1.questions[0]!.id]: ['Never heard of it'] },
          {
            [t1.questions[1]!.id]: 'Only npm',
          },
        ),
        200,
      );
      expectStatus(
        await storyCall(server, 'POST', url(t, '/calibration/skip'), undefined, p2),
        200,
      );
    } finally {
      process.env.CODESPLAINER_MOCK_DELAY_MS = '0';
    }
    await outlineDone(p2, t.id);
    const fromOutline = await waitFor(() => entry(p2, t1.questions[1]!.concept.key));
    expect(fromOutline).toMatchObject({ status: 'inferred' });
    expect(fromOutline!.evidence[0]!.answer).toBe('Only npm');
  });

  it('R#30: a returning learner with everything confirmed gets a ready round with a warning', async () => {
    const p = await freshProfile();
    const s0 = await create(p);
    const r1 = (await roundDone(p, s0.id, 0)).calibration.rounds[0]!;
    for (const q of r1.questions)
      expectStatus(
        await storyCall(
          server,
          'POST',
          '/api/knowledge/entries',
          { label: q.concept.label, level: 'used' },
          p,
        ),
        200,
      );
    const s = await create(p);
    const done = await roundDone(p, s.id, 0);
    expect(done.calibration.rounds[0]).toMatchObject({ outcome: 'ready', questions: [] });
    expect(done.calibration.rounds[0]!.run.warnings).toContain(
      'Skipped questions about concepts you already confirmed.',
    );
    await outlineDone(p, s.id);
  });
});

describe('mid-story questions', () => {
  it('AC 49: chapter 3 needs input; answering writes it with content', async () => {
    const p = await freshProfile();
    const s = await create(p, { calibrate: false });
    const planned = await outlineDone(p, s.id);
    const ch3 = planned.chapters[2]!;
    expectStatus(
      await storyCall(server, 'POST', url(s, `/chapters/${ch3.id}/generate`), {}, p),
      200,
    );
    const asked = await waitForStory(server, s.id, (v) => v.chapters[2]!.run.status === 'done', p);
    const c = asked.chapters[2]!;
    expect(chapterDisplayState(c).state).toBe('needs-input');
    expect(c.content).toBeUndefined();
    expect(c.calibrated).toBe(true);
    expect(c.needsInput!.questions).toHaveLength(1);
    expect(c.needsInput!.run.id).not.toBe(c.run.id);
    // The record is not a run of the run routes.
    expect(
      (await storyCall(server, 'POST', url(s, `/runs/${c.needsInput!.run.id}/retry`), {}, p))
        .status,
    ).toBe(404);
    const q = c.needsInput!.questions[0]!;
    expectStatus(
      await storyCall(
        server,
        'POST',
        url(s, `/chapters/${c.id}/calibration`),
        {
          roundId: c.needsInput!.id,
          answers: [{ questionId: q.id, optionIds: [q.options[2]!.id] }],
        },
        p,
      ),
      200,
    );
    const written = await waitForStory(server, s.id, (v) => !!v.chapters[2]!.content, p);
    expect(chapterDisplayState(written.chapters[2]!).state).toBe('ready');
    expect(written.chapters[2]!.needsInput!.answers).toHaveLength(1);
    expect(await entry(p, 'modules-and-imports')).toMatchObject({
      level: 'used',
      status: 'confirmed',
    });
    // Answered once: the same round can't be answered again.
    expect(
      (await storyCall(server, 'POST', url(s, `/chapters/${c.id}/calibration/skip`), undefined, p))
        .status,
    ).toBe(409);
  });
});

describe('assumed knowledge', () => {
  /** A story whose chapter 1 is written (calibrate: false). */
  async function readyStory(p: string) {
    const s = await create(p, { calibrate: false });
    return waitForStory(
      server,
      s.id,
      (v) => !!v.chapters[0]?.content && v.chapters[0].run.status === 'done',
      p,
    );
  }
  const chapterGit = (s: StoryView) =>
    s.assumptions.find((a) => a.scope === s.chapters[0]!.id && a.key === 'version-control')!;
  const storyGit = (s: StoryView) =>
    s.assumptions.find((a) => a.scope === 'story' && a.key === 'version-control')!;

  it('AC 48: "I don\'t actually know this" on a done chapter → correction entry, catch-up, understood cleared', async () => {
    const p = await freshProfile();
    const s = await readyStory(p);
    const ch1 = s.chapters[0]!;
    expectStatus(
      await storyCall(server, 'PATCH', url(s, `/chapters/${ch1.id}`), { understood: true }, p),
      200,
    );
    const set = expectStatus(
      await storyCall<StoryChangeSet>(
        server,
        'POST',
        url(s, `/assumptions/${chapterGit(s).id}/correct`),
        { level: 'idea' },
        p,
      ),
      200,
    );
    expect(set.changes.some((c) => c.kind === 'catchUp')).toBe(true);
    const now = await getStory(server, s.id, p);
    expect(now.chapters[0]!.understoodAt).toBeUndefined();
    expect(chapterGit(now).correctedAt).toBeDefined();
    const done = await waitForStory(
      server,
      s.id,
      (v) => v.chapters[0]!.catchUps[0]?.run.status === 'done',
      p,
    );
    const cu = done.chapters[0]!.catchUps[0]!;
    expect(cu).toMatchObject({ trigger: 'assumption', concept: { key: 'version-control' } });
    expect(cu.blocks!.length).toBeGreaterThanOrEqual(1);
    const git = await entry(p, 'version-control');
    expect(git).toMatchObject({ level: 'idea', status: 'confirmed' });
    expect(git!.evidence[0]).toMatchObject({ source: 'correction', storyId: s.id });
    // Catch-ups can be removed.
    const removed = expectStatus(
      await storyCall<StoryChangeSet>(server, 'DELETE', url(s, `/catchups/${cu.id}`), undefined, p),
      200,
    );
    const head = removed.changes[0];
    expect(head?.kind === 'head' && head.head.chapters[0]!.catchUpIds).toEqual([]);
  });

  it('AC 48: a correction on a chapter being rewritten starts no run', async () => {
    const p = await freshProfile();
    const s = await readyStory(p);
    process.env.CODESPLAINER_MOCK_DELAY_MS = '150';
    try {
      expectStatus(
        await storyCall(
          server,
          'POST',
          url(s, `/chapters/${s.chapters[0]!.id}/regenerate`),
          { variant: 'different' },
          p,
        ),
        200,
      );
      expectStatus(
        await storyCall(server, 'POST', url(s, `/assumptions/${chapterGit(s).id}/correct`), {}, p),
        200,
      );
      const now = await getStory(server, s.id, p);
      expect(now.chapters[0]!.catchUps).toEqual([]);
      expect(chapterGit(now).correctedAt).toBeDefined();
    } finally {
      process.env.CODESPLAINER_MOCK_DELAY_MS = '0';
    }
    expect(await waitFor(() => entry(p, 'version-control'))).toMatchObject({
      level: 'none',
      status: 'confirmed',
    });
  });

  it('AC 48 / R2#16a: a story-level correction inserts a prerequisite chapter; current only right before it', async () => {
    const p = await freshProfile();
    const s = await readyStory(p);
    const first = s.chapters[0]!;
    // Reader on chapter 2: the prerequisite goes before chapter 1 and doesn't move the reader.
    expectStatus(
      await storyCall(server, 'PATCH', url(s), { currentChapterId: s.chapters[1]!.id }, p),
      200,
    );
    expectStatus(
      await storyCall(server, 'POST', url(s, `/assumptions/${storyGit(s).id}/correct`), {}, p),
      200,
    );
    const inserted = await getStory(server, s.id, p);
    expect(inserted.chapters).toHaveLength(6);
    expect(inserted.chapters[0]).toMatchObject({
      kind: 'prerequisite',
      title: 'Git in a nutshell',
      explains: [{ key: 'version-control', label: 'Git' }],
    });
    expect(inserted.chapters[1]!.id).toBe(first.id);
    expect(inserted.currentChapterId).toBe(s.chapters[1]!.id);
    expect(inserted.chapters[0]!.run.status).toMatch(/queued|running|done/);
    const written = await waitForStory(server, s.id, (v) => !!v.chapters[0]!.content, p);
    expect(written.chapters[0]!.content!.blocks.length).toBeGreaterThanOrEqual(1);
    // A second correction of the same concept inserts nothing.
    expectStatus(
      await storyCall(server, 'POST', url(s, `/assumptions/${storyGit(s).id}/correct`), {}, p),
      200,
    );
    expect((await getStory(server, s.id, p)).chapters).toHaveLength(6);

    // Reader on chapter 1: a prerequisite inserted right before it becomes current.
    const p2 = await freshProfile();
    const t = await readyStory(p2);
    expectStatus(
      await storyCall(server, 'POST', url(t, `/assumptions/${storyGit(t).id}/correct`), {}, p2),
      200,
    );
    const moved = await getStory(server, t.id, p2);
    expect(moved.chapters[0]!.kind).toBe('prerequisite');
    expect(moved.currentChapterId).toBe(moved.chapters[0]!.id);
  });

  it('caps prerequisite chapters at 2 per story', async () => {
    const p = await freshProfile();
    const s = await readyStory(p);
    const stored = server.ctx.stores.profiles.space(p)!.stories.get(s.id)!;
    for (const key of ['alpha', 'beta', 'gamma'])
      stored.assumptions.push({
        id: `a-${key}`,
        key,
        label: key,
        level: 'used',
        treatment: 'abbreviated',
        scope: 'story',
        class: 'unbacked',
        snapshot: null,
      });
    const correct = (id: string) =>
      storyCall<ErrorBody>(server, 'POST', url(s, `/assumptions/${id}/correct`), {}, p);
    expectStatus(await correct('a-alpha'), 200);
    expectStatus(await correct('a-beta'), 200);
    const third = await correct('a-gamma');
    expect(third.status).toBe(409);
    expect(third.json.error.message).toMatch(/Too many chapters/);
    expect(
      (await getStory(server, s.id, p)).chapters.filter((c) => c.kind === 'prerequisite'),
    ).toHaveLength(2);
    expect(
      (await storyCall(server, 'POST', url(s, '/assumptions/nope/correct'), {}, p)).status,
    ).toBe(404);
  });

  it("R2#16b: a regeneration replaces the chapter's assumptions but keeps confirmed ones once", async () => {
    const p = await freshProfile();
    const s = await readyStory(p);
    const git = chapterGit(s);
    expectStatus(
      await storyCall(server, 'POST', url(s, `/assumptions/${git.id}/confirm`), undefined, p),
      200,
    );
    expect(await waitFor(() => entry(p, 'version-control'))).toMatchObject({ status: 'confirmed' });
    expectStatus(
      await storyCall(
        server,
        'POST',
        url(s, `/chapters/${s.chapters[0]!.id}/regenerate`),
        { variant: 'different' },
        p,
      ),
      200,
    );
    const regen = await waitForStory(
      server,
      s.id,
      (v) => v.chapters[0]!.version === 2 && v.chapters[0]!.run.status === 'done',
      p,
    );
    const scoped = regen.assumptions.filter((a) => a.scope === regen.chapters[0]!.id);
    expect(scoped).toHaveLength(1);
    expect(scoped[0]).toMatchObject({ id: git.id, confirmedAt: expect.any(String) });
  });

  it('"Yes, I know this" on a conflict chip raises the entry to the assumed level (chip backed)', async () => {
    const p = await freshProfile();
    const s = await readyStory(p);
    const git = chapterGit(s);
    expect(git.level).not.toBe('none');
    expectStatus(
      await storyCall(server, 'POST', url(s, `/assumptions/${git.id}/correct`), {}, p),
      200,
    );
    const corrected = await waitFor(() => entry(p, 'version-control'));
    expect(corrected).toMatchObject({ level: 'none', status: 'confirmed' });
    expect(classifyAssumption(git, entriesByKey((await knowledge(p)).entries))).toBe('conflict');
    expectStatus(
      await storyCall(server, 'POST', url(s, `/assumptions/${git.id}/confirm`), undefined, p),
      200,
    );
    const confirmed = await waitFor(async () => {
      const e = await entry(p, 'version-control');
      return e?.level === git.level ? e : undefined;
    });
    expect(confirmed).toMatchObject({ level: git.level, status: 'confirmed' });
    expect(confirmed!.evidence[0]).toMatchObject({ source: 'manual', level: git.level });
    expect(classifyAssumption(git, entriesByKey((await knowledge(p)).entries))).toBe('backed');
  });

  it('"Yes, I know this" on an inferred entry below the assumed level confirms at the assumed level; a higher level is kept', async () => {
    const p = await freshProfile();
    const s = await readyStory(p);
    const git = chapterGit(s);
    // An inferred entry below the assumed level ("Assumed (not confirmed)").
    await waitFor(() => entry(p, 'version-control'));
    const store = server.ctx.stores.profiles.space(p)!.knowledge;
    const file = store.get();
    store.set({
      ...file,
      revision: file.revision + 1,
      entries: file.entries.map((e) =>
        e.key === 'version-control' ? { ...e, level: 'none', status: 'inferred' } : e,
      ),
    });
    expect(classifyAssumption(git, entriesByKey((await knowledge(p)).entries))).toBe('inferred');
    expectStatus(
      await storyCall(server, 'POST', url(s, `/assumptions/${git.id}/confirm`), undefined, p),
      200,
    );
    const confirmed = await waitFor(async () => {
      const e = await entry(p, 'version-control');
      return e?.status === 'confirmed' ? e : undefined;
    });
    expect(confirmed).toMatchObject({ level: git.level });
    expect(classifyAssumption(git, entriesByKey((await knowledge(p)).entries))).toBe('backed');
    // An entry above the assumed level keeps its level.
    expectStatus(
      await storyCall(
        server,
        'PATCH',
        `/api/knowledge/entries/${confirmed!.id}`,
        { level: 'expert' },
        p,
      ),
      200,
    );
    expectStatus(
      await storyCall(server, 'POST', url(s, `/assumptions/${git.id}/confirm`), undefined, p),
      200,
    );
    await waitFor(async () => {
      const e = await entry(p, 'version-control');
      return e?.evidence[0]?.source === 'manual' && e.evidence[0].storyId === s.id ? e : undefined;
    });
    expect(await entry(p, 'version-control')).toMatchObject({
      level: 'expert',
      status: 'confirmed',
    });
  });

  it('FR-67: mark as understood adds explained concepts as inferred "idea" entries', async () => {
    const p = await freshProfile();
    const s = await readyStory(p);
    const ch1 = s.chapters[0]!;
    expectStatus(
      await storyCall(server, 'PATCH', url(s, `/chapters/${ch1.id}`), { understood: true }, p),
      200,
    );
    const key = ch1.explains[0]!.key;
    const e = await waitFor(() => entry(p, key));
    expect(e).toMatchObject({ level: 'idea', status: 'inferred' });
    expect(e!.evidence[0]).toMatchObject({ source: 'understood', chapterTitle: ch1.title });
  });
});

describe('knowledge profile storage', () => {
  it('AC 46: knowledge.json lives in the profile folder, survives a restart, is quarantined when corrupt', async () => {
    const p = await freshProfile();
    const log = recordEvents(server);
    const added = expectStatus(
      await storyCall<{ id: string }>(
        server,
        'POST',
        '/api/knowledge/entries',
        { label: 'Closures', level: 'used' },
        p,
      ),
      200,
    );
    log.stop();
    expect(log.of('knowledge.updated')).toEqual([
      { type: 'knowledge.updated', profileId: p, revision: 1 },
    ]);
    await server.ctx.stores.profiles.flush();
    const file = join(server.dataDir, 'profiles', p, 'knowledge.json');
    expect(JSON.parse(await readFile(file, 'utf8'))).toMatchObject({
      format: 'codesplainer/knowledge-profile',
      entries: [{ id: added.id, key: 'closures' }],
    });
    const second = await startServer({ dataDir: server.dataDir });
    try {
      const view = expectStatus(
        await storyCall<KnowledgeView>(second, 'GET', '/api/knowledge', undefined, p),
        200,
      );
      expect(view.entries.map((e) => e.key)).toEqual(['closures']);
      expect(view.revision).toBe(1);
    } finally {
      await second.close();
    }
    await writeFile(file, '{ not json');
    const third = await startServer({ dataDir: server.dataDir });
    try {
      const view = expectStatus(
        await storyCall<KnowledgeView>(third, 'GET', '/api/knowledge', undefined, p),
        200,
      );
      expect(view.entries).toEqual([]);
      const names = await readdir(join(server.dataDir, 'profiles', p));
      expect(names.some((n) => n.startsWith('knowledge.json.corrupt-'))).toBe(true);
    } finally {
      await third.close();
    }
  });
});

/** The Demo provider's story answers are valid, deterministic and honour abort. */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  normalizeCalibrationAnswer,
  normalizeChapterAnswer,
  normalizeFollowUpAnswer,
  normalizeOutline,
  type CalibrationRound,
  type Story,
  type WorkspaceOverview,
} from '@codesplainer/shared';
import type { StoryTask } from '../../src/stories/task';
import { ProcessTracker } from '../../src/agents/process';
import { createMockProvider } from '../../src/agents/providers/mock';
import { buildStoryPrompt } from '../../src/agents/story-prompt';
import type { AgentProvider, StoryRunRequest } from '../../src/agents/types';
import type { StoryTarget } from '../../src/stories/task';
import { verifyBlocks } from '../../src/stories/verify';
import { PROJECT_FILES, makeProject, removeDir } from '../support';
import { chapter, followUp, run, story, task } from '../story-fixtures';
import { makeSettings } from './helpers';

let project: string;
let mock: AgentProvider;

beforeAll(async () => {
  project = await makeProject(PROJECT_FILES);
  mock = createMockProvider({ dataDir: project, tracker: new ProcessTracker(), homeDir: project });
});

afterAll(async () => {
  await removeDir(project);
});

function request(
  s: Story,
  target: StoryTarget,
  signal = new AbortController().signal,
  patch: Partial<StoryTask> = {},
): StoryRunRequest {
  const t = task(s, target, {
    ...patch,
    workspace: {
      id: 'ws1',
      name: 'Demo',
      folders: [{ alias: 'demo', path: project }],
      createdAt: 'x',
      updatedAt: 'x',
    },
  });
  const settings = makeSettings();
  return {
    purpose: target.purpose,
    storyTask: t,
    prompt: buildStoryPrompt(t),
    outputSchema: {},
    folders: [{ alias: 'demo', path: project }],
    providerSettings: settings.providers.mock,
    settings,
    timeoutMs: 10_000,
    signal,
    onActivity: () => undefined,
    validate: () => ({ ok: true }),
  };
}

const ctx = { kind: 'code' as const, detail: 'balanced' as const };
const ws = {
  id: 'ws1',
  name: 'Demo',
  folders: [{ alias: 'demo', path: '' }],
  createdAt: 'x',
  updatedAt: 'x',
};

describe('mock story', () => {
  it('outline: 5 chapters and a Git assumption, without warnings', async () => {
    const r = await mock.run(request(story({ chapters: [] }), { purpose: 'story-outline' }));
    const n = normalizeOutline(r.output, ctx);
    expect(n.ok).toBe(true);
    if (!n.ok) return;
    expect(n.warnings).toEqual([]);
    expect(n.value.chapters).toHaveLength(5);
    expect(n.value.prerequisites.map((a) => a.label)).toEqual(['Git']);
    expect(n.value.chapters.every((c) => c.explains.length > 0)).toBe(true);
  });

  it('chapters 1-2 hold every block type; all survive verification', async () => {
    const chapters = [chapter({ title: 'The big picture' }), chapter({ title: 'Entry points' })];
    const s = story({ chapters });
    const types = new Set<string>();
    for (const c of chapters) {
      const r = await mock.run(
        request(s, { purpose: 'story-chapter', chapterId: c.id, allowQuestions: false }),
      );
      const n = normalizeChapterAnswer(r.output, ctx);
      expect(n.ok).toBe(true);
      if (!n.ok || n.value.status !== 'content') return;
      expect(n.warnings).toEqual([]);
      const v = await verifyBlocks(n.value.content.blocks, {
        ...ws,
        folders: [{ alias: 'demo', path: project }],
      });
      expect(v.warnings).toEqual([]);
      for (const b of v.blocks) types.add(b.type);
    }
    expect(types).toEqual(new Set(['prose', 'diagram', 'code', 'snippet', 'html', 'playground']));
  });

  it('is deterministic and quotes follow-up questions', async () => {
    const c = chapter({
      followUps: [followUp({ id: 'f1', question: 'Where are things saved to disk exactly?' })],
    });
    const s = story({ chapters: [c] });
    const target: StoryTarget = { purpose: 'story-followup', chapterId: c.id, followUpId: 'f1' };
    const a = await mock.run(request(s, target));
    const b = await mock.run(request(s, target));
    expect(a.output).toEqual(b.output);
    const n = normalizeFollowUpAnswer(a.output, ctx);
    expect(n.ok && JSON.stringify(n.value.blocks)).toContain(
      'Where are things saved to disk exactly?',
    );
  });

  it('honours abort', async () => {
    const controller = new AbortController();
    controller.abort('cancelled');
    await expect(
      mock.run(request(story(), { purpose: 'story-outline' }, controller.signal)),
    ).rejects.toMatchObject({
      code: 'cancelled',
    });
  });
});

const overview = {
  workspaceId: 'ws1',
  scannedAt: 'x',
  folders: [],
  totals: { files: 3, bytes: 300 },
  languages: [{ language: 'TypeScript', files: 3, bytes: 300 }],
} as unknown as WorkspaceOverview;

/** A done story round with answers picking the options with these labels. */
function answeredRound(
  questions: CalibrationRound['questions'],
  picks: Record<string, string[]>,
  other?: Record<string, string>,
): CalibrationRound {
  return {
    id: 'round1',
    run: run({ purpose: 'story-calibration' }),
    scope: 'story',
    outcome: 'ask',
    questions,
    answers: questions.map((q) => ({
      questionId: q.id,
      optionIds: q.options.filter((o) => picks[q.id]?.includes(o.label)).map((o) => o.id),
      ...(other?.[q.id] ? { other: other[q.id] } : {}),
      skipped: false,
      at: 'x',
    })),
  };
}

describe('mock calibration', () => {
  const pending = (id = 'round2'): CalibrationRound => ({
    id,
    run: run({ purpose: 'story-calibration', status: 'running' }),
    scope: 'story',
    questions: [],
  });

  async function round1() {
    const s = story({
      phase: 'calibrating',
      chapters: [],
      calibration: { rounds: [pending('round1')], skipped: false },
    });
    const r = await mock.run(
      request(s, { purpose: 'story-calibration', roundId: 'round1' }, undefined, { overview }),
    );
    const n = normalizeCalibrationAnswer(r.output, { ...ctx, questionIdPrefix: 'r1' });
    expect(n.ok).toBe(true);
    if (!n.ok) throw new Error(n.error);
    return n;
  }

  it('round 1 on PROJECT_FILES: a level question and a multi question with generic options', async () => {
    const n = await round1();
    expect(n.warnings).toEqual([]);
    expect(n.value.outcome).toBe('ask');
    const [q1, q2] = n.value.questions;
    expect(n.value.questions).toHaveLength(2);
    expect(q1).toMatchObject({
      id: 'r1q1',
      kind: 'single',
      text: 'How well do you know TypeScript?',
    });
    expect(q1!.options.map((o) => o.level)).toEqual(['none', 'idea', 'used', 'expert']);
    expect(q2).toMatchObject({ id: 'r1q2', kind: 'multi' });
    expect(q2!.options.map((o) => o.label)).toEqual([
      'A package manager (npm, pip…)',
      'A test runner',
      'A bundler or build tool',
      'None of these',
    ]);
    expect(q2!.options.slice(0, 3).every((o) => o.level === 'used' && o.concept)).toBe(true);
    expect(q2!.options[3]!.level).toBeUndefined();
  });

  it('round 2 drills down after "Never heard of it" and is ready after "Know it well"', async () => {
    const { value } = await round1();
    for (const [label, expected] of [
      ['Never heard of it', 'ask'],
      ['Know the idea', 'ask'],
      ['Used it', 'ready'],
      ['Know it well', 'ready'],
    ] as const) {
      const first = answeredRound(value.questions, { r1q1: [label] });
      const s = story({
        phase: 'calibrating',
        chapters: [],
        calibration: { rounds: [first, pending()], skipped: false },
      });
      const r = await mock.run(
        request(s, { purpose: 'story-calibration', roundId: 'round2' }, undefined, { overview }),
      );
      const n = normalizeCalibrationAnswer(r.output, {
        ...ctx,
        questionIdPrefix: 'r2',
        knownQuestionIds: new Set(['r1q1', 'r1q2']),
      });
      expect(n.ok && n.value.outcome).toBe(expected);
      if (expected === 'ask' && n.ok)
        expect(n.value.questions).toEqual([
          expect.objectContaining({
            id: 'r2q1',
            parentQuestionId: 'r1q1',
            concept: { key: 'modules-and-imports', label: 'Modules and imports' },
          }),
        ]);
    }
  });

  it('interprets "Other" answers as inferences of the next run', async () => {
    const s = story({ phase: 'calibrating', chapters: [] });
    const r = await mock.run(
      request(s, { purpose: 'story-outline' }, undefined, {
        overview,
        otherAnswers: [
          {
            questionId: 'r1q1',
            concept: { key: 'typescript', label: 'TypeScript' },
            question: 'How well do you know TypeScript?',
            text: 'I wrote a few scripts',
          },
        ],
      }),
    );
    const n = normalizeOutline(r.output, ctx);
    expect(n.ok && n.value.inferences).toEqual([
      { key: 'typescript', label: 'TypeScript', level: 'idea', otherOf: 'r1q1' },
    ]);
  });

  it('the outline depends on the language level: a nutshell chapter for a gap, a skipped assumption otherwise', async () => {
    const outlineFor = async (level: 'none' | 'expert') => {
      const s = story({ phase: 'outlining', chapters: [] });
      const r = await mock.run(
        request(s, { purpose: 'story-outline' }, undefined, {
          overview,
          knowledge: [{ key: 'typescript', label: 'TypeScript', level, status: 'confirmed' }],
        }),
      );
      const n = normalizeOutline(r.output, ctx);
      if (!n.ok) throw new Error(n.error);
      return n.value;
    };
    const gap = await outlineFor('none');
    expect(gap.chapters).toHaveLength(6);
    expect(gap.chapters[0]).toMatchObject({
      title: 'TypeScript in a nutshell',
      explains: [{ key: 'typescript', label: 'TypeScript' }],
    });
    expect(gap.prerequisites.map((a) => a.key)).toEqual(['version-control']);
    const expert = await outlineFor('expert');
    expect(expert.chapters).toHaveLength(5);
    expect(expert.chapters.some((c) => /nutshell/.test(c.title))).toBe(false);
    expect(expert.prerequisites).toContainEqual(
      expect.objectContaining({ key: 'typescript', treatment: 'skipped' }),
    );
  });

  it('chapter 3 asks about modules and imports once, unless the profile knows them', async () => {
    const chapters = ['The big picture', 'Entry points', 'A key module'].map((title) =>
      chapter({ title, content: undefined }),
    );
    const s = story({ chapters });
    const third = chapters[2]!;
    const ask = await mock.run(
      request(s, { purpose: 'story-chapter', chapterId: third.id, allowQuestions: true }),
    );
    const n = normalizeChapterAnswer(ask.output, {
      ...ctx,
      allowQuestions: true,
      questionIdPrefix: 'm1',
    });
    expect(n.ok && n.value.status).toBe('questions');
    if (n.ok && n.value.status === 'questions')
      expect(n.value.questions[0]).toMatchObject({
        id: 'm1q1',
        concept: { key: 'modules-and-imports' },
      });
    const known = await mock.run(
      request(
        s,
        { purpose: 'story-chapter', chapterId: third.id, allowQuestions: true },
        undefined,
        {
          knowledge: [
            {
              key: 'modules-and-imports',
              label: 'Modules and imports',
              level: 'used',
              status: 'confirmed',
            },
          ],
        },
      ),
    );
    expect(normalizeChapterAnswer(known.output, { ...ctx, allowQuestions: true })).toMatchObject({
      ok: true,
      value: { status: 'content' },
    });
    const again = await mock.run(
      request(s, { purpose: 'story-chapter', chapterId: third.id, allowQuestions: false }),
    );
    expect(normalizeChapterAnswer(again.output, ctx)).toMatchObject({
      ok: true,
      value: { status: 'content' },
    });
  });

  it('a prerequisite chapter is prose plus a small diagram', async () => {
    const pre = chapter({
      title: 'Git in a nutshell',
      kind: 'prerequisite',
      explains: [{ key: 'version-control', label: 'Git' }],
      content: undefined,
    });
    const s = story({ chapters: [pre, chapter({ title: 'The big picture' })] });
    const r = await mock.run(
      request(s, { purpose: 'story-chapter', chapterId: pre.id, allowQuestions: false }),
    );
    const n = normalizeChapterAnswer(r.output, ctx);
    expect(n.ok).toBe(true);
    if (!n.ok || n.value.status !== 'content') return;
    expect(n.value.content.blocks.map((b) => b.type)).toEqual(['prose', 'diagram']);
    expect(n.value.explains).toEqual([{ key: 'version-control', label: 'Git' }]);
  });
});

/** The Demo provider's story answers are valid, deterministic and honour abort. */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  normalizeCalibrationAnswer,
  normalizeChapterAnswer,
  normalizeFollowUpAnswer,
  normalizeGradeAnswer,
  normalizeOutline,
  normalizeQuizAnswer,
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

describe('mock quizzes and grading (M3)', () => {
  const qctx = {
    kind: 'code' as const,
    quiz: { fallbackConcept: { key: 'c', label: 'C' }, count: 4 },
  };
  const quizRun = (id: string) => run({ id, purpose: 'story-quiz', status: 'running' });
  async function quizzes() {
    const ch = chapter({ id: 'c1', title: 'The big picture' });
    const out: {
      kinds: string[];
      value: NonNullable<ReturnType<typeof normalizeQuizAnswer> & { ok: true }>['value'];
    }[] = [];
    const quizList: Story['chapters'][number]['quizzes'] = [];
    for (let i = 0; i < 3; i++) {
      quizList.push({
        id: `z${i}`,
        run: quizRun(`zr${i}`),
        chapterVersion: 1,
        origin: 'chapter',
        questions: [],
        keys: {},
      });
      const s = story({ chapters: [{ ...ch, quizzes: [...quizList] }] });
      const r = await mock.run(
        request(s, { purpose: 'story-quiz', chapterId: 'c1', quizId: `z${i}`, count: 4 }),
      );
      const n = normalizeQuizAnswer(r.output, qctx);
      expect(n.ok, n.ok ? '' : n.error).toBe(true);
      if (!n.ok) throw new Error(n.error);
      // Fixed warnings only (no "dropped" questions, no giveaway replacements).
      expect(n.warnings.filter((w) => /dropped|gave the answer/.test(w))).toEqual([]);
      out.push({ kinds: n.value.questions.map((q) => q.kind), value: n.value });
    }
    return out;
  }
  it('three rotating quizzes cover all seven kinds (AC 54)', async () => {
    const [q1, q2, q3] = await quizzes();
    expect(q1!.kinds).toEqual(['choice', 'order', 'interactive-html']);
    expect(q2!.kinds).toEqual(['multi', 'match', 'diagram-click']);
    expect(q3!.kinds).toEqual(['free-text', 'choice']);
    // Distractor whyWrong texts survive the giveaway filter (R2#4).
    const key = q1!.value.keys.q1!;
    expect(key.kind === 'choice' && Object.keys(key.whyWrong).length).toBeGreaterThanOrEqual(2);
    // The widget reports through codesplainer.submit and contains no answer.
    const widget = q1!.value.questions[2]!;
    const wkey = q1!.value.keys.q3!;
    expect(widget.kind === 'interactive-html' && widget.html).toContain('codesplainer.submit(');
    expect(wkey.kind === 'interactive-html' && wkey.check.type).toBe('equals');
    // The diagram question has no highlight and no summary.
    const d = q2!.value.questions[2]!;
    expect(d.kind === 'diagram-click' && d.spec.nodes.some((n) => n.highlight)).toBe(false);
  });
  it('try another: one choice question on the focus', async () => {
    const s = story({ chapters: [chapter({ id: 'c1' })] });
    const focus = { key: 'module-connections', label: 'Module connections' };
    const r = await mock.run(
      request(s, { purpose: 'story-quiz', chapterId: 'c1', quizId: 'z', count: 1, focus }),
    );
    const n = normalizeQuizAnswer(r.output, qctx);
    expect(n.ok && n.value.questions.map((q) => [q.kind, q.concept.key])).toEqual([
      ['choice', 'module-connections'],
    ]);
  });
  it('grading: keyword → correct, ≥ 20 chars → partial, else incorrect with the misconception', async () => {
    const s = story({ chapters: [chapter({ id: 'c1' })] });
    const target = {
      purpose: 'story-grade' as const,
      chapterId: 'c1',
      quizId: 'z',
      questionId: 'q1',
      attemptId: 'a',
    };
    const grade = async (answer: string) => {
      const r = await mock.run(
        request(s, target, undefined, {
          grading: {
            question: {
              id: 'q1',
              kind: 'free-text',
              maxChars: 600,
              prompt: 'How?',
              concept: { key: 'm', label: 'M' },
              attempts: [],
            },
            rubric: 'mentions import or dependency',
            sample: 'It imports it.',
            answer,
          },
        }),
      );
      const n = normalizeGradeAnswer(r.output, ctx);
      if (!n.ok) throw new Error(n.error);
      return n.value;
    };
    expect(await grade('It imports the other file.')).toMatchObject({
      verdict: 'correct',
      score: 1,
    });
    const partial = await grade('It somehow uses the other file.');
    expect(partial.verdict).toBe('partial');
    expect(partial.feedback).not.toMatch(/import|depend/i);
    expect(await grade('Files.')).toMatchObject({
      verdict: 'incorrect',
      misconception: 'Confuses files with modules',
    });
  });
});

describe('mock general story (M4, AC 53)', () => {
  const gctx = { kind: 'general' as const, detail: 'balanced' as const };
  const QUESTION = 'How does a jet engine work?';
  function generalRequest(
    s: Story,
    target: StoryTarget,
    patch: Partial<StoryTask> = {},
  ): StoryRunRequest {
    const t = task(s, target, { workspace: null, tree: undefined, ...patch });
    const settings = makeSettings();
    return {
      purpose: target.purpose,
      storyTask: t,
      prompt: buildStoryPrompt(t),
      outputSchema: {},
      // The scratch folder: nothing in it is read.
      folders: [{ alias: 'notes', path: '/nonexistent/scratch' }],
      providerSettings: settings.providers.mock,
      settings,
      timeoutMs: 10_000,
      signal: new AbortController().signal,
      onActivity: () => undefined,
      validate: () => ({ ok: true }),
    };
  }
  const general = (patch: Partial<Story> = {}) =>
    story({ kind: 'general', workspaceId: null, question: QUESTION, ...patch });

  it('outline: the four general chapters, the topic from the question', async () => {
    const r = await mock.run(generalRequest(general(), { purpose: 'story-outline' }));
    const n = normalizeOutline(r.output, gctx);
    if (!n.ok) throw new Error(n.error);
    expect(n.warnings).toEqual([]);
    expect(n.value.title).toBe('How a jet engine works');
    expect(n.value.chapters.map((c) => c.title)).toEqual([
      'The big idea',
      'The moving parts',
      'Watch it work',
      'Common pitfalls',
    ]);
    expect(n.value.chapters[0]!.goal).toBe('See what a jet engine does as a whole, in one picture');
  });

  it('chapters: prose + visualisation + playground, a snippet in "Common pitfalls", no code or refs', async () => {
    const titles = ['The big idea', 'The moving parts', 'Watch it work', 'Common pitfalls'];
    const chapters = titles.map((title, i) => chapter({ id: `c${i}`, title, calibrated: true }));
    const s = general({ chapters });
    const types: string[][] = [];
    for (const c of chapters) {
      const r = await mock.run(
        generalRequest(s, { purpose: 'story-chapter', chapterId: c.id, allowQuestions: false }),
      );
      expect(JSON.stringify(r.output)).not.toMatch(/"path":"[^"]/);
      const n = normalizeChapterAnswer(r.output, gctx);
      if (!n.ok || n.value.status !== 'content') throw new Error('no content');
      expect(n.warnings).toEqual([]);
      const { blocks, warnings } = await verifyBlocks(n.value.content.blocks, null);
      expect(warnings).toEqual([]);
      types.push(blocks.map((b) => b.type));
      for (const b of blocks) {
        if (b.type === 'diagram') expect(b.spec.nodes.every((x) => !x.refs.length)).toBe(true);
        if (b.type === 'html' || b.type === 'playground')
          expect(b.html).not.toMatch(/https?:|eval\(|Function\(|localStorage/);
      }
    }
    expect(types).toEqual([
      ['prose', 'html', 'playground'],
      ['prose', 'diagram', 'html', 'playground'],
      ['prose', 'html', 'playground'],
      ['prose', 'html', 'snippet', 'playground'],
    ]);
  });

  it('warm-up: topic level + "sound familiar", a drill-down after "never heard of it", a nutshell chapter', async () => {
    const r1 = await mock.run(
      generalRequest(general(), { purpose: 'story-calibration', roundId: 'r1' }),
    );
    const n1 = normalizeCalibrationAnswer(r1.output, { ...gctx, questionIdPrefix: 'r1' });
    if (!n1.ok) throw new Error(n1.error);
    expect(n1.value.questions.map((q) => q.text)).toEqual([
      'How much do you already know about a jet engine?',
      'Which of these sound familiar?',
    ]);
    const round: CalibrationRound = {
      id: 'r1',
      scope: 'story',
      run: run({ purpose: 'story-calibration' }),
      outcome: 'ask',
      questions: n1.value.questions,
      answers: [
        {
          questionId: n1.value.questions[0]!.id,
          optionIds: [n1.value.questions[0]!.options.find((o) => o.level === 'none')!.id],
          skipped: false,
          at: 'x',
        },
      ],
    };
    const s = general({
      calibration: {
        rounds: [
          round,
          {
            id: 'r2',
            scope: 'story',
            run: run({ purpose: 'story-calibration' }),
            questions: [],
          },
        ],
        skipped: false,
      },
    });
    const r2 = await mock.run(generalRequest(s, { purpose: 'story-calibration', roundId: 'r2' }));
    const n2 = normalizeCalibrationAnswer(r2.output, {
      ...gctx,
      questionIdPrefix: 'r2',
      knownQuestionIds: new Set(n1.value.questions.map((q) => q.id)),
    });
    if (!n2.ok) throw new Error(n2.error);
    expect(n2.value.questions.map((q) => [q.concept.key, q.parentQuestionId])).toEqual([
      ['cause-and-effect', n1.value.questions[0]!.id],
    ]);
    const o = await mock.run(generalRequest(s, { purpose: 'story-outline' }));
    const no = normalizeOutline(o.output, gctx);
    expect(no.ok && no.value.chapters[0]!.title).toBe('Jet engine in a nutshell');
  });

  it('quizzes on the four parts cover all seven kinds; grading looks for cause and effect', async () => {
    const qctx = { ...gctx, quiz: { fallbackConcept: { key: 'c', label: 'C' }, count: 4 } };
    const ch = chapter({ id: 'c1', title: 'The moving parts' });
    const quizList: Story['chapters'][number]['quizzes'] = [];
    const kinds: string[][] = [];
    for (let i = 0; i < 3; i++) {
      quizList.push({
        id: `z${i}`,
        run: run({ id: `zr${i}`, purpose: 'story-quiz', status: 'running' }),
        chapterVersion: 1,
        origin: 'chapter',
        questions: [],
        keys: {},
      });
      const s = general({ chapters: [{ ...ch, quizzes: [...quizList] }] });
      const r = await mock.run(
        generalRequest(s, { purpose: 'story-quiz', chapterId: 'c1', quizId: `z${i}`, count: 4 }),
      );
      const n = normalizeQuizAnswer(r.output, qctx);
      if (!n.ok) throw new Error(n.error);
      expect(n.warnings.filter((w) => /dropped|gave the answer/.test(w))).toEqual([]);
      kinds.push(n.value.questions.map((q) => q.kind));
    }
    expect(kinds).toEqual([
      ['choice', 'order', 'interactive-html'],
      ['multi', 'match', 'diagram-click'],
      ['free-text', 'choice'],
    ]);
    const s = general({ chapters: [ch] });
    const grade = async (answer: string) => {
      const r = await mock.run(
        generalRequest(
          s,
          {
            purpose: 'story-grade',
            chapterId: 'c1',
            quizId: 'z',
            questionId: 'q1',
            attemptId: 'a',
          },
          {
            grading: {
              question: {
                id: 'q1',
                kind: 'free-text',
                maxChars: 600,
                prompt: 'Why?',
                concept: { key: 'm', label: 'M' },
                attempts: [],
              },
              rubric: 'mentions cause, effect or because',
              sample: 'Because…',
              answer,
            },
          },
        ),
      );
      const n = normalizeGradeAnswer(r.output, gctx);
      if (!n.ok) throw new Error(n.error);
      return n.value;
    };
    expect((await grade('Because the process acts on it.')).verdict).toBe('correct');
    const partial = await grade('The output gets bigger somehow.');
    expect(partial.verdict).toBe('partial');
    expect(partial.feedback).not.toMatch(/cause|effect|because/i);
    expect(await grade('Magic.')).toMatchObject({
      verdict: 'incorrect',
      misconception: 'Treats the parts as independent',
    });
  });
});

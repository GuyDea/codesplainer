import { describe, expect, it } from 'vitest';
import {
  STORY_LIMITS,
  clipAtParagraph,
  CONFIRMED_SKIP_WARNING,
  GENERAL_REFS_WARNING,
  QUESTION_CAP_WARNING,
  normalizeBlocks,
  normalizeCalibrationAnswer,
  normalizeCatchUpAnswer,
  normalizeChapterAnswer,
  normalizeFollowUpAnswer,
  normalizeOutline,
  sanitizeAgentHtml,
  type StoryNormalizeContext,
  normalizeGradeAnswer,
  normalizeQuizAnswer,
  quizRoomForMore,
} from '../src';
import { raw } from './story-fixtures';
import { KIRO_SAMPLES, kiroSample, kiroText } from './fixtures/kiro';

const ctx: StoryNormalizeContext = { kind: 'code', detail: 'balanced' };
const chapters = (n: number) =>
  Array.from({ length: n }, (_, i) => ({ title: `Chapter ${i + 1}`, goal: 'Learn it', why: 'So' }));

const diagram = {
  title: 'Overview',
  summary: '',
  kind: 'architecture',
  direction: 'LR',
  nodes: [
    { id: 'a', label: 'A', kind: 'module', refs: [] },
    { id: 'b', label: 'B', kind: 'module', refs: [] },
  ],
  edges: [{ from: 'a', to: 'b', label: 'calls', kind: 'call' }],
  groups: [],
};
const EMPTY_DIAGRAM = { title: '', summary: '', kind: 'architecture', nodes: [], edges: [] };
const EMPTY_REF = { folder: null, path: '', startLine: null, endLine: null, symbol: null };
/** A block as strict providers write it: every field present. */
const strict = (patch: Record<string, unknown>) => ({
  type: '',
  markdown: '',
  diagram: EMPTY_DIAGRAM,
  ref: EMPTY_REF,
  highlight: [],
  language: '',
  code: '',
  caption: '',
  title: '',
  html: '',
  instructions: '',
  height: null,
  ...patch,
});

describe('normalizeOutline', () => {
  it('accepts wrappers and synonyms', () => {
    const r = normalizeOutline(
      JSON.stringify({
        result: {
          title: 'Saving data',
          lessons: [
            { name: 'One', objective: 'First', rationale: 'Because' },
            { title: 'Two', goal: 'Second', whyItMatters: 'Matters' },
            { title: 'Three', goal: 'Third' },
          ],
        },
      }),
      ctx,
    );
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.value.title).toBe('Saving data');
    expect(r.value.chapters.map((c) => c.title)).toEqual(['One', 'Two', 'Three']);
    expect(r.value.chapters[0]).toMatchObject({ goal: 'First', why: 'Because' });
    expect(r.value.chapters[2]?.why).toBe('Third');
  });

  it('2 chapters → invalid, 12 → 10 + warning', () => {
    expect(normalizeOutline({ chapters: chapters(2) }, ctx).ok).toBe(false);
    const r = normalizeOutline({ chapters: chapters(12) }, ctx);
    expect(r.ok && r.value.chapters.length).toBe(10);
    expect(r.warnings.join(' ')).toMatch(/kept the first 10/);
  });

  it('clips overlong text with warnings', () => {
    const long = Array.from({ length: 40 }, (_, i) => `w${i}`).join(' ');
    const r = normalizeOutline(
      { title: long, chapters: [{ title: long, goal: long, why: long }, ...chapters(2)] },
      ctx,
    );
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.value.title?.split(' ').length).toBe(STORY_LIMITS.titleWords);
    expect(r.value.chapters[0]?.title.split(' ')).toHaveLength(8);
    expect(r.value.chapters[0]?.goal.split(' ')).toHaveLength(25);
    expect(r.warnings.some((w) => /clipped/.test(w))).toBe(true);
  });

  it('re-slugs concept keys and caps assumptions', () => {
    const assumes = Array.from({ length: 20 }, (_, i) => ({
      key: `Concept ${i}`,
      label: `Concept ${i}`,
      level: 'advanced',
      treatment: 'skip',
    }));
    const r = normalizeOutline(
      { chapters: [{ title: 'A', goal: 'B', assumes, explains: ['Git Basics'] }, ...chapters(2)] },
      ctx,
    );
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const ch = r.value.chapters[0]!;
    expect(ch.assumes).toHaveLength(15);
    expect(ch.assumes[0]).toEqual({
      key: 'concept-0',
      label: 'Concept 0',
      level: 'expert',
      treatment: 'skipped',
    });
    expect(ch.explains).toEqual([{ key: 'git-basics', label: 'Git Basics' }]);
    expect(r.warnings.join(' ')).toMatch(/Assumptions: kept the first 15/);
  });

  it('not an object → invalid', () => {
    expect(normalizeOutline('nope', ctx)).toMatchObject({ ok: false, error: 'Not a JSON object.' });
  });
});

describe('normalizeBlocks', () => {
  it('normalises every block type and assigns ids', () => {
    const { blocks, warnings } = normalizeBlocks(
      [
        { type: 'prose', markdown: 'Hello **world**' },
        { type: 'diagram', diagram },
        {
          type: 'code',
          ref: { folder: 'demo', path: 'src/app.ts', startLine: 3, endLine: 9 },
          highlight: [4],
        },
        { type: 'snippet', language: 'ts', code: 'const x = 1;' },
        { type: 'html', title: 'Chart', html: '<svg></svg>', height: 2000 },
        {
          type: 'playground',
          title: 'Try',
          html: '<button>Go</button>',
          instructions: 'Click',
          height: 10,
        },
      ],
      'chapter',
    );
    expect(blocks.map((b) => b.type)).toEqual([
      'prose',
      'diagram',
      'code',
      'snippet',
      'html',
      'playground',
    ]);
    expect(blocks.map((b) => b.id)).toEqual(['b1', 'b2', 'b3', 'b4', 'b5', 'b6']);
    expect(blocks[3]).toMatchObject({ language: 'typescript' });
    expect(blocks[4]).toMatchObject({ height: 900 });
    expect(blocks[5]).toMatchObject({ height: 80, instructions: 'Click' });
    expect(blocks[2]).toMatchObject({
      ref: { path: 'src/app.ts', startLine: 3, endLine: 9 },
      highlight: [4],
    });
    expect(warnings).toEqual([]);
  });

  it('infers types from non-empty fields only', () => {
    const { blocks } = normalizeBlocks(
      [
        strict({ markdown: 'Text' }),
        strict({ diagram }),
        strict({ ref: { ...EMPTY_REF, folder: 'demo', path: 'a.ts' } }),
        strict({ code: 'x()' }),
        strict({ html: '<p>x</p>' }),
        strict({ html: '<p>x</p>', instructions: 'Play' }),
      ],
      'chapter',
    );
    expect(blocks.map((b) => b.type)).toEqual([
      'prose',
      'diagram',
      'code',
      'snippet',
      'html',
      'playground',
    ]);
  });

  it('with an explicit type, only that type is read', () => {
    const { blocks, warnings } = normalizeBlocks(
      [strict({ type: 'prose', markdown: 'Hi', code: 'x' })],
      'chapter',
    );
    expect(blocks).toEqual([{ type: 'prose', id: 'b1', markdown: 'Hi' }]);
    expect(warnings).toEqual([]);
  });

  it('applies per-type caps, then the block cap', () => {
    const many = Array.from({ length: 5 }, () => ({ type: 'diagram', diagram }));
    const r = normalizeBlocks([...many, { type: 'prose', markdown: 'x' }], 'chapter');
    expect(r.blocks.filter((b) => b.type === 'diagram')).toHaveLength(2);
    expect(r.warnings.join(' ')).toMatch(/surplus diagram blocks \(max 2\)/);
    const prose = Array.from({ length: 8 }, (_, i) => ({ type: 'prose', markdown: `p${i}` }));
    const a = normalizeBlocks(prose, 'answer');
    expect(a.blocks).toHaveLength(6);
    const html = Array.from({ length: 3 }, () => ({ type: 'html', html: '<p>x</p>' }));
    expect(normalizeBlocks(html, 'chapter').blocks).toHaveLength(2);
    expect(normalizeBlocks(html, 'answer').blocks).toHaveLength(1);
    expect(normalizeBlocks(prose, 'catchUp').blocks).toHaveLength(4);
  });

  it('clips prose at a paragraph boundary, per block and in total', () => {
    const para = 'a'.repeat(900);
    const { blocks, warnings } = normalizeBlocks(
      [{ type: 'prose', markdown: `${para}\n\n${para}` }],
      'chapter',
    );
    const md = (blocks[0] as { markdown: string }).markdown;
    expect(md).toBe(`${para}…`);
    expect(warnings.join(' ')).toMatch(/longer than 1500/);
    const total = normalizeBlocks(
      Array.from({ length: 3 }, () => ({ type: 'prose', markdown: `${'b'.repeat(1400)}` })),
      'answer',
    );
    const len = total.blocks.reduce((n, b) => n + (b.type === 'prose' ? b.markdown.length : 0), 0);
    expect(len).toBeLessThanOrEqual(STORY_LIMITS.proseTotalAnswer);
    expect(total.warnings.join(' ')).toMatch(/in total/);
  });

  it('drops html over 64 KiB instead of cutting it', () => {
    const big = `<p>${'x'.repeat(STORY_LIMITS.htmlBytes)}</p>`;
    const r = normalizeBlocks(
      [
        { type: 'html', html: big },
        { type: 'prose', markdown: 'ok' },
      ],
      'chapter',
    );
    expect(r.blocks.map((b) => b.type)).toEqual(['prose']);
    expect(r.warnings.join(' ')).toMatch(/larger than 64 KiB/);
  });

  it('strips meta refresh, base, CSP metas and links', () => {
    const r = normalizeBlocks(
      [
        {
          type: 'playground',
          instructions: 'x',
          html:
            '<meta http-equiv="refresh" content="0;url=https://e.invalid"><base href="https://e.invalid/">' +
            '<META HTTP-EQUIV=Content-Security-Policy content="default-src *"><link rel="preconnect" href="https://e.invalid">' +
            '<meta charset="utf-8"><!-- <link rel=dns-prefetch href=//x.invalid> --><p>ok</p>',
        },
      ],
      'chapter',
    );
    const html = (r.blocks[0] as { html: string }).html;
    expect(html).not.toMatch(/http-equiv|<base|<link/i);
    expect(html).toContain('<meta charset="utf-8">');
    expect(html).toContain('<p>ok</p>');
  });

  it('drops invalid diagrams with "Diagram: " warnings', () => {
    const r = normalizeBlocks(
      [{ type: 'diagram', diagram: { title: 'x', nodes: [] } }, 'Text'],
      'chapter',
    );
    expect(r.blocks.map((b) => b.type)).toEqual(['prose']);
    expect(r.warnings[0]).toMatch(/^Diagram: /);
  });

  it('cuts long snippets and maps unknown languages to text', () => {
    const code = Array.from({ length: 80 }, (_, i) => `line ${i}`).join('\n');
    const r = normalizeBlocks([{ type: 'snippet', language: 'cobolx', code }], 'chapter');
    const b = r.blocks[0] as { code: string; language: string };
    expect(b.code.split('\n')).toHaveLength(60);
    expect(b.language).toBe('text');
    expect(r.warnings.join(' ')).toMatch(/cut to 60/);
  });

  it('drops code blocks without a path', () => {
    const r = normalizeBlocks([{ type: 'code', ref: { path: '' } }], 'chapter');
    expect(r.blocks).toEqual([]);
    expect(r.warnings).toEqual(['Code block: no file path; dropped.']);
  });
});

describe('sanitizeAgentHtml', () => {
  it('handles quotes with > inside and stays fast on hostile input', () => {
    expect(sanitizeAgentHtml('<meta content="a>b" http-equiv="refresh">x')).toBe('x');
    const hostile = '<meta "'.repeat(9000);
    const t = performance.now();
    sanitizeAgentHtml(hostile);
    expect(performance.now() - t).toBeLessThan(500);
  });

  it('reaches a fixed point, so a removal never rebuilds a tag', () => {
    const nested = '<me<meta http-equiv>ta http-equiv="refresh" content="0;url=https://x">y';
    expect(sanitizeAgentHtml(nested)).not.toMatch(/<meta[^>]*http-equiv/i);
    expect(sanitizeAgentHtml('<ba<base>se href="https://x">z')).toBe('z');
    expect(sanitizeAgentHtml('<li<link>nk rel="preconnect" href="https://x">w')).toBe('w');
    // deeper than the pass budget: what remains is neutralised to text
    let deep = '<meta http-equiv="refresh" content="0">';
    for (let i = 0; i < 20; i++) deep = deep.replace('<meta', '<me<meta http-equiv>ta');
    const out = sanitizeAgentHtml(deep);
    expect(out).not.toMatch(/<(meta|base|link)\b/i);
    expect(sanitizeAgentHtml(out)).toBe(out);
    // honest input is untouched
    expect(sanitizeAgentHtml('<meta charset="utf-8"><p>hi</p>')).toBe(
      '<meta charset="utf-8"><p>hi</p>',
    );
  });
});

describe('clipAtParagraph', () => {
  it('prefers paragraph boundaries and never exceeds max', () => {
    expect(clipAtParagraph('short', 10)).toBe('short');
    const t = `${'a'.repeat(60)}\n\n${'b'.repeat(60)}`;
    expect(clipAtParagraph(t, 100)).toBe(`${'a'.repeat(60)}…`);
    expect(clipAtParagraph('x'.repeat(200), 50).length).toBeLessThanOrEqual(50);
  });
});

describe('chapter, follow-up and catch-up answers', () => {
  it('chapter content with key points and declarations', () => {
    const r = normalizeChapterAnswer(
      {
        status: 'content',
        summary: 'S',
        keyPoints: ['a', 'b', 'c', 'd'],
        blocks: [{ type: 'prose', markdown: 'x' }],
        assumes: [],
        explains: [{ key: 'X', label: 'X' }],
        suggestQuiz: true,
      },
      ctx,
    );
    expect(r.ok).toBe(true);
    if (!r.ok || r.value.status !== 'content') return;
    expect(r.value.content.keyPoints).toEqual(['a', 'b', 'c']);
    expect(r.value.content.suggestQuiz).toBe(true);
    expect(r.value.explains).toEqual([{ key: 'x', label: 'X' }]);
  });

  it('0 usable blocks → invalid', () => {
    expect(normalizeChapterAnswer({ blocks: [] }, ctx)).toMatchObject({
      ok: false,
      error: 'No usable block.',
    });
    expect(normalizeFollowUpAnswer({ blocks: [{ type: 'diagram', diagram: {} }] }, ctx).ok).toBe(
      false,
    );
  });

  it('warns when no assumptions are declared', () => {
    const r = normalizeChapterAnswer({ blocks: ['Text'] }, ctx);
    expect(r.warnings).toContain('The agent declared no assumptions.');
  });

  it('questions only with allowQuestions', () => {
    const q = {
      status: 'questions',
      blocks: [],
      questions: [
        { concept: 'Modules', text: 'Know modules?', kind: 'single', options: ['Yes', 'No'] },
      ],
    };
    expect(normalizeChapterAnswer(q, ctx)).toMatchObject({
      ok: false,
      error: 'Questions are not allowed now; reply with content.',
    });
    const r = normalizeChapterAnswer(q, { ...ctx, allowQuestions: true });
    expect(r.ok && r.value.status).toBe('questions');
  });

  it('follow-up answers keep at most 6 blocks, catch-ups 4', () => {
    const blocks = Array.from({ length: 8 }, (_, i) => `p${i}`);
    const f = normalizeFollowUpAnswer({ blocks }, ctx);
    expect(f.ok && f.value.blocks.length).toBe(6);
    const c = normalizeCatchUpAnswer({ answer: { blocks } }, ctx);
    expect(c.ok && c.value.blocks.length).toBe(4);
  });
});

describe('general stories (AC 52)', () => {
  const general: StoryNormalizeContext = { kind: 'general', detail: 'balanced' };
  const ref = { folder: 'app', path: 'src/a.ts', startLine: 1, endLine: 3, symbol: null };
  const withRefs = {
    ...diagram,
    nodes: diagram.nodes.map((n) => ({ ...n, refs: [ref] })),
    edges: diagram.edges.map((e) => ({ ...e, refs: [ref] })),
  };
  it('a code block with inline code becomes a snippet; without code it is dropped', () => {
    const r = normalizeBlocks(
      [
        strict({ type: 'code', ref, code: 'x = 1\ny = 2', language: 'py', caption: 'Math' }),
        strict({ type: 'code', ref }),
        { ref: 'app:src/a.ts#L1-3' },
      ],
      'chapter',
      'general',
    );
    expect(r.blocks).toEqual([
      { type: 'snippet', id: 'b1', language: 'python', code: 'x = 1\ny = 2', caption: 'Math' },
    ]);
    expect(r.warnings).toEqual([
      'Code block: shown as an illustrative snippet, a general story has no codebase.',
      'Code block: dropped, a general story has no codebase.',
      'Code block: dropped, a general story has no codebase.',
    ]);
  });
  it('diagram refs are removed with one warning; code stories keep them', () => {
    const r = normalizeBlocks(
      [strict({ type: 'diagram', diagram: withRefs }), { type: 'diagram', diagram: withRefs }],
      'chapter',
      'general',
    );
    expect(r.blocks).toHaveLength(2);
    for (const b of r.blocks) {
      if (b.type !== 'diagram') throw new Error('not a diagram');
      expect(b.spec.nodes.every((n) => n.refs.length === 0)).toBe(true);
      expect(b.spec.edges.every((e) => !('refs' in e))).toBe(true);
    }
    expect(r.warnings.filter((w) => w === GENERAL_REFS_WARNING)).toHaveLength(1);
    const code = normalizeBlocks([{ type: 'diagram', diagram: withRefs }], 'chapter');
    const kept = code.blocks[0];
    expect(kept?.type === 'diagram' && kept.spec.nodes[0]!.refs).toHaveLength(1);
    expect(code.warnings).not.toContain(GENERAL_REFS_WARNING);
    // No refs, no warning.
    expect(normalizeBlocks([{ diagram }], 'chapter', 'general').warnings).toEqual([]);
  });
  it('every answer type follows ctx.kind', () => {
    const blocks = [{ type: 'prose', markdown: 'Hi' }, strict({ type: 'code', ref })];
    const ch = normalizeChapterAnswer({ blocks }, general);
    expect(ch.ok && ch.value.status === 'content' && ch.value.content.blocks).toHaveLength(1);
    expect(normalizeChapterAnswer({ blocks }, ctx).ok).toBe(true);
    for (const fn of [normalizeFollowUpAnswer, normalizeCatchUpAnswer]) {
      const r = fn({ blocks }, general);
      expect(r.ok && r.value.blocks.map((b) => b.type)).toEqual(['prose']);
    }
    // Only a code block without code → no usable block → invalid (repair round).
    expect(normalizeChapterAnswer({ blocks: [strict({ type: 'code', ref })] }, general)).toEqual(
      expect.objectContaining({ ok: false, error: 'No usable block.' }),
    );
    const g = normalizeGradeAnswer(
      { verdict: 'correct', feedback: 'Yes', blocks: [{ type: 'diagram', diagram: withRefs }] },
      general,
    );
    const fb = g.ok ? g.value.blocks[0] : undefined;
    expect(fb?.type === 'diagram' && fb.spec.nodes.every((n) => !n.refs.length)).toBe(true);
  });
  it('quiz diagrams and illustrations lose their refs', () => {
    const q = normalizeQuizAnswer(
      {
        questions: [
          raw.diagram({
            diagram: {
              ...(raw.diagram().diagram as Record<string, unknown>),
              nodes: [
                { id: 'app', label: 'app', kind: 'module', refs: [ref] },
                { id: 'core', label: 'core', kind: 'module', refs: [ref] },
              ],
            },
          }),
          raw.choice({ illustration: { type: 'diagram', diagram: withRefs } }),
        ],
      },
      { kind: 'general', quiz: { fallbackConcept: { key: 'c', label: 'C' }, count: 4 } },
    );
    if (!q.ok) throw new Error(q.error);
    expect(JSON.stringify(q.value.questions)).not.toContain('src/a.ts');
    expect(q.value.questions[0]!.kind).toBe('diagram-click');
  });
});
describe('normalizeCalibrationAnswer (AC 39)', () => {
  const levels = ['none', 'idea', 'used', 'expert'];
  const q = (label: string, patch: Record<string, unknown> = {}) => ({
    id: `agent-${label}`,
    concept: { key: label.toLowerCase(), label },
    text: `How well do you know ${label}?`,
    kind: 'single',
    options: levels.map((level) => ({
      id: level,
      label: level,
      level,
      conceptKey: null,
      conceptLabel: null,
    })),
    parentQuestionId: null,
    why: '',
    ...patch,
  });
  const cal = (questions: unknown[], c: Partial<StoryNormalizeContext> = {}, status = 'ask') =>
    normalizeCalibrationAnswer(
      { status, questions, inferences: [] },
      { ...ctx, questionIdPrefix: 'r1', ...c },
    );

  it('6 questions → 5 plus a warning; ids r<n>q<k>; option ids and levels', () => {
    const r = cal(['A', 'B', 'C', 'D', 'E', 'F'].map((l) => q(l)));
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.value.questions.map((x) => x.id)).toEqual(['r1q1', 'r1q2', 'r1q3', 'r1q4', 'r1q5']);
    expect(r.warnings).toContain('Kept the first 5 of 6 questions.');
    expect(r.value.questions[0]!.options).toEqual([
      { id: 'o1', label: 'none', level: 'none' },
      { id: 'o2', label: 'idea', level: 'idea' },
      { id: 'o3', label: 'used', level: 'used' },
      { id: 'o4', label: 'expert', level: 'expert' },
    ]);
  });

  it('option-specific choices keep their concept; null level means none; < 2 options drops the question', () => {
    const r = cal([
      q('Tools', {
        kind: 'multi',
        options: [
          {
            id: 'x',
            label: 'Fastify',
            level: 'used',
            conceptKey: 'fastify',
            conceptLabel: 'Fastify',
          },
          { id: 'y', label: 'None of these', level: null, conceptKey: null, conceptLabel: null },
        ],
      }),
      q('Lonely', { options: [{ id: 'a', label: 'Only one', level: 'used' }] }),
    ]);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.value.questions).toHaveLength(1);
    expect(r.value.questions[0]!.kind).toBe('multi');
    expect(r.value.questions[0]!.options).toEqual([
      { id: 'o1', label: 'Fastify', level: 'used', concept: { key: 'fastify', label: 'Fastify' } },
      { id: 'o2', label: 'None of these' },
    ]);
    expect(r.warnings).toContain('Question 2: fewer than 2 options; dropped.');
  });

  it('an ask without a structurally valid question is invalid (repair); ready without questions is fine', () => {
    expect(cal([q('X', { options: [] })])).toMatchObject({ ok: false });
    expect(cal([], {}, 'ask')).toMatchObject({ ok: false });
    expect(cal([], {}, 'ready')).toMatchObject({
      ok: true,
      value: { outcome: 'ready', questions: [] },
    });
    expect(cal([q('X')], {}, 'ready')).toMatchObject({ ok: true, value: { outcome: 'ask' } });
    expect(normalizeCalibrationAnswer('not json', ctx).ok).toBe(false);
  });

  it('confirmed concepts are dropped unless they drill down; nothing left → ready with a warning', () => {
    const confirmedKeys = new Set(['a', 'b']);
    const r = cal([q('A'), q('B', { parentQuestionId: 'r1q1' }), q('C')], {
      confirmedKeys,
      questionIdPrefix: 'r2',
      knownQuestionIds: new Set(['r1q1']),
    });
    expect(r.ok && r.value.questions.map((x) => [x.concept.key, x.parentQuestionId])).toEqual([
      ['b', 'r1q1'],
      ['c', null],
    ]);
    expect(r.warnings).toContain(CONFIRMED_SKIP_WARNING);
    const all = cal([q('A')], { confirmedKeys });
    expect(all).toMatchObject({ ok: true, value: { outcome: 'ready', questions: [] } });
    expect(all.warnings).toEqual([CONFIRMED_SKIP_WARNING]);
  });

  it('the story total stays ≤ 12 questions; at the cap the round is ready', () => {
    const r = cal(
      ['A', 'B', 'C', 'D'].map((l) => q(l)),
      { askedCount: 10 },
    );
    expect(r.ok && r.value.questions).toHaveLength(2);
    expect(r.warnings).toContain(QUESTION_CAP_WARNING);
    expect(cal([q('A')], { askedCount: 12 })).toMatchObject({
      ok: true,
      value: { outcome: 'ready' },
    });
  });

  it('parents within the round are mapped; unknown parents become null; inferences keep otherOf', () => {
    const r = normalizeCalibrationAnswer(
      {
        status: 'ask',
        questions: [
          q('A'),
          q('B', { parentQuestionId: 'agent-A' }),
          q('C', { parentQuestionId: 'zzz' }),
        ],
        inferences: [{ key: 'Some Thing', label: 'Some thing', level: 'used', otherOf: 'r1q2' }],
      },
      { ...ctx, questionIdPrefix: 'r2' },
    );
    expect(r.ok && r.value.questions.map((x) => x.parentQuestionId)).toEqual([null, 'r2q1', null]);
    expect(r.ok && r.value.inferences).toEqual([
      { key: 'some-thing', label: 'Some thing', level: 'used', otherOf: 'r1q2' },
    ]);
  });

  it('chapter questions: ≤ 3, confirmed ones dropped, all confirmed → invalid', () => {
    const answer = (questions: unknown[]) => ({ status: 'questions', blocks: [], questions });
    const r = normalizeChapterAnswer(answer(['A', 'B', 'C', 'D'].map((l) => q(l))), {
      ...ctx,
      allowQuestions: true,
      questionIdPrefix: 'm1',
    });
    expect(r.ok && r.value.status === 'questions' && r.value.questions.map((x) => x.id)).toEqual([
      'm1q1',
      'm1q2',
      'm1q3',
    ]);
    expect(
      normalizeChapterAnswer(answer([q('A')]), {
        ...ctx,
        allowQuestions: true,
        confirmedKeys: new Set(['a']),
      }),
    ).toMatchObject({ ok: false, error: expect.stringMatching(/already confirmed/) });
  });
});

describe('normalizeQuizAnswer (M3)', () => {
  const CTX = {
    kind: 'code' as const,
    quiz: { fallbackConcept: { key: 'chapter', label: 'This chapter' }, count: 4 },
  };
  it('accepts every kind, truefalse → choice, ids q1…, keys split from the public part', () => {
    const r = normalizeQuizAnswer(
      {
        result: {
          questions: [
            raw.choice(),
            raw.multi(),
            raw.order(),
            raw.match(),
            {
              ...raw.choice(),
              kind: 'true-false',
              options: [{ label: 'True', correct: true }, { label: 'False' }],
            },
          ],
        },
      },
      CTX,
    );
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.value.questions.map((q) => q.id)).toEqual(['q1', 'q2', 'q3', 'q4']);
    expect(r.warnings).toContain('Kept the first 4 questions.');
    const text = JSON.stringify(r.value.questions);
    expect(text).not.toContain('maps every path');
    expect(text).not.toContain('"correct"');
    expect(Object.keys(r.value.keys)).toEqual(['q1', 'q2', 'q3', 'q4']);
  });
  it('widget check values are parsed as JSON', () => {
    const ok = normalizeQuizAnswer({ questions: [raw.widget()] }, CTX);
    expect(ok.ok && ok.value.keys.q1).toMatchObject({ check: { type: 'equals', value: 3 } });
    const bad = normalizeQuizAnswer(
      {
        questions: [
          raw.widget({ check: { type: 'equals', value: '{not json', min: null, max: null } }),
        ],
      },
      CTX,
    );
    expect(bad).toMatchObject({
      ok: false,
      error: 'No valid question. Question 1: the check value is not valid.',
    });
  });
  it('at most one widget and one diagram question', () => {
    const r = normalizeQuizAnswer(
      { questions: [raw.widget(), raw.widget(), raw.diagram(), raw.diagram()] },
      CTX,
    );
    expect(r.ok && r.value.questions.map((q) => q.kind)).toEqual([
      'interactive-html',
      'diagram-click',
    ]);
  });
  it('fixed error sentences never quote the agent (R4#1)', () => {
    const fixtures: [unknown, string][] = [
      [
        {
          questions: [
            raw.choice({
              options: [
                { id: 'a', label: 'router' },
                { id: 'b', label: 'database' },
              ],
            }),
          ],
        },
        'the correct option is missing',
      ],
      [
        {
          questions: [
            raw.choice({
              options: [
                { id: 'a', label: 'router', correct: true },
                { id: 'b', label: 'database', correct: true },
              ],
            }),
          ],
        },
        'more than one option is marked correct',
      ],
      [
        { questions: [raw.diagram({ correctNodeId: 'ghost-node' })] },
        'the correct box is missing from the diagram',
      ],
      [
        { questions: [raw.order({ items: [{ id: 'x', label: 'Only step' }] })] },
        'the order needs 2 to 8 items',
      ],
      [
        {
          questions: [
            raw.match({ right: [{ id: 'R0', label: 'serves requests', matchesLeftId: 'L0' }] }),
          ],
        },
        'every right item needs exactly one match',
      ],
      [
        { questions: [raw.widget({ check: { type: 'bogus', value: '', min: null, max: null } })] },
        'the widget has no check',
      ],
      [
        {
          questions: [
            raw.choice({
              options: [
                { id: 'a', label: 'router', correct: true },
                { id: 'a', label: 'database' },
              ],
            }),
          ],
        },
        'an id is used twice',
      ],
      [{ questions: [raw.choice({ prompt: '' })] }, 'the question has no prompt'],
      [{ questions: [{ ...raw.choice(), kind: 'essay-poem' }] }, 'unknown question kind'],
    ];
    const secrets = [
      'router',
      'database',
      'Which module',
      'maps every path',
      'ghost-node',
      'Only step',
      'serves requests',
      'L0',
      'R0',
    ];
    for (const [input, reason] of fixtures) {
      const r = normalizeQuizAnswer(input, CTX);
      expect(r.ok).toBe(false);
      if (r.ok) continue;
      expect(r.error).toBe(`No valid question. Question 1: ${reason}.`);
      for (const s of secrets) expect(r.error).not.toContain(s);
      for (const w of r.warnings) for (const s of secrets) expect(w).not.toContain(s);
    }
    expect(normalizeQuizAnswer('nope', CTX)).toMatchObject({
      ok: false,
      error: 'Not a JSON object.',
    });
  });
  it('a dropped question is a fixed warning when others survive', () => {
    const r = normalizeQuizAnswer(
      {
        questions: [
          raw.choice({
            options: [
              { id: 'a', label: 'router' },
              { id: 'b', label: 'x' },
            ],
          }),
          raw.multi(),
        ],
      },
      CTX,
    );
    expect(r.ok).toBe(true);
    expect(r.warnings).toContain('Question 1: the correct option is missing; dropped.');
    // The draft lists it as a fixed sentence (the repair request), never with its labels.
    expect(r.ok && r.value.dropped).toEqual(['Question 1: the correct option is missing.']);
    expect(JSON.stringify(r.ok && r.value.dropped)).not.toContain('router');
  });
  it('a long German concept label is kept whole (≤ 60 chars, cut at a word boundary)', () => {
    const label = 'Suchen nach Wert und Zugriff nach Schlüssel';
    const r = normalizeQuizAnswer({ questions: [raw.multi({ concept: label })] }, CTX);
    expect(r.ok && r.value.questions[0]?.concept.label).toBe(label);
    const longer = `${label} in verketteten Hashtabellen mit Buckets`;
    const cut = normalizeQuizAnswer({ questions: [raw.multi({ concept: longer })] }, CTX);
    expect(cut.ok && cut.value.questions[0]?.concept.label).toBe(
      'Suchen nach Wert und Zugriff nach Schlüssel in verketteten…',
    );
  });
  it('a quiz without dropped questions has no dropped list', () => {
    const r = normalizeQuizAnswer({ questions: [raw.multi()] }, CTX);
    expect(r.ok && r.value.dropped).toBeUndefined();
  });
});

describe('quizRoomForMore (polish 2)', () => {
  const q = (n: number) => Array.from({ length: n }, () => ({}));
  it('one extra question per skipped one, never beyond the count', () => {
    expect(quizRoomForMore({ questions: q(2) })).toBe(0);
    expect(quizRoomForMore({ questions: q(2), skipped: 1 })).toBe(1);
    expect(quizRoomForMore({ questions: q(2), skipped: 1, added: 1 })).toBe(0);
    expect(quizRoomForMore({ questions: q(1), skipped: 3, count: 3 })).toBe(2);
    expect(quizRoomForMore({ questions: q(4), skipped: 1 })).toBe(0);
  });
});

describe('normalizeGradeAnswer (M3)', () => {
  it('synonyms, clamping, defaults and blocks', () => {
    const r = normalizeGradeAnswer(
      {
        verdict: 'Partially',
        score: 7,
        feedback: 'Half right.',
        misconception: 'Confuses files with modules',
        blocks: [
          { type: 'snippet', code: 'x', language: 'ts' },
          { type: 'prose', markdown: 'dropped' },
        ],
      },
      { kind: 'code' },
    );
    expect(r).toMatchObject({
      ok: true,
      value: { verdict: 'partial', score: 1, feedback: 'Half right.' },
    });
    expect(r.ok && r.value.blocks.map((b) => b.type)).toEqual(['snippet']);
    expect(
      normalizeGradeAnswer({ verdict: 'wrong', feedback: 'No.' }, { kind: 'code' }),
    ).toMatchObject({
      ok: true,
      value: { verdict: 'incorrect', score: 0 },
    });
    expect(
      normalizeGradeAnswer(
        { verdict: 'maybe', feedback: 'the sample answer is X' },
        { kind: 'code' },
      ),
    ).toEqual({
      ok: false,
      error: 'The verdict is missing or unknown.',
      warnings: [],
    });
    expect(
      normalizeGradeAnswer({ verdict: 'right', feedback: '' }, { kind: 'code' }),
    ).toMatchObject({
      ok: false,
      error: 'The feedback is empty.',
    });
  });
});

describe('real Kiro 3.7.1 samples', () => {
  it('every JSON fixture parses', () => {
    for (const name of KIRO_SAMPLES) {
      if (!name.endsWith('.json')) continue;
      expect(() => kiroSample(name), name).not.toThrow();
    }
    expect(kiroText('calibration-double-object.txt')).toContain('Correction:');
  });

  it.each([
    ['calibration-round1.json', 'calibration'],
    ['calibration-drilldown.json', 'calibration'],
    ['calibration-multi-tcp.json', 'calibration'],
    ['outline-code-de.json', 'outline'],
    ['outline-general-en.json', 'outline'],
    ['chapter-code-1.json', 'chapter'],
    ['chapter-code-3.json', 'chapter'],
    ['chapter-general-1.json', 'chapter'],
    ['catchup-react-state.json', 'catchup'],
    ['followup-playground-broken.json', 'followup'],
    ['quiz-code-de.json', 'quiz'],
    ['quiz-general.json', 'quiz'],
  ] as const)('%s normalises (regression baseline)', (name, type) => {
    const sample = kiroSample(name);
    const kind = name.includes('general') || name.includes('tcp') ? 'general' : 'code';
    const c: StoryNormalizeContext = { kind, detail: 'balanced' };
    const r =
      type === 'calibration'
        ? normalizeCalibrationAnswer(sample, c)
        : type === 'outline'
          ? normalizeOutline(sample, c)
          : type === 'chapter'
            ? normalizeChapterAnswer(sample, c)
            : type === 'catchup'
              ? normalizeCatchUpAnswer(sample, c)
              : type === 'followup'
                ? normalizeFollowUpAnswer(sample, c)
                : normalizeQuizAnswer(sample, c);
    expect(r.ok, JSON.stringify(r)).toBe(true);
  });
});

describe('calibration concepts and kinds (M1, M2)', () => {
  const c: StoryNormalizeContext = { kind: 'code', detail: 'balanced', questionIdPrefix: 'r1' };
  const questions = (raw: unknown) => {
    const r = normalizeCalibrationAnswer(raw, c);
    if (!r.ok || r.value.outcome !== 'ask') throw new Error(JSON.stringify(r));
    return r.value.questions;
  };

  it('reads the question-level conceptKey / conceptLabel of the real Kiro round', () => {
    const [q1] = questions(kiroSample('calibration-round1.json'));
    expect(q1?.concept).toEqual({ key: 'http-api', label: 'HTTP/REST APIs' });
    expect(q1?.kind).toBe('single');
  });

  it('"Which of these" questions of the real samples become multi; the levels ones stay single', () => {
    const tcp = questions(kiroSample('calibration-multi-tcp.json'));
    expect(tcp.map((q) => q.kind)).toEqual(['single', 'single', 'multi']);
    const drill = questions(kiroSample('calibration-drilldown.json'));
    const which = drill.find((q) => q.text === 'Which of these have you worked with?');
    expect(which?.kind).toBe('multi');
  });

  it('shared option concepts, text fallback and an explicit kind', () => {
    const opt = (label: string, key?: string, level: string | null = 'idea') => ({
      label,
      level,
      ...(key ? { conceptKey: key, conceptLabel: label } : {}),
    });
    const [shared, text, explicit] = questions({
      status: 'ask',
      questions: [
        {
          text: 'How well do you know Vite?',
          options: [opt('Little', 'vite'), opt('Lots', 'vite')],
        },
        { text: 'How well do you know Rust?', options: [opt('Little'), opt('Lots')] },
        {
          text: 'Which one did you use most?',
          kind: 'single',
          options: [
            opt('Vite', 'vite'),
            opt('Webpack', 'webpack'),
            opt('None of these', undefined, null),
          ],
        },
      ],
    });
    expect(shared?.concept).toEqual({ key: 'vite', label: 'Little' });
    expect(text?.concept.label).toBe('How well do you know Rust?');
    expect(text?.kind).toBe('single');
    expect(explicit?.kind).toBe('single');
  });
});

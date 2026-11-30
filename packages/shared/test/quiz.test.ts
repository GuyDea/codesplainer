import { describe, expect, it } from 'vitest';
import {
  HIDDEN_CONCEPT,
  NEUTRAL_WHY_HARD,
  catchUpView,
  conceptSecret,
  chapterSecretLabels,
  correctLabels,
  fnv32,
  gradeTyped,
  isQuestionClosed,
  isQuizVerifying,
  namesAny,
  normalizeQuizAnswer,
  openSecrets,
  publicIds,
  quizKeyPublicSchema,
  quizSchema,
  quizView,
  redactRevealing,
  releasableAttempts,
  revealOf,
  shuffleSeeded,
  typedFeedback,
  widgetValueSchema,
  type Quiz,
  type QuizAttempt,
  type QuizKey,
  type QuizQuestion,
} from '../src';
import { AT, graded, quiz, raw, run } from './story-fixtures';
import { kiroSample } from './fixtures/kiro';

const CTX = {
  kind: 'code' as const,
  quiz: { fallbackConcept: { key: 'chapter', label: 'This chapter' }, count: 4 },
};

const q0 = (z: Quiz) => z.questions[0] as QuizQuestion;
const k0 = (z: Quiz) => z.keys[q0(z).id] as QuizKey;
const chapterOf = (...quizzes: Quiz[]) => ({ version: 1, quizzes });
const labelOf = (q: QuizQuestion, id: string) =>
  'options' in q ? q.options.find((o) => o.id === id)?.label : undefined;

describe('quiz schemas', () => {
  it('stored quizzes built by the normaliser parse', () => {
    const z = quiz([raw.choice(), raw.multi(), raw.order(), raw.match()]);
    expect(quizSchema.safeParse(z).success).toBe(true);
    const z2 = quiz([raw.diagram(), raw.free(), raw.widget()]);
    expect(quizSchema.safeParse(z2).success).toBe(true);
  });
  it('widget values are limited', () => {
    expect(widgetValueSchema.safeParse(3).success).toBe(true);
    expect(widgetValueSchema.safeParse(['a', 1, true]).success).toBe(true);
    expect(widgetValueSchema.safeParse({ a: 1 }).success).toBe(true);
    expect(widgetValueSchema.safeParse(Infinity).success).toBe(false);
    expect(widgetValueSchema.safeParse('x'.repeat(1001)).success).toBe(false);
    expect(widgetValueSchema.safeParse(Array.from({ length: 51 }, () => 1)).success).toBe(false);
    expect(widgetValueSchema.safeParse([[1]]).success).toBe(false);
    expect(
      widgetValueSchema.safeParse(Array.from({ length: 50 }, () => 'y'.repeat(100))).success,
    ).toBe(false);
  });
  it('revealOf never carries a rubric', () => {
    const free = quiz([raw.free()]);
    const r = revealOf(k0(free));
    expect(quizKeyPublicSchema.safeParse(r.correct).success).toBe(true);
    expect(JSON.stringify(r)).not.toContain('mentions import');
    const agent = quiz([raw.widget({ check: { type: 'agent', rubric: 'secret rubric' } })]);
    const r2 = revealOf(k0(agent));
    expect(r2.correct).toEqual({ kind: 'interactive-html', check: { type: 'agent' } });
  });
});

describe('gradeTyped (AC 56)', () => {
  it('choice: correct, incorrect, malformed', () => {
    const z = quiz([raw.choice()]);
    const q = q0(z);
    const key = k0(z);
    if (key.kind !== 'choice' || q.kind !== 'choice') throw new Error('kind');
    const wrong = q.options.find((o) => o.id !== key.correct)!.id;
    expect(gradeTyped(q, key, { kind: 'choice', optionId: key.correct })).toEqual({
      verdict: 'correct',
      score: 1,
    });
    expect(gradeTyped(q, key, { kind: 'choice', optionId: wrong })).toMatchObject({
      verdict: 'incorrect',
    });
    expect(gradeTyped(q, key, { kind: 'choice', optionId: 'nope' })).toHaveProperty('error');
    expect(gradeTyped(q, key, { kind: 'multi', optionIds: [key.correct] })).toHaveProperty('error');
  });
  it('multi: Jaccard partial', () => {
    const z = quiz([raw.multi()]);
    const q = q0(z);
    const key = k0(z);
    if (key.kind !== 'multi' || q.kind !== 'multi') throw new Error('kind');
    const byLabel = (l: string) => q.options.find((o) => o.label === l)!.id;
    expect(gradeTyped(q, key, { kind: 'multi', optionIds: key.correct })).toMatchObject({
      verdict: 'correct',
    });
    const part = gradeTyped(q, key, {
      kind: 'multi',
      optionIds: [byLabel('save'), byLabel('load')],
    });
    expect(part).toEqual({ verdict: 'partial', score: 1 / 3 });
    expect(gradeTyped(q, key, { kind: 'multi', optionIds: [byLabel('load')] })).toMatchObject({
      verdict: 'incorrect',
    });
    expect(gradeTyped(q, key, { kind: 'multi', optionIds: [] })).toHaveProperty('error');
    expect(
      gradeTyped(q, key, { kind: 'multi', optionIds: [byLabel('save'), byLabel('save')] }),
    ).toHaveProperty('error');
  });
  it('order: fraction in place; wrong count is malformed', () => {
    const z = quiz([raw.order()]);
    const q = q0(z);
    const key = k0(z);
    if (key.kind !== 'order' || q.kind !== 'order') throw new Error('kind');
    expect(gradeTyped(q, key, { kind: 'order', itemIds: key.order })).toMatchObject({
      verdict: 'correct',
    });
    const swapped = [key.order[1]!, key.order[0]!, ...key.order.slice(2)];
    expect(gradeTyped(q, key, { kind: 'order', itemIds: swapped })).toEqual({
      verdict: 'partial',
      score: 0.5,
    });
    expect(gradeTyped(q, key, { kind: 'order', itemIds: [...key.order].reverse() })).toMatchObject({
      verdict: 'incorrect',
    });
    expect(gradeTyped(q, key, { kind: 'order', itemIds: key.order.slice(1) })).toHaveProperty(
      'error',
    );
  });
  it('match: fraction of pairs', () => {
    const z = quiz([raw.match()]);
    const q = q0(z);
    const key = k0(z);
    if (key.kind !== 'match' || q.kind !== 'match') throw new Error('kind');
    expect(gradeTyped(q, key, { kind: 'match', pairs: key.pairs })).toMatchObject({
      verdict: 'correct',
    });
    const [l1, l2] = Object.keys(key.pairs) as [string, string];
    const half = { ...key.pairs, [l1]: key.pairs[l2]!, [l2]: key.pairs[l1]! };
    expect(gradeTyped(q, key, { kind: 'match', pairs: half })).toEqual({
      verdict: 'partial',
      score: 0.5,
    });
    expect(gradeTyped(q, key, { kind: 'match', pairs: { [l1]: key.pairs[l1]! } })).toHaveProperty(
      'error',
    );
    expect(
      gradeTyped(q, key, { kind: 'match', pairs: { ...key.pairs, [l1]: 'rX' } }),
    ).toHaveProperty('error');
  });
  it('diagram-click, free text and widgets', () => {
    const z = quiz([raw.diagram(), raw.free(), raw.widget()]);
    const [d, f, w] = z.questions as [QuizQuestion, QuizQuestion, QuizQuestion];
    const dk = z.keys[d.id]!;
    expect(gradeTyped(d, dk, { kind: 'diagram-click', nodeId: 'core' })).toMatchObject({
      verdict: 'correct',
    });
    expect(gradeTyped(d, dk, { kind: 'diagram-click', nodeId: 'app' })).toMatchObject({
      verdict: 'incorrect',
    });
    expect(gradeTyped(d, dk, { kind: 'diagram-click', nodeId: 'zzz' })).toHaveProperty('error');
    expect(gradeTyped(f, z.keys[f.id]!, { kind: 'free-text', text: 'x' })).toEqual({ agent: true });
    const wk = z.keys[w.id]!;
    expect(gradeTyped(w, wk, { kind: 'interactive-html', value: 3 })).toMatchObject({
      verdict: 'correct',
    });
    expect(gradeTyped(w, wk, { kind: 'interactive-html', value: 4 })).toMatchObject({
      verdict: 'incorrect',
    });
    const range = quiz([raw.widget({ check: { type: 'range', value: '', min: 2, max: 4 } })]);
    expect(
      gradeTyped(q0(range), k0(range), { kind: 'interactive-html', value: 2.5 }),
    ).toMatchObject({
      verdict: 'correct',
    });
    const set = quiz([
      raw.widget({ check: { type: 'set', value: '["a","b"]', min: null, max: null } }),
    ]);
    expect(
      gradeTyped(q0(set), k0(set), { kind: 'interactive-html', value: ['b', 'a'] }),
    ).toMatchObject({ verdict: 'correct' });
    expect(gradeTyped(q0(set), k0(set), { kind: 'interactive-html', value: ['a'] })).toEqual({
      verdict: 'partial',
      score: 0.5,
    });
    const agent = quiz([raw.widget({ check: { type: 'agent', rubric: 'r' } })]);
    expect(gradeTyped(q0(agent), k0(agent), { kind: 'interactive-html', value: 1 })).toEqual({
      agent: true,
    });
  });
});

describe('ids and order never encode the key (R#2)', () => {
  it('publicIds are stable regardless of input order and resolve collisions', () => {
    const a = publicIds('q1', 'o', ['x', 'y', 'z']);
    const b = publicIds('q1', 'o', ['z', 'x', 'y']);
    expect(b).toEqual([a[2], a[0], a[1]]);
    expect(new Set(a).size).toBe(3);
    // Identical labels collide: suffixes in label order.
    const [one] = publicIds('q1', 'o', ['same']);
    expect(publicIds('q1', 'o', ['same', 'same'])).toEqual([one, `${one}-2`]);
  });
  it('shuffleSeeded is deterministic and not the identity', () => {
    const list = Array.from({ length: 6 }, (_, i) => i);
    expect(shuffleSeeded(list, 'seed')).toEqual(shuffleSeeded(list, 'seed'));
    expect(shuffleSeeded(list, 'seed')).not.toEqual(list);
    expect([...shuffleSeeded(list, 'other')].sort()).toEqual(list);
    expect(fnv32('a')).not.toBe(fnv32('b'));
  });
  it('order and match: never the key order; id-sorted order rarely equals it', () => {
    let orderSorted = 0;
    let matchSorted = 0;
    for (let f = 0; f < 100; f++) {
      const n = 4 + (f % 3);
      const labels = Array.from({ length: n }, (_, i) => `step ${f}-${i}`);
      const z = quiz([
        raw.order({ items: labels.map((label, i) => ({ id: `s${i}`, label })) }),
        raw.match({
          left: labels.map((label, i) => ({ id: `L${i}`, label: `l ${label}` })),
          right: labels.map((label, i) => ({
            id: `R${i}`,
            label: `r ${label}`,
            matchesLeftId: `L${i}`,
          })),
        }),
      ]);
      const [o, m] = z.questions as [QuizQuestion, QuizQuestion];
      const ok = z.keys[o.id]!;
      const mk = z.keys[m.id]!;
      if (o.kind !== 'order' || ok.kind !== 'order' || m.kind !== 'match' || mk.kind !== 'match')
        throw new Error('kind');
      expect(o.items.map((i) => i.id)).not.toEqual(ok.order);
      const pairOrder = m.left.map((l) => mk.pairs[l.id]);
      expect(m.right.map((r) => r.id)).not.toEqual(pairOrder);
      if (JSON.stringify(o.items.map((i) => i.id).sort()) === JSON.stringify(ok.order))
        orderSorted++;
      if (JSON.stringify(m.right.map((r) => r.id).sort()) === JSON.stringify(pairOrder))
        matchSorted++;
    }
    expect(orderSorted).toBeLessThan(10);
    expect(matchSorted).toBeLessThan(10);
  });
  it('choice and multi: the correct option is not usually first', () => {
    let first = 0;
    let sortedFirst = 0;
    let multiFirst = 0;
    for (let f = 0; f < 100; f++) {
      const options = ['right', 'wrong a', 'wrong b', 'wrong c'].map((l, i) => ({
        id: `o${i}`,
        label: `${l} ${f}`,
        correct: i === 0,
        whyWrong: '',
      }));
      const z = quiz([
        raw.choice({ options }),
        raw.multi({ options: options.map((o, i) => ({ ...o, correct: i < 2 })) }),
      ]);
      const [c, m] = z.questions as [QuizQuestion, QuizQuestion];
      const ck = z.keys[c.id]!;
      const mk = z.keys[m.id]!;
      if (c.kind !== 'choice' || ck.kind !== 'choice' || m.kind !== 'multi' || mk.kind !== 'multi')
        throw new Error('kind');
      if (c.options[0]?.id === ck.correct) first++;
      if ([...c.options.map((o) => o.id)].sort()[0] === ck.correct) sortedFirst++;
      if (mk.correct.includes(m.options[0]!.id)) multiFirst++;
    }
    expect(first).toBeLessThan(60);
    expect(sortedFirst).toBeLessThan(60);
    expect(multiFirst).toBeLessThan(80);
  });
});

describe('text heuristics (R2#4)', () => {
  it('namesAny matches whole phrases only', () => {
    expect(namesAny('The answer is the DB layer', ['db'])).toBe(true);
    expect(namesAny('dbx is used', ['db'])).toBe(false);
    expect(namesAny('We use C++ here', ['C++'])).toBe(true);
    expect(namesAny('see src/db for it', ['src/db'])).toBe(true);
    expect(namesAny('Zod  Schemas validate', ['zod schemas'])).toBe(true);
    expect(namesAny('', ['x'])).toBe(false);
  });
  it('redactRevealing drops revealing sentences', () => {
    const sample = 'It imports the other file and calls its exported function directly';
    const text =
      'Good start. You said it imports the other file and calls its exported function. Think about who loads whom.';
    expect(redactRevealing(text, [sample])).toBe('Good start. Think about who loads whom.');
    expect(redactRevealing('Close. The answer is zod schemas. Try again.', ['zod schemas'])).toBe(
      'Close. Try again.',
    );
    expect(redactRevealing('Unrelated sentence here.', [sample])).toBe('Unrelated sentence here.');
    expect(redactRevealing('zod schemas!', ['zod schemas'])).toBe('');
  });
});

describe('normaliser giveaways', () => {
  it('drops a whyWrong naming the correct option and uses the fallback', () => {
    const z = quiz([
      raw.choice({
        options: [
          { id: 'a', label: 'router', correct: true },
          { id: 'b', label: 'database', correct: false, whyWrong: 'Wrong, the answer is router.' },
          { id: 'c', label: 'logger', correct: false, whyWrong: 'Logs only.' },
        ],
      }),
    ]);
    const q = q0(z);
    const key = k0(z);
    if (q.kind !== 'choice' || key.kind !== 'choice') throw new Error('kind');
    const db = q.options.find((o) => o.label === 'database')!.id;
    expect(key.whyWrong[db]).toBeUndefined();
    const fb = typedFeedback(q, key, { kind: 'choice', optionId: db }, 'incorrect', false, false);
    expect(JSON.stringify(fb)).toContain('Think about Request routing');
    expect(JSON.stringify(fb)).not.toContain('router');
  });
  it('truefalse: whyWrong saying "true" is dropped when True is correct', () => {
    const r = normalizeQuizAnswer(
      {
        questions: [
          {
            kind: 'truefalse',
            concept: 'Caching',
            whyHard: 'Easy to forget.',
            prompt: 'Responses are cached.',
            options: [
              { label: 'True', correct: true },
              { label: 'False', correct: false, whyWrong: 'No, it is true.' },
            ],
            explanation: 'They are cached for a minute.',
          },
        ],
      },
      CTX,
    );
    if (!r.ok) throw new Error(r.error);
    const q = r.value.questions[0]!;
    const key = r.value.keys[q.id]!;
    expect(q.kind).toBe('choice');
    if (q.kind !== 'choice' || key.kind !== 'choice') throw new Error('kind');
    expect(q.options.map((o) => o.label)).toEqual(['True', 'False']);
    expect(labelOf(q, key.correct)).toBe('True');
    expect(Object.keys(key.whyWrong)).toEqual([]);
  });
  it('multi: a whyHard naming any correct label is replaced; concept overlap hides it', () => {
    const r = normalizeQuizAnswer(
      {
        questions: [
          raw.multi({ whyHard: 'Many forget that store writes too.', concept: 'store' }),
          raw.choice({
            concept: 'zod',
            options: [
              { id: 'a', label: 'zod schemas', correct: true },
              { id: 'b', label: 'json', correct: false },
            ],
          }),
          raw.choice({ concept: 'Unrelated idea' }),
        ],
      },
      CTX,
    );
    if (!r.ok) throw new Error(r.error);
    const [m, c, u] = r.value.questions as [QuizQuestion, QuizQuestion, QuizQuestion];
    expect(m.whyHard).toBe(NEUTRAL_WHY_HARD);
    expect(m.conceptHidden).toBe(true);
    expect(c.conceptHidden).toBe(true);
    expect(u.conceptHidden).toBe(false);
    expect(r.warnings).toContain('Question 1: replaced a hint that gave the answer away.');
    for (const w of r.warnings) {
      expect(w).not.toMatch(/store|save|zod|router|database/i);
    }
  });
  it('diagram questions show no answer', () => {
    const z = quiz([
      raw.diagram(),
      raw.choice({ illustration: { type: 'diagram', diagram: raw.diagram().diagram } }),
    ]);
    const [d, c] = z.questions as [QuizQuestion, QuizQuestion];
    if (d.kind !== 'diagram-click') throw new Error('kind');
    expect(d.spec.nodes.some((n) => n.highlight)).toBe(false);
    expect(d.spec.summary).toBeUndefined();
    expect(c.illustration?.type).toBe('diagram');
    if (c.illustration?.type !== 'diagram') throw new Error('kind');
    expect(c.illustration.spec.nodes.some((n) => n.highlight)).toBe(false);
    expect(c.illustration.spec.summary).toBeUndefined();
  });
});

describe('typedFeedback (R#8)', () => {
  it('with attempts left never names the answer or the explanation', () => {
    const z = quiz(
      [raw.choice(), raw.multi(), raw.order(), raw.match(), raw.diagram(), raw.widget()].slice(
        0,
        4,
      ),
    );
    const z2 = quiz([raw.diagram(), raw.widget()]);
    for (const zz of [z, z2])
      for (const q of zz.questions) {
        const key = zz.keys[q.id]!;
        const wrong =
          q.kind === 'choice'
            ? {
                kind: 'choice' as const,
                optionId: q.options.find((o) => key.kind === 'choice' && o.id !== key.correct)!.id,
              }
            : q.kind === 'multi'
              ? { kind: 'multi' as const, optionIds: [q.options[0]!.id] }
              : q.kind === 'order'
                ? { kind: 'order' as const, itemIds: q.items.map((i) => i.id) }
                : q.kind === 'match'
                  ? {
                      kind: 'match' as const,
                      pairs: Object.fromEntries(q.left.map((l, i) => [l.id, q.right[i]!.id])),
                    }
                  : q.kind === 'diagram-click'
                    ? { kind: 'diagram-click' as const, nodeId: 'app' }
                    : { kind: 'interactive-html' as const, value: 9 };
        const text = JSON.stringify(typedFeedback(q, key, wrong, 'incorrect', false, false));
        expect(text).not.toContain(key.explanation);
        for (const l of correctLabels(q, key)) expect(namesAny(text, [l])).toBe(false);
        if (key.kind === 'diagram-click') expect(text).not.toContain(key.nodeId);
        const right = JSON.stringify(typedFeedback(q, key, wrong, 'correct', true, false));
        expect(right).toContain(key.explanation);
      }
  });
  it('hideConcept never names the concept; secret labels drop a whyWrong (finding #2)', () => {
    const z = quiz([
      raw.choice({
        options: [
          { id: 'a', label: 'router', correct: true },
          {
            id: 'b',
            label: 'database',
            correct: false,
            whyWrong: 'Zod schemas validate, the database stores.',
          },
          // A third option: two-option questions never show whyWrong while attempts are left.
          { id: 'c', label: 'cache', correct: false },
        ],
      }),
    ]);
    const q = q0(z);
    const key = k0(z);
    if (q.kind !== 'choice' || key.kind !== 'choice') throw new Error('kind');
    const db = q.options.find((o) => o.label === 'database')!.id;
    const hidden = JSON.stringify(
      typedFeedback(q, key, { kind: 'choice', optionId: db }, 'incorrect', false, true, [
        'zod schemas',
      ]),
    );
    expect(hidden).not.toContain('Request routing');
    expect(hidden).not.toMatch(/zod/i);
    expect(hidden).toContain('what the question asks');
    const plain = JSON.stringify(
      typedFeedback(q, key, { kind: 'choice', optionId: db }, 'incorrect', false, false, [
        'zod schemas',
      ]),
    );
    expect(plain).toContain('Zod schemas validate');
  });
});

describe('closing, secrets and views (R3#5, R6#1)', () => {
  it('isQuestionClosed', () => {
    const z = quiz([raw.choice()]);
    const q = q0(z);
    const key = k0(z);
    if (key.kind !== 'choice') throw new Error('kind');
    expect(isQuestionClosed(q)).toBe(false);
    expect(
      isQuestionClosed({
        ...q,
        attempts: [graded({ kind: 'choice', optionId: key.correct }, 'correct')],
      }),
    ).toBe(true);
    expect(isQuestionClosed({ ...q, revealed: revealOf(key) })).toBe(true);
    const errored = {
      id: 'a1',
      answer: { kind: 'choice' as const, optionId: key.correct },
      at: AT,
      recorded: false,
      grading: { status: 'error' as const, run: run({ purpose: 'story-grade' }), error: 'x' },
    };
    expect(isQuestionClosed({ ...q, attempts: [errored] })).toBe(false);
  });
  it('a hidden concept and whyHard stay out of the view until closed', () => {
    const z = quiz([raw.choice({ concept: 'router', whyHard: 'Is the router the answer?' })]);
    const q = q0(z);
    const key = k0(z);
    if (key.kind !== 'choice') throw new Error('kind');
    expect(q.conceptHidden).toBe(true);
    expect(q.whyHard).toBe(NEUTRAL_WHY_HARD);
    const open = quizView(z, chapterOf(z));
    expect(open.questions[0]?.concept).toEqual(HIDDEN_CONCEPT);
    expect(open.questions[0]?.whyHard).toBeUndefined();
    expect('keys' in open).toBe(false);
    const closed = { ...z, questions: [{ ...q, revealed: revealOf(key) }] };
    const view = quizView(closed, chapterOf(closed));
    expect(view.questions[0]?.concept.label).toBe('router');
    expect(view.questions[0]?.whyHard).toBe(NEUTRAL_WHY_HARD);
  });
  it('chapter-wide: Q2 is secret while Q1 (whose answer is Q2’s concept) is open', () => {
    const z = quiz([raw.choice(), raw.multi({ concept: 'router' })]);
    const [q1, q2] = z.questions as [QuizQuestion, QuizQuestion];
    const ch = chapterOf(z);
    expect(q2.conceptHidden).toBe(false);
    expect(conceptSecret(q2, z, ch)).toBe(true);
    expect(chapterSecretLabels(q2, z, ch)).toContain('router');
    expect(quizView(z, ch).questions[1]?.concept).toEqual(HIDDEN_CONCEPT);
    const k1 = z.keys[q1.id]!;
    const closed = { ...z, questions: [{ ...q1, revealed: revealOf(k1) }, q2] };
    expect(conceptSecret(q2, closed, chapterOf(closed))).toBe(false);
    expect(quizView(closed, chapterOf(closed)).questions[1]?.concept.label).toBe('router');
  });
  it('a question sharing the key of an open hidden question stays secret after it closes', () => {
    const src = quiz([raw.choice({ concept: { key: 'router', label: 'router' } })]);
    const another = quiz(
      [
        raw.choice({
          concept: { key: 'router', label: 'Routing' },
          options: [
            { id: 'x', label: 'yes', correct: true },
            { id: 'y', label: 'no', correct: false },
          ],
        }),
      ],
      { origin: 'another', focus: { key: 'router', label: 'router' } },
    );
    const aq = q0(another);
    const ak = k0(another);
    if (ak.kind !== 'choice') throw new Error('kind');
    const closedAnother = {
      ...another,
      questions: [
        { ...aq, attempts: [graded({ kind: 'choice', optionId: ak.correct }, 'correct')] },
      ],
    };
    const ch = chapterOf(src, closedAnother);
    expect(conceptSecret(q0(closedAnother), closedAnother, ch)).toBe(true);
    // A pending "Try another" quiz: its focus is hidden while the source is open.
    const pending = {
      ...another,
      questions: [],
      keys: {},
      run: run({ purpose: 'story-quiz', status: 'queued' }),
    };
    expect(quizView(pending, chapterOf(src, pending)).focus).toBeUndefined();
    const srcClosed = { ...src, questions: [{ ...q0(src), revealed: revealOf(k0(src)) }] };
    expect(quizView(pending, chapterOf(srcClosed, pending)).focus).toEqual({
      key: 'router',
      label: 'router',
    });
  });
  it('whyHard of a closed question naming another open answer is omitted', () => {
    const a = quiz([raw.choice()]);
    const b = quiz([raw.multi({ whyHard: 'Unlike the router, these write.' })]);
    const bq = q0(b);
    const closedB = { ...b, questions: [{ ...bq, revealed: revealOf(k0(b)) }] };
    expect(quizView(closedB, chapterOf(a, closedB)).questions[0]?.whyHard).toBeUndefined();
    const closedA = { ...a, questions: [{ ...q0(a), revealed: revealOf(k0(a)) }] };
    expect(quizView(closedB, chapterOf(closedA, closedB)).questions[0]?.whyHard).toBe(
      'Unlike the router, these write.',
    );
  });
  it('catchUpView hides quiz catch-ups on secret concepts only', () => {
    const a = quiz([raw.choice()]);
    const cu = { concept: { key: 'router', label: 'router' }, trigger: 'quiz' as const };
    expect(catchUpView(cu, chapterOf(a)).concept).toEqual(HIDDEN_CONCEPT);
    expect(catchUpView({ ...cu, trigger: 'assumption' as const }, chapterOf(a)).concept.label).toBe(
      'router',
    );
  });
  it('the grader misconception stays out of views until its question closes (review M3 #1)', () => {
    const z = quiz([raw.choice()]);
    const q = q0(z);
    const key = k0(z);
    const att = graded({ kind: 'choice', optionId: 'x' }, 'incorrect');
    if (att.grading.status !== 'graded') throw new Error('status');
    const withM: QuizAttempt = {
      ...att,
      grading: { ...att.grading, result: { ...att.grading.result, misconception: 'Thinks so' } },
    };
    const misconceptionOf = (v: ReturnType<typeof quizView>) => {
      const a = v.questions[0]!.attempts[0]!;
      return a.grading.status === 'graded' ? a.grading.result.misconception : 'n/a';
    };
    const open = { ...z, questions: [{ ...q, attempts: [withM] }] };
    expect(misconceptionOf(quizView(open, chapterOf(open)))).toBeUndefined();
    // The stored attempt keeps it (the quiz catch-up prompt reads it).
    expect(open.questions[0]!.attempts[0]).toBe(withM);
    const closed = { ...open, questions: [{ ...open.questions[0]!, revealed: revealOf(key) }] };
    expect(misconceptionOf(quizView(closed, chapterOf(closed)))).toBe('Thinks so');
    // A closed question's misconception naming another open answer stays hidden.
    const other = quiz([raw.choice()]);
    const naming = {
      ...closed,
      questions: [
        {
          ...closed.questions[0]!,
          attempts: [
            {
              ...withM,
              grading: {
                ...att.grading,
                result: { ...att.grading.result, misconception: 'Ignores the router' },
              },
            },
          ],
        },
      ],
    };
    expect(misconceptionOf(quizView(naming, chapterOf(other, naming)))).toBeUndefined();
    // Quiz catch-ups follow the same rule through quizQuestionId.
    const cu = {
      concept: { key: 'x', label: 'Validation' },
      trigger: 'quiz' as const,
      misconception: 'Thinks so',
      quizQuestionId: `${z.id}/${q.id}`,
    };
    expect(catchUpView(cu, chapterOf(open)).misconception).toBeUndefined();
    expect(catchUpView(cu, chapterOf(closed)).misconception).toBe('Thinks so');
    expect(catchUpView({ ...cu, quizQuestionId: 'gone/q1' }, chapterOf(closed))).not.toHaveProperty(
      'misconception',
    );
  });
  it('openSecrets skips the except question', () => {
    const a = quiz([raw.choice()]);
    expect(openSecrets(chapterOf(a)).labels).toEqual(['router']);
    expect(openSecrets(chapterOf(a), { quizId: a.id, questionId: q0(a).id }).labels).toEqual([]);
  });
  it('releasableAttempts: non-secret at once, secret once the secret is gone', () => {
    const z = quiz([raw.choice(), raw.multi({ concept: 'router' })]);
    const [q1, q2] = z.questions as [QuizQuestion, QuizQuestion];
    const k1 = z.keys[q1.id]!;
    if (k1.kind !== 'choice') throw new Error('kind');
    const wrong1 = graded({ kind: 'choice', optionId: 'x' }, 'incorrect');
    const flagged = graded({ kind: 'choice', optionId: 'x' }, 'incorrect', { recorded: true });
    const wrong2 = graded({ kind: 'multi', optionIds: ['x'] }, 'incorrect');
    const open = {
      ...z,
      questions: [
        { ...q1, attempts: [flagged, wrong1] },
        { ...q2, attempts: [wrong2] },
      ],
    };
    expect(releasableAttempts(chapterOf(open)).map((r) => [r.question.id, r.attemptIds])).toEqual([
      [q1.id, [wrong1.id]],
    ]);
    const closed = {
      ...open,
      questions: [{ ...open.questions[0]!, revealed: revealOf(k1) }, open.questions[1]!],
    };
    expect(releasableAttempts(chapterOf(closed)).map((r) => r.question.id)).toEqual([q1.id, q2.id]);
  });
  it('isQuizVerifying', () => {
    const z = quiz([raw.choice(), raw.multi()]);
    const correct = (q: QuizQuestion) => {
      const key = z.keys[q.id]!;
      return key.kind === 'choice'
        ? graded({ kind: 'choice', optionId: key.correct }, 'correct')
        : graded({ kind: 'multi', optionIds: key.kind === 'multi' ? key.correct : [] }, 'correct');
    };
    const all = { ...z, questions: z.questions.map((q) => ({ ...q, attempts: [correct(q)] })) };
    expect(isQuizVerifying(all, { version: 1 })).toBe(true);
    expect(isQuizVerifying(all, { version: 2 })).toBe(false);
    expect(isQuizVerifying({ ...all, origin: 'another' }, { version: 1 })).toBe(false);
    expect(isQuizVerifying({ ...all, questions: all.questions.slice(0, 1) }, { version: 1 })).toBe(
      false,
    );
    const revealed = {
      ...all,
      questions: [
        { ...all.questions[0]!, revealed: revealOf(z.keys[z.questions[0]!.id]!) },
        all.questions[1]!,
      ],
    };
    expect(isQuizVerifying(revealed, { version: 1 })).toBe(false);
  });
});

describe('diagram-click questions hide box details and refs (M4)', () => {
  const sample = () => kiroSample<{ questions: Record<string, unknown>[] }>('quiz-code-de.json');

  it('the real Kiro diagram question: no details or refs in the public spec; the key still resolves', () => {
    const r = normalizeQuizAnswer(sample(), { kind: 'code' });
    if (!r.ok) throw new Error(r.error);
    const q = r.value.questions.find((x) => x.kind === 'diagram-click');
    if (q?.kind !== 'diagram-click') throw new Error('no diagram question');
    expect(q.spec.nodes.length).toBeGreaterThan(3);
    expect(q.spec.nodes.every((n) => n.detail === undefined && n.refs.length === 0)).toBe(true);
    expect(q.spec.edges.every((e) => e.refs === undefined)).toBe(true);
    expect(JSON.stringify(q)).not.toContain('Reads the run choices');
    const key = r.value.keys[q.id];
    expect(key?.kind === 'diagram-click' && key.nodeId).toBe('submitask');
  });

  it('an open question stored with details shows none in the view; closed, it shows them', () => {
    const z = quiz([
      {
        kind: 'diagram-click',
        concept: 'Stores',
        whyHard: 'Two boxes look alike.',
        prompt: 'Click the box that reads the settings.',
        diagram: {
          title: 'Flow',
          kind: 'flow',
          nodes: [
            { id: 'a', label: 'Bar', kind: 'component' },
            { id: 'b', label: 'Extras', kind: 'function' },
          ],
          edges: [{ from: 'a', to: 'b' }],
        },
        correctNodeId: 'b',
        explanation: 'Because.',
      },
    ]);
    const stored = z.questions[0]!;
    if (stored.kind !== 'diagram-click') throw new Error('kind');
    // As stored before the fix: details and refs on the boxes.
    stored.spec = {
      ...stored.spec,
      nodes: stored.spec.nodes.map((n) => ({
        ...n,
        detail: 'Reads the run choices',
        refs: [{ folder: 'demo', path: 'src/flows.ts', startLine: 73, endLine: 84 }],
      })),
      edges: stored.spec.edges.map((e) => ({ ...e, refs: [{ folder: 'demo', path: 'src/x.ts' }] })),
    };
    const chapter = chapterOf(z);
    const open = quizView(z, chapter).questions[0]!;
    expect(JSON.stringify(open)).not.toContain('Reads the run choices');
    expect(JSON.stringify(open)).not.toContain('flows.ts');
    const key = z.keys[stored.id]!;
    stored.revealed = revealOf(key);
    const closed = quizView(z, chapter).questions[0]!;
    expect(JSON.stringify(closed)).toContain('Reads the run choices');
  });
});

describe('two-option questions keep whyWrong while attempts are left (L4)', () => {
  it('the true/false question of the real Kiro quiz gets the neutral sentence', () => {
    const r = normalizeQuizAnswer(
      kiroSample<{ questions: Record<string, unknown>[] }>('quiz-code-de.json'),
      { kind: 'code' },
    );
    if (!r.ok) throw new Error(r.error);
    const q = r.value.questions.find((x) => x.kind === 'choice' && x.options.length === 2)!;
    const key = r.value.keys[q.id]!;
    if (q.kind !== 'choice' || key.kind !== 'choice') throw new Error('kind');
    const wrong = q.options.find((o) => o.id !== key.correct)!;
    const answer = { kind: 'choice' as const, optionId: wrong.id };
    expect(key.whyWrong[wrong.id]).toBe('Synthetic reason.');
    const open = typedFeedback(q, key, answer, 'incorrect', false, false);
    expect(JSON.stringify(open)).not.toContain('Synthetic reason.');
    expect(open[0]).toMatchObject({ markdown: `Not quite. Think about ${q.concept.label}.` });
    // The closing attempt reveals the answer anyway.
    const last = typedFeedback(q, key, answer, 'incorrect', true, false);
    expect(JSON.stringify(last)).toContain('Synthetic reason.');
  });

  it('three or more options still explain why the pick is wrong', () => {
    const z = quiz([
      {
        kind: 'choice',
        concept: 'Stores',
        whyHard: 'Lookalikes.',
        prompt: 'Which one?',
        options: [
          { label: 'A', correct: true },
          { label: 'B', correct: false, whyWrong: 'B only caches.' },
          { label: 'C', correct: false, whyWrong: 'C only logs.' },
        ],
        explanation: 'Because.',
      },
    ]);
    const q = z.questions[0]!;
    const key = z.keys[q.id]!;
    if (q.kind !== 'choice' || key.kind !== 'choice') throw new Error('kind');
    const b = q.options.find((o) => o.label === 'B')!;
    const fb = typedFeedback(q, key, { kind: 'choice', optionId: b.id }, 'incorrect', false, false);
    expect(fb[0]).toMatchObject({ markdown: 'B only caches.' });
  });
});

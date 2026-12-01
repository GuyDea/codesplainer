/** Story output schemas must be accepted by every strict structured-output mode. */
import { describe, expect, it } from 'vitest';
import {
  normalizeCalibrationAnswer,
  normalizeCatchUpAnswer,
  normalizeChapterAnswer,
  normalizeFollowUpAnswer,
  normalizeGradeAnswer,
  normalizeOutline,
  normalizeQuizAnswer,
} from '@codesplainer/shared';
import { findPlaceholder, STORY_EXAMPLES } from '../src/agents/story-examples';
import {
  CALIBRATION_OUTPUT_SCHEMA,
  CATCHUP_OUTPUT_SCHEMA,
  CHAPTER_OUTPUT_SCHEMA,
  FOLLOWUP_OUTPUT_SCHEMA,
  GRADE_OUTPUT_SCHEMA,
  OUTLINE_OUTPUT_SCHEMA,
  QUIZ_OUTPUT_SCHEMA,
} from '../src/agents/story-schema';

type Node = Record<string, unknown>;

/** Walk a schema; returns the maximum object nesting depth. */
function walk(schema: Node, problems: string[], path = '$', depth = 0): number {
  if ('anyOf' in schema || 'oneOf' in schema) problems.push(`${path}: anyOf/oneOf`);
  const type = schema.type;
  const types = Array.isArray(type) ? type : [type];
  if (Array.isArray(schema.enum) && types.includes('null') && !schema.enum.includes(null))
    problems.push(`${path}: nullable enum without null`);
  let max = depth;
  if (types.includes('object')) {
    const props = (schema.properties ?? {}) as Record<string, Node>;
    if (schema.additionalProperties !== false) problems.push(`${path}: additionalProperties`);
    const required = (schema.required ?? []) as string[];
    if ([...required].sort().join() !== Object.keys(props).sort().join())
      problems.push(`${path}: required ≠ keys`);
    for (const [k, v] of Object.entries(props))
      max = Math.max(max, walk(v, problems, `${path}.${k}`, depth + 1));
  }
  if (types.includes('array') && schema.items)
    max = Math.max(max, walk(schema.items as Node, problems, `${path}[]`, depth));
  return max;
}

describe('story output schemas', () => {
  it.each([
    ['calibration', CALIBRATION_OUTPUT_SCHEMA],
    ['outline', OUTLINE_OUTPUT_SCHEMA],
    ['chapter', CHAPTER_OUTPUT_SCHEMA],
    ['follow-up', FOLLOWUP_OUTPUT_SCHEMA],
    ['catch-up', CATCHUP_OUTPUT_SCHEMA],
    ['quiz', QUIZ_OUTPUT_SCHEMA],
    ['grade', GRADE_OUTPUT_SCHEMA],
  ])('%s is strict-compatible and at most 10 levels deep', (_name, schema) => {
    const problems: string[] = [];
    const depth = walk(schema, problems);
    expect(problems).toEqual([]);
    expect(depth).toBeLessThanOrEqual(10);
  });
});

/** Every object level of `value` has exactly the schema's required keys; enums hold. */
function matches(schema: Node, value: unknown, problems: string[], path = '$'): void {
  const types = Array.isArray(schema.type) ? schema.type : [schema.type];
  if (value === null) {
    if (!types.includes('null')) problems.push(`${path}: null not allowed`);
    return;
  }
  if (Array.isArray(schema.enum) && !schema.enum.includes(value))
    problems.push(`${path}: ${String(value)} not in enum`);
  if (types.includes('object')) {
    if (typeof value !== 'object' || Array.isArray(value)) {
      problems.push(`${path}: not an object`);
      return;
    }
    const required = ((schema.required ?? []) as string[]).slice().sort();
    const keys = Object.keys(value).sort();
    if (required.join() !== keys.join()) problems.push(`${path}: keys ${keys} ≠ ${required}`);
    const props = (schema.properties ?? {}) as Record<string, Node>;
    for (const [k, v] of Object.entries(value as Record<string, unknown>))
      if (props[k]) matches(props[k], v, problems, `${path}.${k}`);
    return;
  }
  if (types.includes('array')) {
    if (!Array.isArray(value)) problems.push(`${path}: not an array`);
    else if (value.length && schema.items)
      matches(schema.items as Node, value[0], problems, `${path}[0]`);
    return;
  }
  const t = typeof value;
  const ok = types.some(
    (x) =>
      x === t || (x === 'integer' && Number.isInteger(value)) || (x === 'number' && t === 'number'),
  );
  if (!ok) problems.push(`${path}: ${t} is not ${types.join('|')}`);
}

describe('# Answer shape examples', () => {
  const ctx = { kind: 'code' as const, detail: 'balanced' as const };
  it.each([
    ['story-calibration', CALIBRATION_OUTPUT_SCHEMA, normalizeCalibrationAnswer],
    ['story-outline', OUTLINE_OUTPUT_SCHEMA, normalizeOutline],
    ['story-chapter', CHAPTER_OUTPUT_SCHEMA, normalizeChapterAnswer],
    ['story-followup', FOLLOWUP_OUTPUT_SCHEMA, normalizeFollowUpAnswer],
    ['story-catchup', CATCHUP_OUTPUT_SCHEMA, normalizeCatchUpAnswer],
    ['story-quiz', QUIZ_OUTPUT_SCHEMA, normalizeQuizAnswer],
    ['story-grade', GRADE_OUTPUT_SCHEMA, normalizeGradeAnswer],
  ] as const)(
    '%s has every schema key, valid enums, and normalises',
    (purpose, schema, normalize) => {
      const example = STORY_EXAMPLES[purpose];
      const problems: string[] = [];
      matches(schema, example, problems);
      expect(problems).toEqual([]);
      const r = (normalize as (raw: unknown, c: typeof ctx) => { ok: boolean })(
        structuredClone(example),
        ctx,
      );
      expect(r.ok).toBe(true);
      // Its learner-facing strings are placeholders, so the lint catches a copied example.
      expect(findPlaceholder(example)).toBeDefined();
    },
  );
});

describe('placeholder lint', () => {
  it('finds every bracketed string of the examples', () => {
    const bracketed: string[] = [];
    const collect = (v: unknown): void => {
      if (typeof v === 'string') {
        if (/^<[^<>]+>$/.test(v)) bracketed.push(v);
      } else if (v && typeof v === 'object') Object.values(v).forEach(collect);
    };
    collect(STORY_EXAMPLES);
    expect(bracketed.length).toBeGreaterThan(20);
    for (const p of bracketed) expect(findPlaceholder({ label: p })).toBe(p);
  });

  it.each(['<init>', '<clinit>', '<T>', '<module>', '<anonymous>', '<div class="note">'])(
    'real content %s is not a placeholder',
    (text) => {
      expect(findPlaceholder({ nodes: [{ label: text }] })).toBeUndefined();
    },
  );
});

/** Story output schemas must be accepted by every strict structured-output mode. */
import { describe, expect, it } from 'vitest';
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

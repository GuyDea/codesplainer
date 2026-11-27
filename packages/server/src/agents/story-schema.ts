/**
 * JSON Schemas of story answers, one per purpose. Strict structured-output compatible: every
 * property required, `additionalProperties: false`, nullable primitives as `type: [T, 'null']`,
 * no `anyOf`. Variants are one object with all fields present; unused nested objects are written
 * empty (the normalisers treat a diagram with 0 nodes, a ref with an empty path and empty strings
 * as absent).
 */
import { BLOCK_TYPES, LEVELS } from '@codesplainer/shared';
import { GRAPH_OUTPUT_SCHEMA, REF_ITEM_SCHEMA } from './schema';

type Schema = Record<string, unknown>;

/** A nullable enum: `null` must be in `enum` too, or OpenAI strict mode rejects it. */
export function nullableEnum(values: readonly string[]): Schema {
  return { type: ['string', 'null'], enum: [...values, null] };
}

const str = (description?: string): Schema => ({
  type: 'string',
  ...(description ? { description } : {}),
});

function object(properties: Record<string, Schema>, description?: string): Schema {
  return {
    type: 'object',
    additionalProperties: false,
    required: Object.keys(properties),
    properties,
    ...(description ? { description } : {}),
  };
}

const list = (items: Schema, description?: string): Schema => ({
  type: 'array',
  items,
  ...(description ? { description } : {}),
});

export const BLOCK_SCHEMA: Schema = object({
  type: { type: 'string', enum: [...BLOCK_TYPES] },
  markdown: str('prose: short markdown (≤ 1500 chars). "" for other types.'),
  diagram: {
    ...GRAPH_OUTPUT_SCHEMA,
    description: 'diagram: the diagram. Other types: an empty diagram (nodes: []).',
  },
  ref: {
    ...REF_ITEM_SCHEMA,
    description: 'code: a verified file and line range (≤ 80 lines). Other types: path "".',
  },
  highlight: list({ type: 'integer' }, 'code: line numbers to highlight inside the range.'),
  language: str('snippet: language id ("typescript", "python", …).'),
  code: str('snippet: illustrative code (≤ 60 lines).'),
  caption: str('code/snippet: one short line, or "".'),
  title: str('html/playground: a short title.'),
  html: str('html/playground: one self-contained document or fragment (≤ 64 KiB).'),
  instructions: str('playground: one line telling the learner what to try.'),
  height: { type: ['integer', 'null'], description: 'html/playground: height in px (80-900).' },
});

export const CONCEPT_SCHEMA: Schema = object({
  key: str('kebab-case key, e.g. "dependency-injection".'),
  label: str('1-6 words.'),
});

export const ASSUMES_SCHEMA: Schema = list(
  object({
    key: str(),
    label: str(),
    level: { type: 'string', enum: [...LEVELS] },
    treatment: { type: 'string', enum: ['skipped', 'abbreviated'] },
  }),
  'Concepts this answer assumes the learner knows (≤ 15).',
);

export const EXPLAINS_SCHEMA: Schema = list(
  CONCEPT_SCHEMA,
  'Concepts this answer explains (≤ 15).',
);

export const INFERENCES_SCHEMA: Schema = list(
  object({
    key: str(),
    label: str(),
    level: { type: 'string', enum: [...LEVELS] },
    otherOf: {
      type: ['string', 'null'],
      description: 'Question id whose "Other" text this interprets.',
    },
  }),
  'What free-text answers tell about the learner. [] when none.',
);

const CALIBRATION_QUESTION_SCHEMA: Schema = object({
  id: str(),
  concept: CONCEPT_SCHEMA,
  text: str('≤ 160 chars.'),
  kind: { type: 'string', enum: ['single', 'multi'] },
  options: list(
    object({
      id: str(),
      label: str('≤ 60 chars.'),
      level: nullableEnum(LEVELS),
      conceptKey: { type: ['string', 'null'] },
      conceptLabel: { type: ['string', 'null'] },
    }),
  ),
  parentQuestionId: { type: ['string', 'null'] },
  why: str('≤ 100 chars.'),
});

export const CALIBRATION_OUTPUT_SCHEMA: Schema = object({
  status: { type: 'string', enum: ['ask', 'ready'] },
  questions: list(CALIBRATION_QUESTION_SCHEMA, '1-5 questions when status is "ask"; else [].'),
  inferences: INFERENCES_SCHEMA,
});

export const OUTLINE_OUTPUT_SCHEMA: Schema = object({
  title: str('Story title, ≤ 8 words.'),
  summary: str('One or two sentences.'),
  prerequisites: ASSUMES_SCHEMA,
  chapters: list(
    object({
      title: str('≤ 8 words.'),
      goal: str('What the learner understands after it, ≤ 25 words.'),
      why: str('Why it matters, ≤ 25 words.'),
      assumes: ASSUMES_SCHEMA,
      explains: EXPLAINS_SCHEMA,
    }),
    '3-10 chapters, in teaching order.',
  ),
  inferences: INFERENCES_SCHEMA,
});

export const CHAPTER_OUTPUT_SCHEMA: Schema = object({
  status: { type: 'string', enum: ['content', 'questions'] },
  summary: str('One sentence.'),
  keyPoints: list(str(), '0-3 key points, ≤ 20 words each.'),
  blocks: list(BLOCK_SCHEMA, '1-10 blocks.'),
  assumes: ASSUMES_SCHEMA,
  explains: EXPLAINS_SCHEMA,
  suggestQuiz: { type: 'boolean' },
  questions: list(CALIBRATION_QUESTION_SCHEMA, 'Only when status is "questions"; else [].'),
  inferences: INFERENCES_SCHEMA,
});

const BLOCKS_ANSWER: Schema = object({
  blocks: list(BLOCK_SCHEMA),
  assumes: ASSUMES_SCHEMA,
  explains: EXPLAINS_SCHEMA,
});

export const FOLLOWUP_OUTPUT_SCHEMA: Schema = BLOCKS_ANSWER;
export const CATCHUP_OUTPUT_SCHEMA: Schema = BLOCKS_ANSWER;

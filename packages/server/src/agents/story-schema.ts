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

const LABELLED = object({ id: str(), label: str('≤ 120 chars.') });

export const QUIZ_OUTPUT_SCHEMA: Schema = object({
  questions: list(
    object({
      kind: {
        type: 'string',
        enum: [
          'choice',
          'multi',
          'truefalse',
          'order',
          'match',
          'diagram-click',
          'free-text',
          'interactive-html',
        ],
      },
      concept: CONCEPT_SCHEMA,
      whyHard: str(
        'Why this is the tricky part, ≤ 160 chars. Must not name or hint at the answer.',
      ),
      prompt: str('The question (markdown, ≤ 600 chars).'),
      illustration: {
        ...BLOCK_SCHEMA,
        description:
          'Optional diagram or html block shown with the question; type "prose" with empty fields when none.',
      },
      options: list(
        object({
          id: str(),
          label: str('≤ 120 chars.'),
          correct: { type: 'boolean' },
          whyWrong: str(
            'For a wrong option: why it is wrong, without naming or describing the right one. "" otherwise.',
          ),
        }),
        'choice/multi/truefalse: the options; [] otherwise.',
      ),
      items: list(LABELLED, 'order: the items in the CORRECT order (the app shuffles them).'),
      left: list(LABELLED, 'match: the left items.'),
      right: list(
        object({ id: str(), label: str('≤ 80 chars.'), matchesLeftId: str() }),
        'match: the right items, each naming the left item it belongs to.',
      ),
      diagram: {
        ...GRAPH_OUTPUT_SCHEMA,
        description: 'diagram-click: the diagram (no highlights). Others: an empty diagram.',
      },
      correctNodeId: str('diagram-click: id of the correct box; "" otherwise.'),
      rubric: str('free-text, or an "agent" widget check: what a correct answer must contain.'),
      sample: str('free-text: a model answer.'),
      html: str('interactive-html: the widget; it calls codesplainer.submit(value).'),
      title: str('interactive-html: a short title.'),
      instructions: str('interactive-html: one line of instructions.'),
      height: { type: ['integer', 'null'] },
      check: object({
        type: { type: 'string', enum: ['equals', 'range', 'set', 'agent'] },
        value: str('equals/set: the expected value as JSON text ("3", "[\\"a\\",\\"b\\"]").'),
        min: { type: ['number', 'null'] },
        max: { type: ['number', 'null'] },
      }),
      explanation: str('Why the answer is right (shown after the question closes), ≤ 800 chars.'),
    }),
    '1-4 questions.',
  ),
});

export const GRADE_OUTPUT_SCHEMA: Schema = object({
  verdict: { type: 'string', enum: ['correct', 'partial', 'incorrect'] },
  score: { type: 'number', description: '0 to 1.' },
  feedback: str(
    'What is right or missing, ≤ 1200 chars. Never state, quote or paraphrase the expected answer, the rubric or the sample.',
  ),
  misconception: str(
    'What the learner seems to think in ≤ 200 chars (never the expected answer, rubric or sample), or "".',
  ),
  blocks: list(BLOCK_SCHEMA, '0-2 diagram or snippet blocks.'),
});

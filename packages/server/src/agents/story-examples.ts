/**
 * One compact example answer per story answer type, shown in the prompt's # Answer shape section
 * (providers without structured output never see the JSON Schemas of story-schema.ts). Every
 * example has every key of its schema. Learner-facing strings are language-neutral <…>
 * placeholders, so the example never pulls the answer language; enums, booleans, numbers and ids
 * are real values. The example's "correct answers" are placeholders too, never real content.
 * A test keeps them in sync with the schemas and the normalisers.
 */
import type { StoryPurpose } from '@codesplainer/shared';

type Json = Record<string, unknown>;

/**
 * A whole learner-facing string that is still an example placeholder ("<chapter title>"). Every
 * placeholder has a space inside its brackets, so real content that is a bracketed word ("<init>",
 * "<T>", "<module>") or a tag ('<div class="x">') is not one.
 */
export const PLACEHOLDER_RE = /^<(?=[^<>]{1,100}>$)[^<>="']*\s[^<>="']*>$/;

const EMPTY_DIAGRAM = {
  title: '',
  summary: '',
  kind: 'architecture',
  direction: 'LR',
  nodes: [],
  edges: [],
  groups: [],
};
const EMPTY_REF = { folder: null, path: '', startLine: null, endLine: null, symbol: null };

const block = (fields: Json): Json => ({
  type: 'prose',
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
  ...fields,
});

const PROSE = block({ markdown: '<markdown lesson text>' });
const PLAYGROUND = block({
  type: 'playground',
  title: '<playground title>',
  html: '<self-contained html document>',
  instructions: '<one line: what to try>',
  height: 360,
});

const ASSUMES = [
  { key: 'known-concept', label: '<concept label>', level: 'used', treatment: 'skipped' },
];
const EXPLAINS = [{ key: 'explained-concept', label: '<concept label>' }];

const level = (id: string, label: string, value: string) => ({
  id,
  label,
  level: value,
  conceptKey: null,
  conceptLabel: null,
});

const CALIBRATION = {
  status: 'ask',
  questions: [
    {
      id: 'q1',
      concept: { key: 'some-concept', label: '<concept label>' },
      text: '<how well do you know this concept?>',
      kind: 'single',
      options: [
        level('o1', 'Never heard of it', 'none'),
        level('o2', 'Know the idea', 'idea'),
        level('o3', 'Used it', 'used'),
        level('o4', 'Know it well', 'expert'),
      ],
      parentQuestionId: null,
      why: '<why you ask>',
    },
    {
      id: 'q2',
      concept: { key: 'related-terms', label: '<topic of the terms>' },
      text: '<which of these have you met?>',
      kind: 'multi',
      options: [
        {
          id: 'o1',
          label: '<term A>',
          level: 'idea',
          conceptKey: 'term-a',
          conceptLabel: '<term A>',
        },
        {
          id: 'o2',
          label: '<term B>',
          level: 'idea',
          conceptKey: 'term-b',
          conceptLabel: '<term B>',
        },
        { id: 'o3', label: 'None of these', level: null, conceptKey: null, conceptLabel: null },
      ],
      parentQuestionId: null,
      why: '<why you ask>',
    },
  ],
  inferences: [],
};

const OUTLINE_CHAPTER = {
  title: '<chapter title, ≤ 8 words>',
  goal: '<what the learner understands afterwards>',
  why: '<why it matters>',
  assumes: ASSUMES,
  explains: EXPLAINS,
};

const OUTLINE = {
  title: '<story title>',
  summary: '<one or two sentences>',
  prerequisites: ASSUMES,
  chapters: [OUTLINE_CHAPTER, OUTLINE_CHAPTER, OUTLINE_CHAPTER],
  inferences: [],
};

const CHAPTER = {
  status: 'content',
  summary: '<one sentence>',
  keyPoints: ['<key point, ≤ 20 words>'],
  blocks: [PROSE, PLAYGROUND],
  assumes: ASSUMES,
  explains: EXPLAINS,
  suggestQuiz: true,
  questions: [],
  inferences: [],
};

const BLOCKS_ANSWER = { blocks: [PROSE], assumes: ASSUMES, explains: EXPLAINS };

const question = (fields: Json): Json => ({
  kind: 'choice',
  concept: { key: 'tested-concept', label: '<concept label>' },
  whyHard: '<why this is the tricky part>',
  prompt: '<the question>',
  illustration: block({}),
  options: [],
  items: [],
  left: [],
  right: [],
  diagram: EMPTY_DIAGRAM,
  correctNodeId: '',
  rubric: '',
  sample: '',
  html: '',
  title: '',
  instructions: '',
  height: null,
  check: { type: 'equals', value: '', min: null, max: null },
  explanation: '<why the answer is right>',
  ...fields,
});

const QUIZ = {
  questions: [
    question({
      options: [
        { id: 'a', label: '<option 1>', correct: false, whyWrong: '<why this option is wrong>' },
        { id: 'b', label: '<option 2>', correct: true, whyWrong: '' },
        { id: 'c', label: '<option 3>', correct: false, whyWrong: '<why this option is wrong>' },
      ],
    }),
    question({
      kind: 'free-text',
      rubric: '<what a correct answer must contain>',
      sample: '<a model answer>',
    }),
  ],
};

const GRADE = {
  verdict: 'partial',
  score: 0.5,
  feedback: '<what is right and what is missing>',
  misconception: '<what the learner seems to think>',
  blocks: [],
};

export const STORY_EXAMPLES: Record<StoryPurpose, Json> = {
  'story-calibration': CALIBRATION,
  'story-outline': OUTLINE,
  'story-chapter': CHAPTER,
  'story-followup': BLOCKS_ANSWER,
  'story-catchup': BLOCKS_ANSWER,
  'story-quiz': QUIZ,
  'story-grade': GRADE,
};

/** The first string of a value (searched deep) that is still a whole placeholder. */
export function findPlaceholder(value: unknown, depth = 0): string | undefined {
  if (typeof value === 'string') return PLACEHOLDER_RE.test(value.trim()) ? value : undefined;
  if (depth > 12 || typeof value !== 'object' || value === null) return undefined;
  for (const v of Array.isArray(value) ? value : Object.values(value)) {
    const hit = findPlaceholder(v, depth + 1);
    if (hit !== undefined) return hit;
  }
  return undefined;
}

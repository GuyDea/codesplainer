/** Builders for story test data. */
import {
  normalizeQuizAnswer,
  type Block,
  type Chapter,
  type FollowUp,
  type Quiz,
  type QuizAttempt,
  type Story,
  type StoryRun,
} from '../src';

export const AT = '2025-01-01T00:00:00.000Z';

let n = 0;
export const id = (prefix: string) => `${prefix}${++n}`;

export function run(patch: Partial<StoryRun> = {}): StoryRun {
  return {
    id: id('run'),
    purpose: 'story-chapter',
    status: 'done',
    attempt: 1,
    provider: 'mock',
    detail: 'balanced',
    warnings: [],
    createdAt: AT,
    activity: [],
    ...patch,
  };
}

export const prose = (markdown = 'Hello.', blockId = 'b1'): Block => ({
  type: 'prose',
  id: blockId,
  markdown,
});

export function chapter(patch: Partial<Chapter> = {}): Chapter {
  return {
    id: id('ch'),
    title: 'Chapter',
    goal: 'Learn a thing.',
    why: 'It matters.',
    kind: 'regular',
    run: run(),
    version: 1,
    content: { keyPoints: [], blocks: [prose()], suggestQuiz: false },
    explains: [],
    calibrated: false,
    followUps: [],
    catchUps: [],
    quizzes: [],
    ...patch,
  };
}

export function followUp(patch: Partial<FollowUp> = {}): FollowUp {
  return {
    id: id('fu'),
    question: 'Why?',
    run: run({ purpose: 'story-followup' }),
    answer: { blocks: [prose('Because.')] },
    chapterVersion: 1,
    ...patch,
  };
}

export function story(patch: Partial<Story> = {}): Story {
  return {
    id: id('s'),
    profileId: 'default',
    kind: 'code',
    workspaceId: 'ws1',
    title: 'A story',
    titleEdited: false,
    question: 'How does it work?',
    createdAt: AT,
    updatedAt: AT,
    revision: 0,
    provider: 'mock',
    detail: 'balanced',
    phase: 'reading',
    calibration: { rounds: [], skipped: false },
    outline: { run: run({ purpose: 'story-outline' }) },
    chapters: [],
    assumptions: [],
    currentChapterId: null,
    ...patch,
  };
}

// ---- quizzes -----------------------------------------------------------------------------------

/** Raw agent questions (QUIZ_OUTPUT_SCHEMA-like, lenient). */
export const raw = {
  choice: (patch: Record<string, unknown> = {}) => ({
    kind: 'choice',
    concept: { key: 'request-routing', label: 'Request routing' },
    whyHard: 'People mix up where requests are dispatched.',
    prompt: 'Which module dispatches incoming requests?',
    options: [
      { id: 'a', label: 'router', correct: true, whyWrong: '' },
      { id: 'b', label: 'database', correct: false, whyWrong: 'The database only stores rows.' },
      { id: 'c', label: 'logger', correct: false, whyWrong: 'The logger only writes messages.' },
    ],
    explanation: 'The router maps every path to its handler.',
    ...patch,
  }),
  multi: (patch: Record<string, unknown> = {}) => ({
    kind: 'multi',
    concept: { key: 'side-effects', label: 'Side effects' },
    whyHard: 'Reading and writing look alike in code.',
    prompt: 'Which of these write data?',
    options: [
      { id: 'a', label: 'save', correct: true },
      { id: 'b', label: 'store', correct: true },
      { id: 'c', label: 'load', correct: false },
      { id: 'd', label: 'render', correct: false },
    ],
    explanation: 'save and store persist data.',
    ...patch,
  }),
  order: (patch: Record<string, unknown> = {}) => ({
    kind: 'order',
    concept: { key: 'pipeline', label: 'The pipeline' },
    whyHard: 'Steps overlap in time.',
    prompt: 'Put the steps in order.',
    items: ['Parse', 'Validate', 'Store', 'Respond'].map((label, i) => ({ id: `s${i}`, label })),
    explanation: 'Input is parsed, validated, stored, then answered.',
    ...patch,
  }),
  match: (patch: Record<string, unknown> = {}) => ({
    kind: 'match',
    concept: { key: 'responsibilities', label: 'Responsibilities' },
    whyHard: 'Names are similar.',
    prompt: 'Match each module to its job.',
    left: ['api', 'db', 'ui', 'log'].map((label, i) => ({ id: `L${i}`, label })),
    right: ['serves requests', 'stores data', 'draws screens', 'writes logs'].map((label, i) => ({
      id: `R${i}`,
      label,
      matchesLeftId: `L${i}`,
    })),
    explanation: 'Each module does one job.',
    ...patch,
  }),
  diagram: (patch: Record<string, unknown> = {}) => ({
    kind: 'diagram-click',
    concept: { key: 'dependencies', label: 'Dependencies' },
    whyHard: 'Arrows point both ways in people’s heads.',
    prompt: 'Click the module most others depend on.',
    diagram: {
      title: 'Modules',
      summary: 'core is the answer',
      kind: 'dependency',
      nodes: [
        { id: 'app', label: 'app', kind: 'module', highlight: false },
        { id: 'core', label: 'core', kind: 'module', highlight: true },
        { id: 'ui', label: 'ui', kind: 'module' },
      ],
      edges: [
        { from: 'app', to: 'core', kind: 'import' },
        { from: 'ui', to: 'core', kind: 'import' },
      ],
    },
    correctNodeId: 'core',
    explanation: 'Two modules import core.',
    ...patch,
  }),
  free: (patch: Record<string, unknown> = {}) => ({
    kind: 'free-text',
    concept: { key: 'modules', label: 'Modules' },
    whyHard: 'Files and modules are easy to confuse.',
    prompt: 'How does one file use another?',
    rubric: 'mentions import or dependency',
    sample: 'It imports the other file and calls its exported function.',
    explanation: 'Files depend on each other through imports.',
    ...patch,
  }),
  widget: (patch: Record<string, unknown> = {}) => ({
    kind: 'interactive-html',
    concept: { key: 'module-count', label: 'Module count' },
    whyHard: 'Folders are not always modules.',
    prompt: 'Set the slider to the number of top-level modules.',
    title: 'Slider',
    html: '<input type="range" min="0" max="10" oninput="codesplainer.submit(Number(this.value))">',
    instructions: 'Drag the slider.',
    height: 120,
    check: { type: 'equals', value: '3', min: null, max: null },
    explanation: 'There are three top-level modules.',
    ...patch,
  }),
};

const QUIZ_CTX = {
  kind: 'code' as const,
  quiz: { fallbackConcept: { key: 'chapter', label: 'This chapter' }, count: 4 },
};

/** A stored quiz built through the real normaliser. */
export function quiz(
  questions: Record<string, unknown>[],
  patch: Partial<Quiz> = {},
  ctx = QUIZ_CTX,
): Quiz {
  const r = normalizeQuizAnswer({ questions }, ctx);
  if (!r.ok) throw new Error(r.error);
  return {
    id: id('quiz'),
    run: run({ purpose: 'story-quiz' }),
    chapterVersion: 1,
    origin: 'chapter',
    questions: r.value.questions,
    keys: r.value.keys,
    ...patch,
  };
}

/** A graded attempt. */
export function graded(
  answer: QuizAttempt['answer'],
  verdict: 'correct' | 'partial' | 'incorrect',
  patch: Partial<QuizAttempt> = {},
): QuizAttempt {
  return {
    id: id('att'),
    answer,
    at: AT,
    recorded: false,
    grading: {
      status: 'graded',
      result: {
        verdict,
        score: verdict === 'correct' ? 1 : verdict === 'partial' ? 0.5 : 0,
        feedback: [{ type: 'prose', id: 'f1', markdown: verdict }],
      },
    },
    ...patch,
  };
}

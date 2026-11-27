/**
 * Sample control questions for the dev playground (`?sample=story`): two quizzes that together
 * use all seven kinds, built through the real normaliser, and a local stand-in for the server's
 * grading (typed kinds with `gradeTyped`/`typedFeedback`, open answers by length). The playground
 * shows them through `quizView`, so it renders exactly what the app would.
 */
import {
  STORY_LIMITS,
  gradeTyped,
  gradedAttempts,
  isQuestionClosed,
  normalizeQuizAnswer,
  revealOf,
  typedFeedback,
  type Quiz,
  type QuizAnswer,
  type QuizAttempt,
} from '@codesplainer/shared';
import { architectureSpec } from './samples';

const AT = '2026-01-01T10:06:00.000Z';

const run = (id: string) => ({
  id,
  purpose: 'story-quiz' as const,
  status: 'done' as const,
  attempt: 1,
  provider: 'mock' as const,
  detail: 'balanced' as const,
  warnings: [],
  createdAt: AT,
  activity: [],
});

function build(id: string, questions: unknown[]): Quiz {
  const r = normalizeQuizAnswer({ questions }, { kind: 'code' });
  if (!r.ok) throw new Error(`Sample quiz ${id}: ${r.error}`);
  return {
    id,
    run: run(`r-${id}`),
    chapterVersion: 1,
    origin: 'chapter',
    questions: r.value.questions,
    keys: r.value.keys,
  };
}

const SLIDER = [
  '<style>body{padding:12px;font:14px var(--cs-font);color:var(--cs-fg);background:var(--cs-bg)}',
  'input{width:100%;accent-color:var(--cs-accent)}output{font:600 18px var(--cs-mono)}</style>',
  '<label for="s">Steps of a run</label><input id="s" type="range" min="0" max="8" value="0">',
  '<output id="v" aria-live="polite">0</output>',
  '<script>var s=document.getElementById("s"),v=document.getElementById("v");',
  's.addEventListener("input",function(){v.textContent=s.value;codesplainer.submit(Number(s.value));});</script>',
].join('');

export const sampleQuizzes: Quiz[] = [
  build('quiz-a', [
    {
      kind: 'choice',
      concept: { key: 'agent-runner', label: 'Agent runner' },
      whyHard: 'The UI looks like it does the work.',
      prompt: 'Which part reads your code?',
      options: [
        { label: 'The coding agent', correct: true },
        { label: 'The web UI', whyWrong: 'The web UI only draws what the server sends.' },
        { label: 'The browser cache', whyWrong: 'Caches store responses, they read no code.' },
      ],
      explanation: 'The server runs your coding agent over the workspace; it reads the code.',
    },
    {
      kind: 'multi',
      concept: { key: 'run-outputs', label: 'Run outputs' },
      whyHard: 'Some outputs are only kept when something went wrong.',
      prompt: 'What does a finished run leave behind?',
      options: [
        { label: 'A diagram', correct: true },
        { label: 'Warnings', correct: true },
        { label: 'A copy of your repository' },
        { label: 'A new git branch' },
      ],
      explanation: 'A run stores its diagram and warnings; it never copies or changes your code.',
    },
    {
      kind: 'order',
      concept: { key: 'run-steps', label: 'Run steps' },
      whyHard: 'Parsing and drawing happen in quick succession.',
      prompt: 'Put the steps of a run in order.',
      items: ['Build the prompt', 'Run the agent', 'Parse the output', 'Show the diagram'].map(
        (label, i) => ({ id: `s${i}`, label }),
      ),
      explanation: 'Prompt, agent, parsing, then the canvas.',
    },
    {
      kind: 'match',
      concept: { key: 'responsibilities', label: 'Responsibilities' },
      whyHard: 'Server and web UI both talk about diagrams.',
      prompt: 'Match each part to its job.',
      left: [
        { id: 'ui', label: 'Web UI' },
        { id: 'srv', label: 'Server' },
        { id: 'ag', label: 'Agent' },
      ],
      right: [
        { id: 'draw', label: 'draws the canvas', matchesLeftId: 'ui' },
        { id: 'run', label: 'queues and checks runs', matchesLeftId: 'srv' },
        { id: 'read', label: 'reads the code', matchesLeftId: 'ag' },
      ],
      explanation: 'The UI draws, the server orchestrates, the agent reads.',
    },
  ]),
  build('quiz-b', [
    {
      kind: 'diagram-click',
      concept: { key: 'entry-point', label: 'Entry point' },
      whyHard: 'Arrows point from caller to callee.',
      prompt: 'Click the box where a question enters the system.',
      diagram: architectureSpec,
      correctNodeId: architectureSpec.nodes[0]?.id,
      explanation: 'Questions start in the first box of the diagram.',
    },
    {
      kind: 'free-text',
      concept: { key: 'read-only', label: 'Read-only agents' },
      whyHard: 'Agents can usually edit files.',
      prompt: 'Why can the agent not change your code during a run?',
      rubric: 'mentions read-only tools or a sandbox',
      sample: 'It only gets read-only tools (or a read-only sandbox), so it cannot write files.',
      explanation: 'Codesplainer starts every agent with read-only tools.',
    },
    {
      kind: 'interactive-html',
      concept: { key: 'run-length', label: 'Run length' },
      whyHard: 'Retries are easy to count twice.',
      prompt: 'Set the slider to the number of steps of one run.',
      title: 'Count the steps',
      html: SLIDER,
      instructions: 'Drag the slider, then press Check answer.',
      height: 120,
      check: { type: 'equals', value: '4' },
      explanation: 'A run has four steps: prompt, agent, parsing, drawing.',
    },
  ]),
];

/** The local stand-in for POST …/answer: grade and record one attempt. */
export function answerSample(
  quizzes: Quiz[],
  quizId: string,
  questionId: string,
  answer: QuizAnswer,
): Quiz[] {
  return quizzes.map((quiz) => {
    if (quiz.id !== quizId) return quiz;
    return {
      ...quiz,
      questions: quiz.questions.map((q) => {
        const key = quiz.keys[q.id];
        if (q.id !== questionId || !key || isQuestionClosed(q)) return q;
        if (gradedAttempts(q) >= STORY_LIMITS.attemptsPerQuestion) return q;
        const typed = gradeTyped(q, key, answer);
        if ('error' in typed) return q;
        const grade =
          'agent' in typed
            ? answer.kind === 'free-text' && answer.text.length >= 40
              ? { verdict: 'correct' as const, score: 1 }
              : { verdict: 'partial' as const, score: 0.5 }
            : typed;
        const closing =
          grade.verdict === 'correct' || gradedAttempts(q) + 1 >= STORY_LIMITS.attemptsPerQuestion;
        const attempt: QuizAttempt = {
          id: `att-${q.id}-${q.attempts.length + 1}`,
          answer,
          at: AT,
          recorded: false,
          grading: {
            status: 'graded',
            result: {
              verdict: grade.verdict,
              score: grade.score,
              feedback:
                'agent' in typed
                  ? [
                      {
                        type: 'prose',
                        id: 'f1',
                        markdown:
                          grade.verdict === 'correct'
                            ? 'That covers it.'
                            : 'Partly there. Say what the agent is allowed to do.',
                      },
                    ]
                  : typedFeedback(q, key, answer, grade.verdict, closing, false),
            },
          },
        };
        const next = { ...q, attempts: [...q.attempts, attempt] };
        return closing && grade.verdict !== 'correct' ? { ...next, revealed: revealOf(key) } : next;
      }),
    };
  });
}

/** The local stand-in for POST …/reveal (also Move on). */
export function revealSample(quizzes: Quiz[], quizId: string, questionId: string): Quiz[] {
  return quizzes.map((quiz) =>
    quiz.id !== quizId
      ? quiz
      : {
          ...quiz,
          questions: quiz.questions.map((q) => {
            const key = quiz.keys[q.id];
            return q.id === questionId && key && !isQuestionClosed(q)
              ? { ...q, revealed: revealOf(key) }
              : q;
          }),
        },
  );
}

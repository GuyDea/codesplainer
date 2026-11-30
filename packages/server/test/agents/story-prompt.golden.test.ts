/**
 * Golden files of the story prompts, one per purpose. Fixtures are fully deterministic (explicit
 * ids and timestamps, nothing read from disk). The quiz and grade fixtures use synthetic keys.
 * Regenerate with `npx vitest run <this file> -u` and review the diff by hand.
 */
import { describe, expect, it } from 'vitest';
import {
  normalizeQuizAnswer,
  revealOf,
  stripStoryForView,
  type Quiz,
  type Story,
  type StoryRun,
} from '@codesplainer/shared';
import { STORY_SYSTEM_PROMPT, buildStoryPrompt } from '../../src/agents/story-prompt';
import { gradingContext, type StoryTarget, type StoryTask } from '../../src/stories/task';
import { AT, chapter, followUp, prose, story, task } from '../story-fixtures';

const QUESTION = 'How does a question become a diagram, from the ask bar to the stored entry?';

const doneRun = (id: string, purpose: StoryRun['purpose']): StoryRun => ({
  id,
  purpose,
  status: 'done',
  attempt: 1,
  provider: 'mock',
  detail: 'balanced',
  warnings: [],
  createdAt: AT,
  activity: [],
});

const quizDraft = normalizeQuizAnswer(
  {
    questions: [
      {
        kind: 'choice',
        concept: { key: 'request-origin', label: 'Request origin' },
        whyHard: 'Scopes look alike.',
        prompt: 'Which value does the server store for a follow-up about the open diagram?',
        options: [
          { label: 'Synthetic option A', correct: true },
          { label: 'Synthetic option B', correct: false, whyWrong: 'Synthetic reason.' },
        ],
        explanation: 'Synthetic explanation.',
      },
      {
        kind: 'free-text',
        concept: { key: 'job-queue', label: 'Job queues' },
        whyHard: 'Reply and work happen at different times.',
        prompt: 'Why does the POST return before the diagram exists?',
        rubric: 'Synthetic rubric.',
        sample: 'Synthetic sample.',
        explanation: 'Synthetic explanation.',
      },
    ],
  },
  { kind: 'code' },
);
if (!quizDraft.ok) throw new Error(quizDraft.error);

const quiz: Quiz = {
  id: 'qz1',
  run: doneRun('run-qz1', 'story-quiz'),
  chapterVersion: 1,
  origin: 'chapter',
  questions: quizDraft.value.questions.map((q, i) =>
    i === 1
      ? {
          ...q,
          attempts: [
            {
              id: 'att1',
              answer: { kind: 'free-text' as const, text: 'The queue runs it later.' },
              at: AT,
              recorded: false,
              grading: {
                status: 'grading' as const,
                run: { ...doneRun('run-g1', 'story-grade'), status: 'running' as const },
              },
            },
          ],
        }
      : q,
  ),
  keys: quizDraft.value.keys,
};

const c1 = chapter({
  id: 'c1',
  title: 'The ask bar sends a request',
  goal: 'You can follow a question from the ask bar to the POST request.',
  why: 'Every diagram starts here.',
  run: doneRun('run-c1', 'story-chapter'),
  content: {
    summary: 'The ask bar collects text; submitAsk builds and sends the request.',
    keyPoints: ['The origin decides where the diagram sits.'],
    blocks: [prose('## Pressing Enter\n\nThe ask bar calls `onSubmit`.', 'b1')],
    suggestQuiz: true,
  },
  explains: [{ key: 'request-origin', label: 'Request origin' }],
  followUps: [
    followUp({
      id: 'f1',
      question: 'Why is the reply so fast?',
      run: doneRun('run-f1', 'story-followup'),
      answer: { blocks: [prose('The work is queued.', 'b1')] },
    }),
    followUp({
      id: 'f2',
      question: 'Can you show me a playground of the entry statuses?',
      run: { ...doneRun('run-f2', 'story-followup'), status: 'running' },
      answer: undefined,
    }),
  ],
  catchUps: [
    {
      id: 'k1',
      concept: { key: 'react-state', label: 'React state stores' },
      trigger: 'assumption',
      run: { ...doneRun('run-k1', 'story-catchup'), status: 'running' },
    },
  ],
  quizzes: [quiz],
});

const c2 = chapter({
  id: 'c2',
  title: 'The server queues the job',
  goal: 'You can say why the request returns before the diagram exists.',
  why: 'Generation takes long.',
  run: { ...doneRun('run-c2', 'story-chapter'), status: 'running' },
  content: undefined,
  version: 0,
  explains: [{ key: 'job-queue', label: 'Job queues' }],
});

const base: Story = story({
  id: 's1',
  question: QUESTION,
  title: 'From question to diagram',
  outline: {
    run: doneRun('run-o1', 'story-outline'),
    title: 'From question to diagram',
    summary: 'A question travels from the ask bar to a stored entry.',
  },
  chapters: [c1, c2],
  currentChapterId: 'c2',
  assumptions: [],
});

const knowledge: StoryTask['knowledge'] = [
  { key: 'http-api', label: 'HTTP/REST APIs', level: 'expert', status: 'confirmed' },
  { key: 'job-queue', label: 'Job queues', level: 'none', status: 'confirmed' },
];

function golden(s: Story, target: StoryTarget, patch: Partial<StoryTask> = {}): string {
  const p = buildStoryPrompt(task(stripStoryForView(s), target, { knowledge, ...patch }));
  return `${p.user}\n\n===== follow-up form =====\n\n${p.followUp ?? ''}\n`;
}

describe('story prompt golden files', () => {
  it('system prompt', async () => {
    await expect(`${STORY_SYSTEM_PROMPT}\n`).toMatchFileSnapshot('./__golden__/story-system.txt');
  });

  it('calibration', async () => {
    const s = story({
      ...base,
      phase: 'calibrating',
      chapters: [],
      currentChapterId: null,
      outline: { run: null },
      calibration: {
        rounds: [
          {
            id: 'r1',
            scope: 'story',
            run: { ...doneRun('run-r1', 'story-calibration'), status: 'running' },
            questions: [],
          },
        ],
        skipped: false,
      },
    });
    await expect(golden(s, { purpose: 'story-calibration', roundId: 'r1' })).toMatchFileSnapshot(
      './__golden__/story-calibration.txt',
    );
  });

  it('outline', async () => {
    const s = story({ ...base, phase: 'outlining', chapters: [], currentChapterId: null });
    await expect(golden(s, { purpose: 'story-outline' })).toMatchFileSnapshot(
      './__golden__/story-outline.txt',
    );
  });

  it('chapter', async () => {
    await expect(
      golden(base, { purpose: 'story-chapter', chapterId: 'c2', allowQuestions: true }),
    ).toMatchFileSnapshot('./__golden__/story-chapter.txt');
  });

  it('follow-up', async () => {
    await expect(
      golden(base, { purpose: 'story-followup', chapterId: 'c1', followUpId: 'f2' }),
    ).toMatchFileSnapshot('./__golden__/story-followup.txt');
  });

  it('catch-up', async () => {
    await expect(
      golden(base, { purpose: 'story-catchup', chapterId: 'c1', catchUpId: 'k1' }),
    ).toMatchFileSnapshot('./__golden__/story-catchup.txt');
  });

  it('quiz', async () => {
    await expect(
      golden(base, { purpose: 'story-quiz', chapterId: 'c1', quizId: 'qz2', count: 3 }),
    ).toMatchFileSnapshot('./__golden__/story-quiz.txt');
  });

  it('quiz: try another question', async () => {
    const source = quiz.questions[0]!;
    const revealed: Quiz = {
      ...quiz,
      questions: [
        { ...source, revealed: revealOf(quiz.keys[source.id]!) },
        ...quiz.questions.slice(1),
      ],
    };
    const focus = { key: 'request-origin', label: 'Request origin' };
    const s = story({
      ...base,
      chapters: [
        {
          ...c1,
          quizzes: [
            revealed,
            {
              id: 'qz2',
              run: { ...doneRun('run-qz2', 'story-quiz'), status: 'running' },
              chapterVersion: 1,
              origin: 'another',
              questions: [],
              keys: {},
              focus,
            },
          ],
        },
        c2,
      ],
    });
    await expect(
      golden(s, { purpose: 'story-quiz', chapterId: 'c1', quizId: 'qz2', count: 1, focus }),
    ).toMatchFileSnapshot('./__golden__/story-quiz-another.txt');
  });

  it('grade', async () => {
    const target = {
      purpose: 'story-grade' as const,
      chapterId: 'c1',
      quizId: 'qz1',
      questionId: 'q2',
      attemptId: 'att1',
    };
    const grading = gradingContext(base, target);
    await expect(golden(base, target, { grading })).toMatchFileSnapshot(
      './__golden__/story-grade.txt',
    );
  });
});

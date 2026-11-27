/** Builders for story unit tests on the server. */
import {
  defaultSettings,
  type Block,
  type Chapter,
  type FollowUp,
  type Story,
  type StoryRun,
  type StoryView,
} from '@codesplainer/shared';
import type { StoryTarget, StoryTask } from '../src/stories/task';

export const AT = '2025-01-01T00:00:00.000Z';
let n = 0;
const nid = (p: string) => `${p}${++n}`;

export function run(patch: Partial<StoryRun> = {}): StoryRun {
  return {
    id: nid('run'),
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

export const prose = (markdown: string, id = 'b1'): Block => ({ type: 'prose', id, markdown });

export function chapter(patch: Partial<Chapter> = {}): Chapter {
  return {
    id: nid('ch'),
    title: 'Chapter',
    goal: 'Learn a thing',
    why: 'It matters',
    kind: 'regular',
    run: run(),
    version: 1,
    content: { keyPoints: ['Point'], blocks: [prose('Hello.')], suggestQuiz: false },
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
    id: nid('fu'),
    question: 'Why?',
    run: run({ purpose: 'story-followup' }),
    answer: { blocks: [prose('Because.')] },
    chapterVersion: 1,
    ...patch,
  };
}

export function story(patch: Partial<Story> = {}): Story {
  return {
    id: nid('s'),
    profileId: 'default',
    kind: 'code',
    workspaceId: 'ws1',
    title: 'A story',
    titleEdited: false,
    question: 'How does saving work?',
    createdAt: AT,
    updatedAt: AT,
    revision: 0,
    provider: 'mock',
    detail: 'balanced',
    phase: 'reading',
    calibration: { rounds: [], skipped: false },
    outline: {
      run: run({ purpose: 'story-outline' }),
      title: 'Saving',
      summary: 'How saving works.',
    },
    chapters: [],
    assumptions: [],
    currentChapterId: null,
    ...patch,
  };
}

export function task(s: StoryView, target: StoryTarget, patch: Partial<StoryTask> = {}): StoryTask {
  return {
    story: s,
    kind: s.kind,
    workspace:
      s.kind === 'code'
        ? {
            id: 'ws1',
            name: 'Demo',
            folders: [{ alias: 'demo', path: '/repo/demo' }],
            createdAt: AT,
            updatedAt: AT,
          }
        : null,
    target,
    detail: 'balanced',
    settings: defaultSettings(),
    tree: 'demo/\n  src/\n    app.ts',
    knowledge: [],
    calibrationQa: [],
    otherAnswers: [],
    ...patch,
  };
}

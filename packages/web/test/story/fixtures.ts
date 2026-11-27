/** Story test data for the web tests. */
import {
  changeSetOf,
  type Block,
  type Chapter,
  type FollowUp,
  type StoryChangeSet,
  type StoryRun,
  type StoryView,
} from '@codesplainer/shared';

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
    content: { keyPoints: ['A point'], blocks: [prose('Hello.')], suggestQuiz: false },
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

export function storyView(patch: Partial<StoryView> = {}): StoryView {
  return {
    id: nid('s'),
    profileId: 'default',
    kind: 'code',
    workspaceId: 'w1',
    title: 'A story',
    titleEdited: false,
    question: 'How?',
    createdAt: AT,
    updatedAt: AT,
    revision: 1,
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

/** A change set that moves `story` to `next` (head only unless units are listed). */
export function setFor(
  next: StoryView,
  units: Parameters<typeof changeSetOf>[1] = [],
): StoryChangeSet {
  return changeSetOf(next, units);
}

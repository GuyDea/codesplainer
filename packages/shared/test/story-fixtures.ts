/** Builders for story test data. */
import type { Block, Chapter, FollowUp, Story, StoryRun } from '../src';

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

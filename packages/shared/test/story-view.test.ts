import { describe, expect, it } from 'vitest';
import {
  NOT_FINISHED_WHEN_EXPORTED,
  allRunIds,
  findRun,
  mapRuns,
  storyExportSchema,
  stripStoryForExport,
  stripStoryForView,
  summarizeStory,
  type RunLocation,
  type Story,
} from '../src';
import { AT, chapter, followUp, graded, prose, quiz, raw, run, story } from './story-fixtures';

const session = { provider: 'mock' as const, id: 'sess' };
const activity = [{ ts: AT, kind: 'status' as const, text: 'x' }];

function quizWithGrading() {
  const z = quiz([raw.choice(), raw.free()], {
    id: 'qz1',
    run: run({ id: 'quizrun', purpose: 'story-quiz', session, activity }),
  });
  const free = z.questions[1]!;
  const gradeRun = run({ id: 'grade', purpose: 'story-grade', session, activity });
  z.questions[1] = {
    ...free,
    attempts: [
      graded({ kind: 'free-text', text: 'It imports it.' }, 'correct', {
        id: 'att1',
        grading: {
          status: 'graded',
          result: {
            verdict: 'correct',
            score: 1,
            feedback: [{ type: 'prose', id: 'f1', markdown: 'Yes.' }],
          },
          run: gradeRun,
        },
      }),
    ],
  } as typeof free;
  return z;
}

function fullStory(): Story {
  const recordRun = run({ id: 'record', session, activity });
  return story({
    outline: { run: run({ id: 'outline', purpose: 'story-outline', session, activity }) },
    calibration: {
      rounds: [
        {
          id: 'r1',
          run: run({ id: 'round', purpose: 'story-calibration', session, activity }),
          scope: 'story',
          questions: [],
        },
      ],
      skipped: false,
    },
    chapters: [
      chapter({
        id: 'c1',
        run: run({ id: 'chapter', session, activity, status: 'running' }),
        needsInput: { id: 'n1', run: recordRun, scope: 'chapter', questions: [] },
        followUps: [followUp({ id: 'f1', run: run({ id: 'fu', session, activity }) })],
        catchUps: [
          {
            id: 'cu1',
            concept: { key: 'git', label: 'Git' },
            trigger: 'assumption',
            run: run({ id: 'cu', purpose: 'story-catchup', session, activity, status: 'queued' }),
            blocks: undefined,
          },
          {
            id: 'cu2',
            concept: { key: 'router', label: 'router' },
            trigger: 'quiz',
            quizQuestionId: 'q1',
            run: run({ id: 'cu2', purpose: 'story-catchup', session, activity }),
            blocks: [prose('Routers route.')],
          },
        ],
        quizzes: [quizWithGrading()],
      }),
    ],
  });
}

describe('mapRuns / findRun', () => {
  it('visits every run kind incl. records', () => {
    const seen: RunLocation['kind'][] = [];
    mapRuns(fullStory(), (_r, where) => void seen.push(where.kind));
    expect([...new Set(seen)].sort()).toEqual([
      'catchUp',
      'chapter',
      'followUp',
      'grade',
      'outline',
      'quiz',
      'record',
      'round',
    ]);
    expect(allRunIds(fullStory()).sort()).toEqual(
      ['chapter', 'cu', 'cu2', 'fu', 'grade', 'outline', 'quizrun', 'record', 'round'].sort(),
    );
    expect(findRun(fullStory(), 'grade')?.where).toEqual({
      kind: 'grade',
      chapterId: 'c1',
      quizId: 'qz1',
      questionId: 'q2',
      attemptId: 'att1',
    });
  });

  it('findRun never returns a needsInput record', () => {
    const s = fullStory();
    expect(findRun(s, 'record')).toBeUndefined();
    expect(findRun(s, 'chapter')?.where).toEqual({ kind: 'chapter', chapterId: 'c1' });
    expect(findRun(s, 'fu')?.where).toEqual({ kind: 'followUp', chapterId: 'c1', id: 'f1' });
  });
});

describe('stripStoryForView', () => {
  it('removes sessions and activity from every nested run without touching the input', () => {
    const s = fullStory();
    const view = stripStoryForView(s);
    mapRuns(view, (r) => {
      expect(r.session).toBeUndefined();
      expect(r.activity).toEqual([]);
    });
    expect(s.outline.run?.session).toEqual(session);
  });

  it('keeps the live log of pending runs when given', () => {
    const live = [{ ts: AT, kind: 'tool' as const, text: 'Reading' }];
    const view = stripStoryForView(fullStory(), {
      liveActivity: (id) => (id === 'chapter' ? live : undefined),
    });
    expect(view.chapters[0]?.run.activity).toEqual(live);
    expect(view.outline.run?.activity).toEqual([]);
  });
});

describe('stripStoryForExport', () => {
  it('cancels pending runs, drops profileId and sessions, empties quizzes', () => {
    const exp = stripStoryForExport(fullStory());
    expect('profileId' in exp).toBe(false);
    expect(exp.chapters[0]?.run.status).toBe('cancelled');
    expect(exp.chapters[0]?.run.error).toBe(NOT_FINISHED_WHEN_EXPORTED);
    expect(exp.chapters[0]?.catchUps[0]?.run.status).toBe('cancelled');
    expect(exp.chapters[0]?.quizzes).toEqual([]);
    expect(exp.chapters[0]?.catchUps[1]?.quizQuestionId).toBeUndefined();
    expect(exp.chapters[0]?.catchUps[1]?.blocks).toHaveLength(1);
    mapRuns(exp, (r) => {
      expect(r.session).toBeUndefined();
      expect(r.activity).toEqual([]);
    });
    expect(storyExportSchema.safeParse(exp).success).toBe(true);
  });
  it('drops the latest learner text of the language evidence, and the import stays valid', () => {
    const s = fullStory();
    s.language = { detected: 'German', latest: 'Meine Antwort auf die Quizfrage.' };
    const exp = stripStoryForExport(s);
    expect(exp.language).toEqual({ detected: 'German' });
    expect(storyExportSchema.safeParse(JSON.parse(JSON.stringify(exp))).success).toBe(true);
    expect(s.language.latest).toBeDefined();
  });
});

describe('summarizeStory', () => {
  it('counts and derives status', () => {
    const s = fullStory();
    const sum = summarizeStory(s);
    expect(sum.chapterCount).toBe(1);
    expect(sum.runningCount).toBe(2);
    expect(sum.status).toBe('in-progress');
    const done = story({
      chapters: [chapter({ understoodAt: AT }), chapter({ understoodAt: AT })],
    });
    expect(summarizeStory(done).status).toBe('complete');
    expect(summarizeStory(done).understoodCount).toBe(2);
    const failed = story({
      phase: 'outlining',
      outline: { run: run({ purpose: 'story-outline', status: 'error' }) },
    });
    expect(summarizeStory(failed).status).toBe('error');
    expect(summarizeStory(story({ phase: 'outlining' })).status).toBe('outlining');
    expect(summarizeStory(story({ chapters: [chapter({ content: undefined })] })).status).toBe(
      'in-progress',
    );
    void prose;
  });
});

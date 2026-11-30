// Imported at the top on purpose: a zod 4 `.omit` on a refined object throws at module load.
import { describe, expect, it } from 'vitest';
import {
  STORY_LIMITS,
  chapterContentSchema,
  followUpSchema,
  storyExportSchema,
  storyHeadOf,
  storyHeadSchema,
  storySchema,
  stripStoryForExport,
  stripStoryForView,
} from '../src';
import { chapter, followUp, graded, prose, quiz, raw, story } from './story-fixtures';

describe('story schemas load and parse', () => {
  it('parses a minimal story, its export and its head', () => {
    const s = story({ chapters: [chapter()] });
    expect(storySchema.safeParse(s).success).toBe(true);
    expect(storyExportSchema.safeParse(stripStoryForExport(s)).success).toBe(true);
    expect(storyHeadSchema.safeParse(storyHeadOf(stripStoryForView(s))).success).toBe(true);
  });

  it('assumptions with or without a source, and the language evidence, parse unchanged', () => {
    const a = {
      id: 'a1',
      key: 'tcp',
      label: 'TCP',
      level: 'used' as const,
      treatment: 'skipped' as const,
      scope: 'story',
      class: 'backed' as const,
      snapshot: null,
    };
    const s = story({
      assumptions: [a, { ...a, id: 'a2', source: 'chapter' }],
      language: { explicit: 'Czech' },
    });
    const parsed = storySchema.parse(JSON.parse(JSON.stringify(s)));
    expect(parsed.assumptions[0]).toEqual(a);
    expect(parsed.assumptions[1]?.source).toBe('chapter');
    expect(parsed.language).toEqual({ explicit: 'Czech' });
    expect(storySchema.parse(story()).language).toBeUndefined();
  });
  it('applies defaults to a sparse story', () => {
    const parsed = storySchema.parse({
      id: 's1',
      profileId: 'default',
      workspaceId: 'ws1',
      title: 'T',
      question: 'Q',
      createdAt: 'x',
      updatedAt: 'x',
      provider: 'mock',
      detail: 'balanced',
      phase: 'outlining',
      outline: { run: null },
    });
    expect(parsed.kind).toBe('code');
    expect(parsed.calibration).toEqual({ rounds: [], skipped: false });
    expect(parsed.chapters).toEqual([]);
    expect(parsed.currentChapterId).toBeNull();
  });

  it('rejects general + workspace id and code without one, in all three schemas', () => {
    const general = story({ kind: 'general', workspaceId: 'ws1' });
    expect(storySchema.safeParse(general).success).toBe(false);
    expect(storyExportSchema.safeParse(stripStoryForExport(general)).success).toBe(false);
    expect(storyHeadSchema.safeParse(storyHeadOf(general)).success).toBe(false);
    const code = story({ kind: 'code', workspaceId: null });
    expect(storySchema.safeParse(code).success).toBe(false);
    expect(storySchema.safeParse(story({ kind: 'general', workspaceId: null })).success).toBe(true);
  });
});

describe('limits', () => {
  it('question 1..4000 and title 1..200', () => {
    expect(storySchema.safeParse(story({ question: 'q'.repeat(4000) })).success).toBe(true);
    expect(storySchema.safeParse(story({ question: 'q'.repeat(4001) })).success).toBe(false);
    expect(storySchema.safeParse(story({ question: '' })).success).toBe(false);
    expect(storySchema.safeParse(story({ title: 't'.repeat(200) })).success).toBe(true);
    expect(storySchema.safeParse(story({ title: 't'.repeat(201) })).success).toBe(false);
  });

  it('at most 12 chapters', () => {
    const many = (n: number) => Array.from({ length: n }, () => chapter());
    expect(storySchema.safeParse(story({ chapters: many(12) })).success).toBe(true);
    expect(storySchema.safeParse(story({ chapters: many(13) })).success).toBe(false);
  });

  it('at most 3 key points and 10 blocks per chapter', () => {
    const blocks = Array.from({ length: 10 }, (_, i) => prose('x', `b${i}`));
    const content = { keyPoints: ['a', 'b', 'c'], blocks, suggestQuiz: false };
    expect(chapterContentSchema.safeParse(content).success).toBe(true);
    expect(
      chapterContentSchema.safeParse({ ...content, keyPoints: ['a', 'b', 'c', 'd'] }).success,
    ).toBe(false);
    expect(
      chapterContentSchema.safeParse({ ...content, blocks: [...blocks, prose('x', 'b99')] })
        .success,
    ).toBe(false);
  });

  it('at most 50 follow-ups per chapter, follow-up answers 1..6 blocks', () => {
    const fus = (n: number) => Array.from({ length: n }, () => followUp());
    expect(
      storySchema.safeParse(story({ chapters: [chapter({ followUps: fus(50) })] })).success,
    ).toBe(true);
    expect(
      storySchema.safeParse(story({ chapters: [chapter({ followUps: fus(51) })] })).success,
    ).toBe(false);
    const seven = Array.from({ length: 7 }, (_, i) => prose('x', `b${i}`));
    expect(followUpSchema.safeParse(followUp({ answer: { blocks: seven } })).success).toBe(false);
    expect(followUpSchema.safeParse(followUp({ answer: { blocks: [] } })).success).toBe(false);
  });

  it('quizzes: shape and caps; M1-shaped files with quizzes: [] still parse', () => {
    expect(STORY_LIMITS.quizzesPerChapter).toBe(5);
    const bad = story({ chapters: [{ ...chapter(), quizzes: [{} as never] }] });
    expect(storySchema.safeParse(bad).success).toBe(false);
    const legacy = JSON.parse(JSON.stringify(story({ chapters: [chapter()] })));
    expect(storySchema.safeParse(legacy).success).toBe(true);
    const five = Array.from({ length: 5 }, () => quiz([raw.choice()]));
    expect(storySchema.safeParse(story({ chapters: [chapter({ quizzes: five })] })).success).toBe(
      true,
    );
    const six = [...five, quiz([raw.choice()])];
    expect(storySchema.safeParse(story({ chapters: [chapter({ quizzes: six })] })).success).toBe(
      false,
    );
    const z = quiz([raw.choice()]);
    const q = z.questions[0]!;
    const attempts = Array.from({ length: 4 }, () =>
      graded({ kind: 'choice', optionId: 'x' }, 'incorrect'),
    );
    const tooMany = { ...z, questions: [{ ...q, attempts }] };
    expect(
      storySchema.safeParse(story({ chapters: [chapter({ quizzes: [tooMany] })] })).success,
    ).toBe(false);
    // A stored attempt without `recorded` (older shape) gets the default.
    const { recorded: _r, ...old } = graded({ kind: 'choice', optionId: 'x' }, 'incorrect');
    const parsed = storySchema.parse(
      story({
        chapters: [
          chapter({ quizzes: [{ ...z, questions: [{ ...q, attempts: [old as never] }] }] }),
        ],
      }),
    );
    expect(parsed.chapters[0]?.quizzes[0]?.questions[0]?.attempts[0]?.recorded).toBe(false);
  });
});

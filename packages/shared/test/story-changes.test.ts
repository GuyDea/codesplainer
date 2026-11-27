import { describe, expect, it } from 'vitest';
import {
  applyStoryChanges,
  changeSetOf,
  checkUnitInvariants,
  storyToChanges,
  stripStoryForView,
} from '../src';
import { chapter, followUp, prose, quiz, raw, run, story } from './story-fixtures';

function view() {
  return stripStoryForView(
    story({
      revision: 3,
      chapters: [
        chapter({
          id: 'c1',
          followUps: [followUp({ id: 'f1' }), followUp({ id: 'f2' })],
          quizzes: [quiz([raw.choice()], { id: 'z1' }), quiz([raw.order()], { id: 'z2' })],
        }),
        chapter({ id: 'c2', content: undefined, run: run({ status: 'idle', attempt: 0 }) }),
      ],
      currentChapterId: 'c1',
    }),
  );
}

describe('change sets', () => {
  it('round-trips a full view', () => {
    const v = view();
    expect(applyStoryChanges(null, storyToChanges(v))).toEqual(v);
  });

  it('head-only updates keep heavy units', () => {
    const v = view();
    const next = structuredClone(v);
    next.title = 'Renamed';
    next.revision = 4;
    const applied = applyStoryChanges(v, changeSetOf(next, []));
    expect(applied.title).toBe('Renamed');
    expect(applied.chapters[0]?.content).toEqual(v.chapters[0]?.content);
    expect(applied.chapters[0]?.followUps).toEqual(v.chapters[0]?.followUps);
  });

  it('quiz units: dropped when unlisted, replaced when sent, kept otherwise', () => {
    const v = view();
    const next = structuredClone(v);
    const c1 = next.chapters[0]!;
    c1.quizzes = c1.quizzes.filter((q) => q.id !== 'z1');
    c1.quizzes[0]!.chapterVersion = 7;
    const applied = applyStoryChanges(
      v,
      changeSetOf(next, [{ kind: 'quiz', chapterId: 'c1', id: 'z2' }]),
    );
    expect(applied.chapters[0]?.quizzes.map((q) => [q.id, q.chapterVersion])).toEqual([['z2', 7]]);
    const kept = applyStoryChanges(v, changeSetOf(structuredClone(v), []));
    expect(kept.chapters[0]?.quizzes).toEqual(v.chapters[0]?.quizzes);
  });
  it('drops units no longer listed and applies the changed ones', () => {
    const v = view();
    const next = structuredClone(v);
    const c1 = next.chapters[0]!;
    c1.followUps = c1.followUps.filter((f) => f.id !== 'f1');
    c1.followUps[0]!.question = 'Changed?';
    const set = changeSetOf(next, [{ kind: 'followUp', chapterId: 'c1', id: 'f2' }]);
    expect(set.changes.map((c) => c.kind)).toEqual(['head', 'followUp']);
    const applied = applyStoryChanges(v, set);
    expect(applied.chapters[0]?.followUps.map((f) => f.question)).toEqual(['Changed?']);
  });

  it('content changes replace or clear content', () => {
    const v = view();
    const next = structuredClone(v);
    next.chapters[1]!.content = { keyPoints: [], blocks: [prose('New')], suggestQuiz: false };
    next.chapters[1]!.version = 1;
    const applied = applyStoryChanges(
      v,
      changeSetOf(next, [{ kind: 'content', chapterId: next.chapters[1]!.id }]),
    );
    expect(applied.chapters[1]?.content?.blocks[0]).toEqual(prose('New'));
    const cleared = structuredClone(next);
    delete cleared.chapters[1]!.content;
    const back = applyStoryChanges(
      applied,
      changeSetOf(cleared, [{ kind: 'content', chapterId: 'c2' }]),
    );
    expect(back.chapters[1]?.content).toBeUndefined();
  });

  it('dedupes touched units', () => {
    const set = changeSetOf(view(), [
      { kind: 'content', chapterId: 'c1' },
      { kind: 'content', chapterId: 'c1' },
    ]);
    expect(set.changes).toHaveLength(2);
    expect(set.revision).toBe(3);
  });
});

describe('checkUnitInvariants', () => {
  it('throws for an answered follow-up whose run is not done', () => {
    const bad = story({
      chapters: [chapter({ followUps: [followUp({ run: run({ status: 'error' }) })] })],
    });
    expect(() => checkUnitInvariants(bad)).toThrow(/has an answer/);
    expect(() => checkUnitInvariants(story({ chapters: [chapter()] }))).not.toThrow();
  });
  it('throws for a quiz with questions whose run is not done, or without keys', () => {
    const z = quiz([raw.choice()]);
    expect(() =>
      checkUnitInvariants(story({ chapters: [chapter({ quizzes: [z] })] })),
    ).not.toThrow();
    const pending = { ...z, run: run({ purpose: 'story-quiz', status: 'running' }) };
    expect(() =>
      checkUnitInvariants(story({ chapters: [chapter({ quizzes: [pending] })] })),
    ).toThrow(/has questions/);
    expect(() =>
      checkUnitInvariants(story({ chapters: [chapter({ quizzes: [{ ...z, keys: {} }] })] })),
    ).toThrow(/no key/);
  });
});

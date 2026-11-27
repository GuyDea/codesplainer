import { describe, expect, it } from 'vitest';
import { canUseChapter, chapterDisplayState, chapterStateLabel } from '../src';
import { AT, chapter, run } from './story-fixtures';

const noContent = { content: undefined };
const pendingInput = {
  needsInput: { id: 'n', run: run(), scope: 'chapter' as const, questions: [] },
};

describe('chapterDisplayState', () => {
  it.each([
    [
      'needs-input over generating',
      { ...pendingInput, run: run({ status: 'running' }) },
      'needs-input',
      false,
    ],
    ['generating with content', { run: run({ status: 'running' }) }, 'generating', false],
    [
      'generating without content',
      { ...noContent, run: run({ status: 'queued' }) },
      'generating',
      false,
    ],
    ['ready', {}, 'ready', false],
    ['understood', { understoodAt: AT }, 'understood', false],
    ['verified over understood', { understoodAt: AT, verifiedAt: AT }, 'verified', false],
    ['ready + failed rewrite', { run: run({ status: 'error' }) }, 'ready', true],
    [
      'understood + cancelled rewrite',
      { understoodAt: AT, run: run({ status: 'cancelled' }) },
      'understood',
      true,
    ],
    ['failed without content', { ...noContent, run: run({ status: 'error' }) }, 'failed', false],
    [
      'not started',
      { ...noContent, run: run({ status: 'idle', attempt: 0 }) },
      'not-started',
      false,
    ],
  ])('%s', (_name, patch, state, rewriteFailed) => {
    expect(chapterDisplayState(chapter(patch))).toEqual({ state, rewriteFailed });
  });

  it('answered or skipped questions no longer need input', () => {
    const answered = chapter({ needsInput: { ...pendingInput.needsInput, answers: [] } });
    expect(chapterDisplayState(answered).state).toBe('ready');
    const skipped = chapter({ needsInput: { ...pendingInput.needsInput, skipped: true } });
    expect(chapterDisplayState(skipped).state).toBe('ready');
  });

  it('labels rewrites', () => {
    expect(chapterStateLabel(chapter({ run: run({ status: 'running' }) }))).toBe('Rewriting');
    expect(chapterStateLabel(chapter({ run: run({ status: 'error' }) }))).toBe(
      'Ready · rewrite failed',
    );
    expect(chapterStateLabel(chapter({ ...noContent, run: run({ status: 'idle' }) }))).toBe(
      'Not started',
    );
  });
  it('labels verified chapters (FR-92)', () => {
    expect(chapterStateLabel(chapter({ verifiedAt: AT }))).toBe('Verified');
    expect(chapterStateLabel(chapter({ understoodAt: AT, verifiedAt: AT }))).toBe(
      'Understood · verified',
    );
    expect(
      chapterStateLabel(
        chapter({ understoodAt: AT, verifiedAt: AT, run: run({ status: 'error' }) }),
      ),
    ).toBe('Understood · verified · rewrite failed');
  });
});

describe('canUseChapter', () => {
  it('needs content and no pending run', () => {
    expect(canUseChapter(chapter())).toBe(true);
    expect(canUseChapter(chapter({ run: run({ status: 'error' }) }))).toBe(true);
    expect(canUseChapter(chapter({ run: run({ status: 'running' }) }))).toBe(false);
    expect(canUseChapter(chapter({ ...noContent }))).toBe(false);
  });
});

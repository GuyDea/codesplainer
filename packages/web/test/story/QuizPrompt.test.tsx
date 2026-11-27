/** End-of-chapter "Check your understanding?" (FR-83). */
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api } from '../../src/lib/api';
import { setState } from '../../src/store';
import { initialDataState } from '../../src/store/reducers';
import { ChapterReader } from '../../src/screens/story/ChapterReader';
import { isQuizPromptDismissed } from '../../src/screens/story/QuizPrompt';
import { chapter, prose, storyView } from './fixtures';

beforeEach(() => {
  localStorage.clear();
  setState({ ...initialDataState(), toasts: [], profileId: 'p1' });
  vi.spyOn(api, 'getStoryRunActivity').mockResolvedValue({ activity: [] });
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const suggesting = (patch = {}) =>
  chapter({
    id: 'c1',
    content: { keyPoints: [], blocks: [prose('Hi.')], suggestQuiz: true },
    ...patch,
  });
const show = (ch: ReturnType<typeof chapter>) =>
  render(<ChapterReader story={storyView({ id: 's1', chapters: [ch] })} chapter={ch} />);

describe('QuizPrompt', () => {
  it('shown only when suggested and without quizzes; Start runs the quiz flow', () => {
    const create = vi.spyOn(api, 'createQuiz').mockRejectedValue(new Error('offline'));
    const { unmount } = show(suggesting());
    expect(screen.getByRole('region', { name: 'Check your understanding' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Start' }));
    expect(create).toHaveBeenCalledWith('s1', 'c1', expect.any(Object));
    unmount();
    show(chapter({ id: 'c2' }));
    expect(screen.queryByRole('region', { name: 'Check your understanding' })).toBeNull();
  });
  it('Skip persists per profile and chapter version and hides the card; Mark as understood stays', () => {
    show(suggesting());
    fireEvent.click(screen.getByRole('button', { name: 'Skip' }));
    expect(screen.queryByRole('region', { name: 'Check your understanding' })).toBeNull();
    expect(isQuizPromptDismissed('p1', 's1:c1:1')).toBe(true);
    expect(
      (screen.getByRole('button', { name: 'Mark as understood' }) as HTMLButtonElement).disabled,
    ).toBe(false);
    cleanup();
    show(suggesting({ version: 2 }));
    expect(screen.getByRole('region', { name: 'Check your understanding' })).toBeTruthy();
  });
});

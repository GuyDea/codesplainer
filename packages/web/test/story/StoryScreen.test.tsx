import { act, cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest';
import { api } from '../../src/lib/api';
import { setState } from '../../src/store';
import { initialDataState } from '../../src/store/reducers';
import { PATCH_DEBOUNCE_MS, StoryScreen } from '../../src/screens/story/StoryScreen';
import { workspace } from '../fixtures';
import { chapter, setFor, storyView } from './fixtures';

const story = storyView({
  id: 's1',
  workspaceId: 'w1',
  chapters: [chapter({ id: 'c1' }), chapter({ id: 'c2' }), chapter({ id: 'c3' })],
  currentChapterId: 'c1',
});
let patch: MockInstance<typeof api.updateStory>;

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('IntersectionObserver', undefined);
  setState({
    ...initialDataState(),
    toasts: [],
    workspaces: [workspace('w1')],
    storyId: 's1',
    story,
    storyStatus: 'ready',
  });
  vi.spyOn(api, 'getStory').mockResolvedValue(story);
  vi.spyOn(api, 'getStoryRunActivity').mockResolvedValue({ activity: [] });
  patch = vi.spyOn(api, 'updateStory').mockResolvedValue(setFor(story));
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('StoryScreen current-chapter sync', () => {
  it('makes the route chapter current with one PATCH after the debounce', async () => {
    render(<StoryScreen storyId="s1" chapterId="c2" />);
    await act(async () => vi.advanceTimersByTime(PATCH_DEBOUNCE_MS - 10));
    expect(patch).not.toHaveBeenCalled();
    await act(async () => vi.advanceTimersByTime(20));
    expect(patch).toHaveBeenCalledOnce();
    expect(patch).toHaveBeenCalledWith('s1', { currentChapterId: 'c2' });
  });

  it('rapid route changes send one PATCH for the last chapter', async () => {
    const { rerender } = render(<StoryScreen storyId="s1" chapterId="c2" />);
    await act(async () => vi.advanceTimersByTime(100));
    rerender(<StoryScreen storyId="s1" chapterId="c3" />);
    await act(async () => vi.advanceTimersByTime(100));
    rerender(<StoryScreen storyId="s1" chapterId="c2" />);
    await act(async () => vi.advanceTimersByTime(PATCH_DEBOUNCE_MS + 50));
    expect(patch).toHaveBeenCalledOnce();
    expect(patch).toHaveBeenCalledWith('s1', { currentChapterId: 'c2' });
  });

  it('sends no PATCH for #/s/:sid or the current chapter', async () => {
    const { rerender } = render(<StoryScreen storyId="s1" />);
    await act(async () => vi.advanceTimersByTime(PATCH_DEBOUNCE_MS * 2));
    rerender(<StoryScreen storyId="s1" chapterId="c1" />);
    await act(async () => vi.advanceTimersByTime(PATCH_DEBOUNCE_MS * 2));
    expect(patch).not.toHaveBeenCalled();
  });

  it('positions the reader scroller so sr-only descendants cannot grow the page', async () => {
    const view = render(<StoryScreen storyId="s1" chapterId="c1" />);
    await act(async () => vi.advanceTimersByTime(10));
    const scroller = view.container.querySelector('article')?.closest('.overflow-y-auto');
    expect(scroller).toBeTruthy();
    expect(scroller?.classList.contains('relative')).toBe(true);
  });

  it('says so when the route chapter does not exist', async () => {
    const view = render(<StoryScreen storyId="s1" chapterId="nope" />);
    await act(async () => vi.advanceTimersByTime(PATCH_DEBOUNCE_MS * 2));
    expect(view.getByText('Chapter not found')).toBeTruthy();
    expect(patch).not.toHaveBeenCalled();
  });
});

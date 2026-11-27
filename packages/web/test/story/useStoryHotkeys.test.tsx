import { cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { StoryView } from '@codesplainer/shared';
import { api } from '../../src/lib/api';
import { setState } from '../../src/store';
import { initialDataState } from '../../src/store/reducers';
import { useStoryHotkeys } from '../../src/screens/story/useStoryHotkeys';
import { chapter, setFor, storyView } from './fixtures';

const story = storyView({
  id: 's1',
  chapters: [chapter({ id: 'c1' }), chapter({ id: 'c2' }), chapter({ id: 'c3' })],
  currentChapterId: 'c2',
});

function Harness({ s, shown }: { s: StoryView; shown: string }) {
  useStoryHotkeys(s, shown);
  return <input aria-label="Ask" />;
}

beforeEach(() => {
  setState({ ...initialDataState(), toasts: [] });
  window.location.hash = '#/s/s1/ch/c2';
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  window.location.hash = '';
});

describe('useStoryHotkeys', () => {
  it('[ and ] move between chapters; g marks the chapter understood', () => {
    const understood = vi.spyOn(api, 'setUnderstood').mockResolvedValue(setFor(story));
    render(<Harness s={story} shown="c2" />);
    fireEvent.keyDown(document.body, { key: ']' });
    expect(window.location.hash).toBe('#/s/s1/ch/c3');
    fireEvent.keyDown(document.body, { key: '[' });
    expect(window.location.hash).toBe('#/s/s1/ch/c1');
    fireEvent.keyDown(document.body, { key: 'g' });
    expect(understood).toHaveBeenCalledWith('s1', 'c2', true);
  });

  it('ignores the keys while typing', () => {
    const understood = vi.spyOn(api, 'setUnderstood').mockResolvedValue(setFor(story));
    const view = render(<Harness s={story} shown="c2" />);
    const input = view.getByLabelText('Ask');
    input.focus();
    fireEvent.keyDown(input, { key: ']' });
    fireEvent.keyDown(input, { key: 'g' });
    expect(window.location.hash).toBe('#/s/s1/ch/c2');
    expect(understood).not.toHaveBeenCalled();
  });
});

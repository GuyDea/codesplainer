import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api } from '../../src/lib/api';
import { setState } from '../../src/store';
import { initialDataState } from '../../src/store/reducers';
import { ChapterReader } from '../../src/screens/story/ChapterReader';
import { AT, chapter, followUp, run, storyView } from './fixtures';

beforeEach(() => {
  setState({ ...initialDataState(), toasts: [] });
  vi.spyOn(api, 'getStoryRunActivity').mockResolvedValue({ activity: [] });
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

function show(ch: ReturnType<typeof chapter>) {
  const story = storyView({ id: 's1', chapters: [ch], currentChapterId: ch.id });
  return render(<ChapterReader story={story} chapter={ch} />);
}

const button = (name: string) => screen.getByRole('button', { name }) as HTMLButtonElement;

describe('ChapterReader', () => {
  it('keeps the content visible during a rewrite and waits with the actions', () => {
    show(chapter({ run: run({ status: 'running' }) }));
    expect(screen.getByText('Hello.')).toBeTruthy();
    expect(screen.getByRole('status').textContent).toContain('Rewriting this chapter…');
    expect(button('Mark as understood').disabled).toBe(true);
    expect(button('Explain differently').disabled).toBe(true);
    expect(button('Mark as understood').title).toBe('Available when the rewrite finishes');
  });

  it('shows a failed rewrite as a banner and keeps the chapter usable', () => {
    show(chapter({ run: run({ status: 'error', error: 'boom' }) }));
    expect(screen.getByText('Hello.')).toBeTruthy();
    expect(screen.getByRole('alert').textContent).toContain('Rewriting failed: boom');
    expect(button('Mark as understood').disabled).toBe(false);
    expect(button('Retry')).toBeTruthy();
  });

  it('without content: progress while pending, Generate now while idle, retry when failed', () => {
    const { unmount } = show(
      chapter({ content: undefined, run: run({ status: 'running', startedAt: AT }) }),
    );
    expect(screen.getByText('Writing the chapter…')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Mark as understood' })).toBeNull();
    unmount();

    const idle = show(chapter({ content: undefined, run: run({ status: 'idle', attempt: 0 }) }));
    expect(button('Generate now')).toBeTruthy();
    idle.unmount();

    show(chapter({ content: undefined, run: run({ status: 'error', error: 'no provider' }) }));
    expect(screen.getByRole('alert').textContent).toContain(
      'Writing the chapter failed: no provider',
    );
  });

  it('shows a failed follow-up with its retry state', () => {
    const fu = followUp({
      question: 'And then?',
      answer: undefined,
      run: run({ purpose: 'story-followup', status: 'error', error: 'timeout' }),
    });
    show(chapter({ followUps: [fu] }));
    expect(screen.getByText('And then?')).toBeTruthy();
    expect(screen.getByRole('alert').textContent).toContain('Answering failed: timeout');
  });
});

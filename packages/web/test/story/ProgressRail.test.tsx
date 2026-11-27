import { cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { ProgressRail } from '../../src/screens/story/ProgressRail';
import { AT, chapter, run, storyView } from './fixtures';

afterEach(cleanup);

describe('ProgressRail', () => {
  it('labels every chapter state, marks the shown chapter and counts understood ones', () => {
    const chapters = [
      chapter({
        id: 'a',
        title: 'Not yet',
        run: run({ status: 'idle', attempt: 0 }),
        content: undefined,
      }),
      chapter({ id: 'b', title: 'Writing', run: run({ status: 'running' }), content: undefined }),
      chapter({ id: 'c', title: 'Readable' }),
      chapter({ id: 'd', title: 'Got it', understoodAt: AT }),
      chapter({
        id: 'e',
        title: 'Broken',
        run: run({ status: 'error', error: 'x' }),
        content: undefined,
      }),
      chapter({ id: 'f', title: 'Rewrite', run: run({ status: 'queued' }) }),
      chapter({ id: 'g', title: 'Rewrite broke', run: run({ status: 'error', error: 'x' }) }),
    ];
    const story = storyView({ id: 's1', chapters, currentChapterId: 'c' });
    render(<ProgressRail story={story} shownChapterId="d" />);
    const nav = screen.getByRole('navigation', { name: 'Chapters' });
    const labelOf = (title: string) =>
      within(nav).getByText(title).closest('a')!.textContent!.replace(/^\d+/, '');
    expect(labelOf('Not yet')).toBe('Not yetNot started');
    expect(labelOf('Writing')).toBe('WritingGenerating');
    expect(labelOf('Readable')).toBe('ReadableReady');
    expect(labelOf('Got it')).toBe('Got itUnderstood');
    expect(labelOf('Broken')).toBe('BrokenFailed');
    expect(labelOf('Rewrite')).toBe('RewriteRewriting');
    expect(labelOf('Rewrite broke')).toBe('Rewrite brokeReady · rewrite failed');

    const current = nav.querySelectorAll('[aria-current="step"]');
    expect(current).toHaveLength(1);
    expect(current[0]!.getAttribute('href')).toBe('#/s/s1/ch/d');
    expect(screen.getByText('1 of 7 understood')).toBeTruthy();
    const bar = screen.getByLabelText('Chapters understood') as HTMLProgressElement;
    expect(bar.value).toBe(1);
    expect(bar.max).toBe(7);
  });

  it('shows the outline state while there are no chapters', () => {
    render(<ProgressRail story={storyView()} shownChapterId={null} />);
    expect(screen.getByText('Getting the outline ready…')).toBeTruthy();
    expect(screen.queryByLabelText('Chapters understood')).toBeNull();
  });
});

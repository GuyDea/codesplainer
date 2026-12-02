import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api } from '../../src/lib/api';
import { getState, setState, useAppStore } from '../../src/store';
import { answerSample, sampleQuizzes } from '../../src/graph/dev/sampleQuiz';
import {
  quizView,
  storyHeadOf,
  type CatchUpView,
  type ChapterView,
  type StoryChangeSet,
} from '@codesplainer/shared';
import { initialDataState } from '../../src/store/reducers';
import { ChapterReader } from '../../src/screens/story/ChapterReader';
import { AT, chapter, followUp, prose, run, storyView } from './fixtures';

beforeEach(() => {
  setState({ ...initialDataState(), toasts: [] });
  vi.spyOn(api, 'getStoryRunActivity').mockResolvedValue({ activity: [] });
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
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
  it('needs input: the questions card replaces the run state (or sits above kept content)', () => {
    const needsInput = {
      id: 'need1',
      scope: 'chapter' as const,
      run: run({ id: 'record1' }),
      outcome: 'ask' as const,
      questions: [
        {
          id: 'm1q1',
          concept: { key: 'modules-and-imports', label: 'Modules and imports' },
          text: 'Have you worked with modules and imports?',
          kind: 'single' as const,
          options: [
            { id: 'o1', label: 'Never heard of it', level: 'none' as const },
            { id: 'o2', label: 'Used it', level: 'used' as const },
          ],
          parentQuestionId: null,
        },
      ],
    };
    const { unmount } = show(chapter({ content: undefined, needsInput, calibrated: true }));
    expect(screen.getByRole('region', { name: 'Questions before this chapter' })).toBeTruthy();
    expect(screen.getByText('Have you worked with modules and imports?')).toBeTruthy();
    expect(screen.queryByRole('alert')).toBeNull();
    unmount();
    show(chapter({ needsInput, calibrated: true }));
    expect(screen.getByRole('region', { name: 'Questions before this chapter' })).toBeTruthy();
    expect(screen.getByText('Hello.')).toBeTruthy();
  });

  it("shows catch-ups at the top of the content and the chapter's assumed knowledge", () => {
    const ch = chapter({
      id: 'c9',
      catchUps: [
        {
          id: 'u1',
          concept: { key: 'git', label: 'Git' },
          trigger: 'assumption',
          run: run({ purpose: 'story-catchup' }),
          blocks: [prose('Git in a nutshell.')],
        },
      ],
    });
    const story = storyView({
      id: 's1',
      chapters: [ch],
      currentChapterId: ch.id,
      assumptions: [
        {
          id: 'a1',
          key: 'git',
          label: 'Git',
          level: 'used',
          treatment: 'abbreviated',
          scope: 'c9',
          class: 'unbacked',
          snapshot: null,
        },
      ],
    });
    render(<ChapterReader story={story} chapter={ch} />);
    const catchUp = screen.getByRole('region', { name: 'Catch-up: Git' });
    expect(catchUp.textContent).toContain('Git in a nutshell.');
    const order = [...document.querySelectorAll('section')].map((n) =>
      n.getAttribute('aria-label'),
    );
    expect(order.indexOf('Catch-up: Git')).toBeLessThan(
      order.findIndex((l) => l !== 'Catch-up: Git'),
    );
    // In the header (narrow readers) and in the margin column (wide readers; CSS shows one).
    const header = document.querySelector('article header') as HTMLElement;
    expect(within(header).getByRole('group', { name: 'Assumed knowledge' }).textContent).toContain(
      'Assumed: Git (not in your profile)',
    );
    const margin = screen.getByRole('complementary', { name: 'About this chapter' });
    expect(within(margin).getByRole('group', { name: 'Assumed knowledge' }).textContent).toContain(
      'Assumed: Git (not in your profile)',
    );
  });
});

describe('Re-explain differently (catch-up added above)', () => {
  const quizId = 'quiz-a';
  function setup(reducedMotion = false) {
    const scrolled: ScrollIntoViewOptions[] = [];
    vi.stubGlobal('IntersectionObserver', undefined);
    vi.stubGlobal('matchMedia', (q: string) => ({
      matches: reducedMotion && q.includes('reduce'),
      media: q,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
    }));
    Element.prototype.scrollIntoView = function (opts?: boolean | ScrollIntoViewOptions) {
      scrolled.push({ ...(typeof opts === 'object' ? opts : {}), inline: this.id as never });
    };
    const q = sampleQuizzes[0]!.questions[0]!;
    const key = sampleQuizzes[0]!.keys[q.id]!;
    if (q.kind !== 'choice' || key.kind !== 'choice') throw new Error('kind');
    const wrong = q.options.find((o) => o.id !== key.correct)!;
    const quizzes = answerSample(sampleQuizzes, quizId, q.id, {
      kind: 'choice',
      optionId: wrong.id,
    });
    const ch: ChapterView = {
      ...chapter({ id: 'c1' }),
      quizzes: quizzes.map((z) => quizView(z, { version: 1, quizzes })),
    };
    const story = storyView({ id: 's1', revision: 1, chapters: [ch], currentChapterId: 'c1' });
    setState({ storyId: 's1', profileId: 'default', story });
    const catchUp: CatchUpView = {
      id: 'k-new',
      concept: q.concept,
      trigger: 'quiz',
      quizQuestionId: `${quizId}/${q.id}`,
      run: run({ purpose: 'story-catchup', status: 'queued' }),
    };
    const set: StoryChangeSet = {
      profileId: 'default',
      storyId: 's1',
      revision: 2,
      changes: [
        {
          kind: 'head',
          head: storyHeadOf({
            ...story,
            revision: 2,
            chapters: [{ ...ch, catchUps: [catchUp] }],
          }),
        },
        { kind: 'catchUp', chapterId: 'c1', catchUp },
      ],
    };
    vi.spyOn(api, 'reexplainQuestion').mockResolvedValue(set);
    const Reader = () => {
      const s = useAppStore((x) => x.story)!;
      return <ChapterReader story={s} chapter={s.chapters[0]!} />;
    };
    render(<Reader />);
    return { scrolled, q, catchUp };
  }

  it('scrolls to the new catch-up, focuses it and links to it from the question', async () => {
    const { scrolled, catchUp } = setup();
    await act(async () => {
      fireEvent.click(screen.getAllByRole('button', { name: 'Re-explain differently' })[0]!);
    });
    const section = screen.getByRole('region', { name: /^Catch-up/ });
    expect(section.id).toBe('catchup-k-new');
    expect(scrolled).toEqual([{ block: 'start', behavior: 'smooth', inline: 'catchup-k-new' }]);
    expect(document.activeElement).toBe(section);
    expect(getState().focusCatchUpId).toBeNull();
    expect(screen.getByText('Re-explanation added above (being written…)')).toBeTruthy();
    // The blocks arrive.
    act(() =>
      setState((s) => ({
        story: {
          ...s.story!,
          chapters: s.story!.chapters.map((c) => ({
            ...c,
            catchUps: [
              { ...catchUp, run: run({ purpose: 'story-catchup' }), blocks: [prose('Again.')] },
            ],
          })),
        },
      })),
    );
    expect(screen.getByText('Re-explanation added above (ready)')).toBeTruthy();
    (document.activeElement as HTMLElement).blur();
    fireEvent.click(screen.getByRole('button', { name: 'Jump to it' }));
    expect(scrolled).toHaveLength(2);
    expect(document.activeElement).toBe(screen.getByRole('region', { name: /^Catch-up/ }));
  });

  it('with reduced motion the jump is instant', async () => {
    const { scrolled } = setup(true);
    await act(async () => {
      fireEvent.click(screen.getAllByRole('button', { name: 'Re-explain differently' })[0]!);
    });
    expect(scrolled[0]?.behavior).toBe('auto');
  });

  it('an assumption catch-up does not scroll', () => {
    const scrolled: unknown[] = [];
    Element.prototype.scrollIntoView = () => void scrolled.push(1);
    show(
      chapter({
        id: 'c2',
        catchUps: [
          {
            id: 'u2',
            concept: { key: 'git', label: 'Git' },
            trigger: 'assumption',
            run: run({ purpose: 'story-catchup', status: 'queued' }),
          },
        ],
      }),
    );
    expect(screen.getByRole('region', { name: 'Catch-up: Git' })).toBeTruthy();
    expect(scrolled).toEqual([]);
  });
});

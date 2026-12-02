import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Block } from '@codesplainer/shared';
import { api } from '../../src/lib/api';
import { setState } from '../../src/store';
import { initialDataState } from '../../src/store/reducers';
import { BlockList } from '../../src/story/blocks/BlockList';
import { ChapterReader } from '../../src/screens/story/ChapterReader';
import { OnThisPage } from '../../src/screens/story/ChapterMargin';
import { ScrollRootContext } from '../../src/story/scrollRoot';
import type { OutlineItem } from '../../src/story/outline';
import { chapter, prose, storyView } from './fixtures';

beforeEach(() => {
  setState({ ...initialDataState(), toasts: [] });
  vi.spyOn(api, 'getStoryRunActivity').mockResolvedValue({ activity: [] });
  // Mount diagrams and frames immediately (happy-dom's IntersectionObserver never reports).
  vi.stubGlobal('IntersectionObserver', undefined);
});
afterEach(() => {
  cleanup();
  document.body.replaceChildren();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const blocks: Block[] = [
  prose('Intro.\n\n### Priors\n\nText.\n\n| A | B |\n|---|---|\n| 1 | 2 |', 'b1'),
  {
    type: 'playground',
    id: 'b2',
    title: 'Weather slider',
    html: '<p>x</p>',
    height: 300,
  },
  { type: 'snippet', id: 'b3', language: 'typescript', code: 'let x = 1;' } as Block,
];

describe('BlockList on the chapter grid', () => {
  it('places each section on its track and anchors headings and titled blocks', () => {
    render(
      <BlockList
        blocks={blocks}
        scope={{ kind: 'chapter', chapterId: 'c1', version: 1 }}
        workspaceId={null}
        tracks
      />,
    );
    const sections = [...document.querySelectorAll('section[data-block-type]')];
    expect(
      sections.map((s) => [s.getAttribute('data-block-type'), s.getAttribute('data-track')]),
    ).toEqual([
      ['prose', 'text'],
      ['playground', 'wide'],
      ['snippet', 'text'],
    ]);
    expect(sections[1]!.className).toContain('reader-track-wide');
    expect(sections[1]!.id).toBe('sec-b2');
    expect(sections[0]!.parentElement!.className).toContain('reader-subgrid');
    const heading = screen.getByRole('heading', { name: 'Priors' });
    expect(heading.id).toBe('sec-b1-h0');
    expect(heading.tabIndex).toBe(-1);
    // Tables break out to the wide track.
    expect(screen.getByRole('table').parentElement!.className).toContain('reader-breakout');
  });
  it('elsewhere (answers, catch-ups) stays a plain column without anchors', () => {
    render(
      <BlockList
        blocks={blocks}
        scope={{ kind: 'unit', unitId: 'u1', attempt: 1 }}
        workspaceId={null}
      />,
    );
    const sections = [...document.querySelectorAll('section[data-block-type]')];
    expect(sections.every((s) => !s.hasAttribute('data-track') && !s.id)).toBe(true);
    expect(sections[0]!.parentElement!.className).toContain('flex-col');
    expect(screen.getByRole('heading', { name: 'Priors' }).id).toBe('');
    expect(screen.getByRole('table').parentElement!.className).not.toContain('reader-breakout');
  });
});

describe('ChapterReader margin column', () => {
  it('holds the outline, key points and chips; the flow copies hide on wide readers', () => {
    const ch = chapter({
      content: { keyPoints: ['Priors matter'], blocks, suggestQuiz: false },
      explains: [{ key: 'prior', label: 'Prior' }],
    });
    const story = storyView({ id: 's1', chapters: [ch], currentChapterId: ch.id });
    render(<ChapterReader story={story} chapter={ch} />);
    const margin = screen.getByRole('complementary', { name: 'About this chapter' });
    // Shown only by the container query (`reader-wide:`), never below it.
    expect(margin.className).toMatch(/(^| )hidden( |$)/);
    expect(margin.className).toContain('reader-wide:flex');
    expect(margin.parentElement!.className).toContain('reader-frame-margin');
    const nav = within(margin).getByRole('navigation', { name: 'On this page' });
    expect(
      within(nav)
        .getAllByRole('button')
        .map((b) => b.textContent),
    ).toEqual(['Priors', 'Weather slider']);
    expect(within(margin).getByRole('region', { name: 'Key points' }).textContent).toContain(
      'Priors matter',
    );
    expect(within(margin).getByText('Explained here:')).toBeTruthy();
    // The in-flow copies stay for narrow readers.
    const article = document.querySelector('article') as HTMLElement;
    expect(article.className).toContain('reader-grid');
    const flowKeyPoints = within(article).getByRole('region', { name: 'Key points' });
    expect(flowKeyPoints.className).toContain('reader-wide:hidden');
    expect(within(article).getByText('Explained here:').parentElement!.className).toContain(
      'reader-wide:hidden',
    );
  });
  it('a read-only chapter without outline, key points or concepts has no margin column', () => {
    const ch = chapter({ content: { keyPoints: [], blocks: [prose('Hi.')], suggestQuiz: false } });
    const story = storyView({ id: 's1', chapters: [ch], currentChapterId: ch.id });
    render(<ChapterReader story={story} chapter={ch} readOnly />);
    expect(screen.queryByRole('complementary')).toBeNull();
    expect(document.querySelector('.reader-frame-margin')).toBeNull();
  });
});

describe('OnThisPage', () => {
  const items: OutlineItem[] = [
    { id: 't1', label: 'One', depth: 0, kind: 'heading' },
    { id: 't2', label: 'Two', depth: 0, kind: 'heading' },
    { id: 't3', label: 'Chart', depth: 1, kind: 'diagram' },
  ];
  function setup(reducedMotion = false) {
    // Synchronous frames (id 0 = none pending afterwards).
    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
      cb(0);
      return 0;
    });
    vi.stubGlobal('matchMedia', (q: string) => ({
      matches: reducedMotion && q.includes('reduce'),
      media: q,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
    }));
    const root = document.createElement('div');
    document.body.append(root);
    const tops: Record<string, number> = { t1: 20, t2: 500, t3: 900 };
    for (const id of items.map((i) => i.id)) {
      const el = document.createElement('h3');
      el.id = id;
      el.tabIndex = -1;
      el.getBoundingClientRect = () => ({ top: tops[id]! }) as DOMRect;
      root.append(el);
    }
    root.getBoundingClientRect = () => ({ top: 0, bottom: 800 }) as DOMRect;
    // Not scrolled to the end.
    Object.defineProperty(root, 'clientHeight', { value: 800 });
    Object.defineProperty(root, 'scrollHeight', { value: 5000 });
    const scrolled: ScrollIntoViewOptions[] = [];
    Element.prototype.scrollIntoView = function (opts?: boolean | ScrollIntoViewOptions) {
      scrolled.push(typeof opts === 'object' ? opts : {});
    };
    render(
      <ScrollRootContext.Provider value={root}>
        <OnThisPage items={items} />
      </ScrollRootContext.Provider>,
    );
    const scrollTo = (next: Record<string, number>) => {
      Object.assign(tops, next);
      act(() => {
        root.dispatchEvent(new Event('scroll'));
      });
    };
    const current = () =>
      screen.getAllByRole('button').find((b) => b.getAttribute('aria-current') === 'location')
        ?.textContent;
    return { root, scrolled, scrollTo, current };
  }
  it('marks the section at the top of the reader as current while scrolling', () => {
    const { scrollTo, current } = setup();
    expect(screen.getByRole('navigation', { name: 'On this page' })).toBeTruthy();
    expect(current()).toBe('One');
    scrollTo({ t1: -600, t2: 40, t3: 400 });
    expect(current()).toBe('Two');
    scrollTo({ t1: -900, t2: -300, t3: 60 });
    expect(current()).toBe('Chart');
  });
  it('a click scrolls (smoothly) to the target, focuses it and keeps it current', () => {
    const { root, scrolled, scrollTo, current } = setup();
    fireEvent.click(screen.getByRole('button', { name: 'Chart' }));
    expect(scrolled).toEqual([{ block: 'start', behavior: 'smooth' }]);
    expect(document.activeElement).toBe(document.getElementById('t3'));
    expect(current()).toBe('Chart');
    // The jump's own scrolling doesn't move the highlight; the learner's next scroll does.
    scrollTo({ t1: -100, t2: 300, t3: 700 });
    expect(current()).toBe('Chart');
    act(() => {
      root.dispatchEvent(new Event('wheel'));
    });
    scrollTo({ t1: -100, t2: 300, t3: 700 });
    expect(current()).toBe('One');
  });
  it('with reduced motion the jump is instant', () => {
    const { scrolled } = setup(true);
    fireEvent.click(screen.getByRole('button', { name: 'Two' }));
    expect(scrolled).toEqual([{ block: 'start', behavior: 'auto' }]);
  });
});

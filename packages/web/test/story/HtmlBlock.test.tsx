import { cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { HtmlBlock as HtmlBlockData } from '@codesplainer/shared';
import { HtmlBlock } from '../../src/story/blocks/HtmlBlock';

// Mount immediately (happy-dom's IntersectionObserver never reports).
beforeEach(() => vi.stubGlobal('IntersectionObserver', undefined));
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const block = (html: string): HtmlBlockData => ({
  type: 'html',
  id: 'b1',
  title: 'Chart',
  html,
  height: 200,
});

describe('HtmlBlock frame keys', () => {
  it('a new chapter version remounts the frame with the new HTML', () => {
    const { container, rerender } = render(
      <HtmlBlock
        block={block('<p>one</p>')}
        scope={{ kind: 'chapter', chapterId: 'c1', version: 1 }}
      />,
    );
    const first = container.querySelector('iframe')!;
    rerender(
      <HtmlBlock
        block={block('<p>two</p>')}
        scope={{ kind: 'chapter', chapterId: 'c1', version: 2 }}
      />,
    );
    const second = container.querySelector('iframe')!;
    expect(second).not.toBe(first);
    expect(second.getAttribute('srcdoc')).toContain('<p>two</p>');
  });

  it('an unchanged scope and HTML keep the frame; changed HTML in the same scope remounts it', () => {
    const scope = { kind: 'chapter' as const, chapterId: 'c1', version: 1 };
    const { container, rerender } = render(<HtmlBlock block={block('<p>one</p>')} scope={scope} />);
    const first = container.querySelector('iframe')!;
    rerender(<HtmlBlock block={block('<p>one</p>')} scope={{ ...scope }} />);
    expect(container.querySelector('iframe')).toBe(first);
    rerender(<HtmlBlock block={block('<p>changed</p>')} scope={scope} />);
    const next = container.querySelector('iframe')!;
    expect(next).not.toBe(first);
    expect(next.getAttribute('srcdoc')).toContain('<p>changed</p>');
  });
});

import { act, cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { HtmlBlock } from '../../src/story/blocks/HtmlBlock';
import { createRef, useLayoutEffect, useRef } from 'react';
import { setState } from '../../src/store';
import {
  SandboxFrame,
  NAVIGATED_NOTICE,
  FLOODED_NOTICE,
} from '../../src/story/sandbox/SandboxFrame';
import { DENY_ALL } from '../../src/story/sandbox/permissions';
import {
  PENDING_ANSWER_DELAY_MS,
  createFrameMessageFilter,
} from '../../src/story/sandbox/messages';

afterEach(() => cleanup());

const nonceOf = (frame: HTMLIFrameElement) =>
  /var N="([0-9a-f]{32})"/.exec(frame.getAttribute('srcdoc') ?? '')?.[1];

describe('SandboxFrame', () => {
  it('renders exactly the sandbox attributes', () => {
    const { container } = render(<SandboxFrame html="<p>x</p>" title="Chart" height={200} />);
    const frame = container.querySelector('iframe')!;
    expect(frame.getAttribute('sandbox')).toBe('allow-scripts');
    expect(frame.getAttribute('srcdoc')).toContain('<p>x</p>');
    expect(frame.hasAttribute('src')).toBe(false);
    expect(frame.getAttribute('allow')).toBe(DENY_ALL);
    expect(frame.getAttribute('referrerpolicy')).toBe('no-referrer');
    expect(frame.getAttribute('title')).toBe('Chart');
  });

  it('DENY_ALL denies every listed feature, starting with the *-default ones', () => {
    expect(DENY_ALL.startsWith("attribution-reporting 'none'; browsing-topics 'none'")).toBe(true);
    for (const f of [
      'sync-xhr',
      'camera',
      'clipboard-write',
      'fullscreen',
      'web-share',
      'deferred-fetch',
    ])
      expect(DENY_ALL).toContain(`${f} 'none'`);
    expect(DENY_ALL.split('; ').every((e) => e.endsWith(" 'none'"))).toBe(true);
  });

  it('a second load replaces the frame with a notice', () => {
    const onStopped = vi.fn();
    const { container, getByText } = render(
      <SandboxFrame html="<p>x</p>" title="P" height={200} onStopped={onStopped} />,
    );
    const frame = container.querySelector('iframe')!;
    act(() => void frame.dispatchEvent(new Event('load')));
    expect(container.querySelector('iframe')).not.toBeNull();
    act(() => void frame.dispatchEvent(new Event('load')));
    expect(getByText(NAVIGATED_NOTICE)).toBeTruthy();
    expect(onStopped).toHaveBeenCalledWith('navigated');
  });

  it('a theme switch posts the new theme and leaves srcdoc unchanged', () => {
    setState({ resolvedTheme: 'light' });
    const { container } = render(<SandboxFrame html="<p>x</p>" title="P" height={200} />);
    const frame = container.querySelector('iframe')!;
    const before = frame.getAttribute('srcdoc');
    const post = vi.fn();
    Object.defineProperty(frame, 'contentWindow', {
      value: { postMessage: post },
      configurable: true,
    });
    act(() => void frame.dispatchEvent(new Event('load')));
    act(() => setState({ resolvedTheme: 'dark' }));
    expect(container.querySelector('iframe')!.getAttribute('srcdoc')).toBe(before);
    expect(post).toHaveBeenCalledWith(expect.objectContaining({ type: 'cs:theme' }), '*');
    expect(container.querySelector('iframe')).toBe(frame);
  });

  it('accepts resize/escape only from its window with its nonce; clamps heights', () => {
    const stop = createRef<HTMLButtonElement>();
    const { container } = render(
      <>
        <button ref={stop}>Stop</button>
        <SandboxFrame html="<p>x</p>" title="P" height={200} escapeTarget={stop} />
      </>,
    );
    const frame = container.querySelector('iframe')!;
    const win = {} as Window;
    Object.defineProperty(frame, 'contentWindow', { value: win, configurable: true });
    const nonce = nonceOf(frame)!;
    const send = (data: unknown, source: unknown = win) =>
      act(
        () =>
          void window.dispatchEvent(
            new MessageEvent('message', { data, source: source as Window }),
          ),
      );
    send({ type: 'cs:resize', nonce, height: 5000 });
    expect(frame.style.height).toBe('900px');
    send({ type: 'cs:resize', nonce, height: 10 });
    expect(frame.style.height).toBe('80px');
    send({ type: 'cs:resize', nonce: 'wrong', height: 300 });
    send({ type: 'cs:resize', nonce, height: 300 }, {});
    send({ type: 'cs:unknown', nonce });
    send({ type: 'cs:resize', nonce, height: 'big' });
    expect(frame.style.height).toBe('80px');
    send({ type: 'cs:escape', nonce: 'wrong' });
    expect(document.activeElement).not.toBe(stop.current);
    send({ type: 'cs:escape', nonce });
    expect(document.activeElement).toBe(stop.current);
  });

  it('a script error reaches onError; the block shows it as text and Reload clears it', () => {
    vi.stubGlobal('IntersectionObserver', undefined);
    const { container, getByRole, queryByRole } = render(
      <HtmlBlock
        block={{ type: 'html', id: 'b1', title: 'Chart', html: '<p>x</p>', height: 200 }}
        scope={{ kind: 'chapter', chapterId: 'c1', version: 1 }}
      />,
    );
    vi.unstubAllGlobals();
    const frame = container.querySelector('iframe')!;
    const win = {} as Window;
    Object.defineProperty(frame, 'contentWindow', { value: win, configurable: true });
    const nonce = nonceOf(frame)!;
    act(
      () =>
        void window.dispatchEvent(
          new MessageEvent('message', {
            data: { type: 'cs:error', nonce, message: '<b>boom</b> is not defined' },
            source: win,
          }),
        ),
    );
    const notice = getByRole('status');
    expect(notice.textContent).toContain(
      'This visualisation hit a script error, so it may not respond: <b>boom</b> is not defined',
    );
    expect(notice.querySelector('b')).toBeNull();
    // The frame keeps running.
    expect(container.querySelector('iframe')).toBe(frame);
    act(() => (notice.querySelector('button') as HTMLButtonElement).click());
    expect(queryByRole('status')).toBeNull();
  });

  it('calls onError for a valid script error only', () => {
    const onError = vi.fn();
    const { container } = render(
      <SandboxFrame html="<p>x</p>" title="P" height={200} onError={onError} />,
    );
    const frame = container.querySelector('iframe')!;
    const win = {} as Window;
    Object.defineProperty(frame, 'contentWindow', { value: win, configurable: true });
    const nonce = nonceOf(frame)!;
    const send = (data: unknown) =>
      act(() => void window.dispatchEvent(new MessageEvent('message', { data, source: win })));
    send({ type: 'cs:error', nonce: 'wrong', message: 'x' });
    send({ type: 'cs:error', nonce, message: 'Unexpected token' });
    expect(onError).toHaveBeenCalledTimes(1);
    expect(onError).toHaveBeenCalledWith('Unexpected token');
  });

  it('listens from the commit that inserts the frame (WebKit posts the error right away)', () => {
    // The parent's layout effect runs after the frame's and before any passive effect: a message
    // posted there must already reach the frame's listener.
    const onError = vi.fn();
    function Host() {
      const ref = useRef<HTMLDivElement>(null);
      useLayoutEffect(() => {
        const frame = ref.current!.querySelector('iframe')!;
        window.dispatchEvent(
          new MessageEvent('message', {
            data: { type: 'cs:error', nonce: nonceOf(frame), message: 'Script error.' },
            source: frame.contentWindow,
          }),
        );
      }, []);
      return (
        <div ref={ref}>
          <SandboxFrame html="<p>x</p>" title="P" height={200} onError={onError} />
        </div>
      );
    }
    render(<Host />);
    expect(onError).toHaveBeenCalledWith('Script error.');
  });

  it('a message flood stops the frame', () => {
    const { container, getByText } = render(
      <SandboxFrame html="<p>x</p>" title="P" height={200} />,
    );
    const frame = container.querySelector('iframe')!;
    const win = {} as Window;
    Object.defineProperty(frame, 'contentWindow', { value: win, configurable: true });
    const nonce = nonceOf(frame)!;
    act(() => {
      for (let i = 0; i < 260; i++)
        window.dispatchEvent(
          new MessageEvent('message', {
            data: { type: 'cs:resize', nonce, height: 100 },
            source: win,
          }),
        );
    });
    expect(getByText(FLOODED_NOTICE)).toBeTruthy();
  });
});

describe('frame message filter', () => {
  const win = {};
  const filter = (mode: 'view' | 'widget', now = () => 0) =>
    createFrameMessageFilter({ nonce: 'n', mode, source: () => win, now });
  it('script errors: own window and nonce, ≤ 200 chars, 2 per second, in both modes', () => {
    const msg = (message: unknown, nonce = 'n', source: unknown = win) =>
      ({ source, data: { type: 'cs:error', nonce, message } }) as MessageEvent;
    let t = 0;
    const f = filter('view', () => t);
    expect(f.accept(msg('x', 'wrong'))).toBeNull();
    expect(f.accept(msg('x', 'n', {}))).toBeNull();
    expect(f.accept(msg('x'.repeat(201)))).toBeNull();
    expect(f.accept(msg(42))).toBeNull();
    expect(f.accept(msg('a'.repeat(200)))).toEqual({
      type: 'cs:error',
      nonce: 'n',
      message: 'a'.repeat(200),
    });
    expect(f.accept(msg('b'))).not.toBeNull();
    expect(f.accept(msg('c'))).toBeNull();
    t = 1000;
    expect(f.accept(msg('d'))).not.toBeNull();
    expect(filter('widget').accept(msg('e'))).not.toBeNull();
  });

  it('answers only in widget mode, ≤ 4 KiB, valid values only', () => {
    const msg = (value: unknown) =>
      ({ source: win, data: { type: 'cs:answer', nonce: 'n', value } }) as MessageEvent;
    expect(filter('view').accept(msg(1))).toBeNull();
    expect(filter('widget').accept(msg(42))).toMatchObject({ value: 42 });
    expect(filter('widget').accept(msg({ a: 1, b: 'x' }))).not.toBeNull();
    expect(filter('widget').accept(msg('x'.repeat(5000)))).toBeNull();
    expect(filter('widget').accept(msg(Array.from({ length: 60 }, () => 1)))).toBeNull();
    expect(filter('widget').accept(msg({ nested: { deep: 1 } }))).toBeNull();
    expect(filter('widget').accept(msg(Number.NaN))).toBeNull();
  });

  it('rate-limits per type', () => {
    let t = 0;
    const f = filter('widget', () => t);
    const answer = {
      source: win,
      data: { type: 'cs:answer', nonce: 'n', value: 1 },
    } as MessageEvent;
    const accepted = Array.from({ length: 10 }, () => f.accept(answer)).filter(Boolean).length;
    expect(accepted).toBe(5);
    t = 1000;
    expect(f.accept(answer)).not.toBeNull();
    expect(f.dropped).toBe(5);
  });

  it('keeps the newest rate-limited answer and hands it out when the rate allows', () => {
    let t = 0;
    const f = filter('widget', () => t);
    const answer = (value: number) =>
      ({ source: win, data: { type: 'cs:answer', nonce: 'n', value } }) as MessageEvent;
    for (let v = 1; v <= 8; v++) f.accept(answer(v));
    expect(f.hasPendingAnswer).toBe(true);
    expect(f.takePendingAnswer()).toBeNull(); // no token yet
    t = PENDING_ANSWER_DELAY_MS;
    expect(f.takePendingAnswer()).toMatchObject({ value: 8 });
    expect(f.hasPendingAnswer).toBe(false);
    expect(f.takePendingAnswer()).toBeNull();
  });
});

describe('SandboxFrame widget answers', () => {
  it('delivers the last value of a burst after the rate limit', () => {
    vi.useFakeTimers();
    try {
      const answers: unknown[] = [];
      const { container } = render(
        <SandboxFrame
          html="<p>x</p>"
          title="W"
          height={200}
          mode="widget"
          onAnswer={(v) => answers.push(v)}
        />,
      );
      const frame = container.querySelector('iframe')!;
      const win = {} as Window;
      Object.defineProperty(frame, 'contentWindow', { value: win, configurable: true });
      const nonce = nonceOf(frame)!;
      act(() => {
        for (let v = 1; v <= 6; v++)
          window.dispatchEvent(
            new MessageEvent('message', {
              data: { type: 'cs:answer', nonce, value: v },
              source: win,
            }),
          );
      });
      expect(answers.at(-1)).toBe(5);
      act(() => {
        vi.advanceTimersByTime(PENDING_ANSWER_DELAY_MS * 2);
      });
      expect(answers.at(-1)).toBe(6);
    } finally {
      vi.useRealTimers();
    }
  });
});

import { act, cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createRef } from 'react';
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

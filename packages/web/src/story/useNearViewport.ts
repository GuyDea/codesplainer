/**
 * Mount heavy blocks (diagrams, sandboxed frames) only near the viewport: true once the element is
 * within `mountMargin` of it, false again when it moves further than `unmountMargin` away.
 * Margins are measured against the story reader's scroll element when one is provided
 * (ScrollRootContext), else against the viewport. Without IntersectionObserver (tests, old
 * engines) the element counts as near.
 */
import { useContext, useEffect, useState, type RefObject } from 'react';
import { ScrollRootContext } from './scrollRoot';

export function useNearViewport(
  ref: RefObject<Element | null>,
  opts: { mountMargin?: number; unmountMargin?: number } = {},
): boolean {
  const supported = typeof IntersectionObserver !== 'undefined';
  const [near, setNear] = useState(!supported);
  const mount = opts.mountMargin ?? 600;
  const unmount = opts.unmountMargin ?? 1500;
  const root = useContext(ScrollRootContext);
  useEffect(() => {
    const el = ref.current;
    if (!el || typeof IntersectionObserver === 'undefined') return;
    const enter = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) setNear(true);
      },
      { ...(root ? { root } : {}), rootMargin: `${mount}px` },
    );
    const leave = new IntersectionObserver(
      (entries) => {
        if (entries.every((e) => !e.isIntersecting)) setNear(false);
      },
      { ...(root ? { root } : {}), rootMargin: `${unmount}px` },
    );
    enter.observe(el);
    leave.observe(el);
    return () => {
      enter.disconnect();
      leave.disconnect();
    };
  }, [ref, mount, unmount, root]);
  return near;
}

/**
 * Mount heavy blocks (diagrams, sandboxed frames) only near the viewport: true once the element is
 * within `mountMargin` of it, false again when it moves further than `unmountMargin` away.
 * Without IntersectionObserver (tests, old engines) the element counts as near.
 */
import { useEffect, useState, type RefObject } from 'react';

export function useNearViewport(
  ref: RefObject<Element | null>,
  opts: { mountMargin?: number; unmountMargin?: number } = {},
): boolean {
  const supported = typeof IntersectionObserver !== 'undefined';
  const [near, setNear] = useState(!supported);
  const mount = opts.mountMargin ?? 600;
  const unmount = opts.unmountMargin ?? 1500;
  useEffect(() => {
    const el = ref.current;
    if (!el || typeof IntersectionObserver === 'undefined') return;
    const enter = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) setNear(true);
      },
      { rootMargin: `${mount}px` },
    );
    const leave = new IntersectionObserver(
      (entries) => {
        if (entries.every((e) => !e.isIntersecting)) setNear(false);
      },
      { rootMargin: `${unmount}px` },
    );
    enter.observe(el);
    leave.observe(el);
    return () => {
      enter.disconnect();
      leave.disconnect();
    };
  }, [ref, mount, unmount]);
  return near;
}

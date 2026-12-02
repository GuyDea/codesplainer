/**
 * Scroll-spy for "On this page": the id of the last target whose top has scrolled above a line
 * `offset` px below the top of the story reader's scroll element (ScrollRootContext); at the end
 * of the reader, the last target that is on screen. `pin(id)` marks an outline click: that item
 * stays current while the jump scrolls, until the learner scrolls (wheel, touch, keys, pointer).
 */
import { useCallback, useContext, useEffect, useRef, useState } from 'react';
import { ScrollRootContext } from './scrollRoot';

/**
 * The current target of `tops` (viewport tops, in document order): the last one above `line`;
 * `atEnd` (scrolled to the bottom): the last one above `bottom`, the root's visible bottom edge.
 */
export function currentTarget(
  tops: ReadonlyArray<{ id: string; top: number }>,
  line: number,
  atEnd: boolean,
  bottom: number,
): string | null {
  let current = tops[0]?.id ?? null;
  for (const t of tops) {
    if (t.top <= line || (atEnd && t.top < bottom)) current = t.id;
  }
  return current;
}

export function useScrollSpy(
  ids: readonly string[],
  offset = 80,
): { active: string | null; pin: (id: string) => void } {
  const root = useContext(ScrollRootContext);
  const [active, setActive] = useState<string | null>(ids[0] ?? null);
  const pinned = useRef(false);
  const key = ids.join('\n');
  useEffect(() => {
    if (!root) return;
    const list = key ? key.split('\n') : [];
    let frame = 0;
    const update = () => {
      frame = 0;
      if (pinned.current) return;
      const box = root.getBoundingClientRect();
      const tops = list.flatMap((id) => {
        const el = document.getElementById(id);
        return el ? [{ id, top: el.getBoundingClientRect().top }] : [];
      });
      const atEnd = root.scrollTop + root.clientHeight >= root.scrollHeight - 2;
      setActive(currentTarget(tops, box.top + offset, atEnd, box.bottom));
    };
    const onScroll = () => {
      if (!frame) frame = requestAnimationFrame(update);
    };
    const unpin = () => {
      pinned.current = false;
    };
    const input = ['wheel', 'touchstart', 'keydown', 'pointerdown'] as const;
    root.addEventListener('scroll', onScroll, { passive: true });
    for (const type of input) root.addEventListener(type, unpin, { passive: true });
    update();
    return () => {
      if (frame) cancelAnimationFrame(frame);
      root.removeEventListener('scroll', onScroll);
      for (const type of input) root.removeEventListener(type, unpin);
    };
  }, [root, key, offset]);
  const pin = useCallback((id: string) => {
    pinned.current = true;
    setActive(id);
  }, []);
  return { active, pin };
}

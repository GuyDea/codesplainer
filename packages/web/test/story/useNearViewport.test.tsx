import { cleanup, render } from '@testing-library/react';
import { useRef } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ScrollRootContext } from '../../src/story/scrollRoot';
import { useNearViewport } from '../../src/story/useNearViewport';

let observers: IntersectionObserverInit[] = [];
beforeEach(() => {
  observers = [];
  vi.stubGlobal(
    'IntersectionObserver',
    class {
      constructor(_cb: unknown, opts: IntersectionObserverInit) {
        observers.push(opts);
      }
      observe() {}
      disconnect() {}
    },
  );
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function Probe() {
  const ref = useRef<HTMLDivElement>(null);
  const near = useNearViewport(ref);
  return <div ref={ref}>{near ? 'near' : 'far'}</div>;
}

describe('useNearViewport', () => {
  it("observes against the reader's scroll element inside the provider", () => {
    const root = document.createElement('div');
    render(
      <ScrollRootContext.Provider value={root}>
        <Probe />
      </ScrollRootContext.Provider>,
    );
    expect(observers).toEqual([
      { root, rootMargin: '600px' },
      { root, rootMargin: '1500px' },
    ]);
  });

  it('uses the implicit root without a provider', () => {
    render(<Probe />);
    expect(observers.map((o) => [o.root, o.rootMargin])).toEqual([
      [undefined, '600px'],
      [undefined, '1500px'],
    ]);
  });
});

/**
 * UI text sizes are rem-based so Settings → Text size scales them. Only diagram canvas content
 * keeps px sizes: those are measured for the layout (graph/layout.ts, graph/map/metrics.ts) and
 * the canvas has its own zoom.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';

const SRC = join(__dirname, '..', 'src');
const ALLOWED = [
  'graph/nodes/DiagramNode.tsx',
  'graph/nodes/GroupNode.tsx',
  'graph/map/MapCard.tsx',
  'graph/edges/',
  'graph/dev/',
];

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    return statSync(p).isDirectory() ? files(p) : /\.(ts|tsx)$/.test(name) ? [p] : [];
  });
}

describe('font size guard', () => {
  it('no px text-[…] / leading-[…] classes outside the diagram canvas content', () => {
    const offenders: string[] = [];
    for (const file of files(SRC)) {
      const rel = relative(SRC, file).replace(/\\/g, '/');
      if (ALLOWED.some((a) => (a.endsWith('/') ? rel.startsWith(a) : rel === a))) continue;
      const text = readFileSync(file, 'utf8');
      const hits = text.match(/\b(?:text|leading)-\[[\d.]+px\]/g);
      if (hits) offenders.push(`${rel}: ${[...new Set(hits)].join(', ')}`);
    }
    expect(offenders).toEqual([]);
  });

  it('the base styles use rem font sizes', () => {
    const css = readFileSync(join(SRC, 'styles.css'), 'utf8');
    expect(css.match(/font-size:\s*[\d.]+px/g)).toBeNull();
  });
});

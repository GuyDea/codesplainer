import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Block, CodeBlockRef, FileContent } from '@codesplainer/shared';
import { BlockList } from '../../src/story/blocks/BlockList';
import { diagramHeight } from '../../src/story/blocks/DiagramBlock';
import type { BlockScope } from '../../src/story/blocks/ids';

// Mount immediately (happy-dom's IntersectionObserver never reports).
beforeEach(() => vi.stubGlobal('IntersectionObserver', undefined));
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const file = (path: string, content: string): FileContent => ({
  folder: 'app',
  path,
  absolutePath: `/demo/app/${path}`,
  size: content.length,
  lineCount: content.split('\n').length,
  truncated: false,
  binary: false,
  language: 'typescript',
  content,
});

const FILES: Record<string, FileContent> = {
  'src/a.ts': file('src/a.ts', 'const fromA = 1;\nexport { fromA };'),
  'src/b.ts': file('src/b.ts', 'const fromB = 2;\nexport { fromB };'),
};

const readFile = (ref: CodeBlockRef) => Promise.resolve(FILES[ref.path]!);

const codeBlock = (path: string): Block[] => [
  {
    type: 'code',
    id: 'b1',
    ref: { folder: 'app', path, startLine: 1, endLine: 2 },
    highlight: [],
  },
];

describe('BlockList keys', () => {
  it('a new chapter version re-reads a same-id code block that points at another file', async () => {
    const v1: BlockScope = { kind: 'chapter', chapterId: 'c1', version: 1 };
    const v2: BlockScope = { kind: 'chapter', chapterId: 'c1', version: 2 };
    const { rerender } = render(
      <BlockList
        blocks={codeBlock('src/a.ts')}
        scope={v1}
        workspaceId={null}
        readFile={readFile}
      />,
    );
    await waitFor(() =>
      expect(screen.getByLabelText(/Code: src\/a\.ts/).textContent).toContain('fromA'),
    );
    rerender(
      <BlockList
        blocks={codeBlock('src/b.ts')}
        scope={v2}
        workspaceId={null}
        readFile={readFile}
      />,
    );
    await waitFor(() =>
      expect(screen.getByLabelText(/Code: src\/b\.ts/).textContent).toContain('fromB'),
    );
    expect(document.body.textContent).not.toContain('fromA');
  });
});

describe('prose tables', () => {
  it('render as a table with column headers, cells as text', () => {
    const blocks: Block[] = [
      {
        type: 'prose',
        id: 'b1',
        markdown: '| Scope | Origin |\n|---|:---:|\n| new | `question` |\n| <b>x</b> | y |',
      },
    ];
    render(
      <BlockList
        blocks={blocks}
        scope={{ kind: 'chapter', chapterId: 'c1', version: 1 }}
        workspaceId={null}
        readFile={readFile}
      />,
    );
    const table = screen.getByRole('table');
    expect(screen.getAllByRole('columnheader').map((h) => h.textContent)).toEqual([
      'Scope',
      'Origin',
    ]);
    expect(screen.getAllByRole('columnheader')[0]!.getAttribute('scope')).toBe('col');
    expect(table.querySelector('code')?.textContent).toBe('question');
    expect(table.querySelector('b')).toBeNull();
    expect(table.textContent).toContain('<b>x</b>');
    expect(table.parentElement?.className).toContain('overflow-x-auto');
  });
});

describe('diagram heights (L6)', () => {
  const spec = (
    n: number,
    kind: 'architecture' | 'flow' | 'sequence',
    direction?: 'LR' | 'TB',
  ) => ({
    kind,
    ...(direction ? { direction } : {}),
    nodes: Array.from({ length: n }, (_, i) => ({ id: `n${i}`, label: `N${i}`, refs: [] })),
  });
  it.each([
    [3, 'architecture', 'LR', 320],
    [7, 'architecture', 'LR', 376],
    [14, 'architecture', 'LR', 560],
    [3, 'flow', 'TB', 410],
    [7, 'flow', 'TB', 850],
    [14, 'flow', 'TB', 900],
    [7, 'flow', undefined, 850],
    [7, 'flow', 'LR', 376],
    [7, 'sequence', undefined, 850],
  ] as const)('%i %s %s → %i px', (n, kind, direction, px) => {
    expect(diagramHeight(spec(n, kind, direction) as never)).toBe(px);
  });
});

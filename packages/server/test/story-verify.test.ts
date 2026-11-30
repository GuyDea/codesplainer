/** finalizeCodeRange / verifyBlocks: one case per row of the code-range table. */
import { symlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  blockSchema,
  codeBlockRefSchema,
  type DraftBlock,
  type Workspace,
} from '@codesplainer/shared';
import type { ResolvedRef } from '../src/fs/refs';
import { finalizeCodeRange, verifyBlocks } from '../src/stories/verify';
import { makeProject, removeDir, tempDir } from './support';

let root: string;
let outside: string;
let ws: Workspace;

const lines = (n: number) => Array.from({ length: n }, (_, i) => `line ${i + 1}`).join('\n');

beforeAll(async () => {
  root = await makeProject({
    'src/app.ts': lines(30),
    'src/big.ts': lines(200),
    'src/dir/a.ts': 'x',
  });
  outside = await tempDir('cs-outside-');
  await writeFile(join(outside, 'secret.ts'), 'secret');
  await symlink(join(outside, 'secret.ts'), join(root, 'src', 'link.ts'));
  ws = {
    id: 'w',
    name: 'W',
    folders: [{ alias: 'demo', path: root }],
    createdAt: 'x',
    updatedAt: 'x',
  };
});

afterAll(async () => {
  await removeDir(root);
  await removeDir(outside);
});

const code = (ref: Record<string, unknown>, highlight: number[] = []): DraftBlock => ({
  type: 'code',
  id: 'b1',
  ref: { folder: 'demo', path: 'src/app.ts', ...ref },
  highlight,
});

async function one(block: DraftBlock) {
  const r = await verifyBlocks([block], ws);
  for (const b of r.blocks) {
    expect(blockSchema.safeParse(b).success).toBe(true);
    if (b.type === 'code') expect(codeBlockRefSchema.safeParse(b.ref).success).toBe(true);
  }
  return { block: r.blocks[0], warnings: r.warnings };
}

describe('code block verification', () => {
  it('missing file, traversal and outside symlink → dropped', async () => {
    for (const path of ['src/nope.ts', '../outside.ts', 'src/link.ts']) {
      const r = await one(code({ path, startLine: 1, endLine: 2 }));
      expect(r.block).toBeUndefined();
      expect(r.warnings[0]).toMatch(/not found/);
    }
  });

  it('a directory → dropped', async () => {
    const r = await one(code({ path: 'src/dir' }));
    expect(r.block).toBeUndefined();
    expect(r.warnings).toEqual(['Code block: src/dir is a folder']);
  });

  it('no lines → the start of the file', async () => {
    const r = await one(code({}));
    expect(r.block).toMatchObject({ ref: { startLine: 1, endLine: 30 } });
    expect(r.warnings[0]).toMatch(/no lines given/);
  });

  it('only start, only end, swapped', async () => {
    expect((await one(code({ startLine: 5 }))).block).toMatchObject({
      ref: { startLine: 5, endLine: 5 },
    });
    expect((await one(code({ endLine: 7 }))).block).toMatchObject({
      ref: { startLine: 7, endLine: 7 },
    });
    expect((await one(code({ startLine: 9, endLine: 3 }))).block).toMatchObject({
      ref: { startLine: 3, endLine: 9 },
    });
  });

  it('start beyond the end → dropped; end beyond the end → clamped', async () => {
    const r = await one(code({ startLine: 31, endLine: 40 }));
    expect(r.block).toBeUndefined();
    expect(r.warnings).toEqual(['Code block: src/app.ts has only 30 lines']);
    expect((await one(code({ startLine: 20, endLine: 99 }))).block).toMatchObject({
      ref: { startLine: 20, endLine: 30 },
    });
  });

  it('more than 80 lines → cut to 80, highlights filtered to the range', async () => {
    const r = await one(code({ path: 'src/big.ts', startLine: 10, endLine: 150 }, [5, 12, 89, 90]));
    expect(r.block).toMatchObject({ ref: { startLine: 10, endLine: 89 }, highlight: [12, 89] });
    expect(r.warnings[0]).toMatch(/cut to 80 lines/);
  });

  it('unknown line count keeps start and caps the range', () => {
    const target: ResolvedRef = {
      folder: ws.folders[0]!,
      rel: 'huge.log',
      abs: '/x',
      real: '/x',
      isDir: false,
    };
    const r = finalizeCodeRange({ path: 'huge.log', startLine: 100, endLine: 500 }, target);
    expect('ref' in r && r.ref).toMatchObject({ startLine: 100, endLine: 179 });
    const single = finalizeCodeRange({ path: 'huge.log', startLine: 100 }, target);
    expect('ref' in single && single.ref).toMatchObject({ startLine: 100, endLine: 100 });
  });

  it('renumbers block ids after drops and keeps other blocks', async () => {
    const r = await verifyBlocks(
      [
        { type: 'prose', id: 'b1', markdown: 'a' },
        code({ path: 'src/nope.ts' }),
        { type: 'prose', id: 'b3', markdown: 'b' },
      ],
      ws,
    );
    expect(r.blocks.map((b) => b.id)).toEqual(['b1', 'b2']);
  });

  it('drops a visualisation or playground whose script does not parse (also in general stories)', async () => {
    const html = (code: string) => `<button>Go</button><script>${code}</script>`;
    const drafts: DraftBlock[] = [
      { type: 'prose', id: 'b1', markdown: 'a' },
      { type: 'playground', id: 'b2', title: 'Steps', html: html("var s = 'a\nb';"), height: 300 },
      { type: 'html', id: 'b3', title: 'Chart', html: html("var s = 'a\\nb';"), height: 300 },
    ];
    for (const workspace of [ws, null]) {
      const r = await verifyBlocks(drafts, workspace);
      expect(r.blocks.map((b) => `${b.id}:${b.type}`)).toEqual(['b1:prose', 'b2:html']);
      expect(r.warnings).toEqual([
        'Visualisation "Steps": removed, its script has a syntax error.',
      ]);
    }
  });
  it('diagram refs are resolved with "Diagram: " warnings', async () => {
    const r = await verifyBlocks(
      [
        {
          type: 'diagram',
          id: 'b1',
          spec: {
            title: 'T',
            kind: 'architecture',
            nodes: [
              {
                id: 'a',
                label: 'A',
                kind: 'file',
                refs: [{ folder: 'demo', path: 'src/app.ts' }],
                expandable: false,
              },
              {
                id: 'b',
                label: 'B',
                kind: 'file',
                refs: [{ folder: 'demo', path: 'nope.ts' }],
                expandable: false,
              },
            ],
            edges: [],
            groups: [],
          },
        },
      ],
      ws,
    );
    expect(r.warnings).toEqual(['Diagram: Removed 1 reference(s) to missing files']);
  });
});

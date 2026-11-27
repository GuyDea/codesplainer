/** RunStore.close() waits for a write that is already inside writeFileAtomic (profile deletion). */
import { readdir, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import type * as Atomic from '../src/storage/atomic';
import { removeDir, tempDir } from './support';

const gate: { hold?: Promise<void> } = {};

vi.mock('../src/storage/atomic', async (importOriginal) => {
  const real = await importOriginal<typeof Atomic>();
  return {
    ...real,
    writeFileAtomic: async (path: string, data: string) => {
      if (gate.hold) await gate.hold;
      return real.writeFileAtomic(path, data);
    },
  };
});

describe('RunStore.close', () => {
  it('resolves only after an in-flight write settled, so rm -r leaves nothing behind', async () => {
    const { RunStore } = await import('../src/storage/runs');
    const dir = await tempDir('cs-runclose-');
    const runs = new RunStore(join(dir, 'p', 'runs'));
    let release!: () => void;
    gate.hold = new Promise<void>((r) => (release = r));
    const save = runs.save('r1', 'text');
    // Let the serialized step start (it is now awaiting the gate inside writeFileAtomic).
    await new Promise((r) => setTimeout(r, 10));
    let closed = false;
    const closing = runs.close().then(() => (closed = true));
    await new Promise((r) => setTimeout(r, 10));
    expect(closed).toBe(false);
    release();
    await Promise.all([save, closing]);
    expect(closed).toBe(true);
    gate.hold = undefined;
    await rm(join(dir, 'p'), { recursive: true, force: true });
    await runs.save('r2', 'late');
    expect(await readdir(dir)).toEqual([]);
    await removeDir(dir);
  });
});

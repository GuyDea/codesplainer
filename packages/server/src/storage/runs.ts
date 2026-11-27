/**
 * Raw agent answers (<dataDir>/runs/<graphId>.txt for diagrams, <dataDir>/profiles/<pid>/runs/
 * <runId>.txt for story runs), kept for failed or repaired generations so the user can inspect
 * what the agent actually said (GET .../raw). A closed store (deleted profile) writes nothing and
 * close() waits for writes already in flight, so a deleted directory is never recreated.
 */
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { removeFileSerialized, serialized, writeFileAtomic } from './atomic';

const SAFE_ID = /^[A-Za-z0-9_-]{1,64}$/;
/** Raw answers are clipped to this many characters. */
export const MAX_RAW_CHARS = 2_000_000;

export class RunStore {
  private closed = false;
  private readonly inflight = new Set<Promise<void>>();

  constructor(readonly dir: string) {}

  private track(p: Promise<void>): Promise<void> {
    this.inflight.add(p);
    const done = () => this.inflight.delete(p);
    p.then(done, done);
    return p;
  }

  private fileOf(graphId: string): string | undefined {
    return SAFE_ID.test(graphId) ? join(this.dir, `${graphId}.txt`) : undefined;
  }

  async save(graphId: string, text: string): Promise<void> {
    const file = this.fileOf(graphId);
    if (!file || this.closed) return;
    const clipped = text.length > MAX_RAW_CHARS ? text.slice(0, MAX_RAW_CHARS) : text;
    // Re-checked inside the per-file queue: a save queued behind another write must not start
    // after close().
    await this.track(
      serialized(file, async () => {
        if (!this.closed) await writeFileAtomic(file, clipped);
      }),
    );
  }

  async read(graphId: string): Promise<string | null> {
    const file = this.fileOf(graphId);
    if (!file) return null;
    try {
      return await serialized(file, () => readFile(file, 'utf8'));
    } catch {
      return null;
    }
  }

  async delete(graphId: string): Promise<void> {
    const file = this.fileOf(graphId);
    if (file) await this.track(removeFileSerialized(file));
  }

  /** Ignore later saves and wait for every write or delete already in flight. */
  async close(): Promise<void> {
    this.closed = true;
    await Promise.allSettled([...this.inflight]);
  }
}

/**
 * Knowledge profile of one user profile: a single file (<dataDir>/profiles/<id>/knowledge.json),
 * loaded at startup and kept in memory. A corrupt file is quarantined (with a warning) and the
 * profile starts empty. Saves are debounced; flush() writes pending changes. The merge rules are
 * KnowledgeService's; this store only holds and persists the file.
 */
import { join } from 'node:path';
import { emptyKnowledgeFile, knowledgeFileSchema, type KnowledgeFile } from '@codesplainer/shared';
import type { Logger } from '../log';
import { loadJsonFile, settled, writeJsonSerialized } from './atomic';

export class KnowledgeStore {
  private file: KnowledgeFile;
  private timer: NodeJS.Timeout | undefined;
  private closed = false;

  private constructor(
    readonly path: string,
    private readonly log: Logger,
    private readonly debounceMs: number,
    file: KnowledgeFile,
  ) {
    this.file = file;
  }

  static async open(
    profileDir: string,
    log: Logger,
    opts: { debounceMs?: number } = {},
  ): Promise<KnowledgeStore> {
    const path = join(profileDir, 'knowledge.json');
    const loaded = await loadJsonFile(path, (raw) => knowledgeFileSchema.parse(raw), log);
    return new KnowledgeStore(path, log, opts.debounceMs ?? 300, loaded ?? emptyKnowledgeFile());
  }

  /** The live file (mutated only by KnowledgeService, followed by save()). */
  get(): KnowledgeFile {
    return this.file;
  }

  /** Swap the whole file (KnowledgeService commits a changed copy). */
  set(file: KnowledgeFile): void {
    this.file = file;
  }

  /** Schedule a debounced write. */
  save(): void {
    if (this.closed) return;
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      this.timer = undefined;
      void this.write().catch((e: unknown) => this.log.error('Could not save knowledge.json', e));
    }, this.debounceMs);
    this.timer.unref();
  }

  private write(): Promise<void> {
    if (this.closed) return Promise.resolve();
    return writeJsonSerialized(this.path, this.file, false);
  }

  /** Write a pending change now and wait for writes in flight. */
  async flush(): Promise<void> {
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = undefined;
      await this.write().catch((e: unknown) => this.log.error('Could not save knowledge.json', e));
    }
    await settled(this.path);
  }

  /** Flush, then ignore further saves. */
  async close(): Promise<void> {
    await this.flush();
    this.closed = true;
  }
}

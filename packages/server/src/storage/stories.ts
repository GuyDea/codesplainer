/**
 * Story repository of one user profile: one file per story
 * (<dataDir>/profiles/<profileId>/stories/<id>.json), all loaded at startup and kept in memory.
 * Same behaviour as ConversationStore (debounced saves, quarantine, flush/close); a story whose
 * `profileId` doesn't match its directory is quarantined too.
 */
import { mkdir, readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { SAFE_ID, storySchema, type Story } from '@codesplainer/shared';
import type { Logger } from '../log';
import { quarantine, removeFileSerialized, settled, writeFileSerialized } from './atomic';

const LOAD_CONCURRENCY = 16;

export class StoryStore {
  private readonly items = new Map<string, Story>();
  private readonly timers = new Map<string, NodeJS.Timeout>();
  private readonly writes = new Set<Promise<void>>();
  private closed = false;

  private constructor(
    readonly dir: string,
    readonly profileId: string,
    private readonly log: Logger,
    private readonly debounceMs: number,
  ) {}

  static async open(
    profileDir: string,
    profileId: string,
    log: Logger,
    opts: { debounceMs?: number } = {},
  ): Promise<StoryStore> {
    const store = new StoryStore(
      join(profileDir, 'stories'),
      profileId,
      log,
      opts.debounceMs ?? 300,
    );
    await mkdir(store.dir, { recursive: true, mode: 0o700 });
    await store.loadAll();
    return store;
  }

  private fileOf(id: string): string {
    return join(this.dir, `${id}.json`);
  }

  private async loadAll(): Promise<void> {
    const names = (await readdir(this.dir)).filter((n) => n.endsWith('.json'));
    let index = 0;
    const worker = async () => {
      while (index < names.length) {
        const name = names[index++] as string;
        await this.loadOne(name);
      }
    };
    await Promise.all(Array.from({ length: Math.min(LOAD_CONCURRENCY, names.length) }, worker));
  }

  private async loadOne(name: string): Promise<void> {
    const path = join(this.dir, name);
    const rel = `profiles/${this.profileId}/stories/${name}`;
    let reason: string;
    try {
      const raw = JSON.parse(await readFile(path, 'utf8')) as unknown;
      const parsed = storySchema.safeParse(raw);
      if (
        parsed.success &&
        SAFE_ID.test(parsed.data.id) &&
        parsed.data.profileId === this.profileId
      ) {
        const story = parsed.data;
        if (this.items.has(story.id)) {
          this.log.warn(`${rel}: duplicate story id ${story.id}, skipped.`);
          return;
        }
        this.items.set(story.id, story);
        if (name !== `${story.id}.json`) {
          await this.saveNow(story.id);
          await removeFileSerialized(path);
        }
        return;
      }
      reason = !parsed.success
        ? (parsed.error.issues[0]?.message ?? 'invalid')
        : parsed.data.profileId !== this.profileId
          ? 'belongs to another profile'
          : 'invalid id';
    } catch (e) {
      reason = e instanceof Error ? e.message : String(e);
    }
    const moved = await quarantine(path);
    this.log.warn(`${rel} is corrupted (${reason}); ${moved ? 'moved it aside' : 'skipped it'}.`);
  }

  all(): Story[] {
    return [...this.items.values()];
  }

  get(id: string): Story | undefined {
    return this.items.get(id);
  }

  /** Add a new story (saved right away). */
  async add(story: Story): Promise<void> {
    if (!SAFE_ID.test(story.id)) throw new Error(`Invalid story id: ${story.id}`);
    if (this.closed) throw new Error('The story store is closed.');
    this.items.set(story.id, story);
    await this.saveNow(story.id);
  }

  /** Swap the stored object (transaction rollback). No save is scheduled. */
  replace(id: string, story: Story): void {
    if (this.items.has(id)) this.items.set(id, story);
  }

  /** Schedule a debounced save of a (mutated) story. */
  save(id: string): void {
    if (this.closed || !this.items.has(id)) return;
    const existing = this.timers.get(id);
    if (existing) clearTimeout(existing);
    const timer = setTimeout(() => {
      this.timers.delete(id);
      void this.saveNow(id).catch((e: unknown) => this.log.error(`Could not save story ${id}`, e));
    }, this.debounceMs);
    timer.unref();
    this.timers.set(id, timer);
  }

  /** Write a story now (cancels a pending debounced save). */
  saveNow(id: string): Promise<void> {
    const timer = this.timers.get(id);
    if (timer) {
      clearTimeout(timer);
      this.timers.delete(id);
    }
    const story = this.items.get(id);
    if (!story || this.closed) return Promise.resolve();
    const write = writeFileSerialized(this.fileOf(id), JSON.stringify(story));
    this.writes.add(write);
    const done = () => this.writes.delete(write);
    write.then(done, done);
    return write;
  }

  async delete(id: string): Promise<boolean> {
    const timer = this.timers.get(id);
    if (timer) clearTimeout(timer);
    this.timers.delete(id);
    const existed = this.items.delete(id);
    if (SAFE_ID.test(id)) await removeFileSerialized(this.fileOf(id));
    return existed;
  }

  /** Write every pending change and wait for in-flight writes. */
  async flush(): Promise<void> {
    const pending = [...this.timers.keys()];
    await Promise.allSettled(pending.map((id) => this.saveNow(id)));
    await Promise.allSettled([...this.writes]);
    await Promise.all([...this.items.keys()].map((id) => settled(this.fileOf(id))));
  }

  /** Flush, then ignore further saves. */
  async close(): Promise<void> {
    await this.flush();
    this.closed = true;
  }
}

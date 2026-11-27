/**
 * Local user profiles: the registry (<dataDir>/profiles.json) and one ProfileSpace per profile
 * (<dataDir>/profiles/<id>/: stories, raw story outputs and the knowledge profile). Profiles are a convenience, not a
 * security boundary.
 *
 * Missing registry → a "Default" profile is created. Corrupt registry → quarantined and rebuilt
 * from the existing profiles/<id>/ directories (or Default when there are none).
 */
import { mkdir, readdir, stat } from 'node:fs/promises';
import { join } from 'node:path';
import {
  DEFAULT_PROFILE_ID,
  DEFAULT_PROFILE_NAME,
  PROFILES_FORMAT,
  SAFE_ID,
  profilesFileSchema,
  type ProfilesFile,
  type UserProfile,
} from '@codesplainer/shared';
import type { Logger } from '../log';
import { nowIso } from '../time';
import { loadJsonFile, writeJsonSerialized } from './atomic';
import { KnowledgeStore } from './knowledge';
import { RunStore } from './runs';
import { StoryStore } from './stories';

export interface ProfileSpace {
  id: string;
  dir: string;
  stories: StoryStore;
  runs: RunStore;
  knowledge: KnowledgeStore;
}

async function exists(path: string): Promise<boolean> {
  try {
    await stat(path);
    return true;
  } catch {
    return false;
  }
}

export class ProfileStore {
  private file: ProfilesFile;
  private readonly spaces = new Map<string, ProfileSpace>();

  private constructor(
    readonly dataDir: string,
    private readonly log: Logger,
    private readonly debounceMs: number,
    file: ProfilesFile,
  ) {
    this.file = file;
  }

  get root(): string {
    return join(this.dataDir, 'profiles');
  }

  private get path(): string {
    return join(this.dataDir, 'profiles.json');
  }

  static async open(
    dataDir: string,
    log: Logger,
    opts: { debounceMs?: number } = {},
  ): Promise<ProfileStore> {
    const path = join(dataDir, 'profiles.json');
    const existed = await exists(path);
    const loaded = await loadJsonFile(path, (raw) => profilesFileSchema.parse(raw), log);
    const store = new ProfileStore(
      dataDir,
      log,
      opts.debounceMs ?? 300,
      loaded ?? (await ProfileStore.rebuild(dataDir, existed)),
    );
    await mkdir(store.root, { recursive: true, mode: 0o700 });
    if (!store.file.profiles.some((p) => p.id === store.file.lastUsedId)) {
      store.file.lastUsedId = (store.file.profiles[0] as UserProfile).id;
    }
    if (!loaded) await store.write();
    for (const p of store.file.profiles) store.spaces.set(p.id, await store.openSpace(p.id));
    return store;
  }

  /** A fresh registry: Default, or (after corruption) one entry per profiles/<id>/ directory. */
  private static async rebuild(dataDir: string, corrupt: boolean): Promise<ProfilesFile> {
    const now = nowIso();
    const profiles: UserProfile[] = [];
    if (corrupt) {
      const names = await readdir(join(dataDir, 'profiles')).catch(() => [] as string[]);
      for (const name of names.sort()) {
        if (!SAFE_ID.test(name)) continue;
        const s = await stat(join(dataDir, 'profiles', name)).catch(() => undefined);
        if (!s?.isDirectory()) continue;
        profiles.push({
          id: name,
          name: name === DEFAULT_PROFILE_ID ? DEFAULT_PROFILE_NAME : name.slice(0, 60),
          createdAt: now,
          updatedAt: now,
        });
      }
    }
    if (!profiles.length)
      profiles.push({
        id: DEFAULT_PROFILE_ID,
        name: DEFAULT_PROFILE_NAME,
        createdAt: now,
        updatedAt: now,
      });
    const lastUsedId = profiles.some((p) => p.id === DEFAULT_PROFILE_ID)
      ? DEFAULT_PROFILE_ID
      : (profiles[0] as UserProfile).id;
    return { format: PROFILES_FORMAT, version: 1, lastUsedId, profiles };
  }

  private write(): Promise<void> {
    return writeJsonSerialized(this.path, this.file);
  }

  dirOf(id: string): string {
    if (!SAFE_ID.test(id)) throw new Error(`Invalid profile id: ${id}`);
    return join(this.root, id);
  }

  private async openSpace(id: string): Promise<ProfileSpace> {
    const dir = this.dirOf(id);
    await mkdir(dir, { recursive: true, mode: 0o700 });
    return {
      id,
      dir,
      stories: await StoryStore.open(dir, id, this.log, { debounceMs: this.debounceMs }),
      runs: new RunStore(join(dir, 'runs')),
      knowledge: await KnowledgeStore.open(dir, this.log, { debounceMs: this.debounceMs }),
    };
  }

  // ---- registry ------------------------------------------------------------------------------

  list(): UserProfile[] {
    return this.file.profiles.map((p) => ({ ...p }));
  }

  get(id: string): UserProfile | undefined {
    return this.file.profiles.find((p) => p.id === id);
  }

  get lastUsedId(): string {
    return this.file.lastUsedId;
  }

  async setLastUsed(id: string): Promise<void> {
    if (!this.get(id) || this.file.lastUsedId === id) return;
    this.file.lastUsedId = id;
    await this.write();
  }

  /** Register a profile and open its space. */
  async create(profile: UserProfile): Promise<ProfileSpace> {
    this.file.profiles.push(profile);
    await this.write();
    const space = await this.openSpace(profile.id);
    this.spaces.set(profile.id, space);
    return space;
  }

  async rename(id: string, name: string): Promise<UserProfile | undefined> {
    const p = this.get(id);
    if (!p) return undefined;
    p.name = name;
    p.updatedAt = nowIso();
    await this.write();
    return { ...p };
  }

  /** Drop a profile from the registry; lastUsedId moves to the first remaining one. */
  async remove(id: string): Promise<void> {
    this.file.profiles = this.file.profiles.filter((p) => p.id !== id);
    if (this.file.lastUsedId === id)
      this.file.lastUsedId = (this.file.profiles[0] as UserProfile).id;
    await this.write();
  }

  // ---- spaces --------------------------------------------------------------------------------

  /** The attached space of a registered profile. */
  space(id: string): ProfileSpace | undefined {
    return this.spaces.get(id);
  }

  allSpaces(): ProfileSpace[] {
    return [...this.spaces.values()];
  }

  /** Detach a space (profile deletion): lookups by id fail from now on. */
  detach(id: string): ProfileSpace | undefined {
    const space = this.spaces.get(id);
    this.spaces.delete(id);
    return space;
  }

  /** Re-open a space from disk and attach it (failed deletion). */
  async reopen(id: string): Promise<ProfileSpace> {
    const space = await this.openSpace(id);
    this.spaces.set(id, space);
    return space;
  }

  async flush(): Promise<void> {
    await Promise.allSettled(
      this.allSpaces().flatMap((s) => [s.stories.flush(), s.knowledge.flush()]),
    );
  }

  async close(): Promise<void> {
    await Promise.allSettled(
      this.allSpaces().flatMap((s) => [s.stories.close(), s.knowledge.close()]),
    );
  }
}

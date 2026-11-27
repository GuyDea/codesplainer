/**
 * ProfileService: local user profiles (list, create, rename, activate, delete). Profiles keep
 * learning progress apart; they have no password and are not a security boundary.
 *
 * Delete order (so nothing recreates the directory): detach the space (requests and running jobs
 * stop finding it) → stop its jobs in memory → close its stores (RunStore.close() awaits writes in
 * flight) → rm -r → drop it from the registry. If rm fails the space is reopened from disk.
 * The rm also removes the scratch folders of the profile's general stories (profiles/<id>/scratch).
 */
import { rm } from 'node:fs/promises';
import { relative, isAbsolute } from 'node:path';
import { MAX_PROFILES, type ProfilesResponse, type UserProfile } from '@codesplainer/shared';
import { HttpError, conflict, notFound } from '../errors';
import type { EventBus } from '../events';
import { newId } from '../ids';
import type { Logger } from '../log';
import type { ProfileStore } from '../storage/profiles';
import type { StoryRunner } from '../stories/runner';
import { nowIso } from '../time';

export interface ProfileServiceDeps {
  profiles: ProfileStore;
  runner: StoryRunner;
  bus: EventBus;
  log: Logger;
  /** Directory removal (tests stub failures). */
  removeDir?: (path: string) => Promise<void>;
}

export class ProfileService {
  constructor(private readonly deps: ProfileServiceDeps) {}

  list(): ProfilesResponse {
    return { profiles: this.deps.profiles.list(), lastUsedId: this.deps.profiles.lastUsedId };
  }

  private changed(): void {
    this.deps.bus.emit({ type: 'profiles.updated', ...this.list() });
  }

  private profile(id: string): UserProfile {
    const p = this.deps.profiles.get(id);
    if (!p) throw notFound('Profile');
    return p;
  }

  async create(name: string): Promise<UserProfile> {
    if (this.deps.profiles.list().length >= MAX_PROFILES)
      throw conflict(`There can be at most ${MAX_PROFILES} profiles.`);
    const now = nowIso();
    const profile: UserProfile = { id: newId(), name, createdAt: now, updatedAt: now };
    await this.deps.profiles.create(profile);
    this.changed();
    return profile;
  }

  async rename(id: string, name: string): Promise<UserProfile> {
    this.profile(id);
    const p = await this.deps.profiles.rename(id, name);
    if (!p) throw notFound('Profile');
    this.changed();
    return p;
  }

  async activate(id: string): Promise<void> {
    this.profile(id);
    await this.deps.profiles.setLastUsed(id);
    this.changed();
  }

  async remove(id: string): Promise<void> {
    this.profile(id);
    const store = this.deps.profiles;
    if (store.list().length <= 1) throw conflict("The last profile can't be deleted.");
    const dir = store.dirOf(id);
    const rel = relative(store.root, dir);
    if (!rel || rel.startsWith('..') || isAbsolute(rel)) throw new Error('Unsafe profile path.');
    const space = store.detach(id);
    if (space) {
      for (const story of space.stories.all()) this.deps.runner.stopStory(story);
      await space.stories.close();
      await space.knowledge.close();
      await space.runs.close();
    }
    try {
      await (this.deps.removeDir ?? ((p) => rm(p, { recursive: true, force: true })))(dir);
    } catch (e) {
      this.deps.log.error(`Could not delete the folder of profile ${id}`, e);
      await store
        .reopen(id)
        .catch((err: unknown) => this.deps.log.error(`Could not reopen profile ${id}`, err));
      throw new HttpError(500, 'internal_error', 'Could not delete the profile folder. Try again.');
    }
    await store.remove(id);
    this.changed();
  }
}

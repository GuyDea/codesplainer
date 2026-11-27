/**
 * Scratch folders of general stories: profiles/<pid>/scratch/<storyId>/ holds only a README.md.
 * Agent CLIs need a working directory; a general story has no workspace, so its runs use this
 * empty folder (alias "notes") with the unchanged read-only tool configuration. The folder is
 * deleted with the story, and with the profile (it lives inside the profile directory).
 *
 * Directories are created one level at a time (never recursively), so a run that starts while its
 * profile is being deleted can't recreate the profile directory.
 */
import { mkdir, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { SAFE_ID } from '@codesplainer/shared';
import type { ProfileSpace } from '../storage/profiles';

export const SCRATCH_ALIAS = 'notes';
export const SCRATCH_README =
  'This folder is intentionally empty. Codesplainer runs agents here for general learning stories.\n';

const code = (e: unknown) => (e as NodeJS.ErrnoException | undefined)?.code;

export function scratchDir(space: Pick<ProfileSpace, 'dir'>, storyId: string): string {
  if (!SAFE_ID.test(storyId)) throw new Error(`Invalid story id: ${storyId}`);
  return join(space.dir, 'scratch', storyId);
}

async function mkdirOnce(path: string): Promise<void> {
  try {
    await mkdir(path, { mode: 0o700 });
  } catch (e) {
    if (code(e) !== 'EEXIST') throw e;
  }
}

/** Create the story's scratch folder with its README (idempotent); returns its path. */
export async function ensureScratch(
  space: Pick<ProfileSpace, 'dir'>,
  storyId: string,
): Promise<string> {
  const dir = scratchDir(space, storyId);
  await mkdirOnce(join(space.dir, 'scratch'));
  await mkdirOnce(dir);
  try {
    await writeFile(join(dir, 'README.md'), SCRATCH_README, { flag: 'wx', mode: 0o600 });
  } catch (e) {
    if (code(e) !== 'EEXIST') throw e;
  }
  return dir;
}

export async function removeScratch(
  space: Pick<ProfileSpace, 'dir'>,
  storyId: string,
): Promise<void> {
  await rm(scratchDir(space, storyId), { recursive: true, force: true });
}

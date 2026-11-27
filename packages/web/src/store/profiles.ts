/**
 * Local user profiles in the client: the active profile (localStorage, sent with every request),
 * switching (clears story state, reconnects the event stream), management and recovery when the
 * active profile was deleted in another window. Profiles have no password.
 */
import type { UserProfile } from '@codesplainer/shared';
import { api, onUnknownProfile, setActiveProfile } from '../lib/api';
import { currentRoute, navigate, routes } from '../lib/router';
import { profileKey, readString, STORAGE_KEYS, writeString } from '../lib/storage';
import { getState, setState } from './store';
import { clearProfileData } from './storyReducers';
import { reportError, toast } from './ui';

/** Names of every profile seen (the toast after a deletion still knows the old name). */
const knownNames = new Map<string, string>();
const remember = (profiles: UserProfile[]) => {
  for (const p of profiles) knownNames.set(p.id, p.name);
};

/** Set by session.ts: reconnect the event stream for the active profile. */
let restartEvents: () => void = () => undefined;
export function setEventsRestarter(fn: () => void): void {
  restartEvents = fn;
}

function loadAskMode(profileId: string): 'diagram' | 'story' {
  return readString(profileKey('askMode', profileId)) === 'story' ? 'story' : 'diagram';
}

function adopt(profileId: string): void {
  setActiveProfile(profileId);
  writeString(STORAGE_KEYS.profile, profileId);
  setState((s) => ({
    ...clearProfileData(s, profileId),
    askMode: loadAskMode(profileId),
    skipWarmUp: readString(profileKey('skipWarmUp', profileId)) === '1',
    calibrationCursor: {},
    quizDrafts: {},
  }));
}

/** Boot: the stored profile when it still exists, else the server's last used one. */
export async function loadProfiles(): Promise<void> {
  const { profiles, lastUsedId } = await api.listProfiles();
  remember(profiles);
  const stored = readString(STORAGE_KEYS.profile);
  const active = profiles.find((p) => p.id === stored)?.id ?? lastUsedId ?? profiles[0]?.id;
  setState({ profiles, profilesLastUsedId: lastUsedId });
  if (active && active !== getState().profileId) adopt(active);
}

const onStoryOrKnowledgeRoute = () => {
  const name = currentRoute().name;
  return name === 'story' || name === 'stories' || name === 'knowledge';
};

/** Make another profile active (no password: profiles are not private). */
export async function switchProfile(id: string): Promise<void> {
  if (id === getState().profileId) return;
  adopt(id);
  restartEvents();
  if (onStoryOrKnowledgeRoute()) navigate(routes.home());
  try {
    await api.activateProfile(id);
  } catch (err) {
    reportError(err, "Couldn't switch the profile");
  }
}

export function setAskMode(askMode: 'diagram' | 'story'): void {
  const profileId = getState().profileId;
  setState({ askMode });
  if (profileId) writeString(profileKey('askMode', profileId), askMode);
}

/** "Skip the warm-up questions" on the workspace ask bar (per profile). */
export function setSkipWarmUp(skipWarmUp: boolean): void {
  const profileId = getState().profileId;
  setState({ skipWarmUp });
  if (profileId) writeString(profileKey('skipWarmUp', profileId), skipWarmUp ? '1' : '0');
}

export async function createProfile(name: string): Promise<UserProfile | null> {
  try {
    const profile = await api.createProfile(name);
    remember([profile]);
    setState((s) => ({
      profiles: s.profiles.some((p) => p.id === profile.id) ? s.profiles : [...s.profiles, profile],
    }));
    return profile;
  } catch (err) {
    reportError(err, "Couldn't create the profile");
    return null;
  }
}

export async function renameProfile(id: string, name: string): Promise<void> {
  try {
    const profile = await api.renameProfile(id, name);
    remember([profile]);
    setState((s) => ({ profiles: s.profiles.map((p) => (p.id === id ? profile : p)) }));
  } catch (err) {
    reportError(err, "Couldn't rename the profile");
  }
}

export async function deleteProfile(id: string): Promise<boolean> {
  try {
    await api.deleteProfile(id);
    const { profiles, lastUsedId } = await api.listProfiles();
    setState({ profiles, profilesLastUsedId: lastUsedId });
    if (getState().profileId === id) {
      const next = profiles.find((p) => p.id === lastUsedId) ?? profiles[0];
      if (next) await switchProfile(next.id);
    }
    return true;
  } catch (err) {
    reportError(err, "Couldn't delete the profile");
    return false;
  }
}

let recovering = false;

/**
 * The active profile no longer exists (deleted in another window or tab): switch to the server's
 * last used profile and say so. A burst of errors triggers one switch.
 */
export async function recoverProfile(): Promise<void> {
  if (recovering) return;
  recovering = true;
  try {
    const oldId = getState().profileId;
    const oldName = (oldId && knownNames.get(oldId)) ?? 'unknown';
    const { profiles, lastUsedId } = await api.listProfiles();
    remember(profiles);
    setState({ profiles, profilesLastUsedId: lastUsedId });
    if (profiles.some((p) => p.id === getState().profileId)) return;
    const next = profiles.find((p) => p.id === lastUsedId) ?? profiles[0];
    if (!next) return;
    await switchProfile(next.id);
    toast({
      title: `Profile “${oldName}” was deleted. Switched to “${next.name}”.`,
    });
  } catch (err) {
    reportError(err, "Couldn't load the profiles");
  } finally {
    recovering = false;
  }
}

onUnknownProfile(() => void recoverProfile());

/** Profile switching and recovery in the client store. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PROFILE_HEADER } from '@codesplainer/shared';
import { getActiveProfile, setActiveProfile } from '../src/lib/api';
import { STORAGE_KEYS } from '../src/lib/storage';
import { getState, setState } from '../src/store';
import { handleServerEvent } from '../src/store/session';
import { loadProfiles, recoverProfile, switchProfile } from '../src/store/profiles';
import { initialDataState } from '../src/store/reducers';
import { AT, storyView } from './story/fixtures';

const profile = (id: string, name = id) => ({ id, name, createdAt: AT, updatedAt: AT });
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

let fetchMock: ReturnType<typeof vi.fn>;

beforeEach(() => {
  fetchMock = vi.fn();
  vi.stubGlobal('fetch', fetchMock);
  localStorage.clear();
  setState({ ...initialDataState(), toasts: [] });
  setActiveProfile(null);
});

afterEach(() => {
  vi.unstubAllGlobals();
  setActiveProfile(null);
});

describe('profiles in the client', () => {
  it('boots with the stored profile when it still exists, else the server default', async () => {
    localStorage.setItem(STORAGE_KEYS.profile, 'bob');
    fetchMock.mockImplementation(async () =>
      json({ profiles: [profile('default'), profile('bob')], lastUsedId: 'default' }),
    );
    await loadProfiles();
    expect(getState().profileId).toBe('bob');
    expect(getActiveProfile()).toBe('bob');
    setState({ profileId: null });
    localStorage.setItem(STORAGE_KEYS.profile, 'gone');
    await loadProfiles();
    expect(getState().profileId).toBe('default');
  });

  it('switching clears story state and stores the choice', async () => {
    setState({
      profileId: 'default',
      storyId: 's1',
      story: storyView({ id: 's1' }),
      profiles: [profile('default'), profile('bob')],
    });
    fetchMock.mockImplementation(async () => json({ ok: true }));
    await switchProfile('bob');
    expect(getState()).toMatchObject({
      profileId: 'bob',
      storyId: null,
      story: null,
      storySummaries: [],
    });
    expect(localStorage.getItem(STORAGE_KEYS.profile)).toBe('bob');
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('/api/profiles/bob/activate');
    expect((init.headers as Record<string, string>)[PROFILE_HEADER]).toBe('bob');
  });

  it('a profiles.updated event without the active profile switches to lastUsedId with a toast', async () => {
    fetchMock.mockImplementation(async () =>
      json({ profiles: [profile('gone', 'Gone'), profile('default')], lastUsedId: 'gone' }),
    );
    await loadProfiles();
    expect(getState().profileId).toBe('gone');
    fetchMock.mockImplementation(async (url: string) =>
      url === '/api/profiles'
        ? json({ profiles: [profile('default', 'Default')], lastUsedId: 'default' })
        : json({ ok: true }),
    );
    handleServerEvent({
      type: 'profiles.updated',
      profiles: [profile('default', 'Default')],
      lastUsedId: 'default',
    });
    await vi.waitFor(() => expect(getState().toasts).toHaveLength(1));
    expect(getState().profileId).toBe('default');
    expect(getState().toasts.map((t) => t.title)).toContain(
      'Profile “Gone” was deleted. Switched to “Default”.',
    );
  });

  it('a burst of unknown_profile errors triggers one switch', async () => {
    setState({ profileId: 'gone', profiles: [profile('gone', 'Gone')] });
    let lists = 0;
    fetchMock.mockImplementation(async (url: string) => {
      if (url === '/api/profiles') {
        lists++;
        await new Promise((r) => setTimeout(r, 10));
        return json({ profiles: [profile('default', 'Default')], lastUsedId: 'default' });
      }
      return json({ ok: true });
    });
    await Promise.all([recoverProfile(), recoverProfile(), recoverProfile()]);
    expect(lists).toBe(1);
    expect(getState().profileId).toBe('default');
  });
});

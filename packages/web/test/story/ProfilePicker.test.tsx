import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PROFILES_NOTICE, summarizeStory } from '@codesplainer/shared';
import { ProfilePicker } from '../../src/app/ProfilePicker';
import { ProfilesDialog } from '../../src/dialogs/ProfilesDialog';
import { setActiveProfile } from '../../src/lib/api';
import { getState, setState } from '../../src/store';
import { initialDataState } from '../../src/store/reducers';
import { startEvents, stopEvents } from '../../src/store/session';
import { AT, storyView } from './fixtures';

const profile = (id: string, name: string) => ({ id, name, createdAt: AT, updatedAt: AT });
const json = (body: unknown) =>
  new Response(JSON.stringify(body), { headers: { 'content-type': 'application/json' } });

class FakeEventSource {
  static urls: string[] = [];
  onopen: (() => void) | null = null;
  onerror: (() => void) | null = null;
  constructor(readonly url: string) {
    FakeEventSource.urls.push(url);
  }
  addEventListener() {}
  close() {}
}

beforeEach(() => {
  FakeEventSource.urls = [];
  vi.stubGlobal('EventSource', FakeEventSource);
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => json({ ok: true, stories: [] })),
  );
  localStorage.clear();
  window.location.hash = '#/s/s1';
  setActiveProfile('default');
  setState({
    ...initialDataState(),
    toasts: [],
    profiles: [profile('default', 'Default'), profile('bob', 'Bob')],
    profileId: 'default',
    storyId: 's1',
    story: storyView({ id: 's1' }),
    storySummaries: [summarizeStory(storyView({ id: 's1' }))],
  });
});
afterEach(() => {
  cleanup();
  stopEvents();
  vi.unstubAllGlobals();
  setActiveProfile(null);
  window.location.hash = '';
});

describe('ProfilePicker', () => {
  it('says profiles have no password, in the picker and in the dialog', () => {
    render(<ProfilePicker />);
    const trigger = screen.getByRole('button', { name: 'Profile: Default' });
    expect(trigger.getAttribute('title')).toBe(PROFILES_NOTICE);
    fireEvent.click(trigger);
    expect(screen.getByText(PROFILES_NOTICE)).toBeTruthy();
    cleanup();
    render(<ProfilesDialog onClose={() => undefined} />);
    expect(screen.getByText(PROFILES_NOTICE)).toBeTruthy();
  });

  it('switching clears story state, reconnects events for the new profile and leaves story routes', async () => {
    startEvents();
    expect(FakeEventSource.urls.at(-1)).toBe('/api/events?profile=default');
    render(<ProfilePicker />);
    fireEvent.click(screen.getByRole('button', { name: 'Profile: Default' }));
    await act(async () => {
      fireEvent.click(screen.getByRole('menuitem', { name: /Bob/ }));
    });
    expect(getState()).toMatchObject({
      profileId: 'bob',
      storyId: null,
      story: null,
      storySummaries: [],
    });
    expect(FakeEventSource.urls.at(-1)).toBe('/api/events?profile=bob');
    expect(window.location.hash).toBe('#/');
  });
});

import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { summarizeStory, toStoryExport, type Story } from '@codesplainer/shared';
import { ImportDialog } from '../../src/dialogs/ImportDialog';
import { setActiveProfile } from '../../src/lib/api';
import { setState } from '../../src/store';
import { initialDataState } from '../../src/store/reducers';
import { chapter, storyView } from '../story/fixtures';

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

const asStory = (patch: Parameters<typeof storyView>[0]) =>
  storyView({ chapters: [chapter(), chapter()], ...patch }) as unknown as Story;

let calls: { url: string; body: unknown }[] = [];

beforeEach(() => {
  calls = [];
  window.location.hash = '#/';
  setActiveProfile('default');
  setState({ ...initialDataState(), toasts: [] });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  setActiveProfile(null);
  window.location.hash = '';
});

function stubImport(response: unknown) {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      calls.push({ url, body: init?.body ? JSON.parse(String(init.body)) : undefined });
      return json(response);
    }),
  );
}

const fileOf = (data: unknown, name = 'topic.codesplainer-story.json') =>
  new File([JSON.stringify(data)], name, { type: 'application/json' });

describe('ImportDialog: general story files (M4)', () => {
  it('skips the workspace and folder step, submits only { data } and opens the story', async () => {
    const general = asStory({ kind: 'general', workspaceId: null, title: 'Jet engines' });
    const data = toStoryExport(general, null);
    const imported = summarizeStory(storyView({ id: 'new1', kind: 'general', workspaceId: null }));
    stubImport({ workspace: null, conversations: [], stories: [imported] });
    const onClose = vi.fn();
    render(<ImportDialog initialFile={fileOf(data)} onClose={onClose} />);
    await screen.findByText('Story · 2 chapters · General topic');
    expect(screen.queryByLabelText('Import into')).toBeNull();
    expect(screen.queryByText('Where are these folders on this machine?')).toBeNull();
    expect(screen.getByText(/needs no workspace/)).toBeTruthy();
    const button = screen.getByRole('button', { name: 'Import' });
    expect((button as HTMLButtonElement).disabled).toBe(false);
    await act(async () => {
      fireEvent.click(button);
    });
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    const post = calls.find((c) => c.url.endsWith('/api/import'));
    expect(post?.body).toEqual({ data: JSON.parse(JSON.stringify(data)) });
    expect(window.location.hash).toBe('#/s/new1');
  });

  it('a code story file still asks where its folders are', async () => {
    const code = asStory({ kind: 'code', workspaceId: 'w1' });
    const data = toStoryExport(code, { name: 'Demo', folders: [{ alias: 'demo', path: '/x' }] });
    stubImport({ ok: true });
    render(<ImportDialog initialFile={fileOf(data)} onClose={() => undefined} />);
    await screen.findByText('Story · 2 chapters');
    expect(screen.getByLabelText('Import into')).toBeTruthy();
    expect(screen.getByText('Where are these folders on this machine?')).toBeTruthy();
    expect(screen.queryByText(/General topic/)).toBeNull();
  });
});

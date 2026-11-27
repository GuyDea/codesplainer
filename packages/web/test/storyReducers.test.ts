import { describe, expect, it } from 'vitest';
import type { ServerEvent } from '@codesplainer/shared';
import { initialDataState } from '../src/store/reducers';
import { applyChangeSet, applyFetchedStory, reduceStoryEvent } from '../src/store/storyReducers';
import type { DataState } from '../src/store/types';
import { AT, chapter, run, setFor, storyView } from './story/fixtures';

function base(patch: Partial<DataState> = {}): DataState {
  return { ...initialDataState(), profileId: 'default', ...patch };
}

describe('story sync', () => {
  const s1 = storyView({ id: 's1', revision: 3, chapters: [chapter({ id: 'c1' })] });
  const at = (revision: number, title = `rev ${revision}`) => ({
    ...structuredClone(s1),
    revision,
    title,
  });

  it('buffers change sets until the first fetch, then applies the newer ones in order', () => {
    let state = base({ storyId: 's1' });
    state = applyChangeSet(state, setFor(at(5))).state;
    state = applyChangeSet(state, setFor(at(4))).state;
    expect(state.storyBuffer).toHaveLength(2);
    state = applyFetchedStory(state, at(3));
    expect(state.story?.revision).toBe(5);
    expect(state.story?.title).toBe('rev 5');
    expect(state.storyBuffer).toEqual([]);
  });

  it('ignores old revisions (mutation response then the same SSE event is idempotent)', () => {
    let state = base({ storyId: 's1', story: at(3) });
    const set = setFor(at(4));
    state = applyChangeSet(state, set).state;
    const again = applyChangeSet(state, set);
    expect(again.state).toBe(state);
    expect(applyChangeSet(state, setFor(at(2))).state).toBe(state);
  });

  it('a gap applies the set and flags a refetch', () => {
    const state = base({ storyId: 's1', story: at(3) });
    const r = applyChangeSet(state, setFor(at(6)));
    expect(r.state.story?.revision).toBe(6);
    expect(r.state.storyStale).toBe(true);
    expect(r.effects).toEqual([{ type: 'story-stale', storyId: 's1' }]);
  });

  it('ignores other stories and other profiles', () => {
    const state = base({ storyId: 's1', story: at(3) });
    expect(applyChangeSet(state, { ...setFor(at(4)), storyId: 'other' }).state).toBe(state);
    expect(applyChangeSet(state, { ...setFor(at(4)), profileId: 'bob' }).state).toBe(state);
  });

  it('resets the live activity of a run on retry (attempt increase)', () => {
    const chRun = run({ id: 'r1', attempt: 1, status: 'error' });
    const story = storyView({
      id: 's1',
      revision: 1,
      chapters: [chapter({ id: 'c1', run: chRun })],
    });
    const item = { ts: AT, kind: 'tool' as const, text: 'x' };
    const state = base({ storyId: 's1', story, storyActivity: { r1: [item] } });
    const next = structuredClone(story);
    next.revision = 2;
    next.chapters[0]!.run = { ...chRun, attempt: 2, status: 'queued' };
    expect(applyChangeSet(state, setFor(next)).state.storyActivity.r1).toBeUndefined();
    const same = structuredClone(story);
    same.revision = 2;
    expect(applyChangeSet(state, setFor(same)).state.storyActivity.r1).toEqual([item]);
  });
});

describe('story events', () => {
  it('story.deleted removes the summary and marks the open story deleted', () => {
    const summary = {
      id: 's1',
      profileId: 'default',
      kind: 'code' as const,
      workspaceId: 'w1',
      title: 'T',
      question: 'Q',
      createdAt: AT,
      updatedAt: AT,
      chapterCount: 0,
      understoodCount: 0,
      verifiedCount: 0,
      runningCount: 0,
      status: 'outlining' as const,
    };
    const state = base({
      storyId: 's1',
      story: storyView({ id: 's1' }),
      storySummaries: [summary],
    });
    const r = reduceStoryEvent(state, {
      type: 'story.deleted',
      profileId: 'default',
      storyId: 's1',
      workspaceId: 'w1',
    })!;
    expect(r.state.storySummaries).toEqual([]);
    expect(r.state.story).toBeNull();
    expect(r.state.storyDeleted).toBe(true);
    expect(r.effects[0]).toMatchObject({ type: 'story-deleted', wasOpen: true });
  });

  it('profiles.updated without the active profile asks for a switch', () => {
    const state = base({ profileId: 'gone' });
    const event: ServerEvent = {
      type: 'profiles.updated',
      profiles: [{ id: 'default', name: 'Default', createdAt: AT, updatedAt: AT }],
      lastUsedId: 'default',
    };
    const r = reduceStoryEvent(state, event)!;
    expect(r.effects).toEqual([{ type: 'profile-missing' }]);
    expect(r.state.profiles).toHaveLength(1);
    expect(reduceStoryEvent(base(), event)!.effects).toEqual([]);
  });

  it('story.summary and story.activity are scoped to the active profile and story', () => {
    const state = base({ storyId: 's1' });
    const activity = {
      type: 'story.activity' as const,
      profileId: 'bob',
      storyId: 's1',
      runId: 'r',
      item: { ts: AT, kind: 'tool' as const, text: 'x' },
    };
    expect(reduceStoryEvent(state, activity)!.state).toBe(state);
    const mine = reduceStoryEvent(state, { ...activity, profileId: 'default' })!;
    expect(mine.state.storyActivity.r).toHaveLength(1);
  });
});

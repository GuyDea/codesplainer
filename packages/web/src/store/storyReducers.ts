/**
 * Pure reducers for story mode: revisioned change sets (SSE and mutation responses), fetched
 * stories, summaries, live activity and profiles.
 *
 * Sync rules: a change set for the open story is buffered while the first fetch is in flight;
 * revisions ≤ the current one are ignored (already applied); revision + 1 is applied; a larger
 * one is applied and marks the story stale (missed events → refetch).
 */
import {
  applyStoryChanges,
  mapRuns,
  type ActivityItem,
  type KnowledgeView,
  type ServerEvent,
  type StoryChangeSet,
  type StoryRun,
  type StorySummary,
  type StoryView,
} from '@codesplainer/shared';
import { appendActivity, mergeActivity } from './reducers';
import type { DataState } from './types';

export type StoryEffect =
  | { type: 'story-deleted'; storyId: string; workspaceId: string | null; wasOpen: boolean }
  | { type: 'story-stale'; storyId: string }
  | { type: 'knowledge-stale' }
  | { type: 'profile-missing' };

export interface StoryReduceResult {
  state: DataState;
  effects: StoryEffect[];
}

function runAttempts(story: StoryView | null): Map<string, number> {
  const out = new Map<string, number>();
  if (story)
    mapRuns(story, (run: StoryRun) => void out.set(run.id, run.attempt), { includeRecords: false });
  return out;
}

/** Drop the live activity of runs that started a new attempt (retry) or disappeared. */
function resetActivity(
  activity: Record<string, ActivityItem[]>,
  before: StoryView | null,
  after: StoryView,
): Record<string, ActivityItem[]> {
  const old = runAttempts(before);
  const next = runAttempts(after);
  let changed = false;
  const out = { ...activity };
  for (const id of Object.keys(activity)) {
    const a = next.get(id);
    if (a === undefined || (old.get(id) !== undefined && a > (old.get(id) as number))) {
      delete out[id];
      changed = true;
    }
  }
  return changed ? out : activity;
}

/** Apply one change set to the open story (see the sync rules above). */
export function applyChangeSet(state: DataState, set: StoryChangeSet): StoryReduceResult {
  if (set.storyId !== state.storyId || set.profileId !== state.profileId)
    return { state, effects: [] };
  if (state.storyDeleted) return { state, effects: [] };
  const story = state.story;
  if (!story) return { state: { ...state, storyBuffer: [...state.storyBuffer, set] }, effects: [] };
  if (set.revision <= story.revision) return { state, effects: [] };
  const next = applyStoryChanges(story, set);
  const gap = set.revision > story.revision + 1;
  return {
    state: {
      ...state,
      story: next,
      storyActivity: resetActivity(state.storyActivity, story, next),
      storyStale: state.storyStale || gap,
    },
    effects: gap ? [{ type: 'story-stale', storyId: set.storyId }] : [],
  };
}

/** A fetched story: applied when newer, then the buffered change sets on top. */
export function applyFetchedStory(state: DataState, view: StoryView): DataState {
  if (view.id !== state.storyId) return state;
  const current = state.story;
  let story = !current || view.revision >= current.revision ? view : current;
  for (const set of [...state.storyBuffer].sort((a, b) => a.revision - b.revision)) {
    if (set.storyId === story.id && set.revision > story.revision)
      story = applyStoryChanges(story, set);
  }
  return {
    ...state,
    story,
    storyBuffer: [],
    storyStale: false,
    storyActivity: resetActivity(state.storyActivity, current, story),
  };
}

export function upsertStorySummary(list: StorySummary[], incoming: StorySummary): StorySummary[] {
  const index = list.findIndex((s) => s.id === incoming.id);
  if (index >= 0 && incoming.updatedAt < (list[index] as StorySummary).updatedAt) return list;
  const next = index >= 0 ? list.map((s, i) => (i === index ? incoming : s)) : [...list, incoming];
  return next.sort((a, b) => (a.updatedAt < b.updatedAt ? 1 : a.updatedAt > b.updatedAt ? -1 : 0));
}

export function applyStoryActivity(state: DataState, runId: string, item: ActivityItem): DataState {
  const list = appendActivity(state.storyActivity[runId], item);
  if (list === state.storyActivity[runId]) return state;
  return { ...state, storyActivity: { ...state.storyActivity, [runId]: list } };
}

export function applyFetchedStoryActivity(
  state: DataState,
  runId: string,
  fetched: ActivityItem[],
): DataState {
  return {
    ...state,
    storyActivity: {
      ...state.storyActivity,
      [runId]: mergeActivity(state.storyActivity[runId], fetched),
    },
  };
}

/** Story and profile events (others are handled by reduceEvent). */
export function reduceStoryEvent(state: DataState, event: ServerEvent): StoryReduceResult | null {
  switch (event.type) {
    case 'story.changed': {
      const { type: _type, ...set } = event;
      return applyChangeSet(state, set);
    }
    case 'story.summary':
      if (event.profileId !== state.profileId) return { state, effects: [] };
      return {
        state: {
          ...state,
          storySummaries: upsertStorySummary(state.storySummaries, event.summary),
        },
        effects: [],
      };
    case 'story.activity':
      if (event.profileId !== state.profileId || event.storyId !== state.storyId)
        return { state, effects: [] };
      return { state: applyStoryActivity(state, event.runId, event.item), effects: [] };
    case 'story.deleted': {
      if (event.profileId !== state.profileId) return { state, effects: [] };
      const wasOpen = state.storyId === event.storyId;
      return {
        state: {
          ...state,
          storySummaries: state.storySummaries.filter((s) => s.id !== event.storyId),
          ...(wasOpen ? { story: null, storyBuffer: [], storyDeleted: true } : {}),
        },
        effects: [
          {
            type: 'story-deleted',
            storyId: event.storyId,
            workspaceId: event.workspaceId,
            wasOpen,
          },
        ],
      };
    }
    case 'knowledge.updated':
      // Only the revision travels: refetch when it is newer than what we have.
      if (event.profileId !== state.profileId) return { state, effects: [] };
      if (state.knowledge && event.revision <= state.knowledge.revision)
        return { state, effects: [] };
      return { state, effects: [{ type: 'knowledge-stale' }] };
    case 'profiles.updated': {
      const missing =
        state.profileId !== null && !event.profiles.some((p) => p.id === state.profileId);
      return {
        state: { ...state, profiles: event.profiles, profilesLastUsedId: event.lastUsedId },
        effects: missing ? [{ type: 'profile-missing' }] : [],
      };
    }
    default:
      return null;
  }
}

/** State reset when the active profile changes. */
export function clearProfileData(state: DataState, profileId: string | null): DataState {
  return {
    ...state,
    profileId,
    storySummaries: [],
    storySummariesLoaded: false,
    storyId: null,
    story: null,
    storyBuffer: [],
    storyStale: false,
    storyDeleted: false,
    storyActivity: {},
    knowledge: null,
  };
}

/**
 * A fetched knowledge profile replaces the held one, even with a lower revision: revisions start
 * again at 0 when `knowledge.json` was quarantined or replaced and the server restarted (the
 * reconnect refetch brings the new file). `loadKnowledge` drops responses of superseded requests.
 */
export function applyFetchedKnowledge(
  state: DataState,
  profileId: string,
  view: KnowledgeView,
): DataState {
  if (state.profileId !== profileId) return state;
  return { ...state, knowledge: view };
}

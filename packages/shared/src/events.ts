import type { ActivityItem, ConversationSummary, GraphEntry } from './conversation';
import type { UserProfile } from './profiles';
import type { ProviderInfo } from './providers';
import type { Settings } from './settings';
import type { StoryChangeSet, StorySummary } from './story';
import type { Workspace } from './workspace';

/**
 * Server-sent events on GET /api/events. Each SSE message has `event: <type>` and `data: <json>`.
 * The server sends `hello` on connect and a comment heartbeat every 20 s.
 * `graph.updated` carries the entry without `activity` and `session` (see stripGraphEntry);
 * live activity arrives as individual `graph.activity` events.
 *
 * Story events carry a `profileId` and are only delivered to streams opened with that profile
 * (`/api/events?profile=<id>`). `story.changed` is a revisioned change set (see story.ts).
 */
export type ServerEvent =
  | { type: 'hello'; version: string; serverTime: string }
  | { type: 'graph.updated'; conversationId: string; graph: GraphEntry }
  | { type: 'graph.activity'; conversationId: string; graphId: string; item: ActivityItem }
  | { type: 'graph.deleted'; conversationId: string; graphIds: string[] }
  | { type: 'conversation.updated'; conversation: ConversationSummary }
  | { type: 'conversation.deleted'; conversationId: string; workspaceId: string }
  | { type: 'workspace.updated'; workspace: Workspace }
  | { type: 'workspace.deleted'; workspaceId: string }
  | { type: 'providers.updated'; providers: ProviderInfo[] }
  | { type: 'settings.updated'; settings: Settings }
  | ({ type: 'story.changed' } & StoryChangeSet)
  | { type: 'story.summary'; profileId: string; summary: StorySummary }
  | {
      type: 'story.activity';
      profileId: string;
      storyId: string;
      runId: string;
      item: ActivityItem;
    }
  | { type: 'story.deleted'; profileId: string; storyId: string; workspaceId: string | null }
  /** The knowledge profile changed; clients refetch GET /api/knowledge when `revision` is newer. */
  | { type: 'knowledge.updated'; profileId: string; revision: number }
  | { type: 'profiles.updated'; profiles: UserProfile[]; lastUsedId: string };

export type ServerEventType = ServerEvent['type'];

export const SERVER_EVENT_TYPES: ServerEventType[] = [
  'hello',
  'graph.updated',
  'graph.activity',
  'graph.deleted',
  'conversation.updated',
  'conversation.deleted',
  'workspace.updated',
  'workspace.deleted',
  'providers.updated',
  'settings.updated',
  'story.changed',
  'story.summary',
  'story.activity',
  'story.deleted',
  'knowledge.updated',
  'profiles.updated',
];

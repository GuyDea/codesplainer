/** Live activity logs of running jobs (diagrams and story runs). */
import type { ActivityItem } from '@codesplainer/shared';
import type { ActivityInput } from '../agents/types';

export const LIVE_ACTIVITY_LIMIT = 300;
export const STORED_ACTIVITY_LIMIT = 100;
const MAX_ACTIVITY_TEXT = 2000;

export interface LiveRun {
  attempt: number;
  items: ActivityItem[];
  lastTs: number;
}

/**
 * Append an activity item to a live log (strictly increasing timestamps keep the client's ordering
 * and de-duplication stable; the log is capped at LIVE_ACTIVITY_LIMIT) and return it.
 */
export function pushActivity(live: LiveRun, input: ActivityInput): ActivityItem {
  const t = Math.max(Date.now(), live.lastTs + 1);
  live.lastTs = t;
  const item: ActivityItem = {
    ts: new Date(t).toISOString(),
    kind: input.kind,
    text:
      input.text.length > MAX_ACTIVITY_TEXT ? input.text.slice(0, MAX_ACTIVITY_TEXT) : input.text,
    ...(input.path ? { path: input.path } : {}),
  };
  live.items.push(item);
  if (live.items.length > LIVE_ACTIVITY_LIMIT)
    live.items.splice(0, live.items.length - LIVE_ACTIVITY_LIMIT);
  return item;
}

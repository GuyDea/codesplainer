/**
 * The knowledge profile in the client: fetched with GET /api/knowledge, refetched (debounced)
 * when a `knowledge.updated` event carries a newer revision, and edited through intents. The
 * learner has full control: every entry can be confirmed, re-levelled or deleted, and the whole
 * profile can be reset.
 */
import type { KnowledgeEntry, Level } from '@codesplainer/shared';
import { api } from '../lib/api';
import { getState, setState } from './store';
import { applyFetchedKnowledge } from './storyReducers';
import { confirmAction, reportError, toast } from './ui';

// Request order, not revision, decides which fetched view wins (a reset file restarts at 0).
let requested = 0;
let applied = 0;

export async function loadKnowledge(): Promise<void> {
  const profileId = getState().profileId;
  if (!profileId) return;
  const seq = ++requested;
  try {
    const view = await api.getKnowledge();
    if (seq < applied) return;
    applied = seq;
    setState((s) => applyFetchedKnowledge(s, profileId, view));
  } catch (err) {
    reportError(err, "Couldn't load your knowledge profile");
  }
}

const REFETCH_DELAY_MS = 100;
let refetchTimer: ReturnType<typeof setTimeout> | undefined;

/** A newer revision exists on the server: refetch once the burst of events is over. */
export function scheduleKnowledgeRefetch(): void {
  if (refetchTimer) clearTimeout(refetchTimer);
  refetchTimer = setTimeout(() => {
    refetchTimer = undefined;
    void loadKnowledge();
  }, REFETCH_DELAY_MS);
}

async function edit(title: string, call: () => Promise<unknown>): Promise<boolean> {
  try {
    await call();
    await loadKnowledge();
    return true;
  } catch (err) {
    reportError(err, title);
    return false;
  }
}

export const addKnowledgeEntry = (label: string, level: Level) =>
  edit("Couldn't add the entry", () => api.addKnowledgeEntry({ label, level }));

/** Change the level: the entry becomes confirmed (manual edit). */
export const setKnowledgeLevel = (entry: Pick<KnowledgeEntry, 'id'>, level: Level) =>
  edit("Couldn't change the level", () => api.updateKnowledgeEntry(entry.id, { level }));

/** Confirm an inferred entry, keeping its level. */
export const confirmKnowledgeEntry = (entry: Pick<KnowledgeEntry, 'id'>) =>
  edit("Couldn't confirm the entry", () => api.updateKnowledgeEntry(entry.id, { confirm: true }));

export const deleteKnowledgeEntry = (entry: Pick<KnowledgeEntry, 'id'>) =>
  edit("Couldn't delete the entry", () => api.deleteKnowledgeEntry(entry.id));

/** Remove every entry (after a danger confirmation). */
export async function resetKnowledge(): Promise<boolean> {
  const count = getState().knowledge?.entries.length ?? 0;
  const ok = await confirmAction({
    title: 'Reset your knowledge profile?',
    message: `All ${count} entr${count === 1 ? 'y is' : 'ies are'} removed. Stories will ask and explain as if they knew nothing about you. This cannot be undone.`,
    confirmLabel: 'Reset',
    danger: true,
  });
  if (!ok) return false;
  const done = await edit("Couldn't reset the profile", () => api.resetKnowledge());
  if (done) toast({ title: 'Knowledge profile reset' });
  return done;
}

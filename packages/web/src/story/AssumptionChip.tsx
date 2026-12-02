/**
 * An "Assumed knowledge" chip. Its class is re-evaluated against the live knowledge profile with
 * the same shared function the server used at generation time (the stored class is the fallback
 * until the profile is loaded). Classes differ by icon and text, not only colour. The menu lets
 * the learner correct the assumption ("I don't actually know this" → catch-up / prerequisite
 * chapter) or confirm it ("Yes, I know this").
 */
import { useMemo } from 'react';
import { CircleAlert, CircleCheck, CircleDashed, CircleHelp, type LucideIcon } from 'lucide-react';
import {
  LEVEL_LABELS,
  classifyAssumption,
  shortConceptLabel,
  entriesByKey,
  type Assumption,
  type AssumptionClass,
  type KnowledgeEntry,
  type KnowledgeView,
} from '@codesplainer/shared';
import { cn } from '../lib/cn';
import { confirmAssumption, correctAssumption, useAppStore } from '../store';
import { Menu, type MenuItem } from '../ui';

/** Live class (and entry) of an assumption against the profile. */
export function liveAssumption(
  a: Assumption,
  byKey: ReadonlyMap<string, KnowledgeEntry> | null,
): { cls: AssumptionClass; entry?: KnowledgeEntry } {
  if (!byKey) return { cls: a.class };
  return { cls: classifyAssumption(a, byKey), entry: byKey.get(a.key) };
}

/** Entries by key of the loaded knowledge profile (null until loaded). */
export function useKnowledgeIndex(): ReadonlyMap<string, KnowledgeEntry> | null {
  const knowledge = useAppStore((s): KnowledgeView | null => s.knowledge);
  return useMemo(() => (knowledge ? entriesByKey(knowledge.entries) : null), [knowledge]);
}

const VISUALS: Record<AssumptionClass, { icon: LucideIcon; className: string }> = {
  backed: { icon: CircleCheck, className: 'border-solid border-ok/50 text-fg [&_svg]:text-ok' },
  inferred: { icon: CircleDashed, className: 'border-dashed border-border-strong text-fg' },
  unbacked: { icon: CircleHelp, className: 'border-dotted border-border-strong text-muted' },
  conflict: {
    icon: CircleAlert,
    className: 'border-solid border-warn/60 bg-warn-soft text-warn',
  },
};

export function chipText(a: Assumption, cls: AssumptionClass, entry?: KnowledgeEntry): string {
  switch (cls) {
    case 'backed':
      return `Assumed: you know ${a.label}${entry ? ` (${LEVEL_LABELS[entry.level]})` : ''}`;
    case 'inferred':
      return `Assumed (not confirmed): ${a.label}`;
    case 'unbacked':
      return `Assumed: ${a.label} (not in your profile)`;
    case 'conflict':
      return entry
        ? `Assumed, but you said “${LEVEL_LABELS[entry.level]}”: ${a.label}`
        : `Assumed, but you said you don't know it: ${a.label}`;
  }
}

export function AssumptionChip({
  storyId,
  assumption,
  byKey,
}: {
  storyId: string;
  assumption: Assumption;
  byKey: ReadonlyMap<string, KnowledgeEntry> | null;
}) {
  const { cls, entry } = liveAssumption(assumption, byKey);
  const visual = VISUALS[cls];
  const Icon = visual.icon;
  const text = chipText(assumption, cls, entry);
  // The chip shows a short label; its tooltip and accessible name carry the full one.
  const shown = chipText({ ...assumption, label: shortConceptLabel(assumption.label) }, cls, entry);
  const correct = (level: 'none' | 'idea') => void correctAssumption(storyId, assumption.id, level);
  const items: MenuItem[] = [
    ...(cls === 'conflict'
      ? [
          {
            id: 'explain',
            label: 'Explain this',
            onSelect: () => void correctAssumption(storyId, assumption.id, entry?.level ?? 'none'),
          },
          { type: 'separator' as const, id: 'sep-explain' },
        ]
      : []),
    { type: 'label', id: 'l-correct', label: "I don't actually know this:" },
    { id: 'none', label: `${LEVEL_LABELS.none}`, onSelect: () => correct('none') },
    { id: 'idea', label: `${LEVEL_LABELS.idea}`, onSelect: () => correct('idea') },
    ...(cls !== 'backed'
      ? [
          { type: 'separator' as const, id: 'sep-confirm' },
          {
            id: 'confirm',
            label: 'Yes, I know this',
            onSelect: () => void confirmAssumption(storyId, assumption.id),
          },
        ]
      : []),
  ];
  return (
    // max-w-full: a long chip truncates (its tooltip has the full text) instead of overflowing.
    <Menu items={items} minWidth={220} className="max-w-full">
      <button
        type="button"
        aria-haspopup="menu"
        aria-label={`${text}. Change what Codesplainer assumes`}
        title={text}
        data-class={cls}
        className={cn(
          'inline-flex max-w-full items-center gap-1 rounded-full border px-2 py-0.5 text-left text-[0.71875rem] leading-snug transition-colors hover:bg-surface-2',
          visual.className,
        )}
      >
        <Icon size={12} aria-hidden className="shrink-0" />
        <span className="min-w-0 truncate">{shown}</span>
        {assumption.correctedAt ? (
          <span className="shrink-0 text-subtle">· you corrected this</span>
        ) : null}
      </button>
    </Menu>
  );
}

/** A row of chips (nothing when the list is empty). */
export function AssumptionChips({
  storyId,
  assumptions,
  label = 'Assumed knowledge',
}: {
  storyId: string;
  assumptions: Assumption[];
  label?: string;
}) {
  const byKey = useKnowledgeIndex();
  if (!assumptions.length) return null;
  return (
    <div
      className="flex max-w-full flex-wrap items-center gap-1 text-xs text-muted"
      role="group"
      aria-label={label}
    >
      <span>{label}:</span>
      {assumptions.map((a) => (
        <AssumptionChip key={a.id} storyId={storyId} assumption={a} byKey={byKey} />
      ))}
    </div>
  );
}

import { Info } from 'lucide-react';
import type { Assumption, ChapterView as Chapter } from '@codesplainer/shared';
import { formatRoute, routes } from '../../lib/router';
import { AssumptionChips } from '../../story/AssumptionChip';
import { ConceptText } from '../../story/ConceptText';

export const GENERAL_STORY_LABEL =
  "From the agent's general knowledge, not verified against sources";

export function ChapterHeader({
  chapter,
  index,
  total,
  storyId,
  assumptions = [],
  general = false,
}: {
  chapter: Chapter;
  index: number;
  total: number;
  /** With a story id the assumed-knowledge chips can be corrected. */
  storyId?: string;
  /** Assumptions of this chapter (scope = chapter id). */
  assumptions?: Assumption[];
  /** A general story: nothing was checked against a codebase or other sources (T19). */
  general?: boolean;
}) {
  return (
    <header className="flex flex-col gap-1.5">
      <p className="text-xs font-medium tracking-wide text-subtle uppercase">
        Chapter {index + 1} of {total}
        {chapter.kind === 'prerequisite' ? ' · Prerequisite' : ''}
      </p>
      <h1 className="text-xl font-semibold text-fg">{chapter.title}</h1>
      {general ? (
        <p className="flex items-center gap-1.5 text-xs text-muted">
          <Info size={12} aria-hidden className="shrink-0" />
          {GENERAL_STORY_LABEL}
        </p>
      ) : null}
      <p className="text-[0.90625rem] text-fg">{chapter.goal}</p>
      <p className="text-sm text-muted">
        <span className="font-medium">Why it matters:</span> {chapter.why}
      </p>
      {storyId ? (
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <AssumptionChips storyId={storyId} assumptions={assumptions} />
          <a
            href={formatRoute(routes.knowledge())}
            className="text-xs font-medium text-accent hover:text-accent-hover"
          >
            Your knowledge profile
          </a>
        </div>
      ) : null}
      {chapter.explains.length ? (
        <p className="flex flex-wrap items-center gap-1 text-xs text-muted">
          <span>Explained here:</span>
          {chapter.explains.map((c) => (
            <span
              key={c.key}
              title={c.label}
              className="rounded-full bg-surface-2 px-2 py-0.5 text-fg"
            >
              <ConceptText label={c.label} />
            </span>
          ))}
        </p>
      ) : null}
    </header>
  );
}

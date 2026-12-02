/**
 * The story-level "Assumed knowledge" panel (end of the rail): every assumption of the story in
 * one place, grouped by scope, each chip correctable.
 */
import { ChevronRight } from 'lucide-react';
import type { StoryView } from '@codesplainer/shared';
import { AssumptionChip, useKnowledgeIndex } from '../../story/AssumptionChip';

export function AssumptionsPanel({ story }: { story: StoryView }) {
  const byKey = useKnowledgeIndex();
  if (!story.assumptions.length) return null;
  const groups = [
    { id: 'story', title: 'Whole story' },
    ...story.chapters.map((c, i) => ({ id: c.id, title: `${i + 1}. ${c.title}` })),
  ]
    .map((g) => ({ ...g, items: story.assumptions.filter((a) => a.scope === g.id) }))
    .filter((g) => g.items.length);
  return (
    <details className="group shrink-0 border-t border-border px-3 py-2">
      <summary className="flex cursor-pointer list-none items-center gap-1 text-xs font-medium text-fg select-none">
        <ChevronRight
          size={12}
          aria-hidden
          className="transition-transform group-open:rotate-90 motion-reduce:transition-none"
        />
        Assumed knowledge ({story.assumptions.length})
      </summary>
      <div className="mt-2 flex max-h-64 flex-col gap-2 overflow-y-auto">
        {groups.map((g) => (
          <section key={g.id} aria-label={`Assumed in ${g.title}`} className="flex flex-col gap-1">
            <h3 className="truncate text-[0.6875rem] text-subtle">{g.title}</h3>
            <div className="flex flex-col items-start gap-1">
              {g.items.map((a) => (
                <AssumptionChip key={a.id} storyId={story.id} assumption={a} byKey={byKey} />
              ))}
            </div>
          </section>
        ))}
      </div>
    </details>
  );
}

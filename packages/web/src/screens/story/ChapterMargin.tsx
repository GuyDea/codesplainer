/**
 * The margin column next to a chapter on wide readers (`reader-wide:`, a container query on the
 * reader panel; hidden below, where the same things stay in the chapter's flow): "On this page"
 * with scroll-spy, the key points, and the concept and assumed-knowledge chips.
 */
import { Code2, Shapes, SlidersHorizontal, type LucideIcon } from 'lucide-react';
import type { Assumption, ChapterView as Chapter } from '@codesplainer/shared';
import { cn } from '../../lib/cn';
import type { OutlineItem, OutlineKind } from '../../story/outline';
import { useScrollSpy } from '../../story/useScrollSpy';
import { AssumedKnowledge, ExplainedConcepts } from './ChapterHeader';

const ICONS: Partial<Record<OutlineKind, LucideIcon>> = {
  diagram: Shapes,
  html: Code2,
  playground: SlidersHorizontal,
};

const DEPTH_INDENT = ['pl-2', 'pl-5', 'pl-8'] as const;

const reducedMotion = () =>
  typeof window.matchMedia === 'function' &&
  window.matchMedia('(prefers-reduced-motion: reduce)').matches;

export function OnThisPage({ items }: { items: OutlineItem[] }) {
  const { active, pin } = useScrollSpy(items.map((i) => i.id));
  const jump = (id: string) => {
    const el = document.getElementById(id);
    if (!el) return;
    pin(id);
    el.scrollIntoView({ block: 'start', behavior: reducedMotion() ? 'auto' : 'smooth' });
    el.focus({ preventScroll: true });
  };
  return (
    <nav aria-label="On this page">
      <h2 className="text-xs font-semibold tracking-wide text-muted uppercase">On this page</h2>
      <ul className="mt-1.5 flex flex-col border-l border-border">
        {items.map((item) => {
          const Icon = ICONS[item.kind];
          const current = item.id === active;
          return (
            <li key={item.id}>
              <button
                type="button"
                aria-current={current ? 'location' : undefined}
                onClick={() => jump(item.id)}
                className={cn(
                  '-ml-px flex w-full items-start gap-1.5 border-l-2 py-1 pr-1 text-left text-[0.78125rem] leading-snug transition-colors',
                  DEPTH_INDENT[item.depth],
                  current
                    ? 'border-accent font-medium text-fg'
                    : 'border-transparent text-muted hover:border-border-strong hover:text-fg',
                )}
              >
                {Icon ? <Icon size={12} aria-hidden className="mt-0.5 shrink-0" /> : null}
                <span className="min-w-0">{item.label}</span>
              </button>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}

export function ChapterMargin({
  chapter,
  outline,
  storyId,
  assumptions,
  className,
}: {
  chapter: Chapter;
  outline: OutlineItem[];
  /** With a story id: the assumed-knowledge chips (correctable) and the profile link. */
  storyId?: string | undefined;
  assumptions: Assumption[];
  className?: string;
}) {
  const keyPoints = chapter.content?.keyPoints ?? [];
  return (
    <aside
      aria-label="About this chapter"
      className={cn(
        'sticky top-0 max-h-[100cqh] flex-col gap-5 self-start overflow-y-auto py-6',
        className,
      )}
    >
      {outline.length ? <OnThisPage items={outline} /> : null}
      {keyPoints.length ? (
        <section aria-label="Key points">
          <h2 className="text-xs font-semibold tracking-wide text-muted uppercase">Key points</h2>
          <ul className="mt-1.5 list-disc space-y-1 pl-4 text-[0.8125rem] text-fg">
            {keyPoints.map((k) => (
              <li key={k}>{k}</li>
            ))}
          </ul>
        </section>
      ) : null}
      <ExplainedConcepts chapter={chapter} />
      {storyId ? <AssumedKnowledge storyId={storyId} assumptions={assumptions} /> : null}
    </aside>
  );
}

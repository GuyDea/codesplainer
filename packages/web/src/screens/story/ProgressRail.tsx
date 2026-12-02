/** Chapter list with state labels, the current chapter marked, and overall progress. */
import {
  CheckCircle2,
  Circle,
  CircleAlert,
  CircleDashed,
  LoaderCircle,
  ShieldCheck,
} from 'lucide-react';
import {
  chapterDisplayState,
  chapterStateLabel,
  type ChapterDisplayState,
  type StoryView,
} from '@codesplainer/shared';
import { cn } from '../../lib/cn';
import { routes, formatRoute } from '../../lib/router';
import { AssumptionChips } from '../../story/AssumptionChip';
import { AssumptionsPanel } from './AssumptionsPanel';

const ICONS: Record<ChapterDisplayState, typeof Circle> = {
  'needs-input': CircleAlert,
  generating: LoaderCircle,
  verified: ShieldCheck,
  understood: CheckCircle2,
  ready: Circle,
  failed: CircleAlert,
  'not-started': CircleDashed,
};

export function ProgressRail({
  story,
  shownChapterId,
}: {
  story: StoryView;
  shownChapterId: string | null;
}) {
  const total = story.chapters.length;
  const understood = story.chapters.filter((c) => c.understoodAt).length;
  const prerequisites = story.assumptions.filter((a) => a.scope === 'story');
  return (
    <nav aria-label="Chapters" className="flex h-full min-h-0 flex-col bg-surface">
      <div className="shrink-0 border-b border-border px-3 py-2.5">
        <p className="text-xs font-medium text-fg">
          {total
            ? `${understood} of ${total} understood`
            : story.phase === 'calibrating'
              ? 'Getting to know what you know…'
              : 'Getting the outline ready…'}
        </p>
        {total ? (
          <progress
            value={understood}
            max={total}
            aria-label="Chapters understood"
            className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full [&::-moz-progress-bar]:bg-accent [&::-webkit-progress-bar]:bg-surface-3 [&::-webkit-progress-value]:bg-accent"
          />
        ) : null}
        {story.outline.summary ? (
          <p className="mt-2 text-xs leading-snug text-muted">{story.outline.summary}</p>
        ) : null}
        {prerequisites.length ? (
          <div className="mt-2">
            <AssumptionChips storyId={story.id} assumptions={prerequisites} label="Prerequisites" />
          </div>
        ) : null}
      </div>
      <ol className="min-h-0 flex-1 overflow-y-auto p-1.5">
        {story.chapters.map((c, i) => {
          const { state } = chapterDisplayState(c);
          const Icon = ICONS[state];
          const current = c.id === shownChapterId;
          return (
            <li key={c.id}>
              <a
                href={formatRoute(routes.story(story.id, c.id))}
                aria-current={current ? 'step' : undefined}
                className={cn(
                  'flex items-start gap-2 rounded-md px-2 py-1.5 text-[0.8125rem] transition-colors hover:bg-surface-2',
                  current && 'bg-accent-soft/60 hover:bg-accent-soft/60',
                )}
              >
                <span className="mt-px w-4 shrink-0 text-right text-xs text-subtle tabular-nums">
                  {i + 1}
                </span>
                <span className="min-w-0 flex-1">
                  <span
                    className={cn('block truncate', current ? 'font-medium text-fg' : 'text-fg')}
                  >
                    {c.title}
                  </span>
                  <span className="flex items-center gap-1 text-[0.6875rem] text-muted">
                    <Icon
                      size={11}
                      aria-hidden
                      className={cn(
                        'shrink-0',
                        state === 'generating' && 'animate-spin motion-reduce:animate-none',
                        state === 'understood' && 'text-ok',
                        state === 'verified' && 'text-ok',
                        state === 'failed' && 'text-danger',
                      )}
                    />
                    {chapterStateLabel(c)}
                  </span>
                </span>
              </a>
            </li>
          );
        })}
      </ol>
      <AssumptionsPanel story={story} />
    </nav>
  );
}

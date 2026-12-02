/** The five newest stories of the active profile on the home screen, plus "All stories". */
import { useMemo } from 'react';
import { formatRoute, routes } from '../../lib/router';
import { useAppStore } from '../../store';
import { newestStories } from '../stories/StoriesScreen';
import { StoryList } from '../workspace/StoryList';

const RECENT = 5;

export function RecentStories({ className }: { className?: string }) {
  const summaries = useAppStore((s) => s.storySummaries);
  const recent = useMemo(() => newestStories(summaries).slice(0, RECENT), [summaries]);
  if (!recent.length) return null;
  return (
    <section aria-label="Recent stories" className={className}>
      <div className="mb-2 flex items-center justify-between px-1">
        <h2 className="text-[0.6875rem] font-semibold tracking-wide text-subtle uppercase">
          Recent stories
        </h2>
        <a
          href={formatRoute(routes.stories())}
          className="text-xs font-medium text-accent hover:text-accent-hover"
        >
          All stories
        </a>
      </div>
      <StoryList stories={recent} showSource />
    </section>
  );
}

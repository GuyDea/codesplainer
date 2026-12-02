/** #/stories: every story of the active profile, newest first, code and general stories apart. */
import { useMemo } from 'react';
import type { StorySummary } from '@codesplainer/shared';
import { useAppStore } from '../../store';
import { StoryList } from '../workspace/StoryList';

export function newestStories(stories: StorySummary[]): StorySummary[] {
  return [...stories].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

export function StoriesScreen() {
  const summaries = useAppStore((s) => s.storySummaries);
  const loaded = useAppStore((s) => s.storySummariesLoaded);
  const code = useMemo(
    () => newestStories(summaries.filter((s) => s.kind === 'code')),
    [summaries],
  );
  const general = useMemo(
    () => newestStories(summaries.filter((s) => s.kind === 'general')),
    [summaries],
  );
  return (
    <div className="h-full overflow-y-auto">
      <div className="mx-auto flex max-w-3xl flex-col gap-6 px-6 pt-10 pb-16 animate-fade-in">
        <h1 className="text-xl font-semibold tracking-tight text-fg">Stories</h1>
        <section aria-label="Code stories" className="flex flex-col gap-2">
          <h2 className="px-1 text-[0.6875rem] font-semibold tracking-wide text-subtle uppercase">
            Code stories
          </h2>
          <StoryList
            stories={code}
            loading={!loaded}
            showSource
            empty="No stories yet. Open a workspace and switch the ask bar to Story."
          />
        </section>
        <section aria-label="General stories" className="flex flex-col gap-2">
          <h2 className="px-1 text-[0.6875rem] font-semibold tracking-wide text-subtle uppercase">
            General stories
          </h2>
          <StoryList
            stories={general}
            loading={!loaded}
            empty="No general stories yet. Use Learn anything on the home screen to start one."
          />
        </section>
      </div>
    </div>
  );
}

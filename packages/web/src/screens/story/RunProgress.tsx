/** ProgressView for a pending story run (live activity loaded on mount). */
import { useEffect } from 'react';
import type { StoryRun, StoryView } from '@codesplainer/shared';
import { ProgressView } from '../../panels/ProgressView';
import {
  cancelStoryRun,
  loadStoryActivity,
  providerName,
  runProgress,
  storyQueuePosition,
  useAppStore,
} from '../../store';

export function RunProgress({
  story,
  run,
  label,
  className,
}: {
  story: StoryView;
  run: StoryRun;
  label: string;
  className?: string;
}) {
  const activity = useAppStore((s) => s.storyActivity[run.id]);
  const providers = useAppStore((s) => s.providers);
  useEffect(() => {
    void loadStoryActivity(story.id, run.id);
  }, [story.id, run.id, run.attempt]);
  return (
    <ProgressView
      graph={runProgress(run)}
      label={label}
      activity={activity ?? []}
      providerName={providerName(providers, run.provider)}
      queuePosition={run.status === 'queued' ? storyQueuePosition(story, run.id) : undefined}
      onCancel={() => void cancelStoryRun(story.id, run.id)}
      className={className}
    />
  );
}

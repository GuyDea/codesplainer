/** Above existing content while it is being rewritten, or after the rewrite failed. */
import { useState } from 'react';
import { ChevronDown, CircleStop } from 'lucide-react';
import { isRunPending, type StoryRun, type StoryView } from '@codesplainer/shared';
import { cancelStoryRun, retryStoryRun } from '../../store';
import { Button, Spinner } from '../../ui';
import { RunProgress } from './RunProgress';
import { RunState } from './RunState';

export function RunBanner({ story, run }: { story: StoryView; run: StoryRun }) {
  const [open, setOpen] = useState(false);
  if (isRunPending(run)) {
    return (
      <div
        role="status"
        className="flex flex-col gap-2 rounded-lg border border-accent/40 bg-accent-soft/40 p-3"
      >
        <div className="flex items-center gap-2 text-sm text-fg">
          <Spinner size={14} />
          <span>Rewriting this chapter…</span>
          <Button
            size="xs"
            variant="ghost"
            iconRight={ChevronDown}
            onClick={() => setOpen(!open)}
            className="ml-auto"
          >
            {open ? 'Hide activity' : 'Show activity'}
          </Button>
          <Button size="xs" icon={CircleStop} onClick={() => void cancelStoryRun(story.id, run.id)}>
            Cancel
          </Button>
        </div>
        {open ? (
          <RunProgress
            story={story}
            run={run}
            label="Writing the chapter…"
            className="h-auto p-2"
          />
        ) : null}
      </div>
    );
  }
  if (run.status === 'error' || run.status === 'cancelled') {
    return (
      <RunState
        storyId={story.id}
        run={run}
        what="Rewriting"
        compact
        onRetry={(body) => void retryStoryRun(story.id, run.id, body)}
      />
    );
  }
  return null;
}

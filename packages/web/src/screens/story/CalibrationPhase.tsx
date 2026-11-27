/**
 * The story's warm-up phase: the latest round's questions (CalibrationCard), its progress while
 * the agent thinks of them, or its error (retry). "Skip, just explain" is always available.
 */
import { FastForward } from 'lucide-react';
import { isRunPending, openRound, type StoryView } from '@codesplainer/shared';
import { formatRoute, routes } from '../../lib/router';
import { retryStoryRun, skipCalibration } from '../../store';
import { Button } from '../../ui';
import { CalibrationCard } from './CalibrationCard';
import { RunProgress } from './RunProgress';
import { RunState } from './RunState';

export function CalibrationPhase({ story }: { story: StoryView }) {
  const rounds = story.calibration.rounds;
  const round = rounds[rounds.length - 1];
  const open = openRound(story);
  const skip = (
    <Button
      size="sm"
      variant="ghost"
      icon={FastForward}
      onClick={() => void skipCalibration(story.id)}
      title="Shift+S"
    >
      Skip, just explain
    </Button>
  );
  return (
    <div className="mx-auto flex w-full max-w-[72ch] flex-col gap-4 px-6 py-8">
      <header className="flex flex-col gap-1">
        <h1 className="text-xl font-semibold text-fg">A few warm-up questions</h1>
        <p className="text-sm text-muted">
          So the story skips what you already know and explains what you don't. Your answers go into
          your{' '}
          <a
            href={formatRoute(routes.knowledge())}
            className="font-medium text-accent hover:text-accent-hover"
          >
            knowledge profile
          </a>
          , where you can change them any time.
        </p>
      </header>
      {open ? (
        <CalibrationCard
          key={open.id}
          storyId={story.id}
          round={open}
          roundNumber={rounds.indexOf(open) + 1}
        />
      ) : round && isRunPending(round.run) ? (
        <>
          <RunProgress
            story={story}
            run={round.run}
            label="Thinking of a few warm-up questions…"
            className="h-auto min-h-[240px]"
          />
          <div>{skip}</div>
        </>
      ) : round && (round.run.status === 'error' || round.run.status === 'cancelled') ? (
        <>
          <RunState
            storyId={story.id}
            run={round.run}
            what="Preparing the warm-up questions"
            onRetry={(body) => void retryStoryRun(story.id, round.run.id, body)}
          />
          <div>{skip}</div>
        </>
      ) : (
        <div>{skip}</div>
      )}
    </div>
  );
}

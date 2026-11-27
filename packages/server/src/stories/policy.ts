/** Pure story policies: prefetch, next chapter, fork sources, detail steps. */
import {
  DETAIL_LEVELS,
  hasContent,
  isRunPending,
  type AgentSession,
  type DetailLevel,
  type RunLocation,
  type Story,
} from '@codesplainer/shared';

/**
 * The chapter to prefetch: the one right after the current chapter (at most one ahead), when it is
 * idle, the story is being read, no chapter run is pending and the current chapter has been
 * generated (a failed rewrite still counts as read material). Never re-runs failed chapters.
 */
export function nextPrefetch(story: Story): string | undefined {
  if (story.phase !== 'reading') return undefined;
  if (story.chapters.some((c) => isRunPending(c.run))) return undefined;
  const index = story.chapters.findIndex((c) => c.id === story.currentChapterId);
  const current = story.chapters[index];
  if (!current) return undefined;
  if (current.run.status !== 'done' && !hasContent(current)) return undefined;
  const next = story.chapters[index + 1];
  return next && next.run.status === 'idle' ? next.id : undefined;
}

/** The next chapter that isn't understood after `fromId`, wrapping around (undefined: none). */
export function nextNotUnderstood(story: Story, fromId: string): string | undefined {
  const index = story.chapters.findIndex((c) => c.id === fromId);
  const order = [
    ...story.chapters.slice(index + 1),
    ...story.chapters.slice(0, Math.max(0, index)),
  ];
  return order.find((c) => !c.understoodAt)?.id;
}

/** The session a run would fork from (provider and settings checks are the runner's). */
export function forkSource(story: Story, where: RunLocation): AgentSession | undefined {
  switch (where.kind) {
    case 'outline': {
      const rounds = story.calibration.rounds.filter(
        (r) => r.run.status === 'done' && r.run.session,
      );
      return rounds[rounds.length - 1]?.run.session;
    }
    case 'round': {
      const index = story.calibration.rounds.findIndex((r) => r.id === where.roundId);
      return index > 0 ? story.calibration.rounds[index - 1]?.run.session : undefined;
    }
    case 'chapter': {
      const chapter = story.chapters.find((c) => c.id === where.chapterId);
      if (chapter?.needsInput?.answers && chapter.needsInput.run.session)
        return chapter.needsInput.run.session;
      return story.outline.run?.session;
    }
    case 'followUp':
    case 'catchUp':
      return story.chapters.find((c) => c.id === where.chapterId)?.run.session;
    case 'record':
      return undefined;
  }
}

/** One detail level lower ("Explain more simply"). */
export function lowerDetail(detail: DetailLevel): DetailLevel {
  const index = DETAIL_LEVELS.indexOf(detail);
  return DETAIL_LEVELS[Math.max(0, index - 1)] as DetailLevel;
}

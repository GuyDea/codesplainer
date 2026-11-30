/**
 * Highlighted "Catch-up: X" sections at the top of a chapter (after "I don't actually know this"
 * or "Re-explain differently"). A section named by `focusCatchUpId` (a new re-explanation, or
 * "Jump to it") is scrolled into view and focused as soon as it is rendered.
 */
import { useEffect } from 'react';
import { Trash2 } from 'lucide-react';
import {
  HIDDEN_CONCEPT,
  isRunPending,
  type ChapterView as Chapter,
  type StoryView,
} from '@codesplainer/shared';
import { BlockList } from '../../story/blocks/BlockList';
import { catchUpAnchorId } from '../../story/blocks/ids';
import {
  deleteCatchUp,
  jumpToCatchUp,
  openCode,
  retryStoryRun,
  setAskDraft,
  useAppStore,
} from '../../store';
import { IconButton } from '../../ui';
import { RunProgress } from './RunProgress';
import { RunState } from './RunState';

const reducedMotion = () =>
  typeof window.matchMedia === 'function' &&
  window.matchMedia('(prefers-reduced-motion: reduce)').matches;

export function CatchUpSection({ story, chapter }: { story: StoryView; chapter: Chapter }) {
  const focusId = useAppStore((s) => s.focusCatchUpId);
  const present = focusId !== null && chapter.catchUps.some((c) => c.id === focusId);
  useEffect(() => {
    if (!present || focusId === null) return;
    const el = document.getElementById(catchUpAnchorId(focusId));
    if (!el) return;
    el.scrollIntoView({ block: 'start', behavior: reducedMotion() ? 'auto' : 'smooth' });
    el.focus({ preventScroll: true });
    jumpToCatchUp(null);
  }, [present, focusId]);
  if (!chapter.catchUps.length) return null;
  return (
    <>
      {chapter.catchUps.map((c) => {
        // A quiz catch-up whose concept would give an open question away has the placeholder.
        const title =
          c.concept.key === HIDDEN_CONCEPT.key
            ? 'Catch-up for the open question'
            : `Catch-up: ${c.concept.label}`;
        return (
          <section
            key={c.id}
            id={catchUpAnchorId(c.id)}
            tabIndex={-1}
            aria-label={title}
            className="flex scroll-mt-4 flex-col gap-3 rounded-lg border border-accent/40 bg-accent-soft/30 p-4 focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none"
          >
            <header className="flex items-center gap-2">
              <h2 className="min-w-0 flex-1 text-sm font-semibold text-fg">{title}</h2>
              <IconButton
                icon={Trash2}
                label="Remove this catch-up"
                size="xs"
                onClick={() => void deleteCatchUp(story.id, c.id)}
              />
            </header>
            {c.blocks ? (
              <BlockList
                blocks={c.blocks}
                scope={{ kind: 'unit', unitId: c.id, attempt: c.run.attempt }}
                workspaceId={story.workspaceId}
                onOpenRef={(ref) => void openCode(ref)}
                onAsk={setAskDraft}
              />
            ) : isRunPending(c.run) ? (
              <RunProgress
                story={story}
                run={c.run}
                label={
                  c.concept.key === HIDDEN_CONCEPT.key
                    ? 'Explaining…'
                    : `Explaining ${c.concept.label}…`
                }
                className="h-auto p-3"
              />
            ) : c.run.status === 'error' || c.run.status === 'cancelled' ? (
              <RunState
                storyId={story.id}
                run={c.run}
                what="Explaining"
                compact
                onRetry={(body) => void retryStoryRun(story.id, c.run.id, body)}
              />
            ) : null}
          </section>
        );
      })}
    </>
  );
}

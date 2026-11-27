/**
 * Highlighted "Catch-up: X" sections at the top of a chapter (after "I don't actually know this"
 * or "Re-explain differently").
 */
import { Trash2 } from 'lucide-react';
import {
  HIDDEN_CONCEPT,
  isRunPending,
  type ChapterView as Chapter,
  type StoryView,
} from '@codesplainer/shared';
import { BlockList } from '../../story/blocks/BlockList';
import { deleteCatchUp, openCode, retryStoryRun, setAskDraft } from '../../store';
import { IconButton } from '../../ui';
import { RunProgress } from './RunProgress';
import { RunState } from './RunState';

export function CatchUpSection({ story, chapter }: { story: StoryView; chapter: Chapter }) {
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
            aria-label={title}
            className="flex flex-col gap-3 rounded-lg border border-accent/40 bg-accent-soft/30 p-4"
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

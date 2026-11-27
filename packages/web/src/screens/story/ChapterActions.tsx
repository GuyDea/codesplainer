/** Mark as understood / Next, Undo, Test my understanding, Explain differently, Explain more simply. */
import { ArrowRight, Check, GraduationCap, RefreshCw, Undo2, Wand2 } from 'lucide-react';
import {
  canUseChapter,
  isRunPending,
  type ChapterView as Chapter,
  type StoryChangeSet,
  type StoryView,
} from '@codesplainer/shared';
import { navigate, routes } from '../../lib/router';
import { regenerateChapter, setUnderstood, startQuiz } from '../../store';
import { Button } from '../../ui';

/** After a change, follow the server when it moved the current chapter (or show the completion). */
export function followCurrent(story: StoryView, set: StoryChangeSet | null): void {
  if (!set) return;
  const head = set.changes.find((c) => c.kind === 'head');
  if (head?.kind !== 'head') return;
  if (head.head.completedAt && !story.completedAt) {
    navigate(routes.story(story.id));
    return;
  }
  const next = head.head.currentChapterId;
  if (next && next !== story.currentChapterId) navigate(routes.story(story.id, next));
}

export function ChapterActions({ story, chapter }: { story: StoryView; chapter: Chapter }) {
  const usable = canUseChapter(chapter);
  const index = story.chapters.findIndex((c) => c.id === chapter.id);
  const next = story.chapters[index + 1];
  const hint = usable ? undefined : 'Available when the rewrite finishes';
  const writing = chapter.quizzes.some((q) => isRunPending(q.run));
  return (
    <div className="flex flex-wrap items-center gap-2 border-t border-border pt-4">
      {chapter.understoodAt ? (
        <>
          {next ? (
            <Button
              variant="primary"
              iconRight={ArrowRight}
              onClick={() => navigate(routes.story(story.id, next.id))}
            >
              Next: {next.title}
            </Button>
          ) : null}
          <Button
            variant="ghost"
            icon={Undo2}
            disabled={!usable}
            title={hint}
            onClick={() => void setUnderstood(story.id, chapter.id, false)}
          >
            Undo
          </Button>
        </>
      ) : (
        <Button
          variant="primary"
          icon={Check}
          disabled={!usable}
          title={hint}
          onClick={() =>
            void setUnderstood(story.id, chapter.id, true).then((set) => followCurrent(story, set))
          }
        >
          Mark as understood
        </Button>
      )}
      <span className="flex-1" />
      <Button
        variant="ghost"
        icon={GraduationCap}
        disabled={!usable || writing}
        title={!usable ? hint : writing ? 'A quiz is being written' : undefined}
        onClick={() => void startQuiz(story.id, chapter.id)}
      >
        Test my understanding
      </Button>
      <Button
        variant="ghost"
        icon={RefreshCw}
        disabled={!usable}
        title={hint}
        onClick={() => void regenerateChapter(story.id, chapter.id, 'different')}
      >
        Explain differently
      </Button>
      <Button
        variant="ghost"
        icon={Wand2}
        disabled={!usable}
        title={hint}
        onClick={() => void regenerateChapter(story.id, chapter.id, 'simpler')}
      >
        Explain more simply
      </Button>
    </div>
  );
}

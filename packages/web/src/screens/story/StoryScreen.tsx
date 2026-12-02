/**
 * The story screen (#/s/:sid[/ch/:cid]). The route is the single source of the chapter on screen;
 * when it names another chapter than the story's current one, a debounced PATCH (250 ms) makes it
 * current (which generates an idle chapter and prefetches the next one).
 */
import { useEffect, useRef, useState } from 'react';
import { BookOpen } from 'lucide-react';
import { isRunPending, type StoryView } from '@codesplainer/shared';
import { formatRoute, routes } from '../../lib/router';
import {
  ensureWorkspace,
  openStory,
  retryOutline,
  setCurrentChapter,
  useAppStore,
} from '../../store';
import { EmptyState, Spinner } from '../../ui';
import { CalibrationPhase } from './CalibrationPhase';
import { ChapterReader } from './ChapterReader';
import { LanguageQuestionCard, languageQuestionInline } from './LanguageQuestionCard';
import { LanguageSwitchNote } from './LanguageSwitchNote';
import { CompletionView } from './CompletionView';
import { RunProgress } from './RunProgress';
import { RunState } from './RunState';
import { StoryAskBar } from './StoryAskBar';
import { StoryLayout } from './StoryLayout';
import { ReaderText } from './ReaderFrame';
import { ScrollRootContext } from '../../story/scrollRoot';
import { useStoryHotkeys } from './useStoryHotkeys';

export const PATCH_DEBOUNCE_MS = 250;

/** Debounced "make the route chapter current"; a pending PATCH is flushed on unmount. */
function useCurrentChapterSync(story: StoryView | null, routeChapterId: string | undefined): void {
  const pending = useRef<{ storyId: string; chapterId: string } | null>(null);
  const storyId = story?.id;
  const current = story?.currentChapterId;
  const exists = Boolean(story?.chapters.some((c) => c.id === routeChapterId));
  useEffect(() => {
    if (!storyId || !routeChapterId || !exists || routeChapterId === current) {
      pending.current = null;
      return;
    }
    pending.current = { storyId, chapterId: routeChapterId };
    const timer = setTimeout(() => {
      const p = pending.current;
      pending.current = null;
      if (p) void setCurrentChapter(p.storyId, p.chapterId);
    }, PATCH_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [storyId, routeChapterId, current, exists]);
  useEffect(
    () => () => {
      const p = pending.current;
      pending.current = null;
      if (p) void setCurrentChapter(p.storyId, p.chapterId);
    },
    [],
  );
}

function Notice({
  title,
  description,
  href,
  link,
}: {
  title: string;
  description?: string;
  href: string;
  link: string;
}) {
  return (
    <div className="flex h-full items-center justify-center p-8">
      <EmptyState
        icon={BookOpen}
        title={title}
        description={description}
        action={
          <a href={href} className="text-sm font-medium text-accent hover:text-accent-hover">
            {link}
          </a>
        }
      />
    </div>
  );
}

export function StoryScreen({ storyId, chapterId }: { storyId: string; chapterId?: string }) {
  const story = useAppStore((s) => (s.story?.id === storyId ? s.story : null));
  const status = useAppStore((s) => s.storyStatus);
  const error = useAppStore((s) => s.storyError);
  const deleted = useAppStore((s) => s.storyDeleted && s.storyId === storyId);
  const [scrollRoot, setScrollRoot] = useState<HTMLDivElement | null>(null);

  useEffect(() => {
    void openStory(storyId);
  }, [storyId]);
  useEffect(() => {
    if (story?.workspaceId) ensureWorkspace(story.workspaceId).catch(() => undefined);
  }, [story?.workspaceId]);

  const routeChapter = chapterId ? story?.chapters.find((c) => c.id === chapterId) : undefined;
  const shownChapterId = chapterId ?? story?.currentChapterId ?? null;
  useCurrentChapterSync(story, chapterId);
  useStoryHotkeys(story, shownChapterId);

  if (deleted)
    return (
      <Notice
        title="This story was deleted."
        href={formatRoute(routes.stories())}
        link="All stories"
      />
    );
  if (!story) {
    if (status === 'error')
      return (
        <Notice
          title={error?.status === 404 ? 'Story not found' : "Couldn't load the story"}
          description={error?.status === 404 ? undefined : error?.message}
          href={formatRoute(routes.stories())}
          link="All stories"
        />
      );
    return (
      <div className="flex h-full items-center justify-center">
        <Spinner />
      </div>
    );
  }
  if (chapterId && !routeChapter)
    return (
      <Notice
        title="Chapter not found"
        href={formatRoute(routes.story(story.id, story.currentChapterId ?? undefined))}
        link="Go to the current chapter"
      />
    );

  const shown = story.chapters.find((c) => c.id === shownChapterId);
  // A chapter on screen: notices above it line up with its text (beside the margin column).
  const chapterOnScreen =
    story.phase !== 'calibrating' && !!shown && !(story.completedAt && !chapterId);
  const outlineRun = story.outline.run;
  let center;
  if (story.phase === 'calibrating') {
    center = <CalibrationPhase story={story} />;
  } else if (!story.chapters.length && outlineRun) {
    center = isRunPending(outlineRun) ? (
      <RunProgress story={story} run={outlineRun} label="Planning the chapters…" />
    ) : (
      <div className="reader-column py-8">
        <RunState
          storyId={story.id}
          run={outlineRun}
          what="Planning the chapters"
          onRetry={() => void retryOutline(story.id)}
        />
      </div>
    );
  } else if (story.completedAt && !chapterId) {
    center = <CompletionView story={story} />;
  } else if (shown) {
    center = <ChapterReader key={shown.id} story={story} chapter={shown} />;
  } else {
    center = null;
  }
  // The language question: inline above the answer it holds when that is on screen, else on top.
  const languageOnTop =
    !!story.language?.question &&
    !(languageQuestionInline(story, shown?.id) && !(story.completedAt && !chapterId));
  // A switch by a warm-up "Other" answer (no follow-up or quiz answer to sit on): on top.
  const switchedBy = story.language?.switched?.trigger;
  const switchOnTop =
    !!switchedBy &&
    !switchedBy.followUpId &&
    !switchedBy.questionId &&
    (!switchedBy.chapterId || switchedBy.chapterId === shown?.id);
  return (
    <StoryLayout story={story} shownChapterId={shown?.id ?? null}>
      {/* relative: absolutely positioned descendants (sr-only legends) stay inside the scroller
          instead of growing the page, which would let scrollIntoView move the app header away. */}
      <div ref={setScrollRoot} className="reader-scroll relative min-h-0 flex-1 overflow-y-auto">
        {languageOnTop ? (
          <ReaderText margin={chapterOnScreen} className="pt-8">
            <LanguageQuestionCard story={story} />
          </ReaderText>
        ) : null}
        {switchOnTop ? (
          <ReaderText margin={chapterOnScreen} className="pt-4">
            <LanguageSwitchNote story={story} />
          </ReaderText>
        ) : null}
        <ScrollRootContext.Provider value={scrollRoot}>{center}</ScrollRootContext.Provider>
      </div>
      {shown && !(story.completedAt && !chapterId) ? (
        <StoryAskBar story={story} chapter={shown} />
      ) : null}
    </StoryLayout>
  );
}

/**
 * One chapter. Without content the run state is the whole view (idle → Generate now, pending →
 * progress, failed → retry). With content the blocks are always shown and the run state is a
 * banner above them; chapter actions wait while a rewrite is pending. `readOnly` (dev playground)
 * shows only the header, blocks, key points and (with `quizActions`) locally graded quizzes, with
 * no server calls. The article is the reader grid (styles.css): prose on the reading measure,
 * diagrams and playgrounds wider; on wide readers ChapterMargin sits beside it.
 */
import { useMemo } from 'react';
import { Play, RefreshCw, Wand2 } from 'lucide-react';
import {
  hasContent,
  isRoundOpen,
  isRunPending,
  type ChapterView as Chapter,
  type StoryView,
} from '@codesplainer/shared';
import { cn } from '../../lib/cn';
import { BlockList } from '../../story/blocks/BlockList';
import { chapterOutline } from '../../story/outline';
import type { ReadFile } from '../../story/blocks/CodeBlock';
import {
  generateChapter,
  openCode,
  regenerateChapter,
  retryStoryRun,
  setAskDraft,
  startQuiz,
} from '../../store';
import type { QuizActions } from '../../story/quiz/QuizQuestionCard';
import { Button } from '../../ui';
import { CalibrationCard } from './CalibrationCard';
import { CatchUpSection } from './CatchUpSection';
import { ChapterActions } from './ChapterActions';
import { ChapterHeader } from './ChapterHeader';
import { ChapterMargin } from './ChapterMargin';
import { ChapterQuizzes } from './ChapterQuizzes';
import { FollowUpThread } from './FollowUpThread';
import { QuizPrompt } from './QuizPrompt';
import { ReaderFrame } from './ReaderFrame';
import { RunBanner } from './RunBanner';
import { RunProgress } from './RunProgress';
import { RunState } from './RunState';

export function ChapterReader({
  story,
  chapter,
  readOnly = false,
  readFile,
  quizActions,
}: {
  story: StoryView;
  chapter: Chapter;
  readOnly?: boolean;
  /** Code blocks read through this instead of the server (with `readOnly`). */
  readFile?: ReadFile;
  /** With `readOnly`: quizzes answered locally (the dev sample). */
  quizActions?: QuizActions;
}) {
  const index = story.chapters.findIndex((c) => c.id === chapter.id);
  const run = chapter.run;
  const asking = chapter.needsInput && isRoundOpen(chapter.needsInput) ? chapter.needsInput : null;
  const questions = asking ? (
    <CalibrationCard key={asking.id} storyId={story.id} round={asking} chapterId={chapter.id} />
  ) : null;
  const content = hasContent(chapter) ? chapter.content : undefined;
  const blocks = content?.blocks;
  const outline = useMemo(() => (blocks ? chapterOutline(blocks) : []), [blocks]);
  const assumptions = useMemo(
    () => story.assumptions.filter((a) => a.scope === chapter.id),
    [story.assumptions, chapter.id],
  );
  // The margin column (wide readers only) takes over the chips and key points from the flow.
  const margin =
    !readOnly ||
    outline.length > 0 ||
    (content?.keyPoints.length ?? 0) > 0 ||
    chapter.explains.length > 0;
  const inFlowOnly = margin ? 'reader-wide:hidden' : undefined;
  return (
    <ReaderFrame
      margin={margin}
      aside={
        margin ? (
          <ChapterMargin
            chapter={chapter}
            outline={outline}
            storyId={readOnly ? undefined : story.id}
            assumptions={assumptions}
            className="hidden reader-wide:flex"
          />
        ) : null
      }
    >
      <article className="reader-grid reader-article gap-y-6 py-6">
        <ChapterHeader
          chapter={chapter}
          index={index}
          total={story.chapters.length}
          general={story.kind === 'general'}
          {...(inFlowOnly ? { chipsClassName: inFlowOnly } : {})}
          {...(readOnly ? {} : { storyId: story.id, assumptions })}
        />
        {content ? (
          <>
            {readOnly ? null : (questions ?? <RunBanner story={story} run={run} />)}
            {readOnly ? null : <CatchUpSection story={story} chapter={chapter} />}
            <BlockList
              blocks={content.blocks}
              scope={{ kind: 'chapter', chapterId: chapter.id, version: chapter.version }}
              workspaceId={story.workspaceId}
              tracks
              {...(readOnly
                ? readFile
                  ? { readFile }
                  : {}
                : { onOpenRef: (ref) => void openCode(ref), onAsk: setAskDraft })}
            />
            {content.keyPoints.length ? (
              <section
                aria-label="Key points"
                className={cn('rounded-lg border border-border bg-surface-2 px-4 py-3', inFlowOnly)}
              >
                <h2 className="text-xs font-semibold tracking-wide text-muted uppercase">
                  Key points
                </h2>
                <ul className="mt-1.5 list-disc space-y-1 pl-5 text-sm text-fg">
                  {content.keyPoints.map((k) => (
                    <li key={k}>{k}</li>
                  ))}
                </ul>
              </section>
            ) : null}
            {content.suggestQuiz && chapter.quizzes.length === 0 && !readOnly ? (
              <QuizPrompt
                key={`${chapter.id}:${chapter.version}`}
                storyId={story.id}
                chapterId={chapter.id}
                version={chapter.version}
                onStart={() => void startQuiz(story.id, chapter.id)}
              />
            ) : null}
            {readOnly ? (
              quizActions ? (
                <ChapterQuizzes story={story} chapter={chapter} actions={quizActions} />
              ) : null
            ) : (
              <>
                <ChapterActions story={story} chapter={chapter} />
                <ChapterQuizzes story={story} chapter={chapter} />
                <FollowUpThread story={story} chapter={chapter} />
              </>
            )}
          </>
        ) : questions ? (
          questions
        ) : run.status === 'idle' ? (
          <div className="flex flex-col items-start gap-3 rounded-lg border border-dashed border-border p-5">
            <p className="text-sm text-muted">This chapter hasn't been written yet.</p>
            <Button
              variant="primary"
              icon={Play}
              onClick={() => void generateChapter(story.id, chapter.id)}
            >
              Generate now
            </Button>
          </div>
        ) : isRunPending(run) ? (
          <RunProgress
            story={story}
            run={run}
            label="Writing the chapter…"
            className="h-auto min-h-[320px]"
          />
        ) : (
          <>
            <RunState
              storyId={story.id}
              run={run}
              what="Writing the chapter"
              onRetry={(body) => void retryStoryRun(story.id, run.id, body)}
            />
            <div className="flex gap-2">
              <Button
                variant="ghost"
                icon={RefreshCw}
                onClick={() => void regenerateChapter(story.id, chapter.id, 'different')}
              >
                Explain differently
              </Button>
              <Button
                variant="ghost"
                icon={Wand2}
                onClick={() => void regenerateChapter(story.id, chapter.id, 'simpler')}
              >
                Explain more simply
              </Button>
            </div>
          </>
        )}
      </article>
    </ReaderFrame>
  );
}

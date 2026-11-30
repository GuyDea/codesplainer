/**
 * One chapter. Without content the run state is the whole view (idle → Generate now, pending →
 * progress, failed → retry). With content the blocks are always shown and the run state is a
 * banner above them; chapter actions wait while a rewrite is pending. `readOnly` (dev playground)
 * shows only the header, blocks, key points and (with `quizActions`) locally graded quizzes, with
 * no server calls.
 */
import { Play, RefreshCw, Wand2 } from 'lucide-react';
import {
  hasContent,
  isRoundOpen,
  isRunPending,
  type ChapterView as Chapter,
  type StoryView,
} from '@codesplainer/shared';
import { BlockList } from '../../story/blocks/BlockList';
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
import { ChapterQuizzes } from './ChapterQuizzes';
import { FollowUpThread } from './FollowUpThread';
import { QuizPrompt } from './QuizPrompt';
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
  return (
    <article className="mx-auto flex w-full max-w-[72ch] flex-col gap-6 px-6 py-6">
      <ChapterHeader
        chapter={chapter}
        index={index}
        total={story.chapters.length}
        general={story.kind === 'general'}
        {...(readOnly
          ? {}
          : {
              storyId: story.id,
              assumptions: story.assumptions.filter((a) => a.scope === chapter.id),
            })}
      />
      {hasContent(chapter) && chapter.content ? (
        <>
          {readOnly ? null : (questions ?? <RunBanner story={story} run={run} />)}
          {readOnly ? null : <CatchUpSection story={story} chapter={chapter} />}
          <BlockList
            blocks={chapter.content.blocks}
            scope={{ kind: 'chapter', chapterId: chapter.id, version: chapter.version }}
            workspaceId={story.workspaceId}
            {...(readOnly
              ? readFile
                ? { readFile }
                : {}
              : { onOpenRef: (ref) => void openCode(ref), onAsk: setAskDraft })}
          />
          {chapter.content.keyPoints.length ? (
            <section
              aria-label="Key points"
              className="rounded-lg border border-border bg-surface-2 px-4 py-3"
            >
              <h2 className="text-xs font-semibold tracking-wide text-muted uppercase">
                Key points
              </h2>
              <ul className="mt-1.5 list-disc space-y-1 pl-5 text-sm text-fg">
                {chapter.content.keyPoints.map((k) => (
                  <li key={k}>{k}</li>
                ))}
              </ul>
            </section>
          ) : null}
          {chapter.content.suggestQuiz && chapter.quizzes.length === 0 && !readOnly ? (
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
  );
}

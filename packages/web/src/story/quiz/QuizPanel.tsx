/**
 * One quiz ("Check your understanding"): its concepts (only those the view doesn't hide), the run
 * state while the questions are written, and one card per question.
 */
import type { ReactNode } from 'react';
import { Plus } from 'lucide-react';
import {
  HIDDEN_CONCEPT,
  PROVIDER_LABELS,
  isRunPending,
  quizRoomForMore,
  viewRawLocked,
  type ChapterView,
  type QuizView,
  type StoryView,
} from '@codesplainer/shared';
import { RunProgress } from '../../screens/story/RunProgress';
import { RunState } from '../../screens/story/RunState';
import { Badge, Button } from '../../ui';
import { jumpToCatchUp, useAppStore } from '../../store';
import { ConceptText } from '../ConceptText';
import { QuizQuestionCard, type QuestionCatchUp, type QuizActions } from './QuizQuestionCard';

/** The latest re-explanation of a question of this chapter, if any. */
export function questionCatchUp(
  chapter: ChapterView,
  quizId: string,
  questionId: string,
): QuestionCatchUp | undefined {
  const c = chapter.catchUps.findLast((u) => u.quizQuestionId === `${quizId}/${questionId}`);
  if (!c) return undefined;
  const status = c.blocks
    ? 'ready'
    : c.run.status === 'error' || c.run.status === 'cancelled'
      ? 'failed'
      : 'generating';
  return { id: c.id, status };
}

export const QUIZ_RAW_NOTE = 'This may contain the answers the agent intended.';
/** The learner-facing notice for questions the agent wrote that couldn't be used. */
export const skippedNotice = (n: number) =>
  n === 1
    ? "One question couldn't be used and was skipped."
    : `${n} questions couldn't be used and were skipped.`;

export function QuizPanel({
  story,
  chapter,
  quiz,
  actions,
  questionSlot,
}: {
  story: StoryView;
  chapter: ChapterView;
  quiz: QuizView;
  actions: QuizActions;
  /** Extra content above a question's grading line (the story's language question). */
  questionSlot?: (quizId: string, questionId: string) => ReactNode;
}) {
  const drafts = useAppStore((s) => s.quizDrafts);
  const concepts = [
    ...new Map(
      quiz.questions
        .map((q) => q.concept)
        .filter((c) => c.key !== HIDDEN_CONCEPT.key)
        .map((c) => [c.key, c]),
    ).values(),
  ];
  const older = quiz.chapterVersion < chapter.version;
  // Quizzes of a chapter are numbered by origin, so every question region has its own name.
  const sameOrigin = chapter.quizzes.filter((z) => z.origin === quiz.origin);
  const n = sameOrigin.findIndex((z) => z.id === quiz.id) + 1;
  const quizLabel = `${quiz.origin === 'another' ? 'Extra question' : 'Quiz'} ${Math.max(1, n)}`;
  const title = quiz.origin === 'another' ? 'Another question' : 'Check your understanding';
  return (
    <section
      aria-label={title}
      data-quiz={quiz.id}
      className="flex flex-col gap-3 rounded-lg border border-border bg-surface-2/40 p-4"
    >
      <header className="flex flex-wrap items-center gap-1.5">
        <h2 className="mr-1 text-sm font-semibold text-fg">{title}</h2>
        {concepts.map((c) => (
          <Badge key={c.key} title={c.label}>
            <ConceptText label={c.label} />
          </Badge>
        ))}
        {older ? <Badge tone="warn">About an earlier version</Badge> : null}
      </header>
      {isRunPending(quiz.run) ? (
        <RunProgress
          story={story}
          run={quiz.run}
          label="Writing the questions…"
          className="h-auto p-3"
        />
      ) : quiz.run.status === 'error' || quiz.run.status === 'cancelled' ? (
        <RunState
          storyId={story.id}
          run={quiz.run}
          what="Writing the questions"
          compact
          rawLocked={viewRawLocked(quiz)}
          rawNote={QUIZ_RAW_NOTE}
          onRetry={() => actions.retry(quiz.run.id)}
        />
      ) : (
        <>
          {quiz.origin === 'chapter' && quiz.questions.length === 1 ? (
            <p className="text-xs text-muted">Answer a longer quiz to verify this chapter.</p>
          ) : null}
          {quiz.questions.map((q, i) => (
            <QuizQuestionCard
              key={`${quiz.id}:${q.id}`}
              chapterId={chapter.id}
              quiz={quiz}
              question={q}
              index={i}
              draft={drafts[`${quiz.id}:${q.id}`]}
              actions={actions}
              catchUp={questionCatchUp(chapter, quiz.id, q.id)}
              quizLabel={quizLabel}
              onJumpToCatchUp={jumpToCatchUp}
              beforeGrading={questionSlot?.(quiz.id, q.id)}
            />
          ))}
          {quiz.skipped ? (
            <div role="status" className="flex flex-wrap items-center gap-2 text-xs text-muted">
              <span>{skippedNotice(quiz.skipped)}</span>
              {quizRoomForMore(quiz) > 0 ? (
                <Button
                  size="xs"
                  variant="ghost"
                  icon={Plus}
                  disabled={chapter.quizzes.some((z) => isRunPending(z.run))}
                  onClick={() => actions.addQuestion(quiz.id)}
                >
                  Add another question
                </Button>
              ) : null}
            </div>
          ) : null}
          {quiz.run.warnings.length ? (
            // Technical detail (fixed sentences for quiz runs) stays behind a disclosure.
            <details className="text-xs text-muted">
              <summary className="cursor-pointer select-none">Technical details</summary>
              <p className="mt-1 break-words">
                {PROVIDER_LABELS[quiz.run.provider]}: {quiz.run.warnings.join(' ')}
              </p>
            </details>
          ) : null}
        </>
      )}
    </section>
  );
}

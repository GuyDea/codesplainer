/** The chapter's quizzes, wired to the store (the dev sample passes its own actions). */
import type { ChapterView, StoryView } from '@codesplainer/shared';
import {
  answerQuestion,
  cancelStoryRun,
  reexplainQuestion,
  retryStoryRun,
  revealQuestion,
  setQuizDraft,
  tryAnotherQuestion,
} from '../../store';
import { QuizPanel } from '../../story/quiz/QuizPanel';
import type { QuizActions } from '../../story/quiz/QuizQuestionCard';

export function storyQuizActions(storyId: string, chapterId: string): QuizActions {
  return {
    answer: (quizId, questionId, answer) =>
      void answerQuestion(storyId, quizId, questionId, answer),
    reveal: (quizId, questionId) => void revealQuestion(storyId, quizId, questionId),
    reexplain: (quizId, questionId) => void reexplainQuestion(storyId, quizId, questionId),
    another: (quizId, questionId) =>
      void tryAnotherQuestion(storyId, chapterId, quizId, questionId),
    cancel: (runId) => void cancelStoryRun(storyId, runId),
    retry: (runId) => void retryStoryRun(storyId, runId),
    setDraft: setQuizDraft,
  };
}

export function ChapterQuizzes({
  story,
  chapter,
  actions = storyQuizActions(story.id, chapter.id),
}: {
  story: StoryView;
  chapter: ChapterView;
  actions?: QuizActions;
}) {
  if (!chapter.quizzes.length) return null;
  return (
    <div className="flex flex-col gap-4">
      {chapter.quizzes.map((quiz) => (
        <QuizPanel key={quiz.id} story={story} chapter={chapter} quiz={quiz} actions={actions} />
      ))}
    </div>
  );
}

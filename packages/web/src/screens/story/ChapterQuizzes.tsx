/** The chapter's quizzes, wired to the store (the dev sample passes its own actions). */
import type { ChapterView, StoryView } from '@codesplainer/shared';
import {
  answerQuestion,
  cancelStoryRun,
  reexplainQuestion,
  retryStoryRun,
  revealQuestion,
  addQuizQuestion,
  setQuizDraft,
  tryAnotherQuestion,
} from '../../store';
import { QuizPanel } from '../../story/quiz/QuizPanel';
import type { QuizActions } from '../../story/quiz/QuizQuestionCard';
import { LanguageQuestionCard, languageQuestionInline } from './LanguageQuestionCard';
import { LanguageSwitchNote, languageSwitchInline } from './LanguageSwitchNote';

export function storyQuizActions(storyId: string, chapterId: string): QuizActions {
  return {
    answer: (quizId, questionId, answer) =>
      void answerQuestion(storyId, quizId, questionId, answer),
    reveal: (quizId, questionId) => void revealQuestion(storyId, quizId, questionId),
    reexplain: (quizId, questionId) => void reexplainQuestion(storyId, quizId, questionId),
    another: (quizId, questionId) =>
      void tryAnotherQuestion(storyId, chapterId, quizId, questionId),
    addQuestion: (quizId) => void addQuizQuestion(storyId, chapterId, quizId),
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
  const trigger = languageQuestionInline(story, chapter.id)
    ? story.language?.question?.trigger
    : undefined;
  const switched = languageSwitchInline(story, chapter.id)
    ? story.language?.switched?.trigger
    : undefined;
  const slot = (quizId: string, questionId: string) =>
    trigger?.quizId === quizId && trigger.questionId === questionId ? (
      <LanguageQuestionCard story={story} />
    ) : switched?.quizId === quizId && switched.questionId === questionId ? (
      <LanguageSwitchNote story={story} />
    ) : null;
  return (
    <div className="flex flex-col gap-4">
      {chapter.quizzes.map((quiz) => (
        <QuizPanel
          key={quiz.id}
          story={story}
          chapter={chapter}
          quiz={quiz}
          actions={actions}
          questionSlot={slot}
        />
      ))}
    </div>
  );
}

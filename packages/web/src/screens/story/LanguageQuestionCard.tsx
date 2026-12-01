/**
 * The story's language question in the warm-up card: "Which language should I answer in?" when
 * the question's request was ambiguous, "Continue in X or switch to Y?" when a later text is in
 * another language. Everything new waits until it is answered; the answer is the story's language
 * (changeable in the header), never a knowledge entry.
 */
import type { CalibrationQuestion, LanguageQuestion, StoryView } from '@codesplainer/shared';
import { setStoryLanguage } from '../../store';
import { CalibrationCard } from './CalibrationCard';

export function languageQuestionText(q: LanguageQuestion): { text: string; why: string } {
  return q.kind === 'start'
    ? {
        text: 'Which language should I answer in?',
        why: `Your question mentions ${q.suggested}: tell me whether it's the topic or the language you want the answers in.`,
      }
    : {
        text: `Continue in ${q.current} or switch to ${q.suggested}?`,
        why: `What you wrote looks like ${q.suggested}. Your choice applies to everything new in this story.`,
      };
}

export function LanguageQuestionCard({ story }: { story: StoryView }) {
  const q = story.language?.question;
  if (!q) return null;
  const { text, why } = languageQuestionText(q);
  const question: CalibrationQuestion = {
    id: q.id,
    concept: { key: 'answer-language', label: 'Answer language' },
    text,
    why,
    kind: 'single',
    options: q.options.map((o) => ({ id: o.id, label: o.label })),
    parentQuestionId: null,
  };
  return (
    <CalibrationCard
      key={q.id}
      storyId={story.id}
      round={{ id: `language-${q.id}`, questions: [question] }}
      language={{
        onAnswer: (answer) => setStoryLanguage(story.id, { questionId: q.id, ...answer }),
      }}
    />
  );
}

/** Whether the question is shown inline (above a follow-up or a quiz answer) in this chapter. */
export function languageQuestionInline(story: StoryView, chapterId: string | undefined): boolean {
  const t = story.language?.question?.trigger;
  return (
    !!t &&
    !!chapterId &&
    t.chapterId === chapterId &&
    story.phase === 'reading' &&
    !!(t.followUpId || t.questionId)
  );
}

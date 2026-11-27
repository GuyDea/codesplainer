/** Shared types and helpers of the quiz renderers. */
import type { QuizAnswer, QuizQuestionView } from '@codesplainer/shared';

export type QuestionOf<K extends QuizQuestionView['kind']> = Extract<QuizQuestionView, { kind: K }>;
export type AnswerOf<K extends QuizAnswer['kind']> = Extract<QuizAnswer, { kind: K }>;

export interface KindProps<K extends QuizQuestionView['kind']> {
  question: QuestionOf<K>;
  draft: AnswerOf<K> | undefined;
  onChange: (answer: AnswerOf<K>) => void;
  disabled: boolean;
  /** Accessible name of the answer control ("Question 2"). */
  label: string;
}

/** The answer the Check button would send (order defaults to the shown order). */
export function answerFor(
  question: QuizQuestionView,
  draft: QuizAnswer | undefined,
): QuizAnswer | null {
  if (question.kind === 'order')
    return draft?.kind === 'order'
      ? draft
      : { kind: 'order', itemIds: question.items.map((i) => i.id) };
  if (!draft || draft.kind !== question.kind) return null;
  switch (draft.kind) {
    case 'choice':
      return draft.optionId ? draft : null;
    case 'multi':
      return draft.optionIds.length ? draft : null;
    case 'match':
      return question.kind === 'match' &&
        question.left.every((l) => draft.pairs[l.id] !== undefined && draft.pairs[l.id] !== '')
        ? draft
        : null;
    case 'diagram-click':
      return draft.nodeId ? draft : null;
    case 'free-text':
      return draft.text.trim() ? { kind: 'free-text', text: draft.text.trim() } : null;
    case 'interactive-html':
      return draft;
    default:
      return null;
  }
}

/** A widget value as text (never HTML), clipped. */
export function valueText(value: unknown, max = 200): string {
  const text = JSON.stringify(value) ?? '';
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

/**
 * One control question: prompt, optional illustration, the concept ("Hidden until you answer"
 * while it would give an open question away), the kind renderer, Check answer and the result.
 * After a wrong or partial answer it asks "Do you want this re-explained?" (Re-explain
 * differently / Try another question / Move on). Nothing is offered while a grading runs, matching
 * the server's 409s; a failed or cancelled grading can be retried or replaced by a new answer.
 */
import type { ReactNode } from 'react';
import { CircleCheck, CircleX, RotateCcw, Shuffle, SkipForward, Square, Wand2 } from 'lucide-react';
import {
  HIDDEN_CONCEPT,
  STORY_LIMITS,
  gradedAttempts,
  isQuestionClosed,
  isRunPending,
  type QuizAnswer,
  type QuizAttempt,
  type QuizKeyPublic,
  type QuizQuestionView,
  type QuizView,
} from '@codesplainer/shared';
import { cn } from '../../lib/cn';
import { Button, Spinner } from '../../ui';
import { BlockList } from '../blocks/BlockList';
import { storyGraphId, type BlockScope } from '../blocks/ids';
import { Markdown } from '../markdown/render';
import { ChoiceQuestion } from './ChoiceQuestion';
import { DiagramClickQuestion } from './DiagramClickQuestion';
import { FreeTextQuestion } from './FreeTextQuestion';
import { InteractiveQuestion } from './InteractiveQuestion';
import { MatchQuestion } from './MatchQuestion';
import { MultiQuestion } from './MultiQuestion';
import { OrderQuestion } from './OrderQuestion';
import { answerFor, valueText, type AnswerOf, type QuestionOf } from './types';

/** What a question card can do (the story screen calls the API; the dev sample grades locally). */
export interface QuizActions {
  answer(quizId: string, questionId: string, answer: QuizAnswer): void;
  reveal(quizId: string, questionId: string): void;
  reexplain(quizId: string, questionId: string): void;
  another(quizId: string, questionId: string): void;
  /** "Add another question" for a question the quiz had to skip. */
  addQuestion(quizId: string): void;
  cancel(runId: string): void;
  retry(runId: string): void;
  setDraft(quizId: string, questionId: string, answer: QuizAnswer): void;
}

export const TRY_ANOTHER_HINT = 'Shows the answer to this question and asks a new one.';

/** The latest re-explanation of a question (added above the chapter). */
export interface QuestionCatchUp {
  id: string;
  status: 'generating' | 'ready' | 'failed';
}

const CATCH_UP_STATUS = {
  generating: 'being written…',
  ready: 'ready',
  failed: 'failed',
} as const;

const VERDICT_TEXT = { correct: 'Correct', partial: 'Partly right', incorrect: 'Not quite' };

function Result({ attempt, scope }: { attempt: QuizAttempt; scope: BlockScope }) {
  const g = attempt.grading;
  if (g.status !== 'graded') return null;
  const { verdict, score, feedback } = g.result;
  return (
    <div
      role="status"
      className={cn(
        'flex flex-col gap-2 rounded-md border px-3 py-2',
        verdict === 'correct' ? 'border-ok/40 bg-ok-soft/40' : 'border-warn/40 bg-warn-soft/40',
      )}
    >
      <p className="flex items-center gap-1.5 text-sm font-medium text-fg">
        {verdict === 'correct' ? (
          <CircleCheck size={15} className="text-ok" aria-hidden />
        ) : (
          <CircleX size={15} className="text-warn" aria-hidden />
        )}
        {VERDICT_TEXT[verdict]}
        {verdict === 'partial' ? (
          <span className="font-normal text-muted">({Math.round(score * 100)} %)</span>
        ) : null}
      </p>
      <BlockList
        blocks={feedback}
        scope={{ ...scope, attemptId: attempt.id } as BlockScope}
        workspaceId={null}
      />
    </div>
  );
}

function correctText(question: QuizQuestionView, correct: QuizKeyPublic): string {
  const label = (list: { id: string; label: string }[], id: string) =>
    list.find((x) => x.id === id)?.label ?? id;
  switch (correct.kind) {
    case 'choice':
      return question.kind === 'choice' ? label(question.options, correct.correct) : '';
    case 'multi':
      return question.kind === 'multi'
        ? correct.correct.map((id) => label(question.options, id)).join(', ')
        : '';
    case 'order':
      return question.kind === 'order'
        ? correct.order.map((id, i) => `${i + 1}. ${label(question.items, id)}`).join('  ')
        : '';
    case 'match':
      return question.kind === 'match'
        ? question.left
            .map((l) => `${l.label} → ${label(question.right, correct.pairs[l.id] ?? '')}`)
            .join('; ')
        : '';
    case 'diagram-click':
      return question.kind === 'diagram-click'
        ? label(question.spec.nodes, correct.nodeId)
        : correct.nodeId;
    case 'free-text':
      return correct.sample ? `Example answer: ${correct.sample}` : '';
    case 'interactive-html': {
      const c = correct.check;
      if (c.type === 'equals') return `Expected: ${valueText(c.value)}`;
      if (c.type === 'range') return `Expected: between ${c.min} and ${c.max}`;
      if (c.type === 'set') return `Expected: ${valueText(c.values)}`;
      return 'Checked by the agent against its rubric.';
    }
  }
}

export function QuizQuestionCard({
  chapterId,
  quiz,
  question,
  index,
  draft,
  actions,
  catchUp,
  onJumpToCatchUp,
  quizLabel,
  beforeGrading,
}: {
  chapterId: string;
  quiz: QuizView;
  question: QuizQuestionView;
  index: number;
  draft: QuizAnswer | undefined;
  actions: QuizActions;
  catchUp?: QuestionCatchUp;
  onJumpToCatchUp?: (catchUpId: string) => void;
  /** "Quiz 2" or "Extra question 1": makes the region label unique within the chapter. */
  quizLabel?: string;
  /** Shown above the grading line (the story's language question that holds this grading). */
  beforeGrading?: ReactNode;
}) {
  const label = !quizLabel
    ? `Question ${index + 1}`
    : quiz.origin === 'another'
      ? quizLabel
      : `${quizLabel}, question ${index + 1}`;
  const closed = isQuestionClosed(question);
  const last = question.attempts[question.attempts.length - 1];
  const grading = last?.grading.status === 'grading';
  const left = STORY_LIMITS.attemptsPerQuestion - gradedAttempts(question);
  const disabled = closed || grading || left <= 0;
  const scope: BlockScope = {
    kind: 'quiz',
    chapterId,
    quizId: quiz.id,
    quizAttempt: quiz.run.attempt,
    questionId: question.id,
  };
  const ready = answerFor(question, draft);
  const hidden = question.concept.key === HIDDEN_CONCEPT.key;
  const change = (a: QuizAnswer) => actions.setDraft(quiz.id, question.id, a);
  const kind = (() => {
    const common = { disabled, label };
    switch (question.kind) {
      case 'choice':
        return (
          <ChoiceQuestion
            {...common}
            question={question}
            draft={draft as AnswerOf<'choice'> | undefined}
            onChange={change}
          />
        );
      case 'multi':
        return (
          <MultiQuestion
            {...common}
            question={question}
            draft={draft as AnswerOf<'multi'> | undefined}
            onChange={change}
          />
        );
      case 'order':
        return (
          <OrderQuestion
            {...common}
            question={question}
            draft={draft as AnswerOf<'order'> | undefined}
            onChange={change}
          />
        );
      case 'match':
        return (
          <MatchQuestion
            {...common}
            question={question}
            draft={draft as AnswerOf<'match'> | undefined}
            onChange={change}
          />
        );
      case 'diagram-click':
        return (
          <DiagramClickQuestion
            {...common}
            question={question as QuestionOf<'diagram-click'>}
            draft={draft as AnswerOf<'diagram-click'> | undefined}
            onChange={change}
            graphId={storyGraphId(scope, 'q')}
          />
        );
      case 'free-text':
        return (
          <FreeTextQuestion
            {...common}
            question={question}
            draft={draft as AnswerOf<'free-text'> | undefined}
            onChange={change}
          />
        );
      case 'interactive-html':
        return (
          <InteractiveQuestion
            {...common}
            question={question}
            draft={draft as AnswerOf<'interactive-html'> | undefined}
            onChange={change}
            frameKey={storyGraphId(scope, 'widget')}
          />
        );
    }
  })();
  const wrong =
    last?.grading.status === 'graded' && last.grading.result.verdict !== 'correct' && !grading;
  return (
    <section
      aria-label={label}
      data-question={question.id}
      className="flex flex-col gap-3 rounded-lg border border-border bg-surface p-4"
    >
      <header className="flex flex-col gap-1">
        <div className="flex flex-wrap items-center gap-2 text-xs text-muted">
          <span className="font-semibold text-fg">{label}</span>
          <span>·</span>
          <span className={cn(hidden && 'italic')}>
            {hidden ? HIDDEN_CONCEPT.label : `Concept: ${question.concept.label}`}
          </span>
          {!closed ? (
            <span className="ml-auto">
              {left} {left === 1 ? 'attempt' : 'attempts'} left
            </span>
          ) : null}
        </div>
        <Markdown text={question.prompt} className="text-sm text-fg" />
      </header>
      {question.illustration ? (
        <BlockList
          blocks={[question.illustration]}
          scope={{ ...scope, part: 'illustration' }}
          workspaceId={null}
        />
      ) : null}
      {kind}
      {!closed ? (
        <div className="flex items-center gap-2">
          <Button
            variant="primary"
            size="sm"
            disabled={disabled || !ready}
            onClick={() => ready && actions.answer(quiz.id, question.id, ready)}
          >
            Check answer
          </Button>
        </div>
      ) : null}
      {beforeGrading}
      {last?.grading.status === 'grading' ? (
        <div role="status" className="flex items-center gap-2 text-sm text-muted">
          <Spinner size={14} />
          <span>Grading…</span>
          {isRunPending(last.grading.run) ? (
            <Button
              size="xs"
              variant="ghost"
              icon={Square}
              onClick={() => actions.cancel(last.grading.run!.id)}
            >
              Cancel
            </Button>
          ) : null}
        </div>
      ) : last?.grading.status === 'error' ? (
        <div role="alert" className="flex flex-wrap items-center gap-2 text-sm text-fg">
          <span>
            {last.grading.error === 'Cancelled.'
              ? 'Grading cancelled'
              : `Grading failed: ${last.grading.error}`}
          </span>
          {!closed ? (
            <Button size="xs" icon={RotateCcw} onClick={() => actions.retry(last.grading.run!.id)}>
              Retry grading
            </Button>
          ) : null}
        </div>
      ) : last ? (
        <Result attempt={last} scope={scope} />
      ) : null}
      {wrong ? (
        <div className="flex flex-col gap-2 rounded-md bg-surface-2 px-3 py-2">
          <p className="text-sm text-fg">Do you want this re-explained?</p>
          <div className="flex flex-wrap gap-1.5">
            <Button size="xs" icon={Wand2} onClick={() => actions.reexplain(quiz.id, question.id)}>
              Re-explain differently
            </Button>
            <Button
              size="xs"
              variant="ghost"
              icon={Shuffle}
              title={TRY_ANOTHER_HINT}
              onClick={() => actions.another(quiz.id, question.id)}
            >
              Try another question
            </Button>
            {!closed ? (
              <Button
                size="xs"
                variant="ghost"
                icon={SkipForward}
                onClick={() => actions.reveal(quiz.id, question.id)}
              >
                Move on
              </Button>
            ) : null}
          </div>
          {catchUp ? (
            <p role="status" className="flex flex-wrap items-center gap-1.5 text-xs text-muted">
              <span>Re-explanation added above ({CATCH_UP_STATUS[catchUp.status]})</span>
              {onJumpToCatchUp ? (
                <button
                  type="button"
                  className="text-accent underline underline-offset-2 hover:text-accent-hover focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none"
                  onClick={() => onJumpToCatchUp(catchUp.id)}
                >
                  Jump to it
                </button>
              ) : null}
            </p>
          ) : null}
        </div>
      ) : null}
      {question.revealed ? (
        <div className="flex flex-col gap-1 rounded-md border border-border bg-surface-2 px-3 py-2">
          <p className="text-xs font-semibold tracking-wide text-muted uppercase">Answer</p>
          {correctText(question, question.revealed.correct) ? (
            <p className="text-sm font-medium text-fg">
              {correctText(question, question.revealed.correct)}
            </p>
          ) : null}
          <Markdown text={question.revealed.explanation} className="text-sm text-fg" />
        </div>
      ) : null}
      {question.whyHard ? (
        <details className="text-sm">
          <summary className="cursor-pointer text-muted">Why this is tricky</summary>
          <p className="mt-1 text-fg">{question.whyHard}</p>
        </details>
      ) : null}
    </section>
  );
}

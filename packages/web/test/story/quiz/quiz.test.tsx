/** Quiz renderers: answers per kind, Check gating, widget channel, hidden concepts, grading states. */
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  HIDDEN_CONCEPT,
  quizView,
  revealOf,
  type Quiz,
  type QuizAnswer,
  type QuizQuestionView,
  type QuizView,
} from '@codesplainer/shared';
import { answerSample, sampleQuizzes } from '../../../src/graph/dev/sampleQuiz';
import { getState, setQuizDraft, setState } from '../../../src/store';
import { initialDataState } from '../../../src/store/reducers';
import { QuizPanel } from '../../../src/story/quiz/QuizPanel';
import {
  QuizQuestionCard,
  TRY_ANOTHER_HINT,
  type QuizActions,
} from '../../../src/story/quiz/QuizQuestionCard';
import { api } from '../../../src/lib/api';
import { AT, chapter, run, storyView } from '../fixtures';

beforeEach(() => {
  setState({ ...initialDataState(), toasts: [], quizDrafts: {} });
  vi.stubGlobal('IntersectionObserver', undefined);
  vi.spyOn(api, 'getStoryRunActivity').mockResolvedValue({ activity: [] });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const viewOf = (quizzes: Quiz[]) => quizzes.map((q) => quizView(q, { version: 1, quizzes }));

function actions(): QuizActions & { answers: QuizAnswer[] } {
  const answers: QuizAnswer[] = [];
  return {
    answers,
    answer: vi.fn((_q, _n, a: QuizAnswer) => void answers.push(a)),
    reveal: vi.fn(),
    reexplain: vi.fn(),
    another: vi.fn(),
    addQuestion: vi.fn(),
    cancel: vi.fn(),
    retry: vi.fn(),
    setDraft: setQuizDraft,
  };
}

/** Render one question card that follows the store's drafts. */
function card(quiz: QuizView, index: number, acts = actions()) {
  const question = quiz.questions[index] as QuizQuestionView;
  const Card = () => {
    const drafts = getState().quizDrafts;
    return (
      <QuizQuestionCard
        chapterId="c1"
        quiz={quiz}
        question={question}
        index={index}
        draft={drafts[`${quiz.id}:${question.id}`]}
        actions={acts}
      />
    );
  };
  const r = render(<Card />);
  const rerender = () => r.rerender(<Card />);
  return { ...r, acts, question, rerender };
}

const check = () => screen.getByRole('button', { name: 'Check answer' }) as HTMLButtonElement;

describe('kind renderers produce the right answers; Check waits for an answer', () => {
  const [a, b] = viewOf(sampleQuizzes) as [QuizView, QuizView];

  it('choice', () => {
    const { acts, question, rerender } = card(a, 0);
    expect(check().disabled).toBe(true);
    if (question.kind !== 'choice') throw new Error('kind');
    fireEvent.click(screen.getByLabelText(question.options[1]!.label));
    rerender();
    expect(check().disabled).toBe(false);
    fireEvent.click(check());
    expect(acts.answers).toEqual([{ kind: 'choice', optionId: question.options[1]!.id }]);
  });

  it('multi', () => {
    const { acts, question, rerender } = card(a, 1);
    if (question.kind !== 'multi') throw new Error('kind');
    expect(check().disabled).toBe(true);
    fireEvent.click(screen.getByLabelText(question.options[2]!.label));
    rerender();
    fireEvent.click(screen.getByLabelText(question.options[0]!.label));
    rerender();
    fireEvent.click(check());
    expect(acts.answers).toEqual([
      { kind: 'multi', optionIds: [question.options[0]!.id, question.options[2]!.id] },
    ]);
  });

  it('order: move buttons and alt+ArrowDown', () => {
    const { acts, question, rerender } = card(a, 2);
    if (question.kind !== 'order') throw new Error('kind');
    const ids = question.items.map((i) => i.id);
    expect(check().disabled).toBe(false);
    fireEvent.click(screen.getByRole('button', { name: `Move “${question.items[1]!.label}” up` }));
    rerender();
    const first = screen.getByLabelText(`1. ${question.items[1]!.label}`);
    fireEvent.keyDown(first, { key: 'ArrowDown', altKey: true });
    rerender();
    fireEvent.click(check());
    expect(acts.answers).toEqual([{ kind: 'order', itemIds: ids }]);
  });

  it('match: every left item needs a choice', () => {
    const { acts, question, rerender } = card(a, 3);
    if (question.kind !== 'match') throw new Error('kind');
    const pairs: Record<string, string> = {};
    question.left.forEach((l, i) => {
      expect(check().disabled).toBe(true);
      const right = question.right[i]!.id;
      pairs[l.id] = right;
      fireEvent.change(screen.getByLabelText(`Match for ${l.label}`), { target: { value: right } });
      rerender();
    });
    expect(check().disabled).toBe(false);
    fireEvent.click(check());
    expect(acts.answers).toEqual([{ kind: 'match', pairs }]);
  });

  it('free text: counter, trimmed answer', () => {
    const { acts, rerender } = card(b, 1);
    expect(check().disabled).toBe(true);
    fireEvent.change(screen.getByLabelText('Question 2: your answer'), {
      target: { value: '  read-only tools  ' },
    });
    rerender();
    expect(screen.getByText(/19 \//)).toBeTruthy();
    fireEvent.click(check());
    expect(acts.answers).toEqual([{ kind: 'free-text', text: 'read-only tools' }]);
  });

  it('widget: only a valid cs:answer from its frame with its nonce counts; shown as text; sent by Check (AC 58)', () => {
    const { acts, container, rerender } = card(b, 2);
    const frame = container.querySelector('iframe')!;
    expect(frame.getAttribute('sandbox')).toBe('allow-scripts');
    const win = {} as Window;
    Object.defineProperty(frame, 'contentWindow', { value: win, configurable: true });
    const nonce = /var N="([0-9a-f]{32})"/.exec(frame.getAttribute('srcdoc') ?? '')?.[1];
    const send = (data: unknown, source: unknown = win) =>
      act(
        () =>
          void window.dispatchEvent(
            new MessageEvent('message', { data, source: source as Window }),
          ),
      );
    send({ type: 'cs:answer', nonce, value: 7 }, {});
    send({ type: 'cs:answer', nonce: 'wrong', value: 7 });
    send({ type: 'cs:answer', nonce, value: 'x'.repeat(5000) });
    send({ type: 'cs:answer', nonce, value: '<img src=x onerror=alert(1)>' });
    rerender();
    // The markup is only ever text; Check is enabled, nothing was submitted by the frame.
    expect(container.querySelector('img')).toBeNull();
    expect(screen.getByText('"<img src=x onerror=alert(1)>"')).toBeTruthy();
    expect(acts.answers).toEqual([]);
    send({ type: 'cs:answer', nonce, value: 4 });
    rerender();
    expect(screen.getByText('4')).toBeTruthy();
    fireEvent.click(check());
    expect(acts.answers).toEqual([{ kind: 'interactive-html', value: 4 }]);
  });

  it('drafts are keyed by quiz and question (question ids repeat across quizzes)', () => {
    setQuizDraft('quiz-a', 'q1', { kind: 'choice', optionId: 'o1' });
    expect(getState().quizDrafts['quiz-b:q1']).toBeUndefined();
    expect(getState().quizDrafts['quiz-a:q1']).toEqual({ kind: 'choice', optionId: 'o1' });
  });
});

describe('results, re-explain offer and grading states', () => {
  it('a wrong answer shows feedback and the three options (AC 59)', () => {
    const q = sampleQuizzes[0]!.questions[0]!;
    const key = sampleQuizzes[0]!.keys[q.id]!;
    if (q.kind !== 'choice' || key.kind !== 'choice') throw new Error('kind');
    const wrong = q.options.find((o) => o.id !== key.correct)!;
    const graded = answerSample(sampleQuizzes, 'quiz-a', q.id, {
      kind: 'choice',
      optionId: wrong.id,
    });
    const [a] = viewOf(graded) as [QuizView];
    const { acts } = card(a, 0);
    expect(screen.getByRole('status').textContent).toContain('Not quite');
    expect(screen.getByText('Do you want this re-explained?')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Re-explain differently' }));
    const another = screen.getByRole('button', { name: 'Try another question' });
    expect(another.getAttribute('title')).toBe(TRY_ANOTHER_HINT);
    fireEvent.click(another);
    fireEvent.click(screen.getByRole('button', { name: 'Move on' }));
    expect(acts.reexplain).toHaveBeenCalledWith('quiz-a', q.id);
    expect(acts.another).toHaveBeenCalledWith('quiz-a', q.id);
    expect(acts.reveal).toHaveBeenCalledWith('quiz-a', q.id);
    expect(screen.getByText('2 attempts left')).toBeTruthy();
  });

  it('while grading: Grading… with Cancel, no reveal or re-explain offer; a cancelled grading can be retried', () => {
    const base = sampleQuizzes[1]!;
    const free = base.questions[1]!;
    const gradeRun = run({ id: 'g1', purpose: 'story-grade', status: 'running' });
    const attempt = {
      id: 'att1',
      answer: { kind: 'free-text' as const, text: 'x' },
      at: AT,
      recorded: false,
      grading: { status: 'grading' as const, run: gradeRun },
    };
    const grading: Quiz = {
      ...base,
      questions: base.questions.map((q) => (q.id === free.id ? { ...q, attempts: [attempt] } : q)),
    };
    const { acts, unmount } = card(viewOf([grading])[0]!, 1);
    expect(screen.getByText('Grading…')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Move on' })).toBeNull();
    expect(screen.queryByText('Do you want this re-explained?')).toBeNull();
    expect(check().disabled).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(acts.cancel).toHaveBeenCalledWith('g1');
    unmount();
    const cancelled: Quiz = {
      ...grading,
      questions: grading.questions.map((q) =>
        q.id === free.id
          ? {
              ...q,
              attempts: [
                {
                  ...attempt,
                  grading: {
                    status: 'error' as const,
                    run: { ...gradeRun, status: 'cancelled' as const },
                    error: 'Cancelled.',
                  },
                },
              ],
            }
          : q,
      ),
    };
    const second = card(viewOf([cancelled])[0]!, 1);
    expect(screen.getByText('Grading cancelled')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Retry grading' }));
    expect(second.acts.retry).toHaveBeenCalledWith('g1');
  });

  it('a hidden concept and whyHard stay hidden until the question is closed', () => {
    const z = sampleQuizzes[0]!;
    const q = z.questions[0]!;
    const hidden: Quiz = { ...z, questions: [{ ...q, conceptHidden: true }] };
    const { unmount } = card(viewOf([hidden])[0]!, 0);
    expect(screen.getByText(HIDDEN_CONCEPT.label)).toBeTruthy();
    expect(screen.queryByText('Why this is tricky')).toBeNull();
    unmount();
    const closed: Quiz = {
      ...hidden,
      questions: [{ ...hidden.questions[0]!, revealed: revealOf(z.keys[q.id]!) }],
    };
    card(viewOf([closed])[0]!, 0);
    expect(screen.getByText(`Concept: ${q.concept.label}`)).toBeTruthy();
    expect(screen.getByText('Why this is tricky')).toBeTruthy();
    expect(screen.getByText('Answer')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Check answer' })).toBeNull();
  });

  it('the panel shows only concepts the view doesn’t hide; a later view can hide one', () => {
    const story = storyView({ id: 's1' });
    const ch = { ...chapter({ id: 'c1' }), quizzes: [] };
    const z = sampleQuizzes[0]!;
    const shown = viewOf([z])[0]!;
    const { rerender } = render(
      <QuizPanel story={story} chapter={ch} quiz={shown} actions={actions()} />,
    );
    expect(screen.getAllByText(z.questions[0]!.concept.label).length).toBeGreaterThan(0);
    const hiddenView: QuizView = {
      ...shown,
      questions: shown.questions.map((q, i) => (i === 0 ? { ...q, concept: HIDDEN_CONCEPT } : q)),
    };
    rerender(<QuizPanel story={story} chapter={ch} quiz={hiddenView} actions={actions()} />);
    expect(screen.queryByText(z.questions[0]!.concept.label)).toBeNull();
  });
});

describe('question regions (L5)', () => {
  it('a chapter quiz and a "Try another" quiz never share a region name', () => {
    const story = storyView({ id: 's1' });
    const z = sampleQuizzes[0]!;
    const extra: Quiz = { ...z, id: 'quiz-x', origin: 'another', questions: [z.questions[0]!] };
    const views = viewOf([z, extra]);
    const ch = { ...chapter({ id: 'c1' }), quizzes: views };
    render(
      <>
        {views.map((v) => (
          <QuizPanel key={v.id} story={story} chapter={ch} quiz={v} actions={actions()} />
        ))}
      </>,
    );
    const names = screen
      .getAllByRole('region')
      .map((r) => r.getAttribute('aria-label'))
      .filter((n): n is string => !!n && /question/i.test(n));
    expect(names).toContain('Quiz 1, question 1');
    expect(names).toContain('Extra question 1');
    expect(new Set(names).size).toBe(names.length);
  });
});

describe('skipped questions (polish 2)', () => {
  const story = storyView({ id: 's1' });
  const warning = 'Question 2: the correct option is missing; dropped.';
  const panel = (quiz: Quiz, acts = actions()) => {
    const v = viewOf([quiz])[0]!;
    const ch = { ...chapter({ id: 'c1' }), quizzes: [v] };
    render(<QuizPanel story={story} chapter={ch} quiz={v} actions={acts} />);
    return acts;
  };
  const z = sampleQuizzes[0]!;
  const short: Quiz = {
    ...z,
    questions: z.questions.slice(0, 2),
    skipped: 1,
    run: { ...z.run, warnings: [warning] },
  };

  it('a friendly notice and "Add another question"; technical detail behind a disclosure', () => {
    const acts = panel(short);
    const status = screen.getByRole('status');
    expect(status.textContent).toContain("One question couldn't be used and was skipped.");
    expect(status.textContent).not.toContain('dropped');
    fireEvent.click(screen.getByRole('button', { name: 'Add another question' }));
    expect(acts.addQuestion).toHaveBeenCalledWith(z.id);
    const details = screen.getByText('Technical details').closest('details')!;
    expect(details.open).toBe(false);
    expect(details.textContent).toContain(warning);
  });

  it('no button once the extra question was added or the quiz is full', () => {
    panel({ ...short, added: 1 });
    expect(screen.getByRole('status').textContent).toContain('was skipped');
    expect(screen.queryByRole('button', { name: 'Add another question' })).toBeNull();
    cleanup();
    panel({ ...short, questions: z.questions, count: z.questions.length });
    expect(screen.queryByRole('button', { name: 'Add another question' })).toBeNull();
  });

  it('nothing is shown without skipped questions', () => {
    panel({ ...z, run: { ...z.run, warnings: [] } });
    expect(screen.queryByText(/couldn't be used/)).toBeNull();
    expect(screen.queryByText('Technical details')).toBeNull();
  });
});

describe('long concept labels (polish 3)', () => {
  it('the quiz badge shortens at a word boundary; the full label is its tooltip and sr text', () => {
    const story = storyView({ id: 's1' });
    const z = sampleQuizzes[0]!;
    const full = 'Suchen nach Wert und Zugriff nach Schlüssel';
    const quiz: Quiz = {
      ...z,
      questions: z.questions.map((q, i) =>
        i === 0 ? { ...q, concept: { key: 'suchen', label: full } } : q,
      ),
    };
    const v = viewOf([quiz])[0]!;
    const ch = { ...chapter({ id: 'c1' }), quizzes: [v] };
    const { container } = render(
      <QuizPanel story={story} chapter={ch} quiz={v} actions={actions()} />,
    );
    const badge = container.querySelector(`header [title="${full}"]`)!;
    expect(badge).toBeTruthy();
    expect(badge.querySelector('[aria-hidden="true"]')?.textContent).toBe(
      'Suchen nach Wert und Zugriff nach…',
    );
    expect(badge.querySelector('.sr-only')?.textContent).toBe(full);
  });
});

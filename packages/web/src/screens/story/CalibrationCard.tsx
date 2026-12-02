/**
 * Warm-up questions, one at a time (FR-74). Used for the story's calibration rounds and for a
 * chapter's mid-story questions. Options are large numbered buttons; "Other…" opens a free-text
 * field; every question can be skipped; a summary (editable) comes before sending the round.
 *
 * Keys (only while the card is mounted, never while typing in the Other field): 1-6 pick (single
 * → next question, multi → toggle), Enter confirms a multi question, O = Other, S = skip the
 * question, ←/Backspace = previous question, Shift+Enter = send the round, Shift+S = skip
 * everything ("Skip, just explain").
 *
 * The same card asks the story's language question (`language`): one click on an option answers
 * it, "Other…" takes a language name, nothing can be skipped, and the answer goes to the story's
 * language, never to the knowledge profile.
 */
import { useEffect, useRef, useState } from 'react';
import { ArrowLeft, Check, FastForward, PenLine, Send, SkipForward } from 'lucide-react';
import {
  STORY_LIMITS,
  calibrationAnswerText,
  type CalibrationAnswer,
  type CalibrationQuestion,
  type CalibrationRound,
  isNoneOption,
} from '@codesplainer/shared';
import { cn } from '../../lib/cn';
import { useHotkeys } from '../../lib/hotkeys';
import { setCalibrationCursor, skipCalibration, submitCalibration, useAppStore } from '../../store';
import { Button, Kbd, Textarea } from '../../ui';

interface Draft {
  optionIds: string[];
  other?: string;
  skipped: boolean;
}

const KEYS = ['1', '2', '3', '4', '5', '6'];

/** The answers to send: one per question, unanswered ones skipped. */
export function roundAnswers(
  questions: CalibrationQuestion[],
  drafts: Record<string, Draft>,
): Omit<CalibrationAnswer, 'at'>[] {
  return questions.map((q) => {
    const d = drafts[q.id];
    const other = d?.other?.trim();
    if (!d || d.skipped || (!d.optionIds.length && !other))
      return { questionId: q.id, optionIds: [], skipped: true };
    return {
      questionId: q.id,
      optionIds: d.optionIds,
      ...(other ? { other } : {}),
      skipped: false,
    };
  });
}

export interface LanguageCardMode {
  /** Answer the language question: an option or a typed language name. */
  onAnswer: (answer: { optionId: string } | { other: string }) => Promise<unknown>;
}

export function CalibrationCard({
  storyId,
  round,
  roundNumber,
  chapterId,
  language,
}: {
  storyId: string;
  round: Pick<CalibrationRound, 'id' | 'questions'>;
  /** 1-based round number (story rounds). */
  roundNumber?: number;
  /** Set for a chapter's mid-story questions. */
  chapterId?: string;
  /** Set for the story's language question. */
  language?: LanguageCardMode;
}) {
  const total = round.questions.length;
  const stored = useAppStore((s) => s.calibrationCursor[round.id] ?? 0);
  const cursor = Math.min(Math.max(0, stored), total);
  const [drafts, setDrafts] = useState<Record<string, Draft>>({});
  const [otherOpen, setOtherOpen] = useState(false);
  const [otherText, setOtherText] = useState('');
  const [busy, setBusy] = useState(false);
  const question = round.questions[cursor];
  const draft = question ? drafts[question.id] : undefined;
  const focusTarget = useRef<HTMLDivElement>(null);
  const moved = useRef(false);

  useEffect(() => {
    if (moved.current) focusTarget.current?.focus({ preventScroll: true });
  }, [cursor]);

  const go = (index: number) => {
    moved.current = true;
    setOtherOpen(false);
    setCalibrationCursor(round.id, Math.min(Math.max(0, index), total));
  };
  const update = (id: string, next: Draft) => setDrafts((d) => ({ ...d, [id]: next }));
  const answerLanguage = async (answer: { optionId: string } | { other: string }) => {
    if (!language || busy) return;
    setBusy(true);
    await language.onAnswer(answer);
    setBusy(false);
  };

  const pick = (index: number) => {
    const option = question?.options[index];
    if (!question || !option || otherOpen) return;
    if (language) {
      update(question.id, { optionIds: [option.id], skipped: false });
      void answerLanguage({ optionId: option.id });
      return;
    }
    if (question.kind === 'single') {
      update(question.id, { optionIds: [option.id], other: draft?.other, skipped: false });
      go(cursor + 1);
      return;
    }
    const selected = draft?.optionIds ?? [];
    // "None of these" excludes the other options, and the other way round.
    const noneIds = question.options.filter(isNoneOption).map((o) => o.id);
    const exclusive = noneIds.includes(option.id);
    update(question.id, {
      optionIds: selected.includes(option.id)
        ? selected.filter((x) => x !== option.id)
        : [...selected.filter((x) => (exclusive ? false : !noneIds.includes(x))), option.id],
      other: draft?.other,
      skipped: false,
    });
  };
  const skipQuestion = () => {
    if (!question) return;
    update(question.id, { optionIds: [], skipped: true });
    go(cursor + 1);
  };
  const openOther = () => {
    if (!question) return;
    setOtherText(draft?.other ?? '');
    setOtherOpen(true);
  };
  const saveOther = () => {
    if (!question) return;
    const text = otherText.trim().slice(0, STORY_LIMITS.otherChars);
    if (language) {
      if (text) void answerLanguage({ other: text });
      return;
    }
    update(question.id, {
      optionIds: draft?.optionIds ?? [],
      ...(text ? { other: text } : {}),
      skipped: false,
    });
    go(cursor + 1);
  };
  const send = async () => {
    if (busy) return;
    setBusy(true);
    const set = await submitCalibration(
      storyId,
      { roundId: round.id, answers: roundAnswers(round.questions, drafts) },
      chapterId,
    );
    setBusy(false);
    if (set) setCalibrationCursor(round.id, 0);
  };
  const skipAll = async () => {
    if (busy) return;
    setBusy(true);
    await skipCalibration(storyId, chapterId);
    setBusy(false);
  };

  useHotkeys([
    ...KEYS.map((key, i) => ({ combo: key, handler: () => pick(i), enabled: !!question })),
    {
      combo: 'Enter',
      preventDefault: false,
      enabled: question?.kind === 'multi' && !otherOpen,
      handler: (event: KeyboardEvent) => {
        // Enter on a focused button activates that button.
        if ((event.target as HTMLElement | null)?.closest?.('button, a')) return;
        event.preventDefault();
        go(cursor + 1);
      },
    },
    { combo: 'o', handler: openOther, enabled: !!question && !otherOpen },
    { combo: 's', handler: skipQuestion, enabled: !!question && !otherOpen && !language },
    { combo: ['ArrowLeft', 'Backspace'], handler: () => go(cursor - 1), enabled: cursor > 0 },
    { combo: 'shift+Enter', handler: () => void send(), enabled: !language },
    { combo: 'shift+s', handler: () => void skipAll(), enabled: !language },
  ]);

  const progress = question
    ? `Question ${cursor + 1} of ${total}`
    : `Your answers (${total} question${total === 1 ? '' : 's'})`;
  const where = language
    ? 'Answer language'
    : chapterId
      ? 'Before this chapter'
      : `Round ${roundNumber ?? 1} of up to ${STORY_LIMITS.calibrationRounds}`;

  return (
    <section
      aria-label={
        language
          ? 'Answer language question'
          : chapterId
            ? 'Questions before this chapter'
            : 'Warm-up questions'
      }
      className="flex flex-col gap-4 rounded-xl border border-border bg-surface p-5 shadow-card"
    >
      <header className="flex flex-wrap items-center gap-2">
        <p className="text-xs font-medium tracking-wide text-subtle uppercase" aria-live="polite">
          {language ? where : `${progress} · ${where}`}
        </p>
        {language ? null : (
          <Button
            size="xs"
            variant="ghost"
            icon={FastForward}
            className="ml-auto"
            disabled={busy}
            onClick={() => void skipAll()}
            title="Shift+S"
          >
            Skip, just explain
          </Button>
        )}
      </header>
      {question ? (
        <div ref={focusTarget} tabIndex={-1} className="flex flex-col gap-3 outline-none">
          <div>
            <h2 className="text-base font-semibold text-fg">{question.text}</h2>
            <p className="mt-0.5 text-xs text-muted">
              {language
                ? question.why
                : `About: ${question.concept.label}${question.why ? ` · ${question.why}` : ''}`}
            </p>
          </div>
          <div
            role="group"
            aria-label={question.kind === 'multi' ? 'Pick all that apply' : 'Pick one'}
            className="flex flex-col gap-1.5"
          >
            {question.options.map((o, i) => {
              const selected = draft?.optionIds.includes(o.id) ?? false;
              return (
                <button
                  key={o.id}
                  type="button"
                  aria-pressed={selected}
                  disabled={busy && !!language}
                  onClick={() => pick(i)}
                  className={cn(
                    'flex min-h-10 items-center gap-3 rounded-lg border px-3 py-2 text-left text-sm transition-colors focus-visible:outline-2 focus-visible:outline-accent',
                    selected
                      ? 'border-accent bg-accent-soft text-fg'
                      : 'border-border bg-surface-2 text-fg hover:border-border-strong',
                  )}
                >
                  <Kbd>{i + 1}</Kbd>
                  <span className="min-w-0 flex-1">{o.label}</span>
                  {selected ? <Check size={14} aria-hidden className="text-accent" /> : null}
                </button>
              );
            })}
          </div>
          {otherOpen ? (
            <div className="flex flex-col gap-1.5">
              <label htmlFor={`other-${round.id}-${question.id}`} className="text-xs text-fg">
                {language ? 'Language' : `Your knowledge of ${question.concept.label}`}
              </label>
              <Textarea
                id={`other-${round.id}-${question.id}`}
                autoFocus
                rows={3}
                maxLength={STORY_LIMITS.otherChars}
                value={otherText}
                onChange={(e) => setOtherText(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.shiftKey) {
                    e.preventDefault();
                    saveOther();
                  } else if (e.key === 'Escape') {
                    e.preventDefault();
                    setOtherOpen(false);
                  }
                }}
              />
              <p className="text-[0.6875rem] text-muted">
                {language
                  ? 'The name of a language, for example "Slovak".'
                  : `Never paste secrets here. ${otherText.length}/${STORY_LIMITS.otherChars}`}
              </p>
              <div className="flex gap-1.5">
                <Button size="xs" variant="primary" disabled={busy} onClick={saveOther}>
                  {language ? 'Answer in this language' : 'Save answer'}
                </Button>
                <Button size="xs" variant="ghost" onClick={() => setOtherOpen(false)}>
                  Cancel
                </Button>
              </div>
            </div>
          ) : null}
          <div className="flex flex-wrap items-center gap-1.5">
            {language ? null : (
              <Button
                size="xs"
                variant="ghost"
                icon={ArrowLeft}
                disabled={cursor === 0}
                onClick={() => go(cursor - 1)}
              >
                Back
              </Button>
            )}
            {!otherOpen ? (
              <Button size="xs" variant="ghost" icon={PenLine} onClick={openOther}>
                Other… <Kbd className="ml-1">O</Kbd>
              </Button>
            ) : null}
            {language ? null : (
              <Button size="xs" variant="ghost" icon={SkipForward} onClick={skipQuestion}>
                Skip this question <Kbd className="ml-1">S</Kbd>
              </Button>
            )}
            {question.kind === 'multi' ? (
              <Button
                size="xs"
                variant="primary"
                className="ml-auto"
                onClick={() => go(cursor + 1)}
              >
                Next <Kbd className="ml-1">Enter</Kbd>
              </Button>
            ) : null}
          </div>
        </div>
      ) : (
        <div ref={focusTarget} tabIndex={-1} className="flex flex-col gap-3 outline-none">
          <ol className="flex flex-col gap-1.5">
            {round.questions.map((q, i) => {
              const answer = roundAnswers([q], drafts)[0] as Omit<CalibrationAnswer, 'at'>;
              return (
                <li
                  key={q.id}
                  className="flex items-start gap-2 rounded-lg border border-border bg-surface-2 px-3 py-2 text-sm"
                >
                  <span className="min-w-0 flex-1">
                    <span className="block text-fg">{q.text}</span>
                    <span className="block text-xs text-muted">
                      {calibrationAnswerText(q, { ...answer, at: '' })}
                    </span>
                  </span>
                  <Button size="xs" variant="ghost" onClick={() => go(i)}>
                    Change
                  </Button>
                </li>
              );
            })}
          </ol>
          <div className="flex flex-wrap items-center gap-1.5">
            <Button
              size="xs"
              variant="ghost"
              icon={ArrowLeft}
              onClick={() => go(total - 1)}
              disabled={!total}
            >
              Back
            </Button>
            <Button
              variant="primary"
              icon={Send}
              className="ml-auto"
              disabled={busy}
              onClick={() => void send()}
              title="Shift+Enter"
            >
              Send answers
            </Button>
          </div>
        </div>
      )}
    </section>
  );
}

/** Open answer: a textarea with a character counter. */
import { Textarea } from '../../ui';
import type { KindProps } from './types';

export function FreeTextQuestion({
  question,
  draft,
  onChange,
  disabled,
  label,
}: KindProps<'free-text'>) {
  const text = draft?.text ?? '';
  return (
    <div className="flex flex-col gap-1">
      <Textarea
        aria-label={`${label}: your answer`}
        rows={4}
        maxLength={question.maxChars}
        disabled={disabled}
        value={text}
        placeholder="Answer in your own words…"
        onChange={(e) => onChange({ kind: 'free-text', text: e.target.value })}
      />
      <span className="self-end text-xs text-muted">
        {text.length} / {question.maxChars}
      </span>
    </div>
  );
}

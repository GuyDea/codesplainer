/** Single choice (also true/false): a radio group. */
import type { KindProps } from './types';

export function ChoiceQuestion({
  question,
  draft,
  onChange,
  disabled,
  label,
}: KindProps<'choice'>) {
  return (
    <fieldset className="flex flex-col gap-1.5" disabled={disabled}>
      <legend className="sr-only">{label}</legend>
      {question.options.map((o) => (
        <label
          key={o.id}
          className="flex cursor-pointer items-center gap-2 rounded-md border border-border bg-surface px-3 py-2 text-sm text-fg has-[:checked]:border-accent has-[:checked]:bg-accent-soft/40 has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-accent"
        >
          <input
            type="radio"
            name={`${label}-${question.id}`}
            value={o.id}
            checked={draft?.optionId === o.id}
            onChange={() => onChange({ kind: 'choice', optionId: o.id })}
            className="accent-[var(--color-accent)]"
          />
          <span>{o.label}</span>
        </label>
      ))}
    </fieldset>
  );
}

/** Select all that apply: a checkbox group. */
import type { KindProps } from './types';

export function MultiQuestion({ question, draft, onChange, disabled, label }: KindProps<'multi'>) {
  const selected = new Set(draft?.optionIds ?? []);
  return (
    <fieldset className="flex flex-col gap-1.5" disabled={disabled}>
      <legend className="sr-only">{label} (select all that apply)</legend>
      {question.options.map((o) => (
        <label
          key={o.id}
          className="flex cursor-pointer items-center gap-2 rounded-md border border-border bg-surface px-3 py-2 text-sm text-fg has-[:checked]:border-accent has-[:checked]:bg-accent-soft/40 has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-accent"
        >
          <input
            type="checkbox"
            value={o.id}
            checked={selected.has(o.id)}
            onChange={(e) => {
              const next = new Set(selected);
              if (e.target.checked) next.add(o.id);
              else next.delete(o.id);
              // Keep the shown order (the ids carry no meaning).
              onChange({
                kind: 'multi',
                optionIds: question.options.filter((x) => next.has(x.id)).map((x) => x.id),
              });
            }}
            className="accent-[var(--color-accent)]"
          />
          <span>{o.label}</span>
        </label>
      ))}
    </fieldset>
  );
}

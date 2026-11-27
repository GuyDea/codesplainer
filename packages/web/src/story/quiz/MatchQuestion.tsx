/** Match pairs: for every left item a select of the right items. */
import { Select } from '../../ui';
import type { KindProps } from './types';

export function MatchQuestion({ question, draft, onChange, disabled, label }: KindProps<'match'>) {
  const pairs = draft?.pairs ?? {};
  const options = [
    { value: '', label: 'Choose…' },
    ...question.right.map((r) => ({ value: r.id, label: r.label })),
  ];
  return (
    <div role="group" aria-label={`${label}: match the pairs`} className="flex flex-col gap-1.5">
      {question.left.map((l) => (
        <div
          key={l.id}
          className="grid grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)] items-center gap-2"
        >
          <span className="text-sm text-fg">{l.label}</span>
          <Select
            aria-label={`Match for ${l.label}`}
            disabled={disabled}
            value={pairs[l.id] ?? ''}
            options={options}
            onChange={(e) => {
              const next = { ...pairs };
              if (e.target.value) next[l.id] = e.target.value;
              else delete next[l.id];
              onChange({ kind: 'match', pairs: next });
            }}
          />
        </div>
      ))}
    </div>
  );
}

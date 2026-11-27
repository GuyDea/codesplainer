/** Put items in order: Move up / Move down buttons, or alt+ArrowUp/Down on a focused item. */
import { ArrowDown, ArrowUp } from 'lucide-react';
import { IconButton } from '../../ui';
import type { KindProps } from './types';

export function OrderQuestion({ question, draft, onChange, disabled, label }: KindProps<'order'>) {
  const byId = new Map(question.items.map((i) => [i.id, i]));
  const ids = draft?.itemIds ?? question.items.map((i) => i.id);
  const move = (index: number, delta: -1 | 1) => {
    const to = index + delta;
    if (to < 0 || to >= ids.length) return;
    const next = [...ids];
    [next[index], next[to]] = [next[to] as string, next[index] as string];
    onChange({ kind: 'order', itemIds: next });
  };
  return (
    <ol aria-label={`${label}: put the items in order`} className="flex flex-col gap-1.5">
      {ids.map((id, i) => (
        <li
          key={id}
          tabIndex={disabled ? -1 : 0}
          aria-label={`${i + 1}. ${byId.get(id)?.label ?? id}`}
          onKeyDown={(e) => {
            if (disabled || !e.altKey) return;
            if (e.key === 'ArrowUp') {
              e.preventDefault();
              move(i, -1);
            } else if (e.key === 'ArrowDown') {
              e.preventDefault();
              move(i, 1);
            }
          }}
          className="flex items-center gap-2 rounded-md border border-border bg-surface px-3 py-1.5 text-sm text-fg focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none"
        >
          <span className="w-5 text-right font-mono text-xs text-muted">{i + 1}.</span>
          <span className="min-w-0 flex-1">{byId.get(id)?.label}</span>
          <IconButton
            icon={ArrowUp}
            size="xs"
            label={`Move “${byId.get(id)?.label}” up`}
            disabled={disabled || i === 0}
            onClick={() => move(i, -1)}
          />
          <IconButton
            icon={ArrowDown}
            size="xs"
            label={`Move “${byId.get(id)?.label}” down`}
            disabled={disabled || i === ids.length - 1}
            onClick={() => move(i, 1)}
          />
        </li>
      ))}
    </ol>
  );
}

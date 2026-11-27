/**
 * A failed or cancelled story run: the message plus Retry, Retry with another provider, Start
 * fresh and Raw output (same layout as the diagram error view).
 */
import { useMemo } from 'react';
import { FileText, RotateCcw, Sparkles } from 'lucide-react';
import { PROVIDER_LABELS, type StoryRetryBody, type StoryRun } from '@codesplainer/shared';
import { isProviderReady, showStoryRawOutput, useAppStore } from '../../store';
import { Button, Menu, StatusIcon, type MenuItem } from '../../ui';
import { cn } from '../../lib/cn';

export interface RunStateProps {
  storyId: string;
  run: StoryRun;
  /** What failed, e.g. "Writing the chapter". */
  what: string;
  onRetry: (body: StoryRetryBody) => void;
  compact?: boolean;
  className?: string;
}

export function RunState({ storyId, run, what, onRetry, compact, className }: RunStateProps) {
  const providers = useAppStore((s) => s.providers);
  const others = useMemo(
    () => providers.filter((p) => p.id !== run.provider && isProviderReady(p)),
    [providers, run.provider],
  );
  const retryItems: MenuItem[] = [
    ...others.map<MenuItem>((p) => ({
      id: p.id,
      label: p.name,
      onSelect: () => onRetry({ provider: p.id }),
    })),
    ...(others.length ? [{ type: 'separator' as const, id: 'sep' }] : []),
    {
      id: 'fresh',
      label: 'Start fresh (no shared session)',
      onSelect: () => onRetry({ fresh: true }),
    },
  ];
  const cancelled = run.status === 'cancelled';
  const message = cancelled
    ? `${what} was cancelled${run.error ? `: ${run.error}` : '.'}`
    : `${what} failed: ${run.error ?? 'unknown error'}`;
  return (
    <div
      role="alert"
      className={cn(
        'flex flex-col gap-3 rounded-lg border border-border bg-surface p-4',
        compact && 'gap-2 p-3',
        className,
      )}
    >
      <div className="flex items-start gap-2 text-sm text-fg">
        <StatusIcon status={cancelled ? 'cancelled' : 'error'} size={15} className="mt-0.5" />
        <span className="min-w-0 break-words">{message}</span>
      </div>
      <div className="flex flex-wrap items-center gap-1.5">
        <Button size="xs" icon={RotateCcw} onClick={() => onRetry({})}>
          Retry
        </Button>
        <Menu items={retryItems} minWidth={220}>
          <Button size="xs" variant="ghost" icon={Sparkles} aria-haspopup="menu">
            Retry with…
          </Button>
        </Menu>
        <Button
          size="xs"
          variant="ghost"
          icon={FileText}
          onClick={() =>
            showStoryRawOutput(storyId, run.id, `${what} · ${PROVIDER_LABELS[run.provider]}`)
          }
        >
          Raw output
        </Button>
      </div>
    </div>
  );
}

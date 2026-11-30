/**
 * Shown below a sandboxed frame that reported a script error: the frame keeps running, but it may
 * not respond. The message is the frame's text, rendered as plain text only.
 */
import { Code2, RotateCcw } from 'lucide-react';
import { Button } from '../../ui';

export function ScriptErrorNotice({
  what,
  message,
  onReload,
  onShowSource,
}: {
  /** "playground", "visualisation" or "widget". */
  what: string;
  message: string;
  onReload: () => void;
  onShowSource?: () => void;
}) {
  return (
    <div
      role="status"
      className="flex flex-wrap items-center gap-2 rounded-md bg-warn-soft px-3 py-2 text-sm text-warn"
    >
      <span className="min-w-0 flex-1 break-words">
        This {what} hit a script error, so it may not respond: {message}
      </span>
      <Button size="xs" variant="ghost" icon={RotateCcw} onClick={onReload}>
        Reload
      </Button>
      {onShowSource ? (
        <Button size="xs" variant="ghost" icon={Code2} onClick={onShowSource}>
          Show source
        </Button>
      ) : null}
    </div>
  );
}

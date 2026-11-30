/**
 * An agent-authored widget in the sandbox (widget mode). The frame only reports its value through
 * `codesplainer.submit(value)` (accepted by the frame's message filter: source, nonce, schema,
 * size, rate). The value is shown as JSON text and sent only with the app's Check answer button.
 */
import { useRef, useState } from 'react';
import { RotateCcw } from 'lucide-react';
import { hashString } from '../../graph/cache';
import { Button } from '../../ui';
import { SandboxFrame } from '../sandbox/SandboxFrame';
import { ScriptErrorNotice } from '../sandbox/ScriptErrorNotice';
import { useNearViewport } from '../useNearViewport';
import { valueText, type KindProps } from './types';

export function InteractiveQuestion({
  question,
  draft,
  onChange,
  disabled,
  frameKey,
}: KindProps<'interactive-html'> & { frameKey: string }) {
  const box = useRef<HTMLDivElement>(null);
  const reload = useRef<HTMLButtonElement>(null);
  const near = useNearViewport(box);
  const [mountCount, setMountCount] = useState(0);
  const [scriptError, setScriptError] = useState<string | null>(null);
  const remount = () => {
    setScriptError(null);
    setMountCount((n) => n + 1);
  };
  return (
    <figure ref={box} className="flex flex-col gap-1.5" aria-label={`Widget: ${question.title}`}>
      <div className="flex items-center justify-between gap-2 text-xs">
        <span className="font-medium text-fg">{question.title}</span>
        <Button ref={reload} size="xs" variant="ghost" icon={RotateCcw} onClick={remount}>
          Reload
        </Button>
      </div>
      {question.instructions ? <p className="text-sm text-muted">{question.instructions}</p> : null}
      {near ? (
        <SandboxFrame
          key={`${frameKey}:${hashString(question.html)}:${mountCount}`}
          html={question.html}
          title={question.title}
          mode="widget"
          height={question.height}
          escapeTarget={reload}
          onError={setScriptError}
          onAnswer={(value) => {
            if (!disabled) onChange({ kind: 'interactive-html', value });
          }}
        />
      ) : (
        <div
          style={{ height: question.height }}
          className="rounded-md border border-dashed border-border"
        />
      )}
      {scriptError !== null ? (
        <ScriptErrorNotice what="widget" message={scriptError} onReload={remount} />
      ) : null}
      <p className="text-xs text-muted" aria-live="polite">
        {draft ? (
          <>
            Your answer: <code className="font-mono text-fg">{valueText(draft.value)}</code>
          </>
        ) : (
          'Use the widget to answer, then press Check answer.'
        )}
      </p>
    </figure>
  );
}

/**
 * Frame chrome of html and playground blocks: a labelled title bar outside the frame with Reload,
 * Stop and Show source. The frame's React key is content-addressed (scope + HTML hash + mount
 * count), so different HTML always gets a fresh document.
 */
import { useRef, useState } from 'react';
import { Code2, Play, RotateCcw, Square } from 'lucide-react';
import { hashString } from '../../graph/cache';
import { useAppStore } from '../../store';
import { Button, Dialog } from '../../ui';
import { SandboxFrame } from '../sandbox/SandboxFrame';
import { ScriptErrorNotice } from '../sandbox/ScriptErrorNotice';
import { useNearViewport } from '../useNearViewport';
import { CodeExcerpt } from './CodeExcerpt';
import { storyBlockKey, type BlockScope } from './ids';

export interface FrameBlockProps {
  blockId: string;
  scope: BlockScope;
  label: string;
  title: string;
  html: string;
  height: number;
  instructions?: string;
  /** Named in the script error notice. */
  kind?: 'visualisation' | 'playground';
}

export function FrameBlock({
  blockId,
  scope,
  label,
  title,
  html,
  height,
  instructions,
  kind = 'playground',
}: FrameBlockProps) {
  const box = useRef<HTMLDivElement>(null);
  const stopRef = useRef<HTMLButtonElement>(null);
  const near = useNearViewport(box);
  const [running, setRunning] = useState(true);
  const [mountCount, setMountCount] = useState(0);
  const [source, setSource] = useState(false);
  const [scriptError, setScriptError] = useState<string | null>(null);
  const reload = () => {
    setScriptError(null);
    setRunning(true);
    setMountCount((n) => n + 1);
  };
  const theme = useAppStore((s) => s.resolvedTheme);
  const key = `${storyBlockKey(scope, blockId)}:${hashString(html)}:${mountCount}`;
  return (
    <figure ref={box} className="flex flex-col gap-1.5" aria-label={`${label}: ${title}`}>
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
        <span className="text-muted">
          <span className="font-medium text-fg">{title}</span>
          <span className="ml-2">{label}</span>
        </span>
        <div className="flex items-center gap-1">
          <Button size="xs" variant="ghost" icon={RotateCcw} onClick={reload}>
            Reload
          </Button>
          <Button
            ref={stopRef}
            size="xs"
            variant="ghost"
            icon={running ? Square : Play}
            onClick={() => {
              if (!running) setMountCount((n) => n + 1);
              setScriptError(null);
              setRunning(!running);
            }}
          >
            {running ? 'Stop' : 'Run'}
          </Button>
          <Button size="xs" variant="ghost" icon={Code2} onClick={() => setSource(true)}>
            Show source
          </Button>
        </div>
      </div>
      {instructions ? <p className="text-sm text-muted">{instructions}</p> : null}
      {near && running ? (
        <SandboxFrame
          key={key}
          html={html}
          title={title}
          height={height}
          escapeTarget={stopRef}
          onError={setScriptError}
        />
      ) : (
        <div
          style={{ height }}
          className="flex items-center justify-center rounded-md border border-dashed border-border text-sm text-muted"
        >
          {running ? null : 'Stopped.'}
        </div>
      )}
      {scriptError !== null && running ? (
        <ScriptErrorNotice
          what={kind}
          message={scriptError}
          onReload={reload}
          onShowSource={() => setSource(true)}
        />
      ) : null}
      <Dialog open={source} onClose={() => setSource(false)} title={`Source: ${title}`} size="xl">
        <div className="max-h-[60vh] overflow-auto">
          <CodeExcerpt
            text={html}
            firstLine={1}
            highlightLines={[]}
            languageHint={{ path: 'source.html', hint: 'html' }}
            theme={theme}
            ariaLabel={`Source of ${title}`}
          />
        </div>
      </Dialog>
    </figure>
  );
}

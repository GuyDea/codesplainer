/** An excerpt of a workspace file, read live (the file may have changed since generation). */
import { useEffect, useRef, useState } from 'react';
import { ExternalLink, PanelRight } from 'lucide-react';
import type { CodeBlock as CodeBlockData, CodeBlockRef, FileContent } from '@codesplainer/shared';
import { api, errorMessage } from '../../lib/api';
import { openCode, openInEditor, useAppStore } from '../../store';
import { Button, Spinner } from '../../ui';
import { useNearViewport } from '../useNearViewport';
import { CodeExcerpt } from './CodeExcerpt';
import { codeBlockView, sliceLines } from './codeBlockView';

/** Reads the file of a code block (the dev playground's static stand-in for the server). */
export type ReadFile = (ref: CodeBlockRef, signal: AbortSignal) => Promise<FileContent>;
export function CodeBlock({
  block,
  workspaceId,
  readFile,
}: {
  block: CodeBlockData;
  workspaceId: string | null;
  /** Static preview: reads through this instead of the server and hides the open actions. */
  readFile?: ReadFile;
}) {
  const box = useRef<HTMLDivElement>(null);
  const near = useNearViewport(box);
  const theme = useAppStore((s) => s.resolvedTheme);
  const [file, setFile] = useState<FileContent | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const { ref } = block;
  useEffect(() => {
    if (!near || (!workspaceId && !readFile) || file) return;
    const controller = new AbortController();
    (readFile
      ? readFile(ref, controller.signal)
      : api.readFile(workspaceId!, ref.folder, ref.path, controller.signal)
    )
      .then((f) => setFile(f))
      .catch((err: unknown) => {
        if (!controller.signal.aborted) setError(errorMessage(err));
      });
    return () => controller.abort();
  }, [near, workspaceId, readFile, ref, file, attempt]);

  const lines = `${ref.startLine}–${ref.endLine}`;
  const actions = readFile ? null : (
    <div className="flex items-center gap-1">
      <Button size="xs" variant="ghost" icon={PanelRight} onClick={() => void openCode({ ...ref })}>
        Open in code panel
      </Button>
      <Button
        size="xs"
        variant="ghost"
        icon={ExternalLink}
        onClick={() => void openInEditor(ref, ref.startLine)}
      >
        Open in editor
      </Button>
    </div>
  );
  const view = file ? codeBlockView(file, ref) : null;
  return (
    <figure ref={box} className="flex flex-col gap-1.5">
      <figcaption className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted">
        <span>
          <span className="font-mono text-fg">{ref.path}</span>
          <span className="ml-1">lines {lines}</span>
          {block.caption ? <span className="ml-2">— {block.caption}</span> : null}
        </span>
        {actions}
      </figcaption>
      {error ? (
        <div
          role="alert"
          className="flex items-center gap-2 rounded-md border border-border p-3 text-sm text-danger"
        >
          Couldn't read the file: {error}
          <Button
            size="xs"
            onClick={() => {
              setError(null);
              setAttempt((n) => n + 1);
            }}
          >
            Retry
          </Button>
        </div>
      ) : !file || !view ? (
        <div className="flex h-16 items-center justify-center rounded-md border border-border">
          <Spinner size={14} />
        </div>
      ) : view.kind === 'too-large' ? (
        <p className="rounded-md border border-border p-3 text-sm text-muted">
          This part of the file is too large to show here.
        </p>
      ) : view.range === null ? (
        <p className="rounded-md border border-border p-3 text-sm text-muted">
          The file changed since this chapter was written; these lines no longer exist.
        </p>
      ) : (
        <>
          {view.kind === 'changed' ? (
            <p className="text-xs text-warn">The file changed since this chapter was written.</p>
          ) : null}
          <CodeExcerpt
            text={sliceLines(file.content, view.range)}
            firstLine={view.range.start}
            highlightLines={block.highlight.filter(
              (n) => n >= view.range!.start && n <= view.range!.end,
            )}
            languageHint={{ path: ref.path }}
            theme={theme}
            ariaLabel={`Code: ${ref.path} lines ${view.range.start}–${view.range.end}`}
          />
        </>
      )}
    </figure>
  );
}

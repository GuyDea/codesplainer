/**
 * The only place agent-authored HTML is rendered: a sandboxed srcdoc iframe with an opaque origin
 * (`sandbox="allow-scripts"` only), every permission denied, no referrer, and a CSP inside the
 * document (see document.ts). The document is built once per mount; theme changes are posted to
 * the frame instead of rebuilding it. A second load (the frame navigated) or a message flood
 * replaces the frame with a notice.
 */
import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import type { WidgetValue } from '@codesplainer/shared';
import { cn } from '../../lib/cn';
import { useAppStore } from '../../store';
import { buildSandboxDocument, newNonce } from './document';
import { PENDING_ANSWER_DELAY_MS, clampHeight, createFrameMessageFilter } from './messages';
import { DENY_ALL } from './permissions';
import { themeVars } from './theme';

export interface SandboxFrameProps {
  html: string;
  title: string;
  mode?: 'view' | 'widget';
  /** Initial height in px (80-900); the frame reports its own height afterwards. */
  height: number;
  /** Widget mode: the value the widget reported (shown and submitted by the app, never by the frame). */
  onAnswer?: (value: WidgetValue) => void;
  /** Focus target for Escape inside the frame (the toolbar's Stop button). */
  escapeTarget?: RefObject<HTMLElement | null>;
  /** The frame's first script error (plain text, ≤ 200 chars); the frame keeps running. */
  onError?: (message: string) => void;
  /** Called when the frame was stopped (navigation, flood); the parent offers Reload. */
  onStopped?: (reason: 'navigated' | 'flooded') => void;
  className?: string;
}

export const NAVIGATED_NOTICE = 'This playground tried to navigate and was stopped.';
export const FLOODED_NOTICE = 'This widget sent too many messages and was stopped.';

export function SandboxFrame({
  html,
  title,
  mode = 'view',
  height,
  onAnswer,
  escapeTarget,
  onStopped,
  onError,
  className,
}: SandboxFrameProps) {
  const frameRef = useRef<HTMLIFrameElement>(null);
  const [nonce] = useState(newNonce);
  // Built once per mount: a changed srcDoc would reload the frame (and trip the navigation watch).
  const [doc] = useState(() => buildSandboxDocument({ html, theme: themeVars(), nonce, mode }));
  const [frameHeight, setFrameHeight] = useState(() => clampHeight(height));
  const [stopped, setStopped] = useState<'navigated' | 'flooded' | null>(null);
  const loads = useRef(0);
  const resolvedTheme = useAppStore((s) => s.resolvedTheme);
  const callbacks = useRef({ onAnswer, onStopped, onError, escapeTarget });
  callbacks.current = { onAnswer, onStopped, onError, escapeTarget };

  // A layout effect, so the listener exists in the same task that inserts the frame: WebKit parses
  // a srcdoc frame and runs its scripts right away, and the bootstrap reports the first script
  // error only once, which a passive effect (attached a task later) would miss.
  useLayoutEffect(() => {
    const filter = createFrameMessageFilter({
      nonce,
      mode,
      source: () => frameRef.current?.contentWindow ?? null,
    });
    // A rate-limited answer is delivered once the rate allows, so the last value wins.
    let pendingTimer: ReturnType<typeof setTimeout> | undefined;
    const schedulePending = () => {
      if (pendingTimer !== undefined || !filter.hasPendingAnswer) return;
      pendingTimer = setTimeout(() => {
        pendingTimer = undefined;
        const msg = filter.takePendingAnswer();
        if (msg?.type === 'cs:answer') callbacks.current.onAnswer?.(msg.value);
        schedulePending();
      }, PENDING_ANSWER_DELAY_MS);
    };
    const onMessage = (event: MessageEvent) => {
      const msg = filter.accept(event);
      if (filter.flooded) {
        clearTimeout(pendingTimer);
        setStopped('flooded');
        callbacks.current.onStopped?.('flooded');
        return;
      }
      if (!msg) {
        schedulePending();
        return;
      }
      if (msg.type === 'cs:resize') setFrameHeight(msg.height);
      else if (msg.type === 'cs:answer') callbacks.current.onAnswer?.(msg.value);
      else if (msg.type === 'cs:error') callbacks.current.onError?.(msg.message);
      else callbacks.current.escapeTarget?.current?.focus();
    };
    window.addEventListener('message', onMessage);
    return () => {
      clearTimeout(pendingTimer);
      window.removeEventListener('message', onMessage);
    };
  }, [nonce, mode]);

  // Theme switches are posted; the document is never rebuilt.
  const firstTheme = useRef(true);
  useEffect(() => {
    if (firstTheme.current) {
      firstTheme.current = false;
      return;
    }
    const { vars, scheme } = themeVars();
    frameRef.current?.contentWindow?.postMessage({ type: 'cs:theme', vars, scheme }, '*');
  }, [resolvedTheme]);

  if (stopped) {
    return (
      <div
        role="status"
        className="flex min-h-20 items-center justify-center rounded-md border border-dashed border-border bg-surface-2 px-4 py-6 text-center text-sm text-muted"
      >
        {stopped === 'navigated' ? NAVIGATED_NOTICE : FLOODED_NOTICE}
      </div>
    );
  }
  return (
    <iframe
      ref={frameRef}
      sandbox="allow-scripts"
      srcDoc={doc}
      title={title}
      referrerPolicy="no-referrer"
      allow={DENY_ALL}
      onLoad={() => {
        loads.current += 1;
        if (loads.current > 1) {
          setStopped('navigated');
          callbacks.current.onStopped?.('navigated');
        }
      }}
      style={{ height: frameHeight }}
      className={cn(
        'block w-full rounded-md border border-border bg-bg focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none',
        className,
      )}
    />
  );
}

/**
 * A small read-only CodeMirror view for code and snippet blocks: line numbers from `firstLine`,
 * highlighted lines, the app's code theme (reconfigured on theme change, never recreated) and the
 * language loaded lazily.
 */
import { useEffect, useRef } from 'react';
import { Compartment, EditorState, RangeSetBuilder, StateField } from '@codemirror/state';
import { Decoration, EditorView, lineNumbers, type DecorationSet } from '@codemirror/view';
import { codeTheme, loadLanguage } from '../../panels/codemirror';

export interface CodeExcerptProps {
  text: string;
  firstLine: number;
  /** Absolute line numbers. */
  highlightLines: number[];
  languageHint?: { path: string; hint?: string };
  theme: 'light' | 'dark';
  ariaLabel: string;
  className?: string;
}

const highlightLine = Decoration.line({ class: 'cm-range-line' });

function highlights(lines: number[]) {
  return StateField.define<DecorationSet>({
    create(state) {
      const builder = new RangeSetBuilder<Decoration>();
      for (const n of [...new Set(lines)].sort((a, b) => a - b)) {
        if (n >= 1 && n <= state.doc.lines) {
          const line = state.doc.line(n);
          builder.add(line.from, line.from, highlightLine);
        }
      }
      return builder.finish();
    },
    update: (value) => value,
    provide: (f) => EditorView.decorations.from(f),
  });
}

export function CodeExcerpt({
  text,
  firstLine,
  highlightLines,
  languageHint,
  theme,
  ariaLabel,
  className,
}: CodeExcerptProps) {
  const host = useRef<HTMLDivElement>(null);
  const view = useRef<EditorView | null>(null);
  const themeSlot = useRef(new Compartment());
  const languageSlot = useRef(new Compartment());
  const initialTheme = useRef(theme);
  const highlightKey = highlightLines.join(',');
  const langPath = languageHint?.path;
  const langHint = languageHint?.hint;

  useEffect(() => {
    if (!host.current) return;
    const relative = highlightKey
      ? highlightKey.split(',').map((n) => Number(n) - firstLine + 1)
      : [];
    const v = new EditorView({
      parent: host.current,
      state: EditorState.create({
        doc: text,
        extensions: [
          EditorState.readOnly.of(true),
          EditorView.editable.of(false),
          lineNumbers({ formatNumber: (n) => String(n + firstLine - 1) }),
          highlights(relative),
          themeSlot.current.of(codeTheme(initialTheme.current)),
          languageSlot.current.of([]),
          EditorView.contentAttributes.of({ 'aria-label': ariaLabel, tabindex: '0' }),
        ],
      }),
    });
    view.current = v;
    let cancelled = false;
    if (langPath) {
      void loadLanguage(langPath, langHint).then((lang) => {
        if (!cancelled && lang) v.dispatch({ effects: languageSlot.current.reconfigure(lang) });
      });
    }
    return () => {
      cancelled = true;
      v.destroy();
      view.current = null;
    };
    // One view per text; the theme is reconfigured below without recreating it.
  }, [text, firstLine, highlightKey, langPath, langHint, ariaLabel]);

  useEffect(() => {
    view.current?.dispatch({ effects: themeSlot.current.reconfigure(codeTheme(theme)) });
  }, [theme]);

  return (
    <div
      ref={host}
      className={`font-mono ${className ?? 'overflow-x-auto rounded-md border border-border text-[0.78125rem]'}`}
    />
  );
}

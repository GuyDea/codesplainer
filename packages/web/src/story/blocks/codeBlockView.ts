/** What a code block can show of the current file (it may have changed since generation). */
import type { CodeBlockRef, FileContent } from '@codesplainer/shared';
import { clampRange, type LineRange } from '../../panels/codemirror';

export type CodeBlockView =
  | { kind: 'too-large' }
  | { kind: 'changed'; range: LineRange | null }
  | { kind: 'ok'; range: LineRange };

export function codeBlockView(
  file: Pick<FileContent, 'binary' | 'truncated' | 'lineCount'>,
  ref: Pick<CodeBlockRef, 'startLine' | 'endLine'>,
): CodeBlockView {
  if (file.binary || (file.truncated && ref.endLine > file.lineCount)) return { kind: 'too-large' };
  if (ref.startLine > file.lineCount) return { kind: 'changed', range: null };
  if (ref.endLine > file.lineCount)
    return { kind: 'changed', range: clampRange(ref, file.lineCount) };
  return { kind: 'ok', range: { start: ref.startLine, end: ref.endLine } };
}

/** The lines of a range (1-based, inclusive). */
export function sliceLines(content: string, range: LineRange): string {
  return content
    .split('\n')
    .slice(range.start - 1, range.end)
    .join('\n');
}

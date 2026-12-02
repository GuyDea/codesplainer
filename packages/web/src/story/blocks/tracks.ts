/**
 * Which track of the chapter grid (styles.css `.reader-grid`) a block sits on: prose and code
 * excerpts on the reading measure (`text`); diagrams, visualisations and playgrounds on `wide`,
 * where they get up to 80rem instead of the prose width. A snippet with long lines goes wide too,
 * so it doesn't scroll sideways.
 */
import type { Block } from '@codesplainer/shared';

export type BlockTrack = 'text' | 'wide';

/** Longer lines than this (in characters) don't fit the text track at the code font size. */
export const WIDE_CODE_COLUMNS = 80;

/** True when some line of `code` is longer than WIDE_CODE_COLUMNS. */
export function hasLongLines(code: string): boolean {
  return code.split('\n').some((line) => line.length > WIDE_CODE_COLUMNS);
}

export function blockTrack(block: Block): BlockTrack {
  switch (block.type) {
    case 'diagram':
    case 'html':
    case 'playground':
      return 'wide';
    case 'snippet':
      return hasLongLines(block.code) ? 'wide' : 'text';
    case 'prose':
    case 'code':
      return 'text';
  }
}

import { describe, expect, it } from 'vitest';
import { codeBlockView, sliceLines } from '../../src/story/blocks/codeBlockView';

const file = (patch: Partial<{ binary: boolean; truncated: boolean; lineCount: number }> = {}) => ({
  binary: false,
  truncated: false,
  lineCount: 50,
  ...patch,
});

describe('codeBlockView', () => {
  it('binary → too large; truncated past the end → too large; inside → ok', () => {
    expect(codeBlockView(file({ binary: true }), { startLine: 1, endLine: 2 })).toEqual({
      kind: 'too-large',
    });
    expect(codeBlockView(file({ truncated: true }), { startLine: 40, endLine: 60 })).toEqual({
      kind: 'too-large',
    });
    expect(codeBlockView(file({ truncated: true }), { startLine: 1, endLine: 10 })).toEqual({
      kind: 'ok',
      range: { start: 1, end: 10 },
    });
  });

  it('changed files: lines gone → no range; end past the file → clamped', () => {
    expect(codeBlockView(file(), { startLine: 60, endLine: 70 })).toEqual({
      kind: 'changed',
      range: null,
    });
    expect(codeBlockView(file(), { startLine: 45, endLine: 70 })).toEqual({
      kind: 'changed',
      range: { start: 45, end: 50 },
    });
  });

  it('slices the content', () => {
    expect(sliceLines('a\nb\nc\nd', { start: 2, end: 3 })).toBe('b\nc');
  });
});

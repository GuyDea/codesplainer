import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { EditorView } from '@codemirror/view';
import { SNIPPET_LANGUAGES } from '@codesplainer/shared';
import { loadLanguage } from '../../src/panels/codemirror';
import { CodeExcerpt } from '../../src/story/blocks/CodeExcerpt';

afterEach(() => cleanup());

describe('CodeExcerpt', () => {
  it('numbers lines from firstLine and highlights absolute lines; theme switch keeps the view', () => {
    const props = {
      text: 'a\nb\nc',
      firstLine: 41,
      highlightLines: [42],
      ariaLabel: 'Code: x.ts lines 41–43',
    };
    const { container, rerender } = render(<CodeExcerpt {...props} theme="light" />);
    const gutter = [...container.querySelectorAll('.cm-lineNumbers .cm-gutterElement')].map(
      (e) => e.textContent,
    );
    expect(gutter).toContain('41');
    expect(gutter).toContain('43');
    const lines = container.querySelectorAll('.cm-line');
    expect(lines[1]?.classList.contains('cm-range-line')).toBe(true);
    expect(lines[0]?.classList.contains('cm-range-line')).toBe(false);
    const editor = container.querySelector('.cm-editor');
    const view = EditorView.findFromDOM(editor as HTMLElement);
    rerender(<CodeExcerpt {...props} theme="dark" />);
    expect(container.querySelector('.cm-editor')).toBe(editor);
    expect(EditorView.findFromDOM(container.querySelector('.cm-editor') as HTMLElement)).toBe(view);
  });

  it('every snippet language resolves to a CodeMirror language', async () => {
    for (const [id, ext] of Object.entries(SNIPPET_LANGUAGES)) {
      expect(await loadLanguage(`snippet.${ext}`, id), id).not.toBeNull();
    }
  });
});

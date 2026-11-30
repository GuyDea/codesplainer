import { describe, expect, it } from 'vitest';
import {
  TABLE_MAX_COLUMNS,
  TABLE_MAX_ROWS,
  parseInline,
  parseMarkdown,
  type Inline,
} from '../../src/story/markdown/parse';
import chapterSample from '../../../shared/test/fixtures/kiro-3.7.1/chapter-code-1.json';

describe('markdown subset', () => {
  it('parses blocks; # and ## become level 3', () => {
    const blocks = parseMarkdown(
      '# Title\n\nSome *text* and **bold**.\n\n- a\n- b\n\n1. one\n2. two\n\n> quoted\n\n```ts\nconst x = 1;\n```\n#### Small',
    );
    expect(blocks.map((b) => b.type)).toEqual([
      'heading',
      'paragraph',
      'list',
      'list',
      'quote',
      'code',
      'heading',
    ]);
    expect(blocks[0]).toMatchObject({ level: 3 });
    expect(blocks[6]).toMatchObject({ level: 4 });
    expect(blocks[3]).toMatchObject({ ordered: true });
    expect(blocks[5]).toEqual({ type: 'code', text: 'const x = 1;' });
  });

  it('keeps raw HTML as literal text', () => {
    const [p] = parseMarkdown('<img src=x onerror=alert(1)> <script>alert(1)</script>');
    expect(p).toEqual({
      type: 'paragraph',
      children: [{ type: 'text', text: '<img src=x onerror=alert(1)> <script>alert(1)</script>' }],
    });
  });

  it('links only for http(s); javascript: and data: links become text; images become text', () => {
    expect(parseInline('[ok](https://example.com)')).toEqual([
      { type: 'link', href: 'https://example.com', children: [{ type: 'text', text: 'ok' }] },
    ]);
    expect(parseInline('[x](javascript:alert(1))').every((n) => n.type === 'text')).toBe(true);
    expect(parseInline('[x](javascript:alert)').every((n) => n.type === 'text')).toBe(true);
    expect(parseInline('[x](data:text/html,hi)').every((n) => n.type === 'text')).toBe(true);
    expect(parseInline('![alt](https://e.invalid/i.png)')).toEqual([
      { type: 'text', text: 'alt (https://e.invalid/i.png)' },
    ]);
  });

  it('inline code, emphasis and snake_case words', () => {
    expect(parseInline('use `a*b` here')).toEqual([
      { type: 'text', text: 'use ' },
      { type: 'code', text: 'a*b' },
      { type: 'text', text: ' here' },
    ]);
    expect(parseInline('snake_case_name').every((n) => n.type === 'text')).toBe(true);
    expect(parseInline('*em*')[0]).toMatchObject({ type: 'em' });
  });
});

describe('GFM tables (M7)', () => {
  const text = (cells: Inline[][]) =>
    cells.map((c) => c.map((n) => (n.type === 'text' || n.type === 'code' ? n.text : '')).join(''));
  const table = (md: string) => {
    const b = parseMarkdown(md).find((x) => x.type === 'table');
    if (b?.type !== 'table') throw new Error('no table');
    return b;
  };

  it('parses the table of the real Kiro chapter into 3 columns', () => {
    const prose = (chapterSample as { blocks: { text: string }[] }).blocks
      .map((b) => b.text)
      .find((t) => t.includes('| Scope |'))!;
    const blocks = parseMarkdown(prose);
    expect(blocks.map((b) => b.type)).toEqual(['heading', 'paragraph', 'table', 'paragraph']);
    const t = table(prose);
    expect(text(t.head)).toEqual(['Scope', 'Origin', 'Meaning']);
    expect(t.rows).toHaveLength(4);
    expect(text(t.rows[1]!)).toEqual(['graph', 'ask-graph', 'follow-up about the current diagram']);
    expect(t.rows[1]![1]![0]).toEqual({ type: 'code', text: 'ask-graph' });
  });

  it('alignment, escaped pipes, pipes in code, short and long rows', () => {
    const t = table(
      'a | b | c\n:--- | :---: | ---:\nx \\| y | `p | q` | 3\nonly\n1 | 2 | 3 | 4\n\nafter',
    );
    expect(t.align).toEqual(['left', 'center', 'right']);
    expect(text(t.rows[0]!)).toEqual(['x | y', 'p | q', '3']);
    // "only" has no pipe: it ends the table.
    expect(t.rows).toHaveLength(1);
    const u = table('a | b\n--|--\n| 1 |\n1 | 2 | 3');
    expect(text(u.rows[0]!)).toEqual(['1', '']);
    expect(text(u.rows[1]!)).toEqual(['1', '2']);
  });

  it('caps columns and rows', () => {
    const head = Array.from({ length: 10 }, (_, i) => `h${i}`).join(' | ');
    const delim = Array.from({ length: 10 }, () => '---').join(' | ');
    const rows = Array.from({ length: 50 }, (_, i) => `| ${i} |`.repeat(1) + ' x |'.repeat(9));
    const t = table([head, delim, ...rows].join('\n'));
    expect(t.head).toHaveLength(TABLE_MAX_COLUMNS);
    expect(t.align).toHaveLength(TABLE_MAX_COLUMNS);
    expect(t.rows).toHaveLength(TABLE_MAX_ROWS);
  });

  it('lines with pipes but no delimiter row stay paragraphs; raw HTML in cells stays text', () => {
    expect(parseMarkdown('a | b\nc | d').map((b) => b.type)).toEqual(['paragraph']);
    expect(parseMarkdown('a | b\n--- | --- | ---').map((b) => b.type)).toEqual(['paragraph']);
    const t = table('x | y\n--- | ---\n<b>bold</b> | <img src=x>');
    expect(text(t.rows[0]!)).toEqual(['<b>bold</b>', '<img src=x>']);
  });
});

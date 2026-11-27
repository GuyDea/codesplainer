import { describe, expect, it } from 'vitest';
import { parseInline, parseMarkdown } from '../../src/story/markdown/parse';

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

import { describe, expect, it } from 'vitest';
import {
  SNIPPET_LANGUAGES,
  STORY_LIMITS,
  blockListSchema,
  blockSchema,
  codeBlockRefSchema,
  conceptKey,
  toSnippetLanguage,
  utf8Bytes,
} from '../src';

describe('snippet languages', () => {
  it('maps synonyms', () => {
    expect(toSnippetLanguage('ts')).toBe('typescript');
    expect(toSnippetLanguage('JS')).toBe('javascript');
    expect(toSnippetLanguage('py')).toBe('python');
    for (const s of ['bash', 'sh', 'zsh']) expect(toSnippetLanguage(s)).toBe('shell');
    expect(toSnippetLanguage('c#')).toBe('csharp');
    expect(toSnippetLanguage('c++')).toBe('cpp');
    expect(toSnippetLanguage('yml')).toBe('yaml');
    expect(toSnippetLanguage('md')).toBe('markdown');
    for (const k of Object.keys(SNIPPET_LANGUAGES)) expect(toSnippetLanguage(k)).toBe(k);
  });

  it('maps anything else to text', () => {
    expect(toSnippetLanguage('brainfuck')).toBe('text');
    expect(toSnippetLanguage('')).toBe('text');
    expect(toSnippetLanguage(42)).toBe('text');
  });
});

describe('code block refs', () => {
  const ok = { folder: 'demo', path: 'src/app.ts', startLine: 1, endLine: 80 };
  it('accepts an 80-line range', () => {
    expect(codeBlockRefSchema.safeParse(ok).success).toBe(true);
  });
  it('rejects missing lines and longer ranges', () => {
    expect(codeBlockRefSchema.safeParse({ folder: 'demo', path: 'a.ts' }).success).toBe(false);
    expect(codeBlockRefSchema.safeParse({ ...ok, endLine: 81 }).success).toBe(false);
    expect(codeBlockRefSchema.safeParse({ ...ok, startLine: 5, endLine: 4 }).success).toBe(false);
  });
  it('rejects highlights outside the range', () => {
    const block = { type: 'code', id: 'b1', ref: { ...ok, endLine: 10 }, highlight: [11] };
    expect(blockSchema.safeParse(block).success).toBe(false);
    expect(blockSchema.safeParse({ ...block, highlight: [10] }).success).toBe(true);
  });
});

describe('html limits', () => {
  const html = (s: string) => ({ type: 'html', id: 'b1', title: 'Chart', html: s, height: 320 });
  it('counts UTF-8 bytes, not characters', () => {
    const ascii = 'a'.repeat(STORY_LIMITS.htmlBytes);
    expect(blockSchema.safeParse(html(ascii)).success).toBe(true);
    expect(blockSchema.safeParse(html(`${ascii}a`)).success).toBe(false);
    // "é" is 2 bytes: half the limit in characters is exactly at the limit.
    const accented = 'é'.repeat(STORY_LIMITS.htmlBytes / 2);
    expect(utf8Bytes(accented)).toBe(STORY_LIMITS.htmlBytes);
    expect(blockSchema.safeParse(html(accented)).success).toBe(true);
    expect(blockSchema.safeParse(html(`${accented}é`)).success).toBe(false);
  });
  it('clamps heights by schema', () => {
    expect(blockSchema.safeParse({ ...html('<p>x</p>'), height: 79 }).success).toBe(false);
    expect(blockSchema.safeParse({ ...html('<p>x</p>'), height: 901 }).success).toBe(false);
  });
});

describe('block lists', () => {
  const prose = (i: number, len = 10) => ({
    type: 'prose',
    id: `b${i}`,
    markdown: 'x'.repeat(len),
  });
  it('enforces block counts per scope', () => {
    const ten = Array.from({ length: 10 }, (_, i) => prose(i));
    expect(blockListSchema('chapter').safeParse(ten).success).toBe(true);
    expect(blockListSchema('chapter').safeParse([...ten, prose(11)]).success).toBe(false);
    expect(blockListSchema('answer').safeParse(ten.slice(0, 6)).success).toBe(true);
    expect(blockListSchema('answer').safeParse(ten.slice(0, 7)).success).toBe(false);
    expect(blockListSchema('chapter').safeParse([]).success).toBe(false);
  });
  it('enforces the total prose and per-type caps', () => {
    const long = [prose(1, 1500), prose(2, 1500)];
    expect(blockListSchema('answer').safeParse(long).success).toBe(true);
    expect(blockListSchema('answer').safeParse([...long, prose(3, 1)]).success).toBe(false);
    const html = (i: number) => ({ type: 'html', id: `h${i}`, title: 't', html: 'x', height: 100 });
    expect(blockListSchema('chapter').safeParse([html(1), html(2)]).success).toBe(true);
    expect(blockListSchema('chapter').safeParse([html(1), html(2), html(3)]).success).toBe(false);
    expect(blockListSchema('answer').safeParse([html(1), html(2)]).success).toBe(false);
  });
  it('rejects duplicate block ids', () => {
    expect(blockListSchema('chapter').safeParse([prose(1), prose(1)]).success).toBe(false);
  });
});

describe('conceptKey', () => {
  it('slugs with NFKD and strips diacritics', () => {
    expect(conceptKey('Café Résumé')).toBe('cafe-resume');
    expect(conceptKey('  C++ / Templates ')).toBe('c-templates');
  });
  it('caps at 60 characters without a trailing dash', () => {
    const key = conceptKey(`${'a'.repeat(59)} b`);
    expect(key.length).toBeLessThanOrEqual(60);
    expect(key.endsWith('-')).toBe(false);
  });
  it('falls back to "concept"', () => {
    expect(conceptKey('!!!')).toBe('concept');
  });
});

import { describe, expect, it } from 'vitest';
import type { Block } from '@codesplainer/shared';
import { blockTrack, hasLongLines, WIDE_CODE_COLUMNS } from '../../src/story/blocks/tracks';
import { chapterOutline, inlineText } from '../../src/story/outline';
import { parseInline } from '../../src/story/markdown/parse';
import { currentTarget } from '../../src/story/useScrollSpy';
import { railMaxSize } from '../../src/screens/story/StoryLayout';

const diagram = (id: string, title: string): Block => ({
  type: 'diagram',
  id,
  spec: { kind: 'architecture', title, nodes: [], edges: [] } as never,
});
const frame = (type: 'html' | 'playground', id: string, title: string): Block =>
  ({ type, id, title, html: '<p>x</p>', height: 300 }) as Block;
const snippet = (code: string): Block => ({
  type: 'snippet',
  id: 's',
  language: 'typescript',
  code,
});

describe('chapterOutline', () => {
  it('lists prose headings and titled blocks in reading order, with anchor ids', () => {
    const blocks: Block[] = [
      { type: 'prose', id: 'b1', markdown: 'Intro.\n\n## Priors\n\nText.\n\n#### A **detail**' },
      diagram('b2', 'Belief update'),
      { type: 'prose', id: 'b3', markdown: '### Evidence `P(E)`\n\nMore.' },
      frame('playground', 'b4', 'Weather slider'),
      frame('html', 'b5', 'A chart'),
      snippet('let x = 1;'),
      {
        type: 'code',
        id: 'b7',
        ref: { folder: 'app', path: 'a.ts', startLine: 1, endLine: 2 },
        highlight: [],
      },
    ];
    expect(chapterOutline(blocks)).toEqual([
      { id: 'sec-b1-h0', label: 'Priors', depth: 0, kind: 'heading' },
      { id: 'sec-b1-h1', label: 'A detail', depth: 1, kind: 'heading' },
      { id: 'sec-b2', label: 'Belief update', depth: 2, kind: 'diagram' },
      { id: 'sec-b3-h0', label: 'Evidence P(E)', depth: 0, kind: 'heading' },
      { id: 'sec-b4', label: 'Weather slider', depth: 1, kind: 'playground' },
      { id: 'sec-b5', label: 'A chart', depth: 1, kind: 'html' },
    ]);
  });
  it('blocks before any heading are top level; a chapter without either has no outline', () => {
    expect(chapterOutline([diagram('b1', 'Overview')])).toEqual([
      { id: 'sec-b1', label: 'Overview', depth: 0, kind: 'diagram' },
    ]);
    expect(chapterOutline([{ type: 'prose', id: 'b1', markdown: 'Just text.' }])).toEqual([]);
  });
  it('skips empty headings but keeps the numbering of the rendered headings', () => {
    const blocks: Block[] = [{ type: 'prose', id: 'b1', markdown: '### **  **\n\n### Second' }];
    expect(chapterOutline(blocks)).toEqual([
      { id: 'sec-b1-h1', label: 'Second', depth: 0, kind: 'heading' },
    ]);
  });
  it('inlineText flattens inline markup', () => {
    expect(inlineText(parseInline('A [*link*](https://x.dev) and `code`'))).toBe('A link and code');
  });
});

describe('blockTrack', () => {
  it('puts diagrams, visualisations and playgrounds on the wide track, text on the measure', () => {
    expect(blockTrack(diagram('b1', 'D'))).toBe('wide');
    expect(blockTrack(frame('html', 'b2', 'H'))).toBe('wide');
    expect(blockTrack(frame('playground', 'b3', 'P'))).toBe('wide');
    expect(blockTrack({ type: 'prose', id: 'b4', markdown: 'x' })).toBe('text');
    expect(
      blockTrack({
        type: 'code',
        id: 'b5',
        ref: { folder: 'app', path: 'a.ts', startLine: 1, endLine: 2 },
        highlight: [],
      }),
    ).toBe('text');
  });
  it('a snippet goes wide only with lines longer than the text track fits', () => {
    const long = 'x'.repeat(WIDE_CODE_COLUMNS + 1);
    expect(blockTrack(snippet(`short\n${'x'.repeat(WIDE_CODE_COLUMNS)}`))).toBe('text');
    expect(blockTrack(snippet(`short\n${long}`))).toBe('wide');
    expect(hasLongLines(long)).toBe(true);
  });
});

describe('currentTarget (scroll-spy)', () => {
  const tops = [
    { id: 'a', top: -400 },
    { id: 'b', top: 50 },
    { id: 'c', top: 600 },
  ];
  it('is the last target above the line, else the first', () => {
    expect(currentTarget(tops, 80, false, 900)).toBe('b');
    expect(currentTarget(tops, 40, false, 900)).toBe('a');
    expect(currentTarget([{ id: 'a', top: 300 }], 80, false, 900)).toBe('a');
    expect(currentTarget([], 80, false, 900)).toBeNull();
  });
  it('at the end of the reader: the last target on screen', () => {
    expect(currentTarget(tops, 80, true, 900)).toBe('c');
    expect(currentTarget(tops, 80, true, 500)).toBe('b');
  });
});

describe('railMaxSize', () => {
  it('is 22rem, or 35 % where that is smaller', () => {
    expect(railMaxSize(3440, 16)).toBe('22rem');
    expect(railMaxSize(1280, 16)).toBe('22rem');
    expect(railMaxSize(900, 16)).toBe('35');
    // Larger text: 22rem is wider, so 35 % binds up to a wider window.
    expect(railMaxSize(1280, 24)).toBe('35');
  });
});

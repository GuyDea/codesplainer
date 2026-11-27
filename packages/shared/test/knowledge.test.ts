import { describe, expect, it } from 'vitest';
import {
  classifyAssumption,
  cleanConceptLabel,
  conceptKey,
  emptyKnowledgeFile,
  entriesByKey,
  knowledgeFileSchema,
  type KnowledgeEntry,
} from '../src';

const entry = (key: string, patch: Partial<KnowledgeEntry>): KnowledgeEntry => ({
  id: key,
  key,
  label: key,
  level: 'used',
  status: 'confirmed',
  createdAt: 'x',
  updatedAt: 'x',
  evidence: [],
  ...patch,
});

describe('concepts', () => {
  it('conceptKey: NFKD, lower-case, dashes, ≤ 60 chars, fallback', () => {
    expect(conceptKey('Dependency Injection')).toBe('dependency-injection');
    expect(conceptKey('Café  über/Größe')).toBe('cafe-uber-gro-e');
    expect(conceptKey('C++ & C#')).toBe('c-c');
    expect(conceptKey('—')).toBe('concept');
    expect(conceptKey('a'.repeat(80)).length).toBe(60);
  });

  it('cleanConceptLabel squishes and keeps ≤ 6 words', () => {
    expect(cleanConceptLabel('  one  two three four five six seven ')).toBe(
      'one two three four five six',
    );
  });
});

describe('classifyAssumption (AC 45)', () => {
  const byKey = entriesByKey([
    entry('backed', { level: 'expert' }),
    entry('low', { level: 'none' }),
    entry('guess', { level: 'expert', status: 'inferred' }),
  ]);
  it('gives backed / inferred / unbacked / conflict as in FR-64', () => {
    expect(classifyAssumption({ key: 'backed', level: 'used' }, byKey)).toBe('backed');
    expect(classifyAssumption({ key: 'guess', level: 'used' }, byKey)).toBe('inferred');
    expect(classifyAssumption({ key: 'missing', level: 'used' }, byKey)).toBe('unbacked');
    expect(classifyAssumption({ key: 'low', level: 'idea' }, byKey)).toBe('conflict');
    expect(classifyAssumption({ key: 'low', level: 'none' }, byKey)).toBe('backed');
  });
});

describe('knowledgeFileSchema', () => {
  it('parses an empty profile and rejects duplicate keys and > 10 evidence items', () => {
    expect(knowledgeFileSchema.parse(emptyKnowledgeFile())).toEqual(emptyKnowledgeFile());
    const file = { ...emptyKnowledgeFile(), entries: [entry('a', {}), entry('a', { id: 'b' })] };
    expect(knowledgeFileSchema.safeParse(file).success).toBe(false);
    const ev = { source: 'manual' as const, at: 'x' };
    const many = {
      ...emptyKnowledgeFile(),
      entries: [entry('a', { evidence: Array(11).fill(ev) })],
    };
    expect(knowledgeFileSchema.safeParse(many).success).toBe(false);
  });
});

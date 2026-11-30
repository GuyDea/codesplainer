import { describe, expect, it } from 'vitest';
import { normalizeCalibrationAnswer } from '@codesplainer/shared';
import { extractJson, looksLikeDiagram, parseAnswer } from '../../src/agents/extract';
import { kiroText } from '../../../shared/test/fixtures/kiro';

const diagram = { title: 'T', nodes: [{ id: 'a', label: 'A' }], edges: [] };

describe('extractJson', () => {
  it('parses a pure JSON answer', () => {
    expect(extractJson(JSON.stringify(diagram))).toEqual(diagram);
    expect(extractJson(`\uFEFF  ${JSON.stringify({ ok: true })}\n`)).toEqual({ ok: true });
  });

  it('prefers the last valid ```json fence', () => {
    const text = [
      'First try:',
      '```json',
      JSON.stringify({ title: 'old', nodes: [{ id: 'x' }] }),
      '```',
      'Broken one:',
      '```json',
      '{ "title": "bad", "nodes": [ }',
      '```',
      'Final:',
      '```json',
      JSON.stringify(diagram),
      '```',
    ].join('\n');
    expect(extractJson(text)).toEqual(diagram);
  });

  it('finds JSON embedded in prose with braces inside strings', () => {
    const inner = { title: 'Uses {braces} and "quotes" \\ ok', nodes: [{ id: 'a', label: 'x}' }] };
    const text = `Sure! Here is the diagram {as requested}:\n${JSON.stringify(inner)}\nHope it helps :}`;
    expect(extractJson(text)).toEqual(inner);
  });

  it('prefers an object with a node list over other objects', () => {
    const text = `Config: {"a": 1}\nDiagram: ${JSON.stringify(diagram)}\nMeta: {"b": 2}`;
    expect(extractJson(text)).toEqual(diagram);
    const wrapped = `Result: {"result": ${JSON.stringify(diagram)}}`;
    expect(looksLikeDiagram(extractJson(wrapped))).toBe(true);
  });

  it('repairs trailing commas, comments and smart quotes', () => {
    expect(extractJson('{"title": "T", "nodes": [{"id": "a",},], // done\n}')).toEqual({
      title: 'T',
      nodes: [{ id: 'a' }],
    });
    expect(extractJson('Answer: {“ok”: true}')).toEqual({ ok: true });
  });

  it('falls back to the largest object and returns undefined without JSON', () => {
    expect(extractJson('a {"x": 1} b {"y": {"z": 2}}')).toEqual({ y: { z: 2 } });
    expect(extractJson('no json here, just {prose}')).toBeUndefined();
    expect(extractJson('')).toBeUndefined();
  });

  it('accepts a custom preference', () => {
    const text = '{"ok": false} then {"ok": true, "final": 1} then {"other": 1}';
    expect(
      extractJson(text, { prefer: (v) => typeof v === 'object' && v !== null && 'final' in v }),
    ).toEqual({
      ok: true,
      final: 1,
    });
  });
});

describe('parseAnswer', () => {
  const asks = (v: unknown) => ({
    ok:
      typeof v === 'object' &&
      v !== null &&
      Array.isArray((v as { questions?: unknown }).questions) &&
      (v as { questions: unknown[] }).questions.length > 0,
  });
  const calibration = (v: unknown) => normalizeCalibrationAnswer(v, { kind: 'code' });

  it('takes the validating object of a "Correction:" answer (real Kiro sample)', () => {
    const text = kiroText('calibration-double-object.txt');
    const picked = parseAnswer(text, asks) as { status: string };
    expect(picked.status).toBe('questions');
    expect(calibration(picked).ok).toBe(true);
    // Without a validator: the largest object, as before.
    expect((parseAnswer(text) as { status: string }).status).toBe('questions');
  });

  it('prefers a valid object even when an invalid one is larger', () => {
    const invalid = JSON.stringify({ status: 'ready_not', questions: [], note: 'x'.repeat(400) });
    const valid = JSON.stringify({ status: 'ask', questions: [{ text: 'Q?' }] });
    const text = `${invalid}
Correction: the reply below is the actual answer.
${valid}`;
    expect(parseAnswer(text, asks)).toEqual(JSON.parse(valid));
    expect(parseAnswer(text)).toEqual(JSON.parse(invalid));
  });

  it('falls back to the usual extraction when nothing validates', () => {
    const text = 'a {"x": 1} b {"y": {"z": 2}}';
    expect(parseAnswer(text, () => ({ ok: false }))).toEqual({ y: { z: 2 } });
    expect(parseAnswer('no json', () => ({ ok: false }))).toBe('no json');
  });
});

/**
 * Syntax check of the inline scripts of agent HTML (visualisations, playgrounds, quiz widgets).
 * A bounded linear scan finds the classic inline scripts; each is compiled with node:vm, never
 * run. A script that doesn't parse would leave a playground that renders and does nothing.
 */
import { Script } from 'node:vm';

export interface InlineScript {
  /** 1-based position among the document's checked scripts. */
  index: number;
  code: string;
}

const JS_TYPES = new Set([
  '',
  'text/javascript',
  'application/javascript',
  'text/ecmascript',
  'application/ecmascript',
  'application/x-javascript',
  'text/jscript',
]);

const isSpace = (c: string | undefined) =>
  c === ' ' || c === '\n' || c === '\t' || c === '\r' || c === '\f';

/** Attributes of the tag whose name ends at `from`; returns them and the index after `>`. */
function readAttributes(lower: string, from: number): { attrs: Map<string, string>; end: number } {
  const attrs = new Map<string, string>();
  let i = from;
  const n = lower.length;
  while (i < n) {
    while (i < n && (isSpace(lower[i]) || lower[i] === '/')) i++;
    if (i >= n) break;
    if (lower[i] === '>') return { attrs, end: i + 1 };
    let name = '';
    while (i < n && !isSpace(lower[i]) && lower[i] !== '>' && lower[i] !== '=' && lower[i] !== '/')
      name += lower[i++];
    while (i < n && isSpace(lower[i])) i++;
    let value = '';
    if (lower[i] === '=') {
      i++;
      while (i < n && isSpace(lower[i])) i++;
      const q = lower[i];
      if (q === '"' || q === "'") {
        const close = lower.indexOf(q, i + 1);
        const stop = close < 0 ? n : close;
        value = lower.slice(i + 1, stop);
        i = stop + 1;
      } else {
        while (i < n && !isSpace(lower[i]) && lower[i] !== '>') value += lower[i++];
      }
    }
    if (name && !attrs.has(name)) attrs.set(name, value.trim());
  }
  return { attrs, end: n };
}

/**
 * The classic inline scripts of an HTML document or fragment, in order. Comments are skipped;
 * scripts with `src`, modules and data blocks (application/json, text/template, …) are not checked.
 */
export function inlineScripts(html: string): InlineScript[] {
  const lower = html.toLowerCase();
  const out: InlineScript[] = [];
  let i = 0;
  while (i < lower.length) {
    const lt = lower.indexOf('<', i);
    if (lt < 0) break;
    if (lower.startsWith('<!--', lt)) {
      const close = lower.indexOf('-->', lt + 4);
      i = close < 0 ? lower.length : close + 3;
      continue;
    }
    const after = lower[lt + 7];
    if (
      !lower.startsWith('<script', lt) ||
      !(after === undefined || after === '>' || after === '/' || isSpace(after))
    ) {
      i = lt + 1;
      continue;
    }
    const { attrs, end } = readAttributes(lower, lt + 7);
    const close = lower.indexOf('</script', end);
    const stop = close < 0 ? lower.length : close;
    const type = attrs.get('type') ?? '';
    if (!attrs.has('src') && JS_TYPES.has(type))
      out.push({ index: out.length + 1, code: html.slice(end, stop) });
    i = close < 0 ? lower.length : close + 8;
  }
  return out;
}

export type ScriptCheck =
  { ok: true } | { ok: false; script: number; line: number; message: string };

/** Compile (never run) every inline script; the first that doesn't parse. */
export function checkScripts(html: string): ScriptCheck {
  for (const s of inlineScripts(html)) {
    try {
      new Script(s.code, { filename: 'playground.js' });
    } catch (e) {
      const stack = e instanceof Error ? (e.stack ?? '') : '';
      const line = Number(/^playground\.js:(\d+)/.exec(stack)?.[1] ?? 1);
      const message = (e instanceof Error ? e.message : String(e)).slice(0, 160);
      return { ok: false, script: s.index, line, message };
    }
  }
  return { ok: true };
}

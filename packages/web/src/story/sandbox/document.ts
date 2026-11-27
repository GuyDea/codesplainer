/**
 * The only producer of sandboxed frame documents. Agent HTML (a fragment or a full document) is
 * wrapped so that our CSP meta is always the first child of <head>: agent markup can't place
 * anything before it. Structural tags of the agent (<!doctype>, <html>, <head>, <body>) are found
 * by one bounded, quote-aware linear scan (no regular expressions) and removed; the agent's
 * <body> attributes and the lang/dir/class of its <html> are carried over.
 */
import { sanitizeAgentHtml } from '@codesplainer/shared';
import { bootstrapScript } from './bootstrap';
import { cssValue, type ThemeVars } from './theme';

export const SANDBOX_CSP =
  "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; font-src data:; form-action 'none'; base-uri 'none'";

/** A tag read gives up after this many characters (from the `<`). */
const MAX_TAG = 1024;

/** Elements whose content is raw text: anything inside them is never structure. */
const RAW_TEXT = ['script', 'style', 'title', 'textarea', 'xmp', 'noembed', 'noframes'];
const STRUCTURAL = ['html', 'head', 'body'];

export interface StructTag {
  name: 'doctype' | 'html' | 'head' | 'body';
  closing: boolean;
  start: number;
  /** Exclusive (after the `>`). */
  end: number;
}

export interface Structure {
  tags: StructTag[];
}

const isSpace = (c: string | undefined) =>
  c === ' ' || c === '\t' || c === '\n' || c === '\r' || c === '\f';
const endsName = (c: string | undefined) => c === undefined || isSpace(c) || c === '/' || c === '>';

/**
 * Read a tag starting at `p` (the `<`): consume until `>` outside quotes. Quoted values end only
 * at the same quote character. Returns the end (after `>`) or -1 when no `>` is found within
 * MAX_TAG characters. `nextGt` is the position of the first `>` after `p` (or -1): without one in
 * reach the read fails at once.
 */
function readTag(s: string, p: number, nextGt: number): number {
  const limit = Math.min(s.length, p + MAX_TAG);
  if (nextGt < 0 || nextGt >= limit) return -1;
  let quote = '';
  for (let i = p + 1; i < limit; i++) {
    const c = s[i];
    if (quote) {
      if (c === quote) quote = '';
    } else if (c === '"' || c === "'") quote = c;
    else if (c === '>') return i + 1;
  }
  return -1;
}

/** One linear pass over the markup: the structural tags outside comments and raw-text elements. */
export function scanStructure(html: string): Structure {
  const s = html.toLowerCase();
  const tags: StructTag[] = [];
  // Cached position of the next `>` (positions only grow, so the whole scan stays linear even
  // for thousands of tag candidates without a `>`).
  let cachedGt = -2;
  const gtAfter = (p: number): number => {
    if (cachedGt !== -1 && cachedGt <= p) cachedGt = s.indexOf('>', p + 1);
    return cachedGt;
  };
  let i = 0;
  while (i < s.length) {
    const p = s.indexOf('<', i);
    if (p < 0) break;
    if (s.startsWith('<!--', p)) {
      const end = s.indexOf('-->', p + 4);
      i = end < 0 ? s.length : end + 3;
      continue;
    }
    const raw = RAW_TEXT.find(
      (name) => s.startsWith(name, p + 1) && endsName(s[p + 1 + name.length]),
    );
    if (raw) {
      const open = readTag(s, p, gtAfter(p));
      if (open < 0) {
        i = p + 1;
        continue;
      }
      const close = s.indexOf(`</${raw}`, open);
      if (close < 0) break;
      const gt = s.indexOf('>', close);
      i = gt < 0 ? s.length : gt + 1;
      continue;
    }
    let name: StructTag['name'] | undefined;
    let closing = false;
    if (s.startsWith('<!doctype', p) && endsName(s[p + 9])) name = 'doctype';
    else {
      closing = s[p + 1] === '/';
      const at = p + (closing ? 2 : 1);
      name = STRUCTURAL.find((n) => s.startsWith(n, at) && endsName(s[at + n.length])) as
        StructTag['name'] | undefined;
    }
    if (!name) {
      i = p + 1;
      continue;
    }
    const end = readTag(s, p, gtAfter(p));
    if (end < 0) {
      i = p + 1;
      continue;
    }
    tags.push({ name, closing, start: p, end });
    i = end;
  }
  return { tags };
}

const escapeAttr = (v: string) =>
  v.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** The attribute string of a recognised tag (between its name and the closing `>`). */
function attrsOf(html: string, tag: StructTag): string {
  const nameEnd = tag.start + 1 + tag.name.length;
  let text = html.slice(nameEnd, tag.end - 1);
  text = text.replace(/\/\s*$/, '');
  return text.trim();
}

/** lang, dir and class of the agent's <html>, escaped. */
function htmlAttrs(attrs: string): string {
  const out: string[] = [];
  for (const name of ['lang', 'dir', 'class']) {
    const m = new RegExp(`(?:^|\\s)${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s"'>]+))`, 'i').exec(
      attrs,
    );
    const value = m ? (m[1] ?? m[2] ?? m[3] ?? '') : undefined;
    if (value !== undefined) out.push(`${name}="${escapeAttr(value)}"`);
  }
  return out.length ? ` ${out.join(' ')}` : '';
}

/** Split agent markup into head content, body content and carried attributes. */
export function splitAgentHtml(html: string): {
  head: string;
  body: string;
  htmlAttrs: string;
  bodyAttrs: string;
} {
  const { tags } = scanStructure(html);
  const remove = (from: number, to: number) => {
    let out = '';
    let at = from;
    for (const t of tags) {
      if (t.end <= from || t.start >= to) continue;
      out += html.slice(at, Math.max(at, t.start));
      at = Math.max(at, t.end);
    }
    return out + html.slice(at, to);
  };
  const headOpen = tags.find((t) => t.name === 'head' && !t.closing);
  const bodyOpen = tags.find((t) => t.name === 'body' && !t.closing);
  const htmlOpen = tags.find((t) => t.name === 'html' && !t.closing);
  let head = '';
  let body: string;
  if (headOpen) {
    const headClose = tags.find((t) => t.name === 'head' && t.closing && t.start >= headOpen.end);
    const headEnd = headClose?.start ?? bodyOpen?.start ?? html.length;
    head = remove(headOpen.end, Math.max(headOpen.end, headEnd));
    body = remove(0, headOpen.start) + remove(Math.max(headOpen.end, headEnd), html.length);
  } else {
    body = remove(0, html.length);
  }
  const bodyAttrText = bodyOpen ? attrsOf(html, bodyOpen) : '';
  return {
    head,
    body,
    htmlAttrs: htmlOpen ? htmlAttrs(attrsOf(html, htmlOpen)) : '',
    bodyAttrs: bodyAttrText ? ` ${bodyAttrText}` : '',
  };
}

export interface SandboxDocumentOptions {
  html: string;
  theme: ThemeVars;
  nonce: string;
  mode: 'view' | 'widget';
}

/** The complete srcdoc document of a sandboxed frame. */
export function buildSandboxDocument(opts: SandboxDocumentOptions): string {
  const clean = sanitizeAgentHtml(opts.html);
  const parts = splitAgentHtml(clean);
  const vars = Object.entries(opts.theme.vars)
    .filter(([k]) => /^--cs-[a-z0-9-]+$/.test(k))
    .map(([k, v]) => `${k}:${cssValue(v)}`)
    .join(';');
  const scheme = opts.theme.scheme === 'dark' ? 'dark' : 'light';
  return [
    `<!doctype html><html${parts.htmlAttrs}><head>`,
    `<meta http-equiv="Content-Security-Policy" content="${SANDBOX_CSP}">`,
    '<meta http-equiv="x-dns-prefetch-control" content="off">',
    '<meta charset="utf-8">',
    `<style>:root{color-scheme:${scheme};${vars}}html,body{margin:0;background:var(--cs-bg);color:var(--cs-fg);font:14px/1.5 var(--cs-font)}:focus-visible{outline:2px solid var(--cs-accent);outline-offset:2px}</style>`,
    `<script>${bootstrapScript(opts.nonce, opts.mode)}</script>`,
    sanitizeAgentHtml(parts.head),
    `</head><body${parts.bodyAttrs}>`,
    sanitizeAgentHtml(parts.body),
    '</body></html>',
  ].join('\n');
}

/** 128-bit nonce, new per mount. */
export function newNonce(): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

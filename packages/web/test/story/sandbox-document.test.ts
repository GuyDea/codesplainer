import { describe, expect, it } from 'vitest';
import { bootstrapScript } from '../../src/story/sandbox/bootstrap';
import {
  SANDBOX_CSP,
  buildSandboxDocument,
  newNonce,
  scanStructure,
  splitAgentHtml,
} from '../../src/story/sandbox/document';

const theme = { vars: { '--cs-bg': '#fff', '--cs-fg': '#000' }, scheme: 'light' as const };
const build = (html: string, extra: Partial<Parameters<typeof buildSandboxDocument>[0]> = {}) =>
  buildSandboxDocument({ html, theme, nonce: 'n0nce', mode: 'view', ...extra });

/** The first element inside <head> of a built document. */
function firstHeadChild(doc: string): string {
  const parsed = new DOMParser().parseFromString(doc, 'text/html');
  return parsed.head.firstElementChild?.outerHTML ?? '';
}

describe('buildSandboxDocument', () => {
  const CSP_META = `<meta http-equiv="Content-Security-Policy" content="${SANDBOX_CSP}">`;
  it.each([
    ['a fragment', '<p>hi</p>'],
    [
      'a full document',
      '<!doctype html><html><head><title>x</title></head><body><p>hi</p></body></html>',
    ],
    [
      'a document with its own head, meta and CSP',
      '<html><head><meta http-equiv="Content-Security-Policy" content="default-src *"><meta charset="x"><base href="https://e.invalid/"></head><body>b</body></html>',
    ],
    [
      'a fragment with </head> inside',
      '<p>a</p></head><meta http-equiv=refresh content=0><p>b</p>',
    ],
  ])('puts the CSP meta first in <head> for %s', (_name, html) => {
    const doc = build(html);
    expect(doc.indexOf('<head>')).toBeLessThan(doc.indexOf(CSP_META));
    expect(
      doc
        .slice(doc.indexOf('<head>') + 6)
        .trimStart()
        .startsWith(CSP_META),
    ).toBe(true);
    expect(firstHeadChild(doc)).toContain('Content-Security-Policy');
    expect(doc).not.toMatch(/default-src \*|<base|http-equiv=refresh/i);
  });

  it('uses the exact policy and embeds the nonce once', () => {
    expect(SANDBOX_CSP).toBe(
      "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; font-src data:; form-action 'none'; base-uri 'none'",
    );
    const doc = build('<p>x</p>');
    expect(doc.split('n0nce')).toHaveLength(2);
    expect(doc).toContain('RTCPeerConnection');
    expect(doc).not.toMatch(/<meta name="color-scheme"/);
  });

  it('bakes the colour scheme into the wrapper style', () => {
    expect(build('x')).toContain(':root{color-scheme:light;');
    expect(build('x', { theme: { ...theme, scheme: 'dark' } })).toContain(
      ':root{color-scheme:dark;',
    );
  });

  it('carries <html> lang/dir/class and every <body> attribute, CSP still first', () => {
    const doc = build(
      '<html lang="de" onclick="x()"><body class="grid" onload="init()"><p>hi</p></body></html>',
    );
    expect(doc).toMatch(/^<!doctype html><html lang="de">/);
    expect(doc).not.toContain('onclick');
    expect(doc).toContain('<body class="grid" onload="init()">');
    expect(firstHeadChild(doc)).toContain('Content-Security-Policy');
  });

  it('reads quoted values with > inside', () => {
    const doc = build(
      '<html lang="de" data-x="a>b"><body data-x="a>b" onload="init()"><p>hi</p></body>',
    );
    expect(doc).toMatch(/^<!doctype html><html lang="de">/);
    expect(doc).toContain('<body data-x="a>b" onload="init()">\n<p>hi</p>');
  });

  it('never carries a body tag whose quote does not close (within 1 KiB)', () => {
    const open = splitAgentHtml('<body class="x>hello');
    expect(open.bodyAttrs).toBe('');
    expect(open.body).toContain('hello');
    const late = splitAgentHtml(`<body class="${'x'.repeat(1100)}">after`);
    expect(late.bodyAttrs).toBe('');
  });

  it('ignores structure inside scripts, styles, comments and raw-text elements', () => {
    const script = '<script>document.body.innerHTML = \'<body class="x">\';</script><p>hi</p>';
    const s = splitAgentHtml(script);
    expect(s.bodyAttrs).toBe('');
    expect(s.body).toBe(script);
    expect(splitAgentHtml('<!-- <body onload="a()"> --><p>x</p>').bodyAttrs).toBe('');
    expect(splitAgentHtml('<style>/* <body onload="a()"> */</style>').bodyAttrs).toBe('');
    expect(splitAgentHtml('<script>x<body onload="a()">').bodyAttrs).toBe('');
    for (const tag of ['title', 'textarea', 'xmp', 'noembed', 'noframes']) {
      const html = `<${tag}><body class="x" onload="a()"></${tag}><p>t</p>`;
      const r = splitAgentHtml(html);
      expect(r.bodyAttrs, tag).toBe('');
      expect(r.body, tag).toBe(html);
    }
  });

  it('every carried attribute string has balanced quotes', () => {
    for (const html of ['<body a="1" b=\'2\'>', '<body data-x="a>b">', '<body x=y>']) {
      const attrs = splitAgentHtml(html).bodyAttrs;
      expect((attrs.match(/"/g) ?? []).length % 2).toBe(0);
      expect((attrs.match(/'/g) ?? []).length % 2).toBe(0);
    }
  });

  it.each([
    ['<script>', '<script>'.repeat(8000)],
    ['<title>', '<title>'.repeat(9000)],
    ['<body "', '<body "'.repeat(9000)],
    ["<html '", "<html '".repeat(9000)],
    ['<script', '<script'.repeat(9000)],
  ])('builds the hostile fixture %s in under 50 ms', (_name, html) => {
    build(html);
    const t = performance.now();
    build(html);
    expect(performance.now() - t).toBeLessThan(50);
  });

  it('scanStructure finds the structural tags', () => {
    const tags = scanStructure('<!DOCTYPE html><HTML><head></head><body></body></html>').tags;
    expect(tags.map((t) => `${t.closing ? '/' : ''}${t.name}`)).toEqual([
      'doctype',
      'html',
      'head',
      '/head',
      'body',
      '/body',
      '/html',
    ]);
  });

  it('nonces are 128-bit hex and new every time', () => {
    const a = newNonce();
    expect(a).toMatch(/^[0-9a-f]{32}$/);
    expect(newNonce()).not.toBe(a);
  });
});

describe('bootstrap', () => {
  it('stays under 4 KB and reports the first script error once per mount', () => {
    expect(bootstrapScript('0'.repeat(32), 'widget').length).toBeLessThan(4096);
    const posted: unknown[] = [];
    const realPost = window.postMessage.bind(window);
    window.postMessage = ((msg: unknown) => void posted.push(msg)) as typeof window.postMessage;
    try {
      new Function(bootstrapScript('ee', 'view'))();
      window.dispatchEvent(new ErrorEvent('error', { message: 'Invalid or unexpected token' }));
      window.dispatchEvent(new ErrorEvent('error', { message: 'second' }));
    } finally {
      window.postMessage = realPost;
    }
    const errors = posted.filter((m) => (m as { type?: string }).type === 'cs:error');
    expect(errors).toEqual([
      { type: 'cs:error', nonce: 'ee', message: 'Invalid or unexpected token' },
    ]);
  });

  // Runs in this test file's own window: `parent === window`.
  it('installs the shims, the theme listener, fragment links and the Escape relay', async () => {
    const posted: unknown[] = [];
    const realPost = window.postMessage.bind(window);
    window.postMessage = ((msg: unknown) => void posted.push(msg)) as typeof window.postMessage;
    new Function(bootstrapScript('nn', 'view'))();
    window.postMessage = realPost;
    localStorage.setItem('a', '1');
    expect(localStorage.getItem('a')).toBe('1');
    expect(sessionStorage.getItem('a')).toBeNull();
    document.cookie = 'x=1';
    expect(document.cookie).toBe('');
    expect(() => alert('x')).not.toThrow();
    expect(confirm('y')).toBe(false);
    expect(prompt('z')).toBeNull();
    expect(
      (window as unknown as { RTCPeerConnection?: unknown }).RTCPeerConnection,
    ).toBeUndefined();
    expect('codesplainer' in window).toBe(false);

    document.body.innerHTML = '<a href="#x" id="link">x</a><div id="x"></div>';
    const target = document.getElementById('x')!;
    let scrolled = false;
    target.scrollIntoView = () => void (scrolled = true);
    const before = location.hash;
    document.getElementById('link')!.click();
    expect(scrolled).toBe(true);
    expect(location.hash).toBe(before);
    history.pushState({}, '', '#moved');
    expect(location.hash).toBe(before);

    window.dispatchEvent(
      new MessageEvent('message', {
        data: { type: 'cs:theme', vars: { '--cs-bg': 'red' }, scheme: 'dark' },
        source: window,
      }),
    );
    expect(document.documentElement.style.colorScheme).toBe('dark');
    expect(document.documentElement.style.getPropertyValue('--cs-bg')).toBe('red');
  });
});

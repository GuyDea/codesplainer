import { describe, expect, it } from 'vitest';
import { checkScripts, inlineScripts } from '../src/stories/scripts';
import { kiroSample } from '../../shared/test/fixtures/kiro';

const brokenHtml = (): string => {
  const sample = kiroSample<{ blocks: { type: string; html: string }[] }>(
    'followup-playground-broken.json',
  );
  return sample.blocks.find((b) => b.type === 'playground')!.html;
};

describe('inlineScripts', () => {
  it('finds classic inline scripts and skips src, module and data scripts', () => {
    const html = [
      '<p>Hi</p>',
      '<script>var a = 1;</script>',
      '<script src="x.js">ignored(</script>',
      '<script type="module">import x from "y";</script>',
      '<script type="application/json">{"not": js(</script>',
      "<SCRIPT TYPE='text/javascript'>var b = 2;</SCRIPT>",
      '<scripts>not a script</scripts>',
    ].join('\n');
    expect(inlineScripts(html).map((s) => s.code)).toEqual(['var a = 1;', 'var b = 2;']);
  });

  it('skips comments, also one that contains a script', () => {
    const html = '<!-- <script>broken(</script> --><script>ok();</script>';
    expect(inlineScripts(html)).toEqual([{ index: 1, code: 'ok();' }]);
  });

  it('reads quoted attributes with ">" inside', () => {
    const html = '<script data-x="a>b" type="text/template">{{ x </script><script>y()</script>';
    expect(inlineScripts(html).map((s) => s.code)).toEqual(['y()']);
  });
});

describe('checkScripts', () => {
  it('catches the raw line break in a string of the real Kiro playground', () => {
    const r = checkScripts(brokenHtml());
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.script).toBe(1);
    expect(r.message).toBe('Invalid or unexpected token');
    const code = inlineScripts(brokenHtml())[0]!.code.split('\n');
    // The reported line ends inside a single-quoted string.
    expect(code[r.line - 1]).toMatch(/'[^']*$/);
  });

  it('passes once the line breaks are escaped', () => {
    const html = brokenHtml().replace(
      /<script>([\s\S]*?)<\/script>/,
      (_m, code: string) =>
        `<script>${code.replace(/'([^'\n]*)\n([^']*)'/g, (_x, a: string, b: string) => `'${a}\\n${b}'`)}</script>`,
    );
    expect(checkScripts(html)).toEqual({ ok: true });
  });

  it('never runs a script', () => {
    const started = Date.now();
    expect(checkScripts('<script>while (true) {}</script>')).toEqual({ ok: true });
    expect(Date.now() - started).toBeLessThan(1000);
  });

  it('compiles a 64 KiB script quickly', () => {
    const body = 'var x = 1;\n'.repeat(6000).slice(0, 64 * 1024 - 20);
    const started = performance.now();
    expect(checkScripts(`<script>${body}</script>`).ok).toBe(true);
    expect(performance.now() - started).toBeLessThan(200);
  });
});

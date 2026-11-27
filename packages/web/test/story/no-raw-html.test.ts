/** No component renders agent text as HTML except the sandboxed frame. */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';

const SRC = join(__dirname, '..', '..', 'src');
const ALLOWED = 'story/sandbox/SandboxFrame.tsx';

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    return statSync(p).isDirectory() ? files(p) : /\.(ts|tsx)$/.test(name) ? [p] : [];
  });
}

describe('raw HTML guard', () => {
  it('srcDoc, dangerouslySetInnerHTML and innerHTML assignments only in SandboxFrame', () => {
    const offenders: string[] = [];
    for (const file of files(SRC)) {
      const rel = relative(SRC, file).replace(/\\/g, '/');
      const text = readFileSync(file, 'utf8');
      const hits = [/dangerouslySetInnerHTML/, /\bsrcDoc\b/, /\.innerHTML\s*=/].filter((re) =>
        re.test(text),
      );
      if (hits.length && rel !== ALLOWED) offenders.push(rel);
    }
    expect(offenders).toEqual([]);
  });
});

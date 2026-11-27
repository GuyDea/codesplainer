/** App theme → the `--cs-*` CSS variables of sandboxed frames. */

export interface ThemeVars {
  vars: Record<string, string>;
  scheme: 'light' | 'dark';
}

const MAP: [string, string][] = [
  ['--cs-bg', '--bg'],
  ['--cs-surface', '--surface'],
  ['--cs-surface-2', '--surface-2'],
  ['--cs-fg', '--fg'],
  ['--cs-muted', '--muted'],
  ['--cs-border', '--border'],
  ['--cs-accent', '--accent'],
  ['--cs-accent-fg', '--accent-fg'],
  ['--cs-ok', '--ok'],
  ['--cs-warn', '--warn'],
  ['--cs-danger', '--danger'],
  ['--cs-font', '--font-sans'],
  ['--cs-mono', '--font-mono'],
];

const FALLBACK: Record<string, string> = {
  '--cs-font': 'system-ui, sans-serif',
  '--cs-mono': 'ui-monospace, monospace',
  '--cs-radius': '6px',
};

/** Only characters that can't end a declaration or a <style> element. */
export const cssValue = (value: string): string => value.replace(/[<>{};\\]/g, '').trim();

/** The current theme, read from the app's computed styles. */
export function themeVars(): ThemeVars {
  const root = typeof document !== 'undefined' ? document.documentElement : null;
  const style = root ? getComputedStyle(root) : null;
  const vars: Record<string, string> = { '--cs-radius': FALLBACK['--cs-radius'] as string };
  for (const [cs, app] of MAP) {
    const value = cssValue(style?.getPropertyValue(app) ?? '');
    vars[cs] = value || FALLBACK[cs] || 'inherit';
  }
  const scheme = root?.classList.contains('dark') ? 'dark' : 'light';
  return { vars, scheme };
}

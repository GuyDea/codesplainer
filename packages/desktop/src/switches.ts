/** Chromium command-line switches (merging, so a user's own --enable-features is kept). */

/** Add `feature` to a comma-separated feature list (trimmed, empties dropped, no duplicates). */
export function mergeFeatureList(current: string, feature: string): string {
  const list = current
    .split(',')
    .map((f) => f.trim())
    .filter(Boolean);
  if (!list.includes(feature)) list.push(feature);
  return list.join(',');
}

interface CommandLine {
  getSwitchValue(name: string): string;
  appendSwitch(name: string, value?: string): void;
}

/** Enable a Chromium feature without replacing features enabled by the user. */
export function enableFeature(cmd: CommandLine, feature: string): void {
  cmd.appendSwitch(
    'enable-features',
    mergeFeatureList(cmd.getSwitchValue('enable-features'), feature),
  );
}

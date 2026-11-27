/**
 * Pure navigation and permission rules for the app window (no electron import, unit-tested).
 * Sandboxed visualisations run in `about:srcdoc` sub-frames; nothing in a sub-frame may navigate
 * anywhere else or be granted a permission.
 */

export function originOf(url: string | undefined): string | undefined {
  if (!url) return undefined;
  try {
    return new URL(url).origin;
  } catch {
    return undefined;
  }
}

/** Sub-frames may only show their own srcdoc document (or a blank one). */
export function isAllowedSubframeNavigation(url: string): boolean {
  return url === 'about:srcdoc' || url === 'about:blank';
}

/** Permissions are granted only to the main frame of one of the app's own origins. */
export function isAllowedPermission(
  details: { isMainFrame?: boolean; requestingUrl?: string },
  appOrigins: ReadonlySet<string>,
): boolean {
  if (details.isMainFrame !== true) return false;
  const origin = originOf(details.requestingUrl);
  return origin !== undefined && appOrigins.has(origin);
}

/**
 * Text size: a device-local preference (localStorage) that scales the root font size.
 *
 * Tailwind sizes and spacing are rem-based, so setting `--font-scale` on <html> (used by
 * `html { font-size: calc(100% * var(--font-scale, 1)) }` in styles.css) scales the whole UI.
 * The inline script in index.html applies the stored value before first paint: keep its map in
 * sync with TEXT_SCALE (a test checks it).
 */
import { readString, STORAGE_KEYS } from './storage';

export const TEXT_SIZES = ['small', 'default', 'large', 'larger', 'largest'] as const;
export type TextSize = (typeof TEXT_SIZES)[number];

export const TEXT_SCALE: Record<TextSize, number> = {
  small: 0.875,
  default: 1,
  large: 1.125,
  larger: 1.25,
  largest: 1.5,
};

export const TEXT_SIZE_LABELS: Record<TextSize, string> = {
  small: 'Small',
  default: 'Default',
  large: 'Large',
  larger: 'Larger',
  largest: 'Largest',
};

export function isTextSize(value: unknown): value is TextSize {
  return typeof value === 'string' && (TEXT_SIZES as readonly string[]).includes(value);
}

/** The stored text size of this browser ('default' when missing or invalid). */
export function loadTextSize(): TextSize {
  const stored = readString(STORAGE_KEYS.textSize);
  return isTextSize(stored) ? stored : 'default';
}

/** Set (or, for 'default', remove) `--font-scale` on <html>. */
export function applyTextSize(size: TextSize): void {
  if (typeof document === 'undefined') return;
  const style = document.documentElement.style;
  if (size === 'default') style.removeProperty('--font-scale');
  else style.setProperty('--font-scale', String(TEXT_SCALE[size]));
}

/**
 * The scale currently applied to <html> (1 when unset). Diagram canvases keep their layout-measured
 * px sizes and multiply their fit-to-view zoom cap by this, so small diagrams show larger text.
 */
export function currentTextScale(): number {
  if (typeof document === 'undefined') return 1;
  const raw = document.documentElement.style.getPropertyValue('--font-scale');
  const scale = Number.parseFloat(raw);
  return Number.isFinite(scale) && scale > 0 ? scale : 1;
}

/** The next smaller (-1) or larger (+1) size, clamped at both ends. */
export function stepTextSize(size: TextSize, direction: 1 | -1): TextSize {
  const index = TEXT_SIZES.indexOf(size) + direction;
  return TEXT_SIZES[Math.min(TEXT_SIZES.length - 1, Math.max(0, index))]!;
}

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  applyTextSize,
  currentTextScale,
  loadTextSize,
  stepTextSize,
  TEXT_SCALE,
  TEXT_SIZES,
} from '../src/lib/textSize';
import { STORAGE_KEYS } from '../src/lib/storage';
import { changeTextSize, getState, setTextSize } from '../src/store';

beforeEach(() => {
  localStorage.clear();
  document.documentElement.style.removeProperty('--font-scale');
});
afterEach(() => {
  setTextSize('default');
  localStorage.clear();
  document.documentElement.style.removeProperty('--font-scale');
});

describe('text size', () => {
  it('loads the stored size and falls back to default for missing or invalid values', () => {
    expect(loadTextSize()).toBe('default');
    localStorage.setItem(STORAGE_KEYS.textSize, 'huge');
    expect(loadTextSize()).toBe('default');
    localStorage.setItem(STORAGE_KEYS.textSize, 'larger');
    expect(loadTextSize()).toBe('larger');
  });

  it('sets --font-scale on <html> and removes it for the default size', () => {
    applyTextSize('largest');
    expect(document.documentElement.style.getPropertyValue('--font-scale')).toBe('1.5');
    expect(currentTextScale()).toBe(1.5);
    applyTextSize('default');
    expect(document.documentElement.style.getPropertyValue('--font-scale')).toBe('');
    expect(currentTextScale()).toBe(1);
  });

  it('setTextSize updates the store and persists the choice', () => {
    setTextSize('large');
    expect(getState().textSize).toBe('large');
    expect(localStorage.getItem(STORAGE_KEYS.textSize)).toBe('large');
    changeTextSize(1);
    expect(getState().textSize).toBe('larger');
    changeTextSize(-1);
    changeTextSize(-1);
    expect(getState().textSize).toBe('default');
  });

  it('steps through the sizes and clamps at both ends', () => {
    expect(stepTextSize('default', 1)).toBe('large');
    expect(stepTextSize('default', -1)).toBe('small');
    expect(stepTextSize('small', -1)).toBe('small');
    expect(stepTextSize('largest', 1)).toBe('largest');
  });

  it('the pre-paint script in index.html uses the same scales', () => {
    const html = readFileSync(join(__dirname, '..', 'index.html'), 'utf8');
    const map = /var scale = (\{[^}]*\})/.exec(html)?.[1];
    expect(map).toBeTruthy();
    const parsed = Function(`return (${map});`)() as Record<string, number>;
    const expected = Object.fromEntries(
      TEXT_SIZES.filter((s) => s !== 'default').map((s) => [s, TEXT_SCALE[s]]),
    );
    expect(parsed).toEqual(expected);
  });
});

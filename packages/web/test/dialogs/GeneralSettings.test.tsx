import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { defaultSettings } from '@codesplainer/shared';
import { GeneralSettings } from '../../src/dialogs/settings/GeneralSettings';
import { STORAGE_KEYS } from '../../src/lib/storage';
import { setTextSize } from '../../src/store';
import { useTextSizeSync } from '../../src/app/hooks';
import { providers } from '../panels/fixtures';

function Harness() {
  useTextSizeSync();
  return <GeneralSettings settings={defaultSettings()} providers={providers} />;
}

afterEach(() => {
  cleanup();
  setTextSize('default');
  localStorage.clear();
  document.documentElement.style.removeProperty('--font-scale');
});

describe('Settings → General → Text size', () => {
  it('applies the chosen size to <html> and remembers it', () => {
    render(<Harness />);
    const group = screen.getByRole('radiogroup', { name: 'Text size' });
    expect(screen.getByRole('radio', { name: 'Default' }).getAttribute('aria-checked')).toBe(
      'true',
    );
    expect(group).toBeTruthy();

    fireEvent.click(screen.getByRole('radio', { name: 'Larger' }));
    expect(document.documentElement.style.getPropertyValue('--font-scale')).toBe('1.25');
    expect(localStorage.getItem(STORAGE_KEYS.textSize)).toBe('larger');
    expect(screen.getByRole('radio', { name: 'Larger' }).getAttribute('aria-checked')).toBe('true');

    fireEvent.click(screen.getByRole('radio', { name: 'Default' }));
    expect(document.documentElement.style.getPropertyValue('--font-scale')).toBe('');
    expect(localStorage.getItem(STORAGE_KEYS.textSize)).toBe('default');
  });
});

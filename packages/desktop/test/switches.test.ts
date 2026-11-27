import { describe, expect, it } from 'vitest';
import { enableFeature, mergeFeatureList } from '../src/switches';

describe('mergeFeatureList', () => {
  it.each([
    ['', 'X', 'X'],
    ['A,B', 'X', 'A,B,X'],
    ['A, X', 'X', 'A,X'],
    [' ,A,', 'X', 'A,X'],
  ])('(%j, %j) → %j', (current, feature, expected) => {
    expect(mergeFeatureList(current, feature)).toBe(expected);
  });

  it('enableFeature keeps a user-supplied list', () => {
    const switches = new Map([['enable-features', 'UserThing']]);
    const cmd = {
      getSwitchValue: (n: string) => switches.get(n) ?? '',
      appendSwitch: (n: string, v?: string) => void switches.set(n, v ?? ''),
    };
    enableFeature(cmd, 'IsolateSandboxedIframes');
    expect(switches.get('enable-features')).toBe('UserThing,IsolateSandboxedIframes');
  });
});

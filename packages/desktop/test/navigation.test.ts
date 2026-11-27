import { describe, expect, it } from 'vitest';
import { isAllowedPermission, isAllowedSubframeNavigation, originOf } from '../src/navigation';

describe('sub-frame navigation', () => {
  it('allows only about:srcdoc and about:blank', () => {
    expect(isAllowedSubframeNavigation('about:srcdoc')).toBe(true);
    expect(isAllowedSubframeNavigation('about:blank')).toBe(true);
    for (const url of [
      'https://example.invalid/',
      'http://127.0.0.1:4777/',
      'file:///etc/passwd',
      'data:text/html,<p>x</p>',
      'javascript:alert(1)',
      'blob:http://127.0.0.1:4777/abc',
      'about:srcdoc#x',
      '',
    ])
      expect(isAllowedSubframeNavigation(url), url).toBe(false);
  });
});

describe('permissions', () => {
  const app = new Set(['http://127.0.0.1:4777']);
  it('grants only the main frame of an app origin', () => {
    expect(
      isAllowedPermission({ isMainFrame: true, requestingUrl: 'http://127.0.0.1:4777/#/w/1' }, app),
    ).toBe(true);
    expect(
      isAllowedPermission({ isMainFrame: false, requestingUrl: 'http://127.0.0.1:4777/' }, app),
    ).toBe(false);
    expect(isAllowedPermission({ isMainFrame: false, requestingUrl: 'about:srcdoc' }, app)).toBe(
      false,
    );
    expect(
      isAllowedPermission({ isMainFrame: true, requestingUrl: 'https://evil.invalid/' }, app),
    ).toBe(false);
    expect(isAllowedPermission({ requestingUrl: 'http://127.0.0.1:4777/' }, app)).toBe(false);
    expect(isAllowedPermission({ isMainFrame: true }, app)).toBe(false);
  });
  it('works with two app origins', () => {
    const two = new Set(['http://127.0.0.1:4777', 'http://localhost:5173']);
    expect(
      isAllowedPermission({ isMainFrame: true, requestingUrl: 'http://127.0.0.1:4777/' }, two),
    ).toBe(true);
    expect(
      isAllowedPermission({ isMainFrame: true, requestingUrl: 'http://localhost:5173/' }, two),
    ).toBe(true);
  });
  it('originOf', () => {
    expect(originOf('http://127.0.0.1:4777/x?y')).toBe('http://127.0.0.1:4777');
    expect(originOf('nope')).toBeUndefined();
    expect(originOf(undefined)).toBeUndefined();
  });
});

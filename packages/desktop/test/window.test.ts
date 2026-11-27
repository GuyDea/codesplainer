/** createAppWindow with a mocked electron module. */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({
  requestHandlers: 0,
  checkHandlers: 0,
  windows: [] as FakeWindow[],
}));

interface FakeWindow {
  listeners: Map<string, (...args: unknown[]) => void>;
  policy?: string;
  checkHandler?: (...args: unknown[]) => boolean;
}

vi.mock('electron', () => {
  class BrowserWindow {
    listeners = new Map<string, (...args: unknown[]) => void>();
    policy?: string;
    checkHandler?: (...args: unknown[]) => boolean;
    webContents = {
      session: {
        setPermissionRequestHandler: () => void state.requestHandlers++,
        setPermissionCheckHandler: (fn: (...args: unknown[]) => boolean) => {
          state.checkHandlers++;
          this.checkHandler = fn;
        },
      },
      setWebRTCIPHandlingPolicy: (p: string) => void (this.policy = p),
      setWindowOpenHandler: () => undefined,
      on: (name: string, fn: (...args: unknown[]) => void) => void this.listeners.set(name, fn),
    };
    constructor() {
      state.windows.push(this);
    }
    once() {}
    isDestroyed() {
      return false;
    }
    show() {}
    loadURL() {
      return Promise.resolve();
    }
  }
  return {
    BrowserWindow,
    Menu: { buildFromTemplate: () => ({}) },
    nativeTheme: { shouldUseDarkColors: false },
    shell: { openExternal: () => Promise.resolve() },
  };
});

beforeEach(() => {
  state.windows.length = 0;
});

describe('createAppWindow', () => {
  it('installs the permission handlers once, guards sub-frames and disables non-proxied UDP', async () => {
    const { createAppWindow } = await import('../src/window');
    createAppWindow('http://127.0.0.1:4777/');
    createAppWindow('http://localhost:5173/');
    expect(state.requestHandlers).toBe(1);
    expect(state.checkHandlers).toBe(1);
    const [first] = state.windows as unknown as FakeWindow[];
    expect(first!.policy).toBe('disable_non_proxied_udp');
    // Both origins are known to the one session-wide handler.
    const check = first!.checkHandler!;
    expect(
      check(null, 'clipboard-sanitized-write', '', {
        isMainFrame: true,
        requestingUrl: 'http://localhost:5173/',
      }),
    ).toBe(true);
    expect(check(null, 'media', '', { isMainFrame: false, requestingUrl: 'about:srcdoc' })).toBe(
      false,
    );
    const nav = first!.listeners.get('will-frame-navigate')!;
    const event = (url: string, isMainFrame = false) => {
      const e = {
        url,
        isMainFrame,
        prevented: false,
        preventDefault() {
          this.prevented = true;
        },
      };
      nav(e);
      return e.prevented;
    };
    expect(event('about:srcdoc')).toBe(false);
    expect(event('https://example.invalid/')).toBe(true);
    expect(event('https://example.invalid/', true)).toBe(false);
  });
});

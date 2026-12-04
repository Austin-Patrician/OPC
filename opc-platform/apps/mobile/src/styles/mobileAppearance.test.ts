import { afterEach, describe, expect, it } from 'vitest';
import {
  applyMobileAppearance,
  DEFAULT_MOBILE_PREFS,
  resolveMobileTheme,
} from './mobileAppearance';
import { loadMobilePrefs, saveMobilePrefs } from '../transport/endpointManager';

function createMemoryStorage(): Storage {
  const store = new Map<string, string>();
  return {
    get length() {
      return store.size;
    },
    clear() {
      store.clear();
    },
    getItem(key: string) {
      return store.get(key) ?? null;
    },
    key(index: number) {
      return Array.from(store.keys())[index] ?? null;
    },
    removeItem(key: string) {
      store.delete(key);
    },
    setItem(key: string, value: string) {
      store.set(key, value);
    },
  };
}

describe('mobileAppearance & endpointManager prefs', () => {
  const originalLocalStorage = globalThis.localStorage;

  afterEach(() => {
    Object.defineProperty(globalThis, 'localStorage', {
      configurable: true,
      writable: true,
      value: originalLocalStorage,
    });
  });

  it('resolves light/dark/system theme consistently with prefersDark', () => {
    expect(resolveMobileTheme('light', true)).toBe('light');
    expect(resolveMobileTheme('dark', false)).toBe('dark');
    expect(resolveMobileTheme('system', true)).toBe('dark');
    expect(resolveMobileTheme('system', false)).toBe('light');
  });

  it('applies dataset tokens, font scale percentage, color-scheme, and theme-color metas', () => {
    const schemeMeta = { content: '' } as HTMLMetaElement;
    const themeMeta = { content: '' } as HTMLMetaElement;
    const fakeRoot = {
      dataset: {} as DOMStringMap,
      style: { fontSize: '' } as CSSStyleDeclaration,
    } as HTMLElement;
    const fakeDoc = {
      documentElement: fakeRoot,
      querySelector(selector: string) {
        if (selector === 'meta[name="color-scheme"]') return schemeMeta;
        if (selector === 'meta[name="theme-color"]:not([media])') return themeMeta;
        return null;
      },
    } as unknown as Document;

    const resolved = applyMobileAppearance(
      {
        ...DEFAULT_MOBILE_PREFS,
        theme: 'system',
        palette: 'obsidian',
        fontFamily: 'serif',
        fontScale: 'xl',
        chatStyle: 'bubble',
      },
      { root: fakeRoot, doc: fakeDoc, prefersDark: true },
    );

    expect(resolved).toBe('dark');
    expect(fakeRoot.dataset.theme).toBe('dark');
    expect(fakeRoot.dataset.palette).toBe('obsidian');
    expect(fakeRoot.dataset.font).toBe('serif');
    expect(fakeRoot.dataset.chatStyle).toBe('bubble');
    expect(fakeRoot.style.fontSize).toBe('116%');
    expect(schemeMeta.content).toBe('light dark');
    expect(themeMeta.content).toBe('#09090b');
  });

  it('migrates legacy prefs and rejects unknown values with defaults', () => {
    const storage = createMemoryStorage();
    Object.defineProperty(globalThis, 'localStorage', {
      configurable: true,
      writable: true,
      value: storage,
    });

    expect(loadMobilePrefs().fontScale).toBe('sm');
    expect(saveMobilePrefs({ fontScale: 'md' }).fontScale).toBe('md');
    expect(loadMobilePrefs().fontScale).toBe('md');

    storage.setItem(
      'buddy.mobile.prefs.v1',
      JSON.stringify({
        theme: 'dark',
        keepAliveEnabled: false,
        palette: 'unknown-palette',
        fontFamily: 'comic-sans',
        fontScale: 'huge',
      }),
    );

    const loaded = loadMobilePrefs();
    expect(loaded).toEqual({
      ...DEFAULT_MOBILE_PREFS,
      theme: 'dark',
      keepAliveEnabled: false,
    });

    const updated = saveMobilePrefs({ fontFamily: 'noto', fontScale: 'lg', navMode: 'dock' });
    expect(updated.theme).toBe('dark');
    expect(updated.keepAliveEnabled).toBe(false);
    expect(updated.fontFamily).toBe('noto');
    expect(updated.fontScale).toBe('lg');
    expect(updated.navMode).toBe('dock');
  });
});

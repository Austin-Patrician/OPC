import { afterEach, describe, expect, it } from 'vitest';
import {
  applyMobileAppearance,
  DEFAULT_MOBILE_PREFS,
  DEFAULT_MOBILE_TAB_ORDER,
  MOBILE_CHAT_THEMES,
  normalizeMobileTabOrder,
  resolveMobileLanguage,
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

  it('exposes 7 chat themes and normalizes tabOrder without duplicates or missing tabs', () => {
    expect(MOBILE_CHAT_THEMES.map((t) => t.id)).toEqual([
      'sky',
      'glacier',
      'obsidian',
      'sand',
      'emerald',
      'lavender',
      'rose',
    ]);
    expect(normalizeMobileTabOrder(undefined)).toEqual([...DEFAULT_MOBILE_TAB_ORDER]);
    expect(normalizeMobileTabOrder(['host', 'chat', 'host', 'bogus'])).toEqual([
      'host',
      'chat',
      'ideas',
      'schedules',
      'library',
    ]);
    // Migrates legacy 'tasks' tab entry seamlessly into 'ideas'.
    expect(normalizeMobileTabOrder(['tasks', 'chat'])).toEqual([
      'ideas',
      'chat',
      'schedules',
      'library',
      'host',
    ]);

    expect(resolveMobileLanguage('system', 'en-US')).toBe('en-US');
    expect(resolveMobileLanguage('system', 'zh-CN')).toBe('zh-CN');
    expect(resolveMobileLanguage('en-US', 'zh-CN')).toBe('en-US');
    expect(resolveMobileLanguage('zh-CN', 'en-US')).toBe('zh-CN');
  });

  it('applies dataset tokens, chatTheme, avatar prefs, font scale, color-scheme, and theme-color metas', () => {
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
        chatTheme: 'lavender',
        avatarSize: 'xl',
        avatarBackdrop: 'tinted',
        fontFamily: 'serif',
        fontScale: 'xl',
        chatStyle: 'buddy',
      },
      { root: fakeRoot, doc: fakeDoc, prefersDark: true },
    );

    expect(resolved).toBe('dark');
    expect(fakeRoot.lang).toBe('zh-CN');
    expect(fakeRoot.dataset.theme).toBe('dark');
    expect(fakeRoot.dataset.palette).toBe('obsidian');
    expect(fakeRoot.dataset.chatTheme).toBe('lavender');
    expect(fakeRoot.dataset.avatarSize).toBe('xl');
    expect(fakeRoot.dataset.avatarBackdrop).toBe('tinted');
    expect(fakeRoot.dataset.font).toBe('serif');
    expect(fakeRoot.dataset.chatStyle).toBe('buddy');
    expect(fakeRoot.style.fontSize).toBe('116%');
    expect(schemeMeta.content).toBe('light dark');
    expect(themeMeta.content).toBe('#09090b');
  });

  it('migrates legacy prefs, preserves explicit choices, and validates new Meta Muse fields', () => {
    const storage = createMemoryStorage();
    Object.defineProperty(globalThis, 'localStorage', {
      configurable: true,
      writable: true,
      value: storage,
    });

    expect(loadMobilePrefs().fontScale).toBe('sm');
    expect(loadMobilePrefs().chatStyle).toBe('bubble');
    expect(loadMobilePrefs().chatTheme).toBe('sky');
    expect(saveMobilePrefs({ fontScale: 'md' }).fontScale).toBe('md');
    expect(loadMobilePrefs().fontScale).toBe('md');

    expect(DEFAULT_MOBILE_PREFS.navMode).toBe('dock');

    // Legacy implicit palette/drawer/chatStyle migrates cleanly to Meta Muse defaults.
    storage.setItem(
      'buddy.mobile.prefs.v1',
      JSON.stringify({
        theme: 'dark',
        navMode: 'drawer',
        keepAliveEnabled: false,
        palette: 'mist',
        chatStyle: 'buddy',
        fontFamily: 'comic-sans',
        fontScale: 'huge',
      }),
    );

    const loaded = loadMobilePrefs();
    expect(loaded).toEqual({
      ...DEFAULT_MOBILE_PREFS,
      theme: 'dark',
      palette: 'mist',
      chatTheme: 'glacier',
      chatStyle: 'bubble',
      navMode: 'dock',
      keepAliveEnabled: false,
    });

    const updated = saveMobilePrefs({
      fontFamily: 'noto',
      fontScale: 'lg',
      navMode: 'drawer',
      chatStyle: 'buddy',
      chatTheme: 'rose',
      avatarSize: 'sm',
      avatarBackdrop: 'warm',
      tabOrder: ['ideas', 'chat'],
      voiceEngine: 'desktop',
      language: 'en-US',
      speechLanguage: 'en',
      notificationsEnabled: false,
      notifyApprovalsOnly: true,
      showTimestamps: false,
      autoScrollChat: false,
      compactMessageDensity: true,
      mediaAutoLoad: false,
    });
    expect(updated.theme).toBe('dark');
    expect(updated.keepAliveEnabled).toBe(false);
    expect(updated.fontFamily).toBe('noto');
    expect(updated.fontScale).toBe('lg');
    expect(updated.navMode).toBe('drawer');
    expect(updated.chatStyle).toBe('buddy');
    expect(updated.chatTheme).toBe('rose');
    expect(updated.avatarSize).toBe('sm');
    expect(updated.avatarBackdrop).toBe('warm');
    expect(updated.tabOrder).toEqual(['ideas', 'chat', 'schedules', 'library', 'host']);
    expect(loadMobilePrefs().chatStyle).toBe('buddy');
    expect(loadMobilePrefs().navMode).toBe('drawer');
    expect(updated.voiceEngine).toBe('desktop');
    expect(loadMobilePrefs().language).toBe('en-US');
    expect(loadMobilePrefs().speechLanguage).toBe('en');
    expect(loadMobilePrefs().notificationsEnabled).toBe(false);
    expect(loadMobilePrefs().notifyApprovalsOnly).toBe(true);
    expect(loadMobilePrefs().showTimestamps).toBe(false);
    expect(loadMobilePrefs().autoScrollChat).toBe(false);
    expect(loadMobilePrefs().compactMessageDensity).toBe(true);
    expect(loadMobilePrefs().mediaAutoLoad).toBe(false);
  });
});

import {
  fontSizePercent,
  type FontFamilyId,
  type FontScaleId,
  type ResolvedTheme,
  type ThemeMode,
} from '@opc/shared/themePresets';

export type MobilePaletteId = 'buddy' | 'mist' | 'obsidian';
export type MobileChatStyle = 'buddy' | 'bubble';
export type MobileNavMode = 'drawer' | 'dock';
export type MobileEnterBehavior = 'send' | 'newline';

export interface MobilePrefs {
  theme: ThemeMode;
  palette: MobilePaletteId;
  fontFamily: FontFamilyId;
  fontScale: FontScaleId;
  chatStyle: MobileChatStyle;
  buddyVisible: boolean;
  buddyAnimated: boolean;
  buddyBubbles: boolean;
  navMode: MobileNavMode;
  enterBehavior: MobileEnterBehavior;
  hapticsEnabled: boolean;
  autoSendVoice: boolean;
  keepAliveEnabled: boolean;
}

export const DEFAULT_MOBILE_PREFS: MobilePrefs = {
  theme: 'system',
  palette: 'buddy',
  fontFamily: 'inter',
  fontScale: 'sm',
  chatStyle: 'buddy',
  buddyVisible: true,
  buddyAnimated: true,
  buddyBubbles: true,
  navMode: 'drawer',
  enterBehavior: 'send',
  hapticsEnabled: true,
  autoSendVoice: false,
  keepAliveEnabled: true,
};

export const MOBILE_PALETTES: readonly {
  id: MobilePaletteId;
  label: string;
  desc: string;
  lightSwatch: string;
  darkSwatch: string;
  accentSwatch: string;
}[] = [
  {
    id: 'buddy',
    label: 'Buddy 同源',
    desc: '暖白炭墨 · 森林翠点缀',
    lightSwatch: '#ffffff',
    darkSwatch: '#141518',
    accentSwatch: '#168352',
  },
  {
    id: 'mist',
    label: '晨雾静谧',
    desc: '云雾浅蓝灰 · 钴靛强调',
    lightSwatch: '#f7f9fc',
    darkSwatch: '#10151f',
    accentSwatch: '#3358d4',
  },
  {
    id: 'obsidian',
    label: '墨岩极简',
    desc: 'OLED 纯黑对比 · 单色克制',
    lightSwatch: '#fafafa',
    darkSwatch: '#09090b',
    accentSwatch: '#18181b',
  },
];

const THEME_COLORS: Record<MobilePaletteId, { light: string; dark: string }> = {
  buddy: { light: '#ffffff', dark: '#141518' },
  mist: { light: '#f7f9fc', dark: '#10151f' },
  obsidian: { light: '#fafafa', dark: '#09090b' },
};

export function resolveMobileTheme(mode: ThemeMode, prefersDark: boolean): ResolvedTheme {
  if (mode === 'system') return prefersDark ? 'dark' : 'light';
  return mode;
}

export interface ApplyMobileAppearanceOptions {
  root?: HTMLElement;
  doc?: Document;
  prefersDark?: boolean;
}

/**
 * Synchronizes user appearance preferences to HTML attributes, <meta name="color-scheme">,
 * Android status bar theme-color, and root font scale so CSS tokens update without re-rendering streams.
 */
export function applyMobileAppearance(
  prefs: MobilePrefs,
  options: ApplyMobileAppearanceOptions = {},
): ResolvedTheme {
  const doc = options.doc ?? (typeof document !== 'undefined' ? document : undefined);
  const root = options.root ?? doc?.documentElement;
  const prefersDark =
    options.prefersDark ??
    (typeof window !== 'undefined' &&
      Boolean(window.matchMedia?.('(prefers-color-scheme: dark)').matches));
  const resolved = resolveMobileTheme(prefs.theme, prefersDark);

  if (root) {
    root.dataset.theme = resolved;
    root.dataset.palette = prefs.palette;
    root.dataset.font = prefs.fontFamily;
    root.dataset.chatStyle = prefs.chatStyle;
    root.style.fontSize = `${fontSizePercent(prefs.fontScale)}%`;
  }

  if (doc) {
    const schemeMeta = doc.querySelector<HTMLMetaElement>('meta[name="color-scheme"]');
    if (schemeMeta) {
      schemeMeta.content = prefs.theme === 'system' ? 'light dark' : prefs.theme;
    }

    const themeColors = THEME_COLORS[prefs.palette] ?? THEME_COLORS.buddy;
    const singleThemeMeta = doc.querySelector<HTMLMetaElement>(
      'meta[name="theme-color"]:not([media])',
    );
    if (singleThemeMeta) {
      singleThemeMeta.content = resolved === 'dark' ? themeColors.dark : themeColors.light;
    }
  }

  return resolved;
}

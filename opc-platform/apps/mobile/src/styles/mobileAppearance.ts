import {
  fontSizePercent,
  type FontFamilyId,
  type FontScaleId,
  type ResolvedTheme,
  type ThemeMode,
} from '@opc/shared/themePresets';

export type MobilePaletteId = 'buddy' | 'mist' | 'obsidian';
export type MobileChatThemeId =
  | 'sky'
  | 'glacier'
  | 'obsidian'
  | 'sand'
  | 'emerald'
  | 'lavender'
  | 'rose';
export type MobileAvatarSize = 'sm' | 'md' | 'lg' | 'xl';
export type MobileAvatarBackdrop = 'system' | 'warm' | 'tinted' | 'clear';
export type MobileTabId = 'chat' | 'ideas' | 'schedules' | 'library' | 'host';
export type MobileChatStyle = 'buddy' | 'bubble';
export type MobileNavMode = 'drawer' | 'dock';
export type MobileEnterBehavior = 'send' | 'newline';
export type MobileVoiceEngine = 'native_first' | 'desktop';
export type MobileLanguage = 'system' | 'zh-CN' | 'en-US';
export type ResolvedMobileLanguage = 'zh-CN' | 'en-US';
export type MobileSpeechLanguage = 'auto' | 'zh' | 'en';

export const DEFAULT_MOBILE_TAB_ORDER: readonly MobileTabId[] = [
  'chat',
  'ideas',
  'schedules',
  'library',
  'host',
];

const VALID_TAB_ID_SET: ReadonlySet<string> = new Set(DEFAULT_MOBILE_TAB_ORDER);

/** Resolves UI language from explicit preference or system browser locale. */
export function resolveMobileLanguage(
  pref: MobileLanguage = 'system',
  navigatorLanguage?: string,
): ResolvedMobileLanguage {
  if (pref === 'en-US') return 'en-US';
  if (pref === 'zh-CN') return 'zh-CN';
  const raw =
    navigatorLanguage ??
    (typeof navigator !== 'undefined' && typeof navigator.language === 'string'
      ? navigator.language
      : '');
  return raw.trim().toLowerCase().startsWith('en') ? 'en-US' : 'zh-CN';
}

/**
 * Filters unknown/duplicate tab ids, migrates legacy `'tasks'` entries to `'ideas'`,
 * and appends any missing canonical tabs so all 5 destinations stay reachable.
 */
export function normalizeMobileTabOrder(raw: unknown): MobileTabId[] {
  const seen = new Set<MobileTabId>();
  const out: MobileTabId[] = [];
  if (Array.isArray(raw)) {
    for (const item of raw) {
      if (typeof item !== 'string') continue;
      const migrated = item === 'tasks' ? 'ideas' : item;
      if (VALID_TAB_ID_SET.has(migrated)) {
        const id = migrated as MobileTabId;
        if (!seen.has(id)) {
          seen.add(id);
          out.push(id);
        }
      }
    }
  }
  for (const canonical of DEFAULT_MOBILE_TAB_ORDER) {
    if (!seen.has(canonical)) {
      seen.add(canonical);
      out.push(canonical);
    }
  }
  return out;
}

export interface MobileChatThemeOption {
  id: MobileChatThemeId;
  label: string;
  desc: string;
  swatchColor: string;
  previewFrameLight: string;
  previewFrameDark: string;
  userBgLight: string;
  userBgDark: string;
  userInkLight: string;
  userInkDark: string;
  isAvatarSwatch?: boolean;
}

export const MOBILE_CHAT_THEMES: readonly MobileChatThemeOption[] = [
  {
    id: 'sky',
    label: 'Buddy 天青',
    desc: '经典天青气泡 · 通透柔和',
    swatchColor: '#BFE0FF',
    previewFrameLight: '#C5E0FC',
    previewFrameDark: '#2A4E78',
    userBgLight: '#BFE0FF',
    userInkLight: '#0F172A',
    userBgDark: '#1E3A5F',
    userInkDark: '#EDF6FF',
    isAvatarSwatch: true,
  },
  {
    id: 'glacier',
    label: '冰川雾蓝',
    desc: '清冽雾蓝气泡 · 轻盈低对比',
    swatchColor: '#D2E7FB',
    previewFrameLight: '#D2E7FB',
    previewFrameDark: '#294466',
    userBgLight: '#D2E7FB',
    userInkLight: '#0F172A',
    userBgDark: '#1D3049',
    userInkDark: '#E6F1FF',
  },
  {
    id: 'obsidian',
    label: '极简炭墨',
    desc: '深墨黑白对比 · 克制冷静',
    swatchColor: '#111318',
    previewFrameLight: '#22252C',
    previewFrameDark: '#D4D8E0',
    userBgLight: '#141518',
    userInkLight: '#FFFFFF',
    userBgDark: '#EAECEF',
    userInkDark: '#111318',
  },
  {
    id: 'sand',
    label: '暖沙燕麦',
    desc: '温润米灰纸感 · 柔和护眼',
    swatchColor: '#E6DFD5',
    previewFrameLight: '#DFD6CA',
    previewFrameDark: '#4A433A',
    userBgLight: '#EAE3DA',
    userInkLight: '#1E1B18',
    userBgDark: '#353029',
    userInkDark: '#F5F0E8',
  },
  {
    id: 'emerald',
    label: '森林淡翠',
    desc: '桌面 Buddy 同源翠意',
    swatchColor: '#CBEAD8',
    previewFrameLight: '#BEE3CD',
    previewFrameDark: '#275742',
    userBgLight: '#CBEAD8',
    userInkLight: '#0D2B1D',
    userBgDark: '#173A2B',
    userInkDark: '#E5F7ED',
  },
  {
    id: 'lavender',
    label: '薰衣草紫',
    desc: '舒缓淡紫气泡 · 轻盈优雅',
    swatchColor: '#DFCFF9',
    previewFrameLight: '#D7C3F6',
    previewFrameDark: '#49346E',
    userBgLight: '#DFCFF9',
    userInkLight: '#1E1433',
    userBgDark: '#34244F',
    userInkDark: '#F2EBFF',
  },
  {
    id: 'rose',
    label: '樱花粉霞',
    desc: '柔和粉霞气泡 · 温暖亲和',
    swatchColor: '#FBCFE4',
    previewFrameLight: '#F8C2DD',
    previewFrameDark: '#6A324D',
    userBgLight: '#FBCFE4',
    userInkLight: '#331222',
    userBgDark: '#4B2136',
    userInkDark: '#FFEAF4',
  },
];

export const MOBILE_AVATAR_SIZES: readonly {
  id: MobileAvatarSize;
  label: string;
  desc: string;
}[] = [
  { id: 'sm', label: '小', desc: '48px 紧凑章徽，给消息留出更多首屏空间' },
  { id: 'md', label: '标准', desc: '56px 均衡比例，日常阅读从容舒适' },
  { id: 'lg', label: '大', desc: '64px 饱满立体展示（推荐）' },
  { id: 'xl', label: '超大', desc: '72px 视觉焦点，强化桌宠陪伴感' },
];

export const MOBILE_AVATAR_BACKDROPS: readonly {
  id: MobileAvatarBackdrop;
  label: string;
  desc: string;
}[] = [
  { id: 'system', label: '跟随系统', desc: '随浅色/深色主题切换纯净底面' },
  { id: 'warm', label: '柔和暖白', desc: '温柔米白柔光底盘，衬托 3D 质感' },
  { id: 'tinted', label: '主题微光', desc: '与当前对话主题色相呼应的轻盈光晕' },
  { id: 'clear', label: '透明极简', desc: '去底盘边框，小熊自然浮现于画布上方' },
];

export interface MobilePrefs {
  theme: ThemeMode;
  palette: MobilePaletteId;
  chatTheme: MobileChatThemeId;
  fontFamily: FontFamilyId;
  fontScale: FontScaleId;
  chatStyle: MobileChatStyle;
  buddyVisible: boolean;
  buddyAnimated: boolean;
  buddyBubbles: boolean;
  avatarSize: MobileAvatarSize;
  avatarBackdrop: MobileAvatarBackdrop;
  navMode: MobileNavMode;
  tabOrder: MobileTabId[];
  enterBehavior: MobileEnterBehavior;
  hapticsEnabled: boolean;
  voiceEngine: MobileVoiceEngine;
  autoSendVoice: boolean;
  keepAliveEnabled: boolean;
  language: MobileLanguage;
  speechLanguage: MobileSpeechLanguage;
  notificationsEnabled: boolean;
  notifyApprovalsOnly: boolean;
  showTimestamps: boolean;
  autoScrollChat: boolean;
  compactMessageDensity: boolean;
  mediaAutoLoad: boolean;
}

export const DEFAULT_MOBILE_PREFS: MobilePrefs = {
  theme: 'system',
  palette: 'buddy',
  chatTheme: 'sky',
  fontFamily: 'inter',
  fontScale: 'sm',
  chatStyle: 'bubble',
  buddyVisible: true,
  buddyAnimated: true,
  buddyBubbles: true,
  avatarSize: 'lg',
  avatarBackdrop: 'system',
  navMode: 'dock',
  tabOrder: [...DEFAULT_MOBILE_TAB_ORDER],
  enterBehavior: 'send',
  hapticsEnabled: true,
  voiceEngine: 'native_first',
  autoSendVoice: false,
  keepAliveEnabled: true,
  language: 'system',
  speechLanguage: 'auto',
  notificationsEnabled: true,
  notifyApprovalsOnly: false,
  showTimestamps: true,
  autoScrollChat: true,
  compactMessageDensity: false,
  mediaAutoLoad: true,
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
    label: 'Meta Muse 纯白',
    desc: '纯净白画布 · 柔灰卡片层',
    lightSwatch: '#ffffff',
    darkSwatch: '#111215',
    accentSwatch: '#0a66c2',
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
  buddy: { light: '#ffffff', dark: '#111215' },
  mist: { light: '#f7f9fc', dark: '#10151f' },
  obsidian: { light: '#fafafa', dark: '#09090b' },
};

export function resolveMobileTheme(mode: ThemeMode, prefersDark: boolean): ResolvedTheme {
  if (mode === 'system') return prefersDark ? 'dark' : 'light';
  return mode;
}

export function getChatThemeOption(id: MobileChatThemeId): MobileChatThemeOption {
  return MOBILE_CHAT_THEMES.find((t) => t.id === id) ?? MOBILE_CHAT_THEMES[0]!;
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
    root.lang = resolveMobileLanguage(prefs.language);
    root.dataset.theme = resolved;
    root.dataset.palette = prefs.palette;
    root.dataset.chatTheme = prefs.chatTheme;
    root.dataset.font = prefs.fontFamily;
    root.dataset.chatStyle = prefs.chatStyle;
    root.dataset.avatarSize = prefs.avatarSize;
    root.dataset.avatarBackdrop = prefs.avatarBackdrop;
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

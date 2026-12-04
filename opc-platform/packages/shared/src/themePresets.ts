export type ThemeMode = 'light' | 'dark' | 'system';
export type ResolvedTheme = 'light' | 'dark';

export type FontFamilyId = 'inter' | 'jakarta' | 'serif' | 'noto' | 'mono' | 'system';
export type FontScaleId = 'sm' | 'md' | 'lg' | 'xl';

export const FONT_FAMILIES: readonly {
  id: FontFamilyId;
  labelKey: string;
  labelZh: string;
  sample: string;
}[] = [
  { id: 'inter', labelKey: 'settings.font.inter', labelZh: 'Inter 现代', sample: 'Aa Inter 中文' },
  { id: 'jakarta', labelKey: 'settings.font.jakarta', labelZh: 'Jakarta 圆润', sample: 'Aa Jakarta 中文' },
  { id: 'serif', labelKey: 'settings.font.serif', labelZh: '宋体 / Serif', sample: 'Aa 宋体排版' },
  { id: 'noto', labelKey: 'settings.font.noto', labelZh: '思源黑体', sample: 'Aa 思源黑体' },
  { id: 'mono', labelKey: 'settings.font.mono', labelZh: 'JetBrains 等宽', sample: 'Aa Mono 代码' },
  { id: 'system', labelKey: 'settings.font.system', labelZh: '系统默认', sample: 'Aa 系统字体' },
];

export const FONT_SCALES: readonly { id: FontScaleId; labelZh: string; percent: number }[] = [
  { id: 'sm', labelZh: '紧凑', percent: 90 },
  { id: 'md', labelZh: '标准', percent: 100 },
  { id: 'lg', labelZh: '舒适', percent: 108 },
  { id: 'xl', labelZh: '大字', percent: 116 },
];

export const DEFAULT_FONT_SCALE: FontScaleId = 'md';

/** Pure: resolves interface scale as a CSS percentage. Unknown ids fall back to 100%. */
export function fontSizePercent(scale: FontScaleId): number {
  return FONT_SCALES.find((item) => item.id === scale)?.percent ?? 100;
}

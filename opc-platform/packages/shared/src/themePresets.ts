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

export type FestivalThemeId =
  | 'none'
  | 'new-year'
  | 'spring-festival'
  | 'spring-equinox'
  | 'dragon-boat'
  | 'summer-solstice'
  | 'mid-autumn'
  | 'autumn-equinox'
  | 'winter-solstice'
  | 'christmas'
  | 'world-cup';

export type FestivalThemeSelection = 'auto' | FestivalThemeId;

export interface FestivalThemePreset {
  id: FestivalThemeId;
  labelKey: string;
  labelZh: string;
  labelEn: string;
  accentHex: string;
  secondaryHex: string;
  windowZh: string;
  windowEn: string;
}

export const FESTIVAL_THEME_PRESETS: readonly FestivalThemePreset[] = [
  {
    id: 'none',
    labelKey: 'settings.festival.none',
    labelZh: '经典原生',
    labelEn: 'Classic',
    accentHex: '#168352',
    secondaryHex: '#38b679',
    windowZh: '无节日装饰',
    windowEn: 'No seasonal decor',
  },
  {
    id: 'new-year',
    labelKey: 'settings.festival.newYear',
    labelZh: '元旦迎新',
    labelEn: 'New Year',
    accentHex: '#d97706',
    secondaryHex: '#3b82f6',
    windowZh: '12月29日 – 1月3日',
    windowEn: 'Dec 29 – Jan 3',
  },
  {
    id: 'spring-festival',
    labelKey: 'settings.festival.springFestival',
    labelZh: '新春佳节',
    labelEn: 'Spring Festival',
    accentHex: '#cf2e2e',
    secondaryHex: '#eab308',
    windowZh: '农历腊月廿三 – 正月十五',
    windowEn: 'Lunar Dec 23 – Jan 15',
  },
  {
    id: 'spring-equinox',
    labelKey: 'settings.festival.springEquinox',
    labelZh: '春分花朝',
    labelEn: 'Spring Equinox',
    accentHex: '#db4d7b',
    secondaryHex: '#84cc16',
    windowZh: '3月19日 – 3月22日（春分节气）',
    windowEn: 'Mar 19 – Mar 22 (Spring Equinox)',
  },
  {
    id: 'dragon-boat',
    labelKey: 'settings.festival.dragonBoat',
    labelZh: '端午安康',
    labelEn: 'Dragon Boat',
    accentHex: '#15803d',
    secondaryHex: '#84cc16',
    windowZh: '农历五月初一 – 五月初六',
    windowEn: 'Lunar May 1 – May 6',
  },
  {
    id: 'summer-solstice',
    labelKey: 'settings.festival.summerSolstice',
    labelZh: '夏至荷风',
    labelEn: 'Summer Solstice',
    accentHex: '#0891b2',
    secondaryHex: '#f43f5e',
    windowZh: '6月21日 – 6月23日（夏至节气）',
    windowEn: 'Jun 21 – Jun 23 (Summer Solstice)',
  },
  {
    id: 'mid-autumn',
    labelKey: 'settings.festival.midAutumn',
    labelZh: '中秋望月',
    labelEn: 'Mid-Autumn',
    accentHex: '#4338ca',
    secondaryHex: '#eab308',
    windowZh: '农历八月十三 – 八月十六',
    windowEn: 'Lunar Aug 13 – Aug 16',
  },
  {
    id: 'autumn-equinox',
    labelKey: 'settings.festival.autumnEquinox',
    labelZh: '秋分桂染',
    labelEn: 'Autumn Equinox',
    accentHex: '#c2410c',
    secondaryHex: '#eab308',
    windowZh: '9月21日 – 9月24日（秋分节气）',
    windowEn: 'Sep 21 – Sep 24 (Autumn Equinox)',
  },
  {
    id: 'winter-solstice',
    labelKey: 'settings.festival.winterSolstice',
    labelZh: '冬至暖梅',
    labelEn: 'Winter Solstice',
    accentHex: '#9f1239',
    secondaryHex: '#94a3b8',
    windowZh: '12月21日 – 12月22日（冬至节气）',
    windowEn: 'Dec 21 – Dec 22 (Winter Solstice)',
  },
  {
    id: 'christmas',
    labelKey: 'settings.festival.christmas',
    labelZh: '圣诞暖冬',
    labelEn: 'Christmas',
    accentHex: '#c93b3b',
    secondaryHex: '#38bdf8',
    windowZh: '12月18日 – 12月26日',
    windowEn: 'Dec 18 – Dec 26',
  },
  {
    id: 'world-cup',
    labelKey: 'settings.festival.worldCup',
    labelZh: '燃情世界杯',
    labelEn: 'World Cup',
    accentHex: '#059669',
    secondaryHex: '#facc15',
    windowZh: '赛事期间（2026年6月11日 – 7月19日）',
    windowEn: 'Tournament (Jun 11 – Jul 19, 2026)',
  },
];

export const DEFAULT_FESTIVAL_THEME: FestivalThemeSelection = 'auto';

const VALID_FESTIVAL_IDS = new Set<FestivalThemeId>(
  FESTIVAL_THEME_PRESETS.map((preset) => preset.id),
);

export function isFestivalThemeId(raw: unknown): raw is FestivalThemeId {
  return typeof raw === 'string' && VALID_FESTIVAL_IDS.has(raw as FestivalThemeId);
}

export function sanitizeFestivalThemeSelection(raw: unknown): FestivalThemeSelection {
  if (raw === 'auto') return 'auto';
  if (isFestivalThemeId(raw)) return raw;
  return DEFAULT_FESTIVAL_THEME;
}

export interface LunarMonthDay {
  month: number;
  day: number;
  isLeap: boolean;
}

/**
 * Fallback Gregorian inclusive date ranges `[startYYYYMMDD, endYYYYMMDD]` for
 * Spring Festival (腊月廿三–正月十五), Dragon Boat (五月初一–五月初六), and
 * Mid-Autumn (八月十三–八月十六) when ICU Chinese calendar formatting is unavailable.
 */
const LUNAR_FALLBACK_RANGES: ReadonlyArray<{
  id: 'spring-festival' | 'dragon-boat' | 'mid-autumn';
  start: number;
  end: number;
}> = [
  { id: 'spring-festival', start: 20250122, end: 20250212 },
  { id: 'dragon-boat', start: 20250527, end: 20250601 },
  { id: 'mid-autumn', start: 20251004, end: 20251007 },
  { id: 'spring-festival', start: 20260210, end: 20260303 },
  { id: 'dragon-boat', start: 20260615, end: 20260620 },
  { id: 'mid-autumn', start: 20260923, end: 20260926 },
  { id: 'spring-festival', start: 20270130, end: 20270220 },
  { id: 'dragon-boat', start: 20270605, end: 20270610 },
  { id: 'mid-autumn', start: 20270913, end: 20270916 },
  { id: 'spring-festival', start: 20280119, end: 20280209 },
  { id: 'dragon-boat', start: 20280524, end: 20280529 },
  { id: 'mid-autumn', start: 20281001, end: 20281004 },
  { id: 'spring-festival', start: 20290206, end: 20290227 },
  { id: 'dragon-boat', start: 20290612, end: 20290617 },
  { id: 'mid-autumn', start: 20290920, end: 20290923 },
  { id: 'spring-festival', start: 20300126, end: 20300216 },
  { id: 'dragon-boat', start: 20300601, end: 20300606 },
  { id: 'mid-autumn', start: 20300910, end: 20300913 },
];

const WORLD_CUP_WINDOWS: ReadonlyArray<{ start: number; end: number }> = [
  // 2026 FIFA World Cup (Jun 11 – Jul 19, 2026)
  { start: 20260611, end: 20260719 },
  // 2030 FIFA World Cup approximate summer window
  { start: 20300613, end: 20300721 },
];

let cachedChineseFormatter: Intl.DateTimeFormat | null | undefined;

function getChineseFormatter(): Intl.DateTimeFormat | null {
  if (cachedChineseFormatter !== undefined) return cachedChineseFormatter;
  try {
    const fmt = new Intl.DateTimeFormat('en-u-ca-chinese', {
      year: 'numeric',
      month: 'numeric',
      day: 'numeric',
    });
    const resolvedCal = fmt.resolvedOptions().calendar;
    cachedChineseFormatter = resolvedCal === 'chinese' ? fmt : null;
  } catch {
    cachedChineseFormatter = null;
  }
  return cachedChineseFormatter;
}

/**
 * Extracts non-Gregorian Chinese lunisolar month/day using built-in ICU data,
 * preserving leap-month markers (`bis`/`L`) so leap months never mis-match.
 */
export function getChineseLunarMonthDay(date: Date): LunarMonthDay | null {
  const fmt = getChineseFormatter();
  if (!fmt) return null;
  try {
    // Evaluate at local noon to avoid midnight DST or timezone boundary skew.
    const noon = new Date(date.getFullYear(), date.getMonth(), date.getDate(), 12, 0, 0);
    const parts = fmt.formatToParts(noon);
    const monthPart = parts.find((part) => part.type === 'month')?.value;
    const dayPart = parts.find((part) => part.type === 'day')?.value;
    if (!monthPart || !dayPart) return null;
    const isLeap = /bis|L|闰/i.test(monthPart);
    const monthNum = Number.parseInt(monthPart.replace(/\D+/g, ''), 10);
    const dayNum = Number.parseInt(dayPart.replace(/\D+/g, ''), 10);
    if (!Number.isFinite(monthNum) || !Number.isFinite(dayNum)) return null;
    return { month: monthNum, day: dayNum, isLeap };
  } catch {
    return null;
  }
}

function toYmdInt(date: Date): number {
  return date.getFullYear() * 10_000 + (date.getMonth() + 1) * 100 + date.getDate();
}

export interface ResolvedFestivalMatch {
  id: FestivalThemeId;
  matchedByAuto: boolean;
}

/**
 * Pure: resolves a user's festival selection (`auto` or explicit preset) into
 * the concrete `FestivalThemeId` active on `date`. Traditional calendar windows
 * take priority over multi-week sporting tournaments when windows overlap.
 */
export function resolveActiveFestivalTheme(
  selection: FestivalThemeSelection,
  date: Date = new Date(),
): ResolvedFestivalMatch {
  if (selection !== 'auto') {
    return {
      id: isFestivalThemeId(selection) ? selection : 'none',
      matchedByAuto: false,
    };
  }

  const month = date.getMonth() + 1;
  const day = date.getDate();
  const ymd = toYmdInt(date);

  // 1. Traditional Lunar festivals via ICU Chinese calendar (rejecting leap months)
  //    Takes priority when overlapping solar terms or multi-week tournaments.
  const lunar = getChineseLunarMonthDay(date);
  if (lunar && !lunar.isLeap) {
    if ((lunar.month === 12 && lunar.day >= 23) || (lunar.month === 1 && lunar.day <= 15)) {
      return { id: 'spring-festival', matchedByAuto: true };
    }
    if (lunar.month === 5 && lunar.day >= 1 && lunar.day <= 6) {
      return { id: 'dragon-boat', matchedByAuto: true };
    }
    if (lunar.month === 8 && lunar.day >= 13 && lunar.day <= 16) {
      return { id: 'mid-autumn', matchedByAuto: true };
    }
  } else if (!lunar) {
    for (const range of LUNAR_FALLBACK_RANGES) {
      if (ymd >= range.start && ymd <= range.end) {
        return { id: range.id, matchedByAuto: true };
      }
    }
  }

  // 2. Four Seasonal Solar Terms (二分二至: 春分 / 夏至 / 秋分 / 冬至)
  if (month === 3 && day >= 19 && day <= 22) {
    return { id: 'spring-equinox', matchedByAuto: true };
  }
  if (month === 6 && day >= 21 && day <= 23) {
    return { id: 'summer-solstice', matchedByAuto: true };
  }
  if (month === 9 && day >= 21 && day <= 24) {
    return { id: 'autumn-equinox', matchedByAuto: true };
  }
  if (month === 12 && day >= 21 && day <= 22) {
    return { id: 'winter-solstice', matchedByAuto: true };
  }

  // 3. Fixed Gregorian holidays: Christmas (Dec 18 – Dec 26) & New Year (Dec 29 – Jan 3)
  if (month === 12 && day >= 18 && day <= 26) {
    return { id: 'christmas', matchedByAuto: true };
  }
  if ((month === 12 && day >= 29) || (month === 1 && day <= 3)) {
    return { id: 'new-year', matchedByAuto: true };
  }

  // 4. World Cup window
  for (const win of WORLD_CUP_WINDOWS) {
    if (ymd >= win.start && ymd <= win.end) {
      return { id: 'world-cup', matchedByAuto: true };
    }
  }

  return { id: 'none', matchedByAuto: true };
}

export function getFestivalThemePreset(id: FestivalThemeId): FestivalThemePreset {
  return (
    FESTIVAL_THEME_PRESETS.find((preset) => preset.id === id) ?? FESTIVAL_THEME_PRESETS[0]!
  );
}

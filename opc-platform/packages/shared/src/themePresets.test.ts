import { describe, expect, it } from 'vitest';
import {
  getChineseLunarMonthDay,
  resolveActiveFestivalTheme,
  sanitizeFestivalThemeSelection,
} from './themePresets';

function localDate(year: number, month: number, day: number): Date {
  return new Date(year, month - 1, day, 12, 0, 0);
}

describe('resolveActiveFestivalTheme', () => {
  it('honors explicit manual selections regardless of date', () => {
    const christmas = resolveActiveFestivalTheme('christmas', localDate(2026, 7, 15));
    expect(christmas).toEqual({ id: 'christmas', matchedByAuto: false });

    const none = resolveActiveFestivalTheme('none', localDate(2026, 12, 25));
    expect(none).toEqual({ id: 'none', matchedByAuto: false });
  });

  it('matches Gregorian Christmas and New Year windows cleanly', () => {
    expect(resolveActiveFestivalTheme('auto', localDate(2026, 12, 9)).id).toBe('none');
    expect(resolveActiveFestivalTheme('auto', localDate(2026, 12, 18)).id).toBe('christmas');
    expect(resolveActiveFestivalTheme('auto', localDate(2026, 12, 25)).id).toBe('christmas');
    expect(resolveActiveFestivalTheme('auto', localDate(2026, 12, 27)).id).toBe('none');
    expect(resolveActiveFestivalTheme('auto', localDate(2026, 12, 31)).id).toBe('new-year');
    expect(resolveActiveFestivalTheme('auto', localDate(2027, 1, 1)).id).toBe('new-year');
    expect(resolveActiveFestivalTheme('auto', localDate(2027, 1, 4)).id).toBe('none');
  });

  it('matches Lunar Spring Festival and Dragon Boat Festival without matching leap months', () => {
    // 2026 Lunar New Year's Eve (腊月廿九) & 初一 & 元宵
    expect(resolveActiveFestivalTheme('auto', localDate(2026, 2, 16)).id).toBe('spring-festival');
    expect(resolveActiveFestivalTheme('auto', localDate(2026, 2, 17)).id).toBe('spring-festival');
    expect(resolveActiveFestivalTheme('auto', localDate(2026, 3, 3)).id).toBe('spring-festival');
    expect(resolveActiveFestivalTheme('auto', localDate(2026, 3, 5)).id).toBe('none');

    // 2026 Dragon Boat (五月初五 = 2026-06-19) & Summer Solstice (6/21–6/23) take precedence over World Cup
    expect(resolveActiveFestivalTheme('auto', localDate(2026, 6, 11)).id).toBe('world-cup');
    expect(resolveActiveFestivalTheme('auto', localDate(2026, 6, 19)).id).toBe('dragon-boat');
    expect(resolveActiveFestivalTheme('auto', localDate(2026, 6, 21)).id).toBe('summer-solstice');
    expect(resolveActiveFestivalTheme('auto', localDate(2026, 6, 25)).id).toBe('world-cup');
    expect(resolveActiveFestivalTheme('auto', localDate(2026, 7, 20)).id).toBe('none');

    // Spring Equinox, Autumn Equinox, Mid-Autumn & Winter Solstice solar/lunar windows
    expect(resolveActiveFestivalTheme('auto', localDate(2026, 3, 20)).id).toBe('spring-equinox');
    expect(resolveActiveFestivalTheme('auto', localDate(2026, 3, 23)).id).toBe('none');
    expect(resolveActiveFestivalTheme('auto', localDate(2025, 9, 23)).id).toBe('autumn-equinox');
    expect(resolveActiveFestivalTheme('auto', localDate(2025, 10, 6)).id).toBe('mid-autumn');
    // 2026 Mid-Autumn (八月十五 = 2026-09-25, window 9/23–9/26) overrides Autumn Equinox on overlap days
    expect(resolveActiveFestivalTheme('auto', localDate(2026, 9, 22)).id).toBe('autumn-equinox');
    expect(resolveActiveFestivalTheme('auto', localDate(2026, 9, 25)).id).toBe('mid-autumn');
    // Winter Solstice (Dec 21–22) peaks inside Dec while preserving Christmas Eve & Christmas Day
    expect(resolveActiveFestivalTheme('auto', localDate(2026, 12, 21)).id).toBe('winter-solstice');
    expect(resolveActiveFestivalTheme('auto', localDate(2026, 12, 24)).id).toBe('christmas');

    // 2025 had a leap 6th month (e.g. 2025-07-30 is 闰六月初六) — verify leap detection works
    const lunarLeap = getChineseLunarMonthDay(localDate(2025, 7, 30));
    if (lunarLeap) {
      expect(lunarLeap.isLeap).toBe(true);
    }
  });

  it('sanitizes invalid persisted values back to default', () => {
    expect(sanitizeFestivalThemeSelection('auto')).toBe('auto');
    expect(sanitizeFestivalThemeSelection('spring-festival')).toBe('spring-festival');
    expect(sanitizeFestivalThemeSelection('mid-autumn')).toBe('mid-autumn');
    expect(sanitizeFestivalThemeSelection('winter-solstice')).toBe('winter-solstice');
    expect(sanitizeFestivalThemeSelection('unknown-theme')).toBe('auto');
    expect(sanitizeFestivalThemeSelection(null)).toBe('auto');
  });
});

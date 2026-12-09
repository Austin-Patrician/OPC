import { useEffect, useState } from 'react';
import {
  resolveActiveFestivalTheme,
  type FestivalThemeId,
  type ResolvedFestivalMatch,
} from '@opc/shared/themePresets';
import { useUiPrefs } from '@/shared/prefs/useUiPrefs';

function formatLocalDayKey(date: Date): string {
  return `${date.getFullYear()}-${date.getMonth() + 1}-${date.getDate()}`;
}

function msUntilNextLocalMidnight(now: Date): number {
  const nextMidnight = new Date(
    now.getFullYear(),
    now.getMonth(),
    now.getDate() + 1,
    0,
    0,
    1,
  );
  return Math.max(1_000, nextMidnight.getTime() - now.getTime());
}

/**
 * Tracks local calendar day boundaries (midnight rollover & focus resume) when
 * `festivalTheme === 'auto'`, with zero polling timers.
 */
export function useFestivalDayTick(enabled: boolean): string {
  const [dayKey, setDayKey] = useState(() => formatLocalDayKey(new Date()));

  useEffect(() => {
    if (!enabled) return undefined;
    const syncDay = () => {
      const nextKey = formatLocalDayKey(new Date());
      setDayKey((current) => (current === nextKey ? current : nextKey));
    };

    syncDay();
    let midnightTimer = window.setTimeout(function onMidnight() {
      syncDay();
      midnightTimer = window.setTimeout(onMidnight, msUntilNextLocalMidnight(new Date()));
    }, msUntilNextLocalMidnight(new Date()));

    const onFocusOrVisible = () => {
      if (!document.hidden) syncDay();
    };

    window.addEventListener('focus', onFocusOrVisible);
    document.addEventListener('visibilitychange', onFocusOrVisible);
    return () => {
      window.clearTimeout(midnightTimer);
      window.removeEventListener('focus', onFocusOrVisible);
      document.removeEventListener('visibilitychange', onFocusOrVisible);
    };
  }, [enabled]);

  return dayKey;
}

export function useResolvedFestivalMatch(): ResolvedFestivalMatch {
  const selection = useUiPrefs((state) => state.festivalTheme);
  useFestivalDayTick(selection === 'auto');
  return resolveActiveFestivalTheme(selection, new Date());
}

export function useResolvedFestivalTheme(): FestivalThemeId {
  return useResolvedFestivalMatch().id;
}

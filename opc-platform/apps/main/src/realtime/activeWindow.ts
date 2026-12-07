import type { RealtimeActiveWindow, RealtimePolicySpec } from '@opc/shared/domain';

const MINUTE_MS = 60_000;
const DAY_MS = 24 * 60 * MINUTE_MS;
const MAX_FORMATTER_CACHE = 64;

interface ZonedParts {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  /** 1 = Monday .. 7 = Sunday */
  weekday: number;
}

const formatterCache = new Map<string, Intl.DateTimeFormat>();

function getFormatter(timezone: string): Intl.DateTimeFormat {
  const cached = formatterCache.get(timezone);
  if (cached) return cached;
  const formatter = new Intl.DateTimeFormat('en-US', {
    timeZone: timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    weekday: 'short',
    hourCycle: 'h23',
  });
  if (formatterCache.size >= MAX_FORMATTER_CACHE) {
    const oldest = formatterCache.keys().next().value;
    if (oldest !== undefined) formatterCache.delete(oldest);
  }
  formatterCache.set(timezone, formatter);
  return formatter;
}

const WEEKDAY_MAP: Record<string, number> = {
  Mon: 1,
  Tue: 2,
  Wed: 3,
  Thu: 4,
  Fri: 5,
  Sat: 6,
  Sun: 7,
};

function resolvedTimezone(policy?: RealtimePolicySpec): string {
  return policy?.timezone?.trim() || Intl.DateTimeFormat().resolvedOptions().timeZone;
}

function zonedParts(at: number, timezone: string): ZonedParts {
  const parts = getFormatter(timezone).formatToParts(at);
  const map = Object.fromEntries(parts.map(({ type, value }) => [type, value]));
  return {
    year: Number(map.year),
    month: Number(map.month),
    day: Number(map.day),
    hour: Number(map.hour),
    minute: Number(map.minute),
    weekday: WEEKDAY_MAP[map.weekday ?? 'Mon'] ?? 1,
  };
}

function parseMinutes(hhmm: string): number {
  const [h = 0, m = 0] = hhmm.split(':').map(Number);
  return h * 60 + m;
}

function matchesWindow(win: RealtimeActiveWindow, weekday: number, minuteOfDay: number): boolean {
  const startMin = parseMinutes(win.start);
  const endMin = parseMinutes(win.end);
  const days = win.daysOfWeek;

  if (startMin < endMin) {
    if (days && !days.includes(weekday)) return false;
    return minuteOfDay >= startMin && minuteOfDay < endMin;
  }

  // Overnight wrap (e.g. 22:00 - 04:00): evening belongs to today's weekday, morning to yesterday's.
  if (minuteOfDay >= startMin) {
    return !days || days.includes(weekday);
  }
  if (minuteOfDay < endMin) {
    const prevWeekday = weekday === 1 ? 7 : weekday - 1;
    return !days || days.includes(prevWeekday);
  }
  return false;
}

function sameLocalClock(
  left: Pick<ZonedParts, 'year' | 'month' | 'day' | 'hour' | 'minute'>,
  right: Pick<ZonedParts, 'year' | 'month' | 'day' | 'hour' | 'minute'>,
): boolean {
  return (
    left.year === right.year &&
    left.month === right.month &&
    left.day === right.day &&
    left.hour === right.hour &&
    left.minute === right.minute
  );
}

function fromZonedParts(
  parts: { year: number; month: number; day: number; hour: number; minute: number },
  timezone: string,
): number | null {
  const target = Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute);
  const offsets = new Set<number>();
  for (const delta of [-36, -12, 0, 12, 36]) {
    const sample = target + delta * 60 * MINUTE_MS;
    const local = zonedParts(sample, timezone);
    offsets.add(
      Date.UTC(local.year, local.month - 1, local.day, local.hour, local.minute) - sample,
    );
  }
  const candidates = [...offsets]
    .map((offset) => target - offset)
    .filter((candidate) => sameLocalClock(zonedParts(candidate, timezone), parts))
    .sort((a, b) => a - b);
  return candidates[0] ?? null;
}

/** Returns true once `policy.expiresAt` has been reached or passed. */
export function isFlowExpired(policy: RealtimePolicySpec | undefined, now: number): boolean {
  return policy?.expiresAt !== undefined && now >= policy.expiresAt;
}

/** Returns true if `now` falls within configured lifetime bounds and active wall-clock windows. */
export function isWithinActiveWindow(policy: RealtimePolicySpec | undefined, now: number): boolean {
  if (isFlowExpired(policy, now)) return false;
  if (policy?.startsAt !== undefined && now < policy.startsAt) return false;
  const windows = policy?.activeWindows;
  if (!windows || windows.length === 0) return true;

  const parts = zonedParts(now, resolvedTimezone(policy));
  const minuteOfDay = parts.hour * 60 + parts.minute;
  return windows.some((win) => matchesWindow(win, parts.weekday, minuteOfDay));
}

/**
 * Returns milliseconds until the next active-window / startsAt / expiresAt state transition,
 * or `null` if no upcoming boundary exists within the 8-day lookahead.
 */
export function msUntilNextWindowChange(
  policy: RealtimePolicySpec | undefined,
  now: number,
): number | null {
  if (!policy || isFlowExpired(policy, now)) return null;

  const candidates = new Set<number>();
  if (policy.startsAt !== undefined && policy.startsAt > now) {
    candidates.add(policy.startsAt);
  }
  if (policy.expiresAt !== undefined && policy.expiresAt > now) {
    candidates.add(policy.expiresAt);
  }

  const windows = policy.activeWindows;
  if (windows && windows.length > 0) {
    const tz = resolvedTimezone(policy);
    const localNow = zonedParts(now, tz);
    const anchorUtc = Date.UTC(localNow.year, localNow.month - 1, localNow.day);

    for (let dayOffset = -1; dayOffset <= 7; dayOffset += 1) {
      const date = new Date(anchorUtc + dayOffset * DAY_MS);
      const year = date.getUTCFullYear();
      const month = date.getUTCMonth() + 1;
      const day = date.getUTCDate();

      for (const win of windows) {
        for (const hhmm of [win.start, win.end]) {
          const [hour = 0, minute = 0] = hhmm.split(':').map(Number);
          const ts = fromZonedParts({ year, month, day, hour, minute }, tz);
          if (ts !== null && ts > now) {
            candidates.add(ts);
          }
        }
      }
    }
  }

  const currentActive = isWithinActiveWindow(policy, now);
  const sorted = [...candidates].sort((a, b) => a - b);
  for (const ts of sorted) {
    if (policy.expiresAt !== undefined && ts >= policy.expiresAt) {
      return Math.max(1, ts - now);
    }
    if (isWithinActiveWindow(policy, ts) !== currentActive) {
      return Math.max(1, ts - now);
    }
  }

  return null;
}

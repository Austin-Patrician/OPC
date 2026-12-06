import type { RouterSchedule, RouterScheduleOccurrence, RouterScheduleRule } from './domain';

const MINUTE_MS = 60_000;
const DAY_MS = 24 * 60 * MINUTE_MS;
const TIME_PATTERN = /^(?:[01]\d|2[0-3]):[0-5]\d$/;

export const COMMON_TIMEZONES: readonly string[] = [
  'Asia/Shanghai',
  'Asia/Hong_Kong',
  'Asia/Taipei',
  'Asia/Tokyo',
  'Asia/Seoul',
  'Asia/Singapore',
  'Europe/London',
  'Europe/Berlin',
  'America/New_York',
  'America/Chicago',
  'America/Los_Angeles',
  'Australia/Sydney',
  'UTC',
];

export interface ScheduleTemplatePreset {
  id: 'morningBrief' | 'weekdayWrap' | 'weeklyDigest' | 'oneTimeReminder';
  titleKey: string;
  instructionKey: string;
  defaultTitle: string;
  defaultInstruction: string;
  kind: RouterScheduleRule['kind'];
  time?: string;
  dayOfMonth?: number;
  days?: number[];
}

export const SCHEDULE_TEMPLATES: readonly ScheduleTemplatePreset[] = [
  {
    id: 'morningBrief',
    titleKey: 'schedules.templates.morningBrief.title',
    instructionKey: 'schedules.templates.morningBrief.instruction',
    defaultTitle: '每日行业早报',
    defaultInstruction: '检索近 24 小时行业动态与重点新闻，提炼 3-5 条关键趋势与行动建议并向我汇报。',
    kind: 'daily',
    time: '08:30',
  },
  {
    id: 'weekdayWrap',
    titleKey: 'schedules.templates.weekdayWrap.title',
    instructionKey: 'schedules.templates.weekdayWrap.instruction',
    defaultTitle: '工作日工作小结',
    defaultInstruction: '汇总今天已推进的待办与产出，整理明日优先事项清单发给我。',
    kind: 'weekdays',
    time: '18:00',
  },
  {
    id: 'weeklyDigest',
    titleKey: 'schedules.templates.weeklyDigest.title',
    instructionKey: 'schedules.templates.weeklyDigest.instruction',
    defaultTitle: '每周复盘摘要',
    defaultInstruction: '回顾本周关键成果、遗留堵点与数据变化，生成一份简洁的周报草稿。',
    kind: 'weekly',
    time: '17:00',
    days: [5],
  },
  {
    id: 'oneTimeReminder',
    titleKey: 'schedules.templates.oneTimeReminder.title',
    instructionKey: 'schedules.templates.oneTimeReminder.instruction',
    defaultTitle: '一次性跟进提醒',
    defaultInstruction: '到点准时提醒我检查当前事项进展，并给出下一步确认清单。',
    kind: 'once',
  },
];

export interface TimezoneOption {
  value: string;
  label: string;
}

function formatOffsetLabel(timeZone: string): string {
  try {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone,
      timeZoneName: 'shortOffset',
    }).formatToParts(Date.now());
    return parts.find((part) => part.type === 'timeZoneName')?.value ?? '';
  } catch {
    return '';
  }
}

export function buildTimezoneList(extraZones: readonly (string | undefined)[] = []): TimezoneOption[] {
  const seen = new Set<string>();
  const ordered: string[] = [];
  for (const candidate of [...extraZones, ...COMMON_TIMEZONES]) {
    const zone = candidate?.trim();
    if (!zone || seen.has(zone)) continue;
    try {
      new Intl.DateTimeFormat('en', { timeZone: zone }).format(0);
      seen.add(zone);
      ordered.push(zone);
    } catch {
      // Ignore invalid timezone candidates.
    }
  }
  return ordered.map((zone) => {
    const offset = formatOffsetLabel(zone);
    return {
      value: zone,
      label: offset && offset !== zone ? `${zone} (${offset})` : zone,
    };
  });
}

export interface ZonedDateParts {
  year: string;
  month: number;
  day: number;
  hour: number;
  minute: number;
}

export function datePartsInZone(at: number, timeZone: string): ZonedDateParts {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(at);
  const values = Object.fromEntries(parts.map(({ type, value }) => [type, value]));
  return {
    year: values.year!,
    month: Number(values.month),
    day: Number(values.day),
    hour: Number(values.hour),
    minute: Number(values.minute),
  };
}

export function wallTimeToEpoch(date: string, time: string, timeZone: string): number {
  const [year, month, day] = date.split('-').map(Number);
  const [hour, minute] = time.split(':').map(Number);
  const target = Date.UTC(year!, month! - 1, day!, hour!, minute!);
  let candidate = target;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const parts = datePartsInZone(candidate, timeZone);
    const localAsUtc = Date.UTC(
      Number(parts.year),
      parts.month - 1,
      parts.day,
      parts.hour,
      parts.minute,
    );
    const delta = target - localAsUtc;
    candidate += delta;
    if (delta === 0) return candidate;
  }
  const resolved = datePartsInZone(candidate, timeZone);
  if (
    Number(resolved.year) !== year ||
    resolved.month !== month ||
    resolved.day !== day ||
    resolved.hour !== hour ||
    resolved.minute !== minute
  ) {
    throw new Error('所选时区中的这个本地时间不存在（可能处于夏令时切换时段）');
  }
  return candidate;
}

function fromZonedParts(
  parts: { year: number; month: number; day: number; hour: number; minute: number },
  timezone: string,
): number | null {
  const target = Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute);
  const offsets = new Set<number>();
  for (const delta of [-36, -12, 0, 12, 36]) {
    const sample = target + delta * 60 * MINUTE_MS;
    const local = datePartsInZone(sample, timezone);
    offsets.add(
      Date.UTC(Number(local.year), local.month - 1, local.day, local.hour, local.minute) - sample,
    );
  }
  const candidates = [...offsets]
    .map((offset) => target - offset)
    .filter((epoch) => {
      const check = datePartsInZone(epoch, timezone);
      return (
        Number(check.year) === parts.year &&
        check.month === parts.month &&
        check.day === parts.day &&
        check.hour === parts.hour &&
        check.minute === parts.minute
      );
    })
    .sort((a, b) => a - b);
  return candidates[0] ?? null;
}

function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

/** Client-side mirror of `nextScheduleAt` for live form preview. */
export function computePreviewNextRun(
  rule: RouterScheduleRule,
  timezone: string,
  after = Date.now(),
): number | null {
  try {
    new Intl.DateTimeFormat('en', { timeZone: timezone }).format(0);
  } catch {
    return null;
  }

  if (rule.kind === 'once') {
    return Number.isSafeInteger(rule.at) && rule.at > after ? rule.at : null;
  }
  if (!TIME_PATTERN.test(rule.time)) return null;
  if (rule.kind === 'weekly' && rule.daysOfWeek.length === 0) return null;
  if (
    rule.kind === 'monthly' &&
    (!Number.isInteger(rule.dayOfMonth) || rule.dayOfMonth < 1 || rule.dayOfMonth > 31)
  ) {
    return null;
  }

  const current = datePartsInZone(after, timezone);
  const startDay = Date.UTC(Number(current.year), current.month - 1, current.day);
  const [hour = 0, minute = 0] = rule.time.split(':').map(Number);

  for (let offset = 0; offset <= 400; offset += 1) {
    const date = new Date(startDay + offset * DAY_MS);
    const year = date.getUTCFullYear();
    const month = date.getUTCMonth() + 1;
    const day = date.getUTCDate();
    const weekday = date.getUTCDay() || 7;
    if (rule.kind === 'weekdays' && weekday > 5) continue;
    if (rule.kind === 'weekly' && !rule.daysOfWeek.includes(weekday)) continue;
    if (rule.kind === 'monthly' && day !== Math.min(rule.dayOfMonth, daysInMonth(year, month))) {
      continue;
    }

    const candidate = fromZonedParts({ year, month, day, hour, minute }, timezone);
    if (candidate !== null && candidate > after) return candidate;
  }
  return null;
}

export function defaultOnceDateAndTime(
  timeZone: string,
  nowMs = Date.now(),
): { date: string; time: string } {
  const future = datePartsInZone(nowMs + 60 * MINUTE_MS, timeZone);
  const minute = future.minute >= 30 ? 30 : 0;
  return {
    date: `${future.year}-${String(future.month).padStart(2, '0')}-${String(future.day).padStart(2, '0')}`,
    time: `${String(future.hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`,
  };
}

export function offsetDateInput(
  timeZone: string,
  dayOffset: number,
  nowMs = Date.now(),
): string {
  const today = datePartsInZone(nowMs, timeZone);
  const target = new Date(
    Date.UTC(Number(today.year), today.month - 1, today.day) + dayOffset * DAY_MS,
  );
  const year = target.getUTCFullYear();
  const month = String(target.getUTCMonth() + 1).padStart(2, '0');
  const day = String(target.getUTCDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export function formatRelativeCountdown(
  targetMs: number,
  nowMs: number,
  locale: string,
): string {
  const isZh = locale.startsWith('zh');
  const diff = Math.max(0, targetMs - nowMs);
  if (diff < MINUTE_MS) return isZh ? '即将执行' : 'Due soon';

  const totalMinutes = Math.floor(diff / MINUTE_MS);
  if (totalMinutes < 60) {
    return isZh ? `${totalMinutes} 分钟后` : `in ${totalMinutes}m`;
  }

  const totalHours = Math.floor(totalMinutes / 60);
  const remMinutes = totalMinutes % 60;
  if (totalHours < 24) {
    if (isZh) {
      return remMinutes > 0
        ? `${totalHours} 小时 ${remMinutes} 分钟后`
        : `${totalHours} 小时后`;
    }
    return remMinutes > 0 ? `in ${totalHours}h ${remMinutes}m` : `in ${totalHours}h`;
  }

  const days = Math.floor(totalHours / 24);
  const remHours = totalHours % 24;
  if (isZh) {
    return remHours > 0 ? `${days} 天 ${remHours} 小时后` : `${days} 天后`;
  }
  return remHours > 0 ? `in ${days}d ${remHours}h` : `in ${days}d`;
}

export function formatScheduleDateTime(
  at: number,
  timeZone: string,
  locale: string,
  nowMs = Date.now(),
): string {
  const isZh = locale.startsWith('zh');
  const target = datePartsInZone(at, timeZone);
  const today = datePartsInZone(nowMs, timeZone);
  const todayKey = `${today.year}-${today.month}-${today.day}`;
  const targetKey = `${target.year}-${target.month}-${target.day}`;

  const tomorrowDate = new Date(
    Date.UTC(Number(today.year), today.month - 1, today.day) + DAY_MS,
  );
  const tomorrowKey = `${tomorrowDate.getUTCFullYear()}-${tomorrowDate.getUTCMonth() + 1}-${tomorrowDate.getUTCDate()}`;
  const hhmm = `${String(target.hour).padStart(2, '0')}:${String(target.minute).padStart(2, '0')}`;

  if (targetKey === todayKey) return `${isZh ? '今天' : 'Today'} ${hhmm}`;
  if (targetKey === tomorrowKey) return `${isZh ? '明天' : 'Tomorrow'} ${hhmm}`;

  return new Intl.DateTimeFormat(locale, {
    timeZone,
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).format(at);
}

const WEEKDAY_SHORT_ZH: Record<number, string> = {
  1: '一',
  2: '二',
  3: '三',
  4: '四',
  5: '五',
  6: '六',
  7: '日',
};

const WEEKDAY_SHORT_EN: Record<number, string> = {
  1: 'Mon',
  2: 'Tue',
  3: 'Wed',
  4: 'Thu',
  5: 'Fri',
  6: 'Sat',
  7: 'Sun',
};

function formatEnglishOrdinal(day: number): string {
  const mod100 = day % 100;
  if (mod100 >= 11 && mod100 <= 13) return `${day}th`;
  switch (day % 10) {
    case 1:
      return `${day}st`;
    case 2:
      return `${day}nd`;
    case 3:
      return `${day}rd`;
    default:
      return `${day}th`;
  }
}

export function describeScheduleRule(
  rule: RouterScheduleRule,
  timezone = 'Asia/Shanghai',
  locale = 'zh-CN',
  nowMs = Date.now(),
): string {
  const isZh = locale.startsWith('zh');
  if (!isZh) {
    switch (rule.kind) {
      case 'once':
        return `Once · ${formatScheduleDateTime(rule.at, timezone, locale, nowMs)}`;
      case 'daily':
        return `Daily ${rule.time}`;
      case 'weekdays':
        return `Weekdays ${rule.time}`;
      case 'weekly':
        return `Weekly ${rule.daysOfWeek.map((d) => WEEKDAY_SHORT_EN[d] ?? d).join(', ')} ${rule.time}`;
      case 'monthly':
        return `Monthly ${formatEnglishOrdinal(rule.dayOfMonth)} ${rule.time}`;
    }
  }
  switch (rule.kind) {
    case 'once':
      return `单次 · ${formatScheduleDateTime(rule.at, timezone, locale, nowMs)}`;
    case 'daily':
      return `每天 ${rule.time}`;
    case 'weekdays':
      return `工作日 ${rule.time}`;
    case 'weekly':
      return `每周${rule.daysOfWeek.map((d) => WEEKDAY_SHORT_ZH[d] ?? d).join('、')} ${rule.time}`;
    case 'monthly':
      return `每月 ${rule.dayOfMonth} 日 ${rule.time}`;
  }
}

export type ScheduleFilter = 'all' | 'active' | 'paused' | 'finished';

/** Returns true once a schedule reaches a terminal state (`completed` or `cancelled`). */
export function isFinishedSchedule(schedule: Pick<RouterSchedule, 'status'>): boolean {
  return schedule.status === 'completed' || schedule.status === 'cancelled';
}

export interface VisibleScheduleGroups {
  allMatches: RouterSchedule[];
  live: RouterSchedule[];
  finished: RouterSchedule[];
}

/** Filters schedules by tab/query and splits ongoing items from finished ones. */
export function groupVisibleSchedules(
  schedules: readonly RouterSchedule[],
  filter: ScheduleFilter,
  query: string,
): VisibleScheduleGroups {
  const needle = query.trim().toLocaleLowerCase();
  const allMatches: RouterSchedule[] = [];
  const live: RouterSchedule[] = [];
  const finished: RouterSchedule[] = [];

  for (const schedule of schedules) {
    const isFinished = isFinishedSchedule(schedule);
    const matchesFilter =
      filter === 'all' ||
      (filter === 'active' && schedule.status === 'active') ||
      (filter === 'paused' && schedule.status === 'paused') ||
      (filter === 'finished' && isFinished);
    if (!matchesFilter) continue;

    if (
      needle &&
      !`${schedule.title} ${schedule.instruction} ${schedule.timezone}`
        .toLocaleLowerCase()
        .includes(needle)
    ) {
      continue;
    }

    allMatches.push(schedule);
    if (isFinished) {
      finished.push(schedule);
    } else {
      live.push(schedule);
    }
  }

  return { allMatches, live, finished };
}

export interface CountdownParts {
  days: number;
  hours: number;
  minutes: number;
  seconds: number;
}

/** Splits remaining time before `targetMs` into whole days, hours, minutes, and seconds. */
export function splitCountdownParts(targetMs: number, nowMs: number): CountdownParts {
  const totalSec = Math.max(0, Math.floor((targetMs - nowMs) / 1000));
  return {
    days: Math.floor(totalSec / 86_400),
    hours: Math.floor((totalSec % 86_400) / 3600),
    minutes: Math.floor((totalSec % 3600) / 60),
    seconds: totalSec % 60,
  };
}

export interface SevenDayCalendarDay {
  dayStartMs: number;
  dayNumber: number;
  weekdayShort: string;
  isToday: boolean;
  isNextRunDay: boolean;
  count: number;
}

export interface SevenDayScheduleCalendar {
  days: SevenDayCalendarDay[];
  weekTotal: number;
}

function localStartOfDayMs(epochMs: number): number {
  const d = new Date(epochMs);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

/**
 * Computes real upcoming trigger counts across the next 7 local calendar days
 * using each active schedule's own rule and timezone.
 */
export function buildSevenDayScheduleCalendar(
  schedules: readonly RouterSchedule[],
  nowMs: number,
  nextRunAt: number | null = null,
  locale = 'zh-CN',
): SevenDayScheduleCalendar {
  const isZh = locale.startsWith('zh');
  const todayStart = localStartOfDayMs(nowMs);
  const nextRunDayStart =
    typeof nextRunAt === 'number' && Number.isFinite(nextRunAt) ? localStartOfDayMs(nextRunAt) : -1;

  const dayStarts = Array.from({ length: 7 }, (_, idx) => {
    const d = new Date(todayStart);
    d.setDate(d.getDate() + idx);
    return d.getTime();
  });
  const endBound = (() => {
    const d = new Date(todayStart);
    d.setDate(d.getDate() + 7);
    return d.getTime();
  })();

  const counts = new Array<number>(7).fill(0);
  const activeSchedules = schedules.filter((item) => item.status === 'active');

  for (const schedule of activeSchedules) {
    let cursor = Math.max(nowMs - 1, todayStart - 1);
    let safety = 0;
    while (safety < 64) {
      safety += 1;
      const next = computePreviewNextRun(schedule.rule, schedule.timezone, cursor);
      if (next === null || next >= endBound) break;
      const bucketStart = localStartOfDayMs(next);
      const dayIdx = dayStarts.findIndex((start, i) => {
        const nextBoundary = i + 1 < 7 ? dayStarts[i + 1]! : endBound;
        return bucketStart >= start && bucketStart < nextBoundary;
      });
      if (dayIdx >= 0) {
        counts[dayIdx] = (counts[dayIdx] ?? 0) + 1;
      }
      cursor = next;
    }
  }

  const days: SevenDayCalendarDay[] = dayStarts.map((startMs, idx) => {
    const date = new Date(startMs);
    const weekdayIdx = date.getDay() || 7;
    const weekdayShort =
      idx === 0
        ? isZh
          ? '今'
          : 'Now'
        : isZh
          ? (WEEKDAY_SHORT_ZH[weekdayIdx] ?? '')
          : new Intl.DateTimeFormat(locale, { weekday: 'narrow' }).format(date);
    return {
      dayStartMs: startMs,
      dayNumber: date.getDate(),
      weekdayShort,
      isToday: idx === 0,
      isNextRunDay: startMs === nextRunDayStart,
      count: counts[idx] ?? 0,
    };
  });

  return {
    days,
    weekTotal: counts.reduce((sum, n) => sum + n, 0),
  };
}

export interface ScheduleOverviewMetrics {
  recentCount: number;
  deliveredCount: number;
  droppedCount: number;
  pendingCount: number;
  missedTotal: number;
  deliveryRate: number | null;
  activeCount: number;
  pausedCount: number;
  finishedCount: number;
  future7DayCount: number;
}

/** Computes genuine 7-day execution metrics and upcoming weekly volume from schedule state & occurrences. */
export function summarizeScheduleMetrics(
  schedules: readonly RouterSchedule[],
  occurrencesBySchedule: Readonly<Record<string, readonly RouterScheduleOccurrence[]>>,
  nowMs: number,
): ScheduleOverviewMetrics {
  const cutoff = nowMs - 7 * DAY_MS;
  let recentCount = 0;
  let deliveredCount = 0;
  let droppedCount = 0;
  let pendingCount = 0;
  let missedTotal = 0;

  for (const list of Object.values(occurrencesBySchedule)) {
    for (const occ of list) {
      if (occ.scheduledFor < cutoff) continue;
      recentCount += 1;
      missedTotal += occ.missedCount ?? 0;
      if (occ.triage === 'routed' || occ.triage === 'accepted') deliveredCount += 1;
      else if (occ.triage === 'dropped') droppedCount += 1;
      else pendingCount += 1;
    }
  }

  const activeCount = schedules.filter((s) => s.status === 'active').length;
  const pausedCount = schedules.filter((s) => s.status === 'paused').length;
  const finishedCount = schedules.filter((s) => isFinishedSchedule(s)).length;
  const future7DayCount = buildSevenDayScheduleCalendar(schedules, nowMs).weekTotal;

  return {
    recentCount,
    deliveredCount,
    droppedCount,
    pendingCount,
    missedTotal,
    deliveryRate: recentCount > 0 ? Math.round((deliveredCount / recentCount) * 100) : null,
    activeCount,
    pausedCount,
    finishedCount,
    future7DayCount,
  };
}

/** Sorts live plans by nearest upcoming trigger, and finished plans newest-first. */
export function sortSchedulesForDisplay(
  items: readonly RouterSchedule[],
  kind: 'live' | 'finished',
): RouterSchedule[] {
  const copy = [...items];
  if (kind === 'finished') {
    copy.sort((a, b) => (b.lastRunAt ?? b.updatedAt) - (a.lastRunAt ?? a.updatedAt));
    return copy;
  }
  copy.sort((a, b) => {
    if (a.status !== b.status) return a.status === 'active' ? -1 : 1;
    const na = a.nextRunAt ?? Number.POSITIVE_INFINITY;
    const nb = b.nextRunAt ?? Number.POSITIVE_INFINITY;
    if (na !== nb) return na - nb;
    return b.updatedAt - a.updatedAt;
  });
  return copy;
}

export function formatSyncClock(epochMs: number): string {
  const d = new Date(epochMs);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

export function formatZoneClock(epochMs: number, timeZone: string): string {
  const parts = datePartsInZone(epochMs, timeZone);
  return `${String(parts.hour).padStart(2, '0')}:${String(parts.minute).padStart(2, '0')}`;
}

export function formatZoneMonthDay(epochMs: number, timeZone: string, locale = 'zh-CN'): string {
  const parts = datePartsInZone(epochMs, timeZone);
  if (locale.startsWith('zh')) {
    return `${parts.month}月${parts.day}日`;
  }
  return new Intl.DateTimeFormat(locale, { timeZone, month: 'short', day: 'numeric' }).format(
    epochMs,
  );
}

export function formatZoneWeekday(epochMs: number, timeZone: string, locale = 'zh-CN'): string {
  if (locale.startsWith('zh')) {
    const weekday = new Intl.DateTimeFormat('en-US', {
      timeZone,
      weekday: 'short',
    }).format(epochMs);
    const map: Record<string, string> = {
      Mon: '周一',
      Tue: '周二',
      Wed: '周三',
      Thu: '周四',
      Fri: '周五',
      Sat: '周六',
      Sun: '周日',
    };
    return map[weekday] ?? weekday;
  }
  return new Intl.DateTimeFormat(locale, { timeZone, weekday: 'short' }).format(epochMs);
}

export function occurrenceTriageMeta(
  triage: RouterScheduleOccurrence['triage'],
  locale = 'zh-CN',
): { label: string; tone: 'success' | 'muted' | 'amber' } {
  const isZh = locale.startsWith('zh');
  if (triage === 'routed') {
    return { label: isZh ? '已执行送达' : 'Executed', tone: 'success' };
  }
  if (triage === 'accepted') {
    return { label: isZh ? '已接收处理' : 'Accepted', tone: 'success' };
  }
  if (triage === 'dropped') {
    return { label: isZh ? '已跳过' : 'Skipped', tone: 'muted' };
  }
  return { label: isZh ? '等待处理' : 'Pending', tone: 'amber' };
}

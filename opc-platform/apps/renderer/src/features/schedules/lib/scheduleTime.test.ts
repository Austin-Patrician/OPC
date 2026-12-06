import { describe, expect, it } from 'vitest';
import type { RouterSchedule, RouterScheduleOccurrence } from '@opc/shared/domain';
import {
  buildSevenDayScheduleCalendar,
  buildTimezoneOptions,
  computePreviewNextRun,
  defaultOnceDateAndTime,
  formatRelativeCountdown,
  formatScheduleDateTime,
  occurrenceTriageMeta,
  sortSchedulesForDisplay,
  splitCountdownParts,
  summarizeScheduleMetrics,
  wallTimeToEpoch,
} from './scheduleTime';

describe('scheduleTime helpers', () => {
  it('converts wall clock time cleanly across timezones', () => {
    const epoch = wallTimeToEpoch('2026-12-01', '09:30', 'Asia/Shanghai');
    expect(new Date(epoch).toISOString()).toBe('2026-12-01T01:30:00.000Z');
  });

  it('computes preview next run for once, daily, weekdays, weekly, and monthly clamping', () => {
    // 2026-01-31 10:00 UTC (Saturday)
    const now = Date.UTC(2026, 0, 31, 10, 0);

    expect(computePreviewNextRun({ kind: 'once', at: now - 1000 }, 'UTC', now)).toBeNull();
    expect(computePreviewNextRun({ kind: 'once', at: now + 60_000 }, 'UTC', now)).toBe(
      now + 60_000,
    );

    expect(computePreviewNextRun({ kind: 'daily', time: '09:00' }, 'UTC', now)).toBe(
      Date.UTC(2026, 1, 1, 9, 0),
    );
    expect(computePreviewNextRun({ kind: 'weekdays', time: '09:00' }, 'UTC', now)).toBe(
      Date.UTC(2026, 1, 2, 9, 0),
    );
    expect(
      computePreviewNextRun({ kind: 'weekly', time: '17:00', daysOfWeek: [5] }, 'UTC', now),
    ).toBe(Date.UTC(2026, 1, 6, 17, 0));

    // Feb 2026 has 28 days, so dayOfMonth=31 clamps cleanly to Feb 28.
    expect(
      computePreviewNextRun({ kind: 'monthly', time: '08:00', dayOfMonth: 31 }, 'UTC', now),
    ).toBe(Date.UTC(2026, 1, 28, 8, 0));
  });

  it('formats relative countdowns and today/tomorrow timestamps concisely', () => {
    const base = Date.UTC(2026, 5, 10, 8, 0);
    expect(formatRelativeCountdown(base + 30_000, base, 'zh-CN')).toBe('即将执行');
    expect(formatRelativeCountdown(base + 30_000, base, 'en-US')).toBe('Due soon');
    expect(formatRelativeCountdown(base + 15 * 60_000, base, 'zh-CN')).toBe('15 分钟后');
    expect(formatRelativeCountdown(base + 95 * 60_000, base, 'en-US')).toBe('in 1h 35m');
    expect(formatRelativeCountdown(base + 27 * 3_600_000, base, 'zh-CN')).toBe('1 天 3 小时后');

    expect(formatScheduleDateTime(base + 2 * 3_600_000, 'UTC', 'zh-CN', base)).toBe('今天 10:00');
    expect(formatScheduleDateTime(base + 24 * 3_600_000, 'UTC', 'en-US', base)).toBe(
      'Tomorrow 08:00',
    );
  });

  it('builds deduplicated timezone options including custom zone and yields future default once time', () => {
    const options = buildTimezoneOptions(['Pacific/Auckland', 'Asia/Shanghai', 'invalid-zone']);
    expect(options.some((opt) => opt.value === 'Pacific/Auckland')).toBe(true);
    expect(options.filter((opt) => opt.value === 'Asia/Shanghai')).toHaveLength(1);
    expect(options.some((opt) => opt.value === 'invalid-zone')).toBe(false);

    const now = Date.UTC(2026, 5, 10, 10, 10);
    const once = defaultOnceDateAndTime('UTC', now);
    expect(wallTimeToEpoch(once.date, once.time, 'UTC')).toBeGreaterThan(now);
  });

  it('splits countdown parts and computes 7-day cadence calendar & real metrics accurately', () => {
    expect(splitCountdownParts(100_000, 100_000)).toEqual({
      days: 0,
      hours: 0,
      minutes: 0,
      seconds: 0,
    });
    expect(splitCountdownParts(90_065_000, 0)).toEqual({
      days: 1,
      hours: 1,
      minutes: 1,
      seconds: 5,
    });

    const now = Date.UTC(2026, 5, 10, 8, 0);
    const activeDaily: RouterSchedule = {
      id: 's1',
      title: 'Daily brief',
      instruction: 'Check daily brief',
      rule: { kind: 'daily', time: '09:00' },
      timezone: 'UTC',
      status: 'active',
      nextRunAt: Date.UTC(2026, 5, 10, 9, 0),
      lastRunAt: Date.UTC(2026, 5, 9, 9, 0),
      createdAt: now - 5 * 86_400_000,
      updatedAt: now,
    };
    const pausedSchedule: RouterSchedule = {
      ...activeDaily,
      id: 's2',
      status: 'paused',
      nextRunAt: null,
    };

    const cal = buildSevenDayScheduleCalendar([activeDaily, pausedSchedule], now, activeDaily.nextRunAt);
    expect(cal.days).toHaveLength(7);
    expect(cal.weekTotal).toBe(7);
    expect(cal.days.some((d) => d.isNextRunDay && d.count === 1)).toBe(true);

    const occs: Record<string, RouterScheduleOccurrence[]> = {
      s1: [
        {
          id: 'o1',
          scheduleId: 's1',
          scheduledFor: now - 86_400_000,
          enqueuedAt: now - 86_400_000,
          eventId: 'e1',
          missedCount: 0,
          triage: 'routed',
        },
        {
          id: 'o2',
          scheduleId: 's1',
          scheduledFor: now - 2 * 86_400_000,
          enqueuedAt: now - 2 * 86_400_000,
          eventId: 'e2',
          missedCount: 1,
          triage: 'dropped',
        },
      ],
    };

    const metrics = summarizeScheduleMetrics([activeDaily, pausedSchedule], occs, now);
    expect(metrics.recentCount).toBe(2);
    expect(metrics.deliveredCount).toBe(1);
    expect(metrics.droppedCount).toBe(1);
    expect(metrics.missedTotal).toBe(1);
    expect(metrics.deliveryRate).toBe(50);
    expect(metrics.activeCount).toBe(1);
    expect(metrics.pausedCount).toBe(1);
    expect(metrics.future7DayCount).toBe(7);

    expect(occurrenceTriageMeta('routed', 'zh-CN').tone).toBe('success');
    expect(occurrenceTriageMeta('dropped', 'zh-CN').tone).toBe('muted');
    expect(sortSchedulesForDisplay([pausedSchedule, activeDaily], 'live').map((s) => s.id)).toEqual([
      's1',
      's2',
    ]);
  });
});

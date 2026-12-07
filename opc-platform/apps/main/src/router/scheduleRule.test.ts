import { describe, expect, it } from 'vitest';
import { latestMissedScheduleAt, nextScheduleAt } from './scheduleRule';

describe('Router schedule calendar rules', () => {
  it('calculates the next weekday in the selected timezone', () => {
    const after = Date.parse('2026-11-06T08:00:00Z'); // Friday, 16:00 in Shanghai
    expect(nextScheduleAt({ kind: 'weekdays', time: '09:30' }, after, 'Asia/Shanghai'))
      .toBe(Date.parse('2026-11-09T01:30:00Z'));
  });

  it('clamps a monthly day to the last day of shorter months', () => {
    const after = Date.parse('2026-02-01T00:00:00Z');
    expect(nextScheduleAt({ kind: 'monthly', dayOfMonth: 31, time: '12:00' }, after, 'UTC'))
      .toBe(Date.parse('2026-02-28T12:00:00Z'));
  });

  it('coalesces long-offline recurring schedules to the latest due occurrence', () => {
    const first = Date.parse('2026-01-01T09:00:00Z');
    const now = Date.parse('2026-01-05T15:00:00Z');
    expect(latestMissedScheduleAt({ kind: 'daily', time: '09:00' }, first, now, 'UTC'))
      .toBe(Date.parse('2026-01-05T09:00:00Z'));
  });

  it('skips a nonexistent spring-forward wall time', () => {
    const after = Date.parse('2026-03-07T12:00:00Z');
    expect(nextScheduleAt({ kind: 'daily', time: '02:30' }, after, 'America/New_York'))
      .toBe(Date.parse('2026-03-09T06:30:00Z'));
  });

  it('coalesces monthly schedules even after being offline for more than 40 days', () => {
    const first = Date.parse('2026-01-31T09:00:00Z');
    const now = Date.parse('2026-04-15T10:00:00Z'); // 74 days offline; latest due is Mar 31
    expect(latestMissedScheduleAt({ kind: 'monthly', dayOfMonth: 31, time: '09:00' }, first, now, 'UTC'))
      .toBe(Date.parse('2026-03-31T09:00:00Z'));
  });

  it('returns consistent results across different timezones when formatter cache is active', () => {
    const after = Date.parse('2026-06-10T00:00:00Z');
    const shanghai = nextScheduleAt({ kind: 'daily', time: '09:00' }, after, 'Asia/Shanghai');
    const tokyo = nextScheduleAt({ kind: 'daily', time: '09:00' }, after, 'Asia/Tokyo');
    const utc = nextScheduleAt({ kind: 'daily', time: '09:00' }, after, 'UTC');
    expect(shanghai).toBe(Date.parse('2026-06-10T01:00:00Z'));
    expect(tokyo).toBe(Date.parse('2026-06-10T00:00:00Z') + 24 * 60 * 60_000);
    expect(utc).toBe(Date.parse('2026-06-10T09:00:00Z'));
  });
});

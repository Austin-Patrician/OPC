import { describe, expect, it } from 'vitest';
import type { RouterSchedule } from '@opc/shared/domain';
import {
  getScheduleHistoryPopoverPosition,
  groupVisibleSchedules,
  isFinishedSchedule,
} from './scheduleList';

function makeSchedule(
  id: string,
  status: RouterSchedule['status'],
  overrides: Partial<RouterSchedule> = {},
): RouterSchedule {
  return {
    id,
    title: `Schedule ${id}`,
    instruction: `Instruction for ${id}`,
    rule: { kind: 'daily', time: '09:00' },
    timezone: 'Asia/Shanghai',
    status,
    nextRunAt: status === 'active' ? 1_800_000_000_000 : null,
    lastRunAt: status === 'completed' ? 1_790_000_000_000 : null,
    createdAt: 1_780_000_000_000,
    updatedAt: 1_780_000_000_000,
    ...overrides,
  };
}

describe('scheduleList helpers', () => {
  const sample = [
    makeSchedule('a1', 'active', { title: 'Morning briefing' }),
    makeSchedule('c1', 'completed', { title: 'One-time reminder' }),
    makeSchedule('p1', 'paused', { title: 'Paused check-in', timezone: 'UTC' }),
    makeSchedule('x1', 'cancelled', { title: 'Cancelled report' }),
  ];

  it('identifies completed and cancelled schedules as finished', () => {
    expect(isFinishedSchedule({ status: 'active' })).toBe(false);
    expect(isFinishedSchedule({ status: 'paused' })).toBe(false);
    expect(isFinishedSchedule({ status: 'completed' })).toBe(true);
    expect(isFinishedSchedule({ status: 'cancelled' })).toBe(true);
  });

  it('splits live and finished schedules in all tab while preserving order', () => {
    const grouped = groupVisibleSchedules(sample, 'all', '');
    expect(grouped.allMatches.map((s) => s.id)).toEqual(['a1', 'c1', 'p1', 'x1']);
    expect(grouped.live.map((s) => s.id)).toEqual(['a1', 'p1']);
    expect(grouped.finished.map((s) => s.id)).toEqual(['c1', 'x1']);
  });

  it('filters by status tab and search query across title, instruction, and timezone', () => {
    expect(groupVisibleSchedules(sample, 'active', '').allMatches.map((s) => s.id)).toEqual(['a1']);
    expect(groupVisibleSchedules(sample, 'paused', '').allMatches.map((s) => s.id)).toEqual(['p1']);
    expect(groupVisibleSchedules(sample, 'finished', '').allMatches.map((s) => s.id)).toEqual([
      'c1',
      'x1',
    ]);

    const searched = groupVisibleSchedules(sample, 'all', 'reminder');
    expect(searched.live).toHaveLength(0);
    expect(searched.finished.map((s) => s.id)).toEqual(['c1']);

    const byTimezone = groupVisibleSchedules(sample, 'all', 'utc');
    expect(byTimezone.live.map((s) => s.id)).toEqual(['p1']);
    expect(byTimezone.finished).toHaveLength(0);
  });

  it('positions history popover below when space allows, flips above near bottom, and clamps horizontally', () => {
    const below = getScheduleHistoryPopoverPosition(
      { left: 120, top: 200, bottom: 224 },
      1280,
      800,
    );
    expect(below).toEqual({
      left: 120,
      width: 300,
      placement: 'bottom',
      top: 230,
      maxHeight: 312,
    });

    const flipped = getScheduleHistoryPopoverPosition(
      { left: 1120, top: 680, bottom: 704 },
      1280,
      800,
    );
    expect(flipped).toEqual({
      left: 972,
      width: 300,
      placement: 'top',
      bottom: 126,
      maxHeight: 312,
    });
  });
});

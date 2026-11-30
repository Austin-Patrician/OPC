import { describe, expect, it } from 'vitest';
import {
  addCalendarMonths,
  applyDateRangePick,
  buildCalendarCells,
  formatDateLabel,
  getDatePopoverPosition,
  parseIsoDate,
  shiftIsoDays,
} from './dateRange';

describe('dateRange helpers', () => {
  it('parses valid ISO dates and rejects invalid calendar dates', () => {
    expect(parseIsoDate('2026-11-30')).toEqual({ year: 2026, month: 11, day: 30 });
    expect(parseIsoDate('2026-02-31')).toBeNull();
    expect(parseIsoDate('not-a-date')).toBeNull();
  });

  it('builds 42-day Monday-first calendar grid and navigates months cleanly', () => {
    const cells = buildCalendarCells(2026, 11);
    expect(cells).toHaveLength(42);
    // 2026-11-01 is a Sunday -> Monday-first grid leads with Oct 26..31 (6 days)
    expect(cells[0]).toMatchObject({ iso: '2026-10-26', inCurrentMonth: false });
    expect(cells[6]).toMatchObject({ iso: '2026-11-01', inCurrentMonth: true });
    expect(addCalendarMonths(2026, 12, 1)).toEqual({ year: 2027, month: 1 });
    expect(addCalendarMonths(2026, 1, -1)).toEqual({ year: 2025, month: 12 });
    expect(shiftIsoDays('2026-11-30', -6)).toBe('2026-11-24');
  });

  it('normalizes date range picking across from and to fields', () => {
    const pickFrom = applyDateRangePick({
      from: '',
      to: '',
      picked: '2026-11-10',
      activeField: 'from',
    });
    expect(pickFrom).toEqual({
      from: '2026-11-10',
      to: '',
      nextActiveField: 'to',
      shouldClose: false,
    });

    // Picking an end date earlier than `from` swaps cleanly rather than creating an inverted range.
    const swapped = applyDateRangePick({
      from: '2026-11-10',
      to: '',
      picked: '2026-11-03',
      activeField: 'to',
    });
    expect(swapped).toEqual({
      from: '2026-11-03',
      to: '2026-11-10',
      nextActiveField: 'to',
      shouldClose: true,
    });

    // Moving `from` past existing `to` clears stale `to`.
    const movedStart = applyDateRangePick({
      from: '2026-11-03',
      to: '2026-11-10',
      picked: '2026-11-20',
      activeField: 'from',
    });
    expect(movedStart).toEqual({
      from: '2026-11-20',
      to: '',
      nextActiveField: 'to',
      shouldClose: false,
    });
  });

  it('formats readable localized labels and clamps popover viewport coordinates', () => {
    expect(formatDateLabel('2026-11-30', 'en-US')).toContain('2026');
    expect(formatDateLabel('', 'zh-CN')).toBe('');

    const bottomFlipped = getDatePopoverPosition({ left: 900, top: 620, bottom: 656 }, 1000, 700);
    expect(bottomFlipped.bottom).toBe(86);
    expect(bottomFlipped.left).toBeLessThanOrEqual(1000 - 276 - 8);

    const belowAnchor = getDatePopoverPosition({ left: 24, top: 100, bottom: 132 }, 1000, 700);
    expect(belowAnchor).toEqual({ left: 24, top: 138 });
  });
});

export interface IsoDateParts {
  year: number;
  month: number; // 1-12
  day: number; // 1-31
}

export interface CalendarCell {
  iso: string;
  year: number;
  month: number;
  day: number;
  inCurrentMonth: boolean;
}

export interface DateRangePickResult {
  from: string;
  to: string;
  nextActiveField: 'from' | 'to';
  shouldClose: boolean;
}

export function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

export function formatIsoDate(year: number, month: number, day: number): string {
  return `${String(year).padStart(4, '0')}-${pad2(month)}-${pad2(day)}`;
}

/** Parses strict `YYYY-MM-DD` strings and rejects impossible calendar dates like Feb 31. */
export function parseIsoDate(iso: string): IsoDateParts | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso.trim());
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  const check = new Date(year, month - 1, day);
  if (
    check.getFullYear() !== year ||
    check.getMonth() !== month - 1 ||
    check.getDate() !== day
  ) {
    return null;
  }
  return { year, month, day };
}

export function todayIso(now = new Date()): string {
  return formatIsoDate(now.getFullYear(), now.getMonth() + 1, now.getDate());
}

export function shiftIsoDays(iso: string, deltaDays: number): string {
  const parts = parseIsoDate(iso);
  if (!parts) return iso;
  const date = new Date(parts.year, parts.month - 1, parts.day + deltaDays);
  return formatIsoDate(date.getFullYear(), date.getMonth() + 1, date.getDate());
}

export function addCalendarMonths(
  year: number,
  month: number,
  deltaMonths: number,
): { year: number; month: number } {
  const date = new Date(year, month - 1 + deltaMonths, 1);
  return { year: date.getFullYear(), month: date.getMonth() + 1 };
}

/** Builds a Monday-first 6x7 calendar grid covering the given `(year, month)`. */
export function buildCalendarCells(year: number, month: number): CalendarCell[] {
  const firstOfMonth = new Date(year, month - 1, 1);
  // Monday = 0 ... Sunday = 6
  const leadDays = (firstOfMonth.getDay() + 6) % 7;
  const startDate = new Date(year, month - 1, 1 - leadDays);
  const cells: CalendarCell[] = [];

  for (let index = 0; index < 42; index += 1) {
    const cellDate = new Date(
      startDate.getFullYear(),
      startDate.getMonth(),
      startDate.getDate() + index,
    );
    const cellYear = cellDate.getFullYear();
    const cellMonth = cellDate.getMonth() + 1;
    const cellDay = cellDate.getDate();
    cells.push({
      iso: formatIsoDate(cellYear, cellMonth, cellDay),
      year: cellYear,
      month: cellMonth,
      day: cellDay,
      inCurrentMonth: cellYear === year && cellMonth === month,
    });
  }
  return cells;
}

export function weekdayLabels(locale: string): string[] {
  // 2024-01-01 is a known Monday.
  const fmt = new Intl.DateTimeFormat(locale, { weekday: 'narrow' });
  return Array.from({ length: 7 }, (_, i) => fmt.format(new Date(2024, 0, 1 + i)));
}

export function formatMonthTitle(year: number, month: number, locale: string): string {
  return new Intl.DateTimeFormat(locale, { year: 'numeric', month: 'long' }).format(
    new Date(year, month - 1, 1),
  );
}

export function formatDateLabel(iso: string, locale: string): string {
  const parts = parseIsoDate(iso);
  if (!parts) return '';
  return new Intl.DateTimeFormat(locale, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  }).format(new Date(parts.year, parts.month - 1, parts.day));
}

/** Updates a `[from, to]` date range cleanly while normalizing inverted selections. */
export function applyDateRangePick(input: {
  from: string;
  to: string;
  picked: string;
  activeField: 'from' | 'to';
}): DateRangePickResult {
  const { from, to, picked, activeField } = input;
  if (activeField === 'from') {
    const nextTo = to && picked > to ? '' : to;
    return {
      from: picked,
      to: nextTo,
      nextActiveField: 'to',
      shouldClose: false,
    };
  }
  if (from && picked < from) {
    return {
      from: picked,
      to: from,
      nextActiveField: 'to',
      shouldClose: true,
    };
  }
  return {
    from,
    to: picked,
    nextActiveField: 'to',
    shouldClose: true,
  };
}

export interface PopoverPosition {
  left: number;
  top?: number;
  bottom?: number;
}

const POPOVER_WIDTH = 276;
const POPOVER_HEIGHT_ESTIMATE = 330;
const VIEWPORT_MARGIN = 8;
const TRIGGER_GAP = 6;

export function getDatePopoverPosition(
  rect: Pick<DOMRect, 'left' | 'top' | 'bottom'>,
  viewportWidth: number,
  viewportHeight: number,
): PopoverPosition {
  const left = Math.min(
    Math.max(VIEWPORT_MARGIN, rect.left),
    Math.max(VIEWPORT_MARGIN, viewportWidth - POPOVER_WIDTH - VIEWPORT_MARGIN),
  );
  const spaceBelow = viewportHeight - rect.bottom - VIEWPORT_MARGIN - TRIGGER_GAP;
  const spaceAbove = rect.top - VIEWPORT_MARGIN - TRIGGER_GAP;
  const placeAbove = spaceBelow < POPOVER_HEIGHT_ESTIMATE && spaceAbove > spaceBelow;
  return {
    left,
    ...(placeAbove
      ? { bottom: viewportHeight - rect.top + TRIGGER_GAP }
      : { top: rect.bottom + TRIGGER_GAP }),
  };
}

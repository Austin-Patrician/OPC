import type { RouterSchedule } from '@opc/shared/domain';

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

export interface HistoryPopoverPosition {
  left: number;
  width: number;
  top?: number;
  bottom?: number;
  maxHeight: number;
  placement: 'bottom' | 'top';
}

const POPOVER_GUTTER = 8;
const POPOVER_GAP = 6;
const POPOVER_DEFAULT_WIDTH = 300;
const POPOVER_MAX_HEIGHT = 312;
const POPOVER_FLIP_THRESHOLD = 200;

/** Computes viewport-clamped popover coordinates anchored to the history trigger, flipping above near bottom edges. */
export function getScheduleHistoryPopoverPosition(
  triggerRect: Pick<DOMRect, 'left' | 'top' | 'bottom'>,
  viewportWidth: number,
  viewportHeight: number,
): HistoryPopoverPosition {
  const width = Math.min(POPOVER_DEFAULT_WIDTH, Math.max(0, viewportWidth - POPOVER_GUTTER * 2));
  const left = Math.min(
    Math.max(POPOVER_GUTTER, triggerRect.left),
    Math.max(POPOVER_GUTTER, viewportWidth - width - POPOVER_GUTTER),
  );
  const spaceBelow = Math.max(0, viewportHeight - triggerRect.bottom - POPOVER_GUTTER - POPOVER_GAP);
  const spaceAbove = Math.max(0, triggerRect.top - POPOVER_GUTTER - POPOVER_GAP);
  const placeAbove = spaceBelow < POPOVER_FLIP_THRESHOLD && spaceAbove > spaceBelow;

  return {
    left,
    width,
    placement: placeAbove ? 'top' : 'bottom',
    maxHeight: Math.min(POPOVER_MAX_HEIGHT, placeAbove ? spaceAbove : spaceBelow),
    ...(placeAbove
      ? { bottom: viewportHeight - triggerRect.top + POPOVER_GAP }
      : { top: triggerRect.bottom + POPOVER_GAP }),
  };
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

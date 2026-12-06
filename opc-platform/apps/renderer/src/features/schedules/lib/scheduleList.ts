export {
  groupVisibleSchedules,
  isFinishedSchedule,
  type ScheduleFilter,
  type VisibleScheduleGroups,
} from '@opc/shared/schedules';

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

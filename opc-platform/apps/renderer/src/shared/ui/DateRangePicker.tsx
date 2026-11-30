import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { CalendarDays, ChevronLeft, ChevronRight, X } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { cn } from '@/shared/lib/cn';
import {
  addCalendarMonths,
  applyDateRangePick,
  buildCalendarCells,
  formatDateLabel,
  formatMonthTitle,
  getDatePopoverPosition,
  parseIsoDate,
  shiftIsoDays,
  todayIso,
  weekdayLabels,
  type PopoverPosition,
} from './dateRange';

export interface DateRangePickerProps {
  from: string;
  to: string;
  onChange: (next: { from: string; to: string }) => void;
  fromPlaceholder: string;
  toPlaceholder: string;
  fromAriaLabel: string;
  toAriaLabel: string;
  onOpenChange?: (open: boolean) => void;
}

/**
 * Global-themed custom date range picker avoiding browser-native `type="date"`
 * `"年/月/日"` chrome, matching Buddy's surface/accent/radius design tokens across all themes.
 */
export function DateRangePicker({
  from,
  to,
  onChange,
  fromPlaceholder,
  toPlaceholder,
  fromAriaLabel,
  toAriaLabel,
  onOpenChange,
}: DateRangePickerProps) {
  const { t, i18n } = useTranslation();
  const containerRef = useRef<HTMLDivElement>(null);
  const fromBtnRef = useRef<HTMLButtonElement>(null);
  const toBtnRef = useRef<HTMLButtonElement>(null);
  const popoverRef = useRef<HTMLDivElement>(null);

  const [open, setOpen] = useState(false);
  const [activeField, setActiveField] = useState<'from' | 'to'>('from');
  const [position, setPosition] = useState<PopoverPosition | null>(null);

  const initialAnchor = useMemo(() => {
    const picked = parseIsoDate(from) ?? parseIsoDate(to);
    if (picked) return { year: picked.year, month: picked.month };
    const now = new Date();
    return { year: now.getFullYear(), month: now.getMonth() + 1 };
  }, [from, to]);

  const [viewMonth, setViewMonth] = useState(initialAnchor);

  const setOpenState = (next: boolean) => {
    setOpen(next);
    onOpenChange?.(next);
  };

  const openFor = (field: 'from' | 'to') => {
    const anchorParts =
      (field === 'from' ? parseIsoDate(from) : parseIsoDate(to)) ??
      parseIsoDate(from) ??
      parseIsoDate(to);
    if (anchorParts) {
      setViewMonth({ year: anchorParts.year, month: anchorParts.month });
    } else {
      const now = new Date();
      setViewMonth({ year: now.getFullYear(), month: now.getMonth() + 1 });
    }
    const anchorEl = (field === 'from' ? fromBtnRef.current : toBtnRef.current) ?? containerRef.current;
    if (anchorEl) {
      setPosition(
        getDatePopoverPosition(
          anchorEl.getBoundingClientRect(),
          document.documentElement.clientWidth,
          window.innerHeight,
        ),
      );
    }
    setActiveField(field);
    setOpenState(true);
  };

  useEffect(() => {
    if (!open) return undefined;
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Node;
      if (containerRef.current?.contains(target) || popoverRef.current?.contains(target)) {
        return;
      }
      setOpenState(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.stopPropagation();
        setOpenState(false);
      }
    };
    const onViewportChange = () => {
      const anchorEl =
        (activeField === 'from' ? fromBtnRef.current : toBtnRef.current) ?? containerRef.current;
      if (!anchorEl) return;
      setPosition(
        getDatePopoverPosition(
          anchorEl.getBoundingClientRect(),
          document.documentElement.clientWidth,
          window.innerHeight,
        ),
      );
    };
    window.addEventListener('pointerdown', onPointerDown, true);
    window.addEventListener('keydown', onKeyDown, true);
    window.addEventListener('resize', onViewportChange);
    return () => {
      window.removeEventListener('pointerdown', onPointerDown, true);
      window.removeEventListener('keydown', onKeyDown, true);
      window.removeEventListener('resize', onViewportChange);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, activeField]);

  const today = todayIso();
  const cells = useMemo(
    () => buildCalendarCells(viewMonth.year, viewMonth.month),
    [viewMonth.year, viewMonth.month],
  );
  const weekdays = useMemo(() => weekdayLabels(i18n.language), [i18n.language]);
  const monthLabel = useMemo(
    () => formatMonthTitle(viewMonth.year, viewMonth.month, i18n.language),
    [viewMonth.year, viewMonth.month, i18n.language],
  );

  const fromDisplay = formatDateLabel(from, i18n.language);
  const toDisplay = formatDateLabel(to, i18n.language);

  const handleDayPick = (picked: string) => {
    const result = applyDateRangePick({ from, to, picked, activeField });
    onChange({ from: result.from, to: result.to });
    setActiveField(result.nextActiveField);
    if (result.shouldClose) {
      setOpenState(false);
    }
  };

  const renderFieldTrigger = (
    field: 'from' | 'to',
    ref: React.RefObject<HTMLButtonElement | null>,
    display: string,
    placeholder: string,
    ariaLabel: string,
    hasValue: boolean,
    onClear: () => void,
  ) => (
    <div
      className={cn(
        'inline-flex h-8 min-w-[8.25rem] items-center rounded-lg border bg-surface px-2 text-xs transition-colors',
        open && activeField === field
          ? 'border-accent ring-2 ring-accent/15'
          : 'border-line hover:border-line-strong',
      )}
    >
      <button
        ref={ref}
        type="button"
        aria-label={ariaLabel}
        aria-expanded={open && activeField === field}
        onClick={() => (open && activeField === field ? setOpenState(false) : openFor(field))}
        className="flex min-w-0 flex-1 items-center gap-1.5 py-1 text-left outline-none"
      >
        <CalendarDays className="size-3.5 shrink-0 text-ink-tertiary" />
        <span
          className={cn(
            'truncate',
            hasValue ? 'font-medium tabular-nums text-ink' : 'text-ink-tertiary',
          )}
        >
          {hasValue ? display : placeholder}
        </span>
      </button>
      {hasValue ? (
        <button
          type="button"
          aria-label={t('chat.search.clearDates')}
          onClick={(event) => {
            event.stopPropagation();
            onClear();
          }}
          className="ml-1 flex size-4 shrink-0 items-center justify-center rounded text-ink-quaternary transition-colors hover:bg-surface-hover hover:text-ink"
        >
          <X className="size-3" />
        </button>
      ) : null}
    </div>
  );

  const popover =
    open && position && typeof document !== 'undefined'
      ? createPortal(
          <div
            ref={popoverRef}
            role="dialog"
            aria-label={t('chat.search.dateRange')}
            style={{
              position: 'fixed',
              left: position.left,
              width: 276,
              ...(position.top !== undefined ? { top: position.top } : { bottom: position.bottom }),
            }}
            className="z-[120] overflow-hidden rounded-xl border border-line bg-surface p-3 text-ink shadow-popover"
          >
            {/* Active range pills indicator */}
            <div className="mb-2.5 flex items-center justify-between gap-1.5 rounded-lg bg-surface-muted/70 p-1 text-2xs">
              <button
                type="button"
                onClick={() => setActiveField('from')}
                className={cn(
                  'min-w-0 flex-1 truncate rounded-md px-2 py-1 text-center transition-colors',
                  activeField === 'from'
                    ? 'bg-surface font-semibold text-accent-ink shadow-card'
                    : 'text-ink-tertiary hover:text-ink',
                )}
              >
                {fromDisplay || fromPlaceholder}
              </button>
              <span className="text-ink-quaternary">–</span>
              <button
                type="button"
                onClick={() => setActiveField('to')}
                className={cn(
                  'min-w-0 flex-1 truncate rounded-md px-2 py-1 text-center transition-colors',
                  activeField === 'to'
                    ? 'bg-surface font-semibold text-accent-ink shadow-card'
                    : 'text-ink-tertiary hover:text-ink',
                )}
              >
                {toDisplay || toPlaceholder}
              </button>
            </div>

            {/* Month switcher */}
            <div className="mb-2 flex items-center justify-between px-0.5">
              <button
                type="button"
                aria-label={t('chat.search.prevMonth')}
                onClick={() =>
                  setViewMonth((cur) => addCalendarMonths(cur.year, cur.month, -1))
                }
                className="flex size-7 items-center justify-center rounded-md text-ink-secondary transition-colors hover:bg-surface-hover hover:text-ink"
              >
                <ChevronLeft className="size-4" />
              </button>
              <span className="text-xs font-semibold text-ink">{monthLabel}</span>
              <button
                type="button"
                aria-label={t('chat.search.nextMonth')}
                onClick={() =>
                  setViewMonth((cur) => addCalendarMonths(cur.year, cur.month, 1))
                }
                className="flex size-7 items-center justify-center rounded-md text-ink-secondary transition-colors hover:bg-surface-hover hover:text-ink"
              >
                <ChevronRight className="size-4" />
              </button>
            </div>

            {/* Weekday header */}
            <div className="mb-1 grid grid-cols-7 text-center text-[11px] font-medium text-ink-quaternary">
              {weekdays.map((day, idx) => (
                <span key={idx} className="py-1">
                  {day}
                </span>
              ))}
            </div>

            {/* Days grid */}
            <div className="grid grid-cols-7 gap-y-0.5 text-center text-xs">
              {cells.map((cell) => {
                const isStart = Boolean(from && cell.iso === from);
                const isEnd = Boolean(to && cell.iso === to);
                const isEndpoint = isStart || isEnd;
                const inRange = Boolean(from && to && cell.iso > from && cell.iso < to);
                const isToday = cell.iso === today;

                return (
                  <button
                    key={cell.iso}
                    type="button"
                    onClick={() => handleDayPick(cell.iso)}
                    className={cn(
                      'relative mx-auto flex h-7 w-full items-center justify-center tabular-nums transition-colors',
                      isEndpoint
                        ? 'rounded-md bg-accent font-semibold text-white'
                        : inRange
                          ? 'bg-accent/12 text-ink'
                          : 'rounded-md hover:bg-surface-hover',
                      !isEndpoint && !cell.inCurrentMonth && 'text-ink-quaternary',
                      !isEndpoint && cell.inCurrentMonth && !inRange && 'text-ink-secondary',
                      isToday && !isEndpoint && 'font-semibold text-accent-ink ring-1 ring-inset ring-accent/45',
                    )}
                  >
                    {cell.day}
                  </button>
                );
              })}
            </div>

            {/* Quick actions */}
            <div className="mt-2.5 flex items-center justify-between border-t border-line/70 pt-2 text-2xs">
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => {
                    onChange({ from: today, to: today });
                    setOpenState(false);
                  }}
                  className="rounded-md bg-surface-muted px-2 py-1 font-medium text-ink-secondary transition-colors hover:bg-surface-hover hover:text-ink"
                >
                  {t('chat.search.today')}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    onChange({ from: shiftIsoDays(today, -6), to: today });
                    setOpenState(false);
                  }}
                  className="rounded-md bg-surface-muted px-2 py-1 font-medium text-ink-secondary transition-colors hover:bg-surface-hover hover:text-ink"
                >
                  {t('chat.search.last7Days')}
                </button>
              </div>
              <button
                type="button"
                onClick={() => {
                  onChange({ from: '', to: '' });
                  setOpenState(false);
                }}
                className="rounded-md px-2 py-1 font-medium text-ink-tertiary transition-colors hover:bg-surface-hover hover:text-ink"
              >
                {t('chat.search.clearDates')}
              </button>
            </div>
          </div>,
          document.body,
        )
      : null;

  return (
    <div ref={containerRef} className="flex flex-wrap items-center gap-1.5">
      {renderFieldTrigger(
        'from',
        fromBtnRef,
        fromDisplay,
        fromPlaceholder,
        fromAriaLabel,
        Boolean(from),
        () => onChange({ from: '', to }),
      )}
      <span className="text-xs text-ink-quaternary">–</span>
      {renderFieldTrigger(
        'to',
        toBtnRef,
        toDisplay,
        toPlaceholder,
        toAriaLabel,
        Boolean(to),
        () => onChange({ from, to: '' }),
      )}
      {popover}
    </div>
  );
}

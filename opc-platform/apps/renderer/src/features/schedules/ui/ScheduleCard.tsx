import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  ChevronDown,
  Clock,
  Copy,
  Pause,
  Pencil,
  Play,
  Repeat,
  Trash2,
  X,
} from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type {
  RouterSchedule,
  RouterScheduleOccurrence,
  RouterScheduleRule,
} from '@opc/shared/domain';
import { cn } from '@/shared/lib/cn';
import {
  getScheduleHistoryPopoverPosition,
  type HistoryPopoverPosition,
} from '../lib/scheduleList';
import { formatRelativeCountdown, formatScheduleDateTime } from '../lib/scheduleTime';

function triageDotTone(triage: RouterScheduleOccurrence['triage']): string {
  if (triage === 'routed' || triage === 'accepted') return 'bg-success';
  if (triage === 'dropped') return 'bg-ink-quaternary';
  return 'bg-accent';
}

function triageBadgeTone(triage: RouterScheduleOccurrence['triage']): string {
  if (triage === 'routed' || triage === 'accepted') return 'bg-success/10 text-success';
  if (triage === 'dropped') return 'bg-surface-muted text-ink-quaternary';
  return 'bg-accent-soft text-accent-ink';
}

interface ScheduleCardProps {
  schedule: RouterSchedule;
  occurrences: readonly RouterScheduleOccurrence[];
  nowMs: number;
  locale: string;
  onEdit: () => void;
  onDuplicate: () => void;
  onToggle: () => void;
  onCancel: () => void;
}

export function ScheduleCard({
  schedule,
  occurrences,
  nowMs,
  locale,
  onEdit,
  onDuplicate,
  onToggle,
  onCancel,
}: ScheduleCardProps) {
  const { t } = useTranslation();
  const popoverId = `schedule-history-${useId()}`;
  const historyTriggerRef = useRef<HTMLButtonElement>(null);
  const historyPopoverRef = useRef<HTMLDivElement>(null);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [popoverPos, setPopoverPos] = useState<HistoryPopoverPosition | null>(null);
  const [confirmCancel, setConfirmCancel] = useState(false);
  const supportsNativePopover =
    typeof HTMLElement !== 'undefined' && Object.hasOwn(HTMLElement.prototype, 'popover');

  const updatePopoverPosition = useCallback((): boolean => {
    const trigger = historyTriggerRef.current;
    if (!trigger) return false;
    const rect = trigger.getBoundingClientRect();
    if (rect.bottom < 0 || rect.top > window.innerHeight) {
      return false;
    }
    const nextPos = getScheduleHistoryPopoverPosition(
      rect,
      document.documentElement.clientWidth,
      window.innerHeight,
    );
    const node = historyPopoverRef.current;
    if (node) {
      node.style.position = 'fixed';
      node.style.left = `${nextPos.left}px`;
      node.style.width = `${nextPos.width}px`;
      node.style.maxHeight = `${nextPos.maxHeight}px`;
      node.style.transformOrigin = nextPos.placement === 'top' ? 'bottom left' : 'top left';
      if (nextPos.top !== undefined) {
        node.style.top = `${nextPos.top}px`;
        node.style.bottom = '';
      } else {
        node.style.top = '';
        node.style.bottom = `${nextPos.bottom}px`;
      }
    }
    setPopoverPos(nextPos);
    return true;
  }, []);

  const closeHistory = useCallback(
    (restoreFocus = false) => {
      if (supportsNativePopover) {
        const node = historyPopoverRef.current as (HTMLDivElement & { hidePopover?: () => void }) | null;
        if (node?.matches?.(':popover-open')) {
          node.hidePopover?.();
        }
      } else {
        setHistoryOpen(false);
      }
      if (restoreFocus) {
        requestAnimationFrame(() => historyTriggerRef.current?.focus());
      }
    },
    [supportsNativePopover],
  );

  useEffect(() => {
    if (!confirmCancel) return undefined;
    const timer = window.setTimeout(() => setConfirmCancel(false), 4000);
    return () => window.clearTimeout(timer);
  }, [confirmCancel]);

  useEffect(() => {
    if (occurrences.length === 0 && historyOpen) {
      closeHistory(false);
    }
  }, [closeHistory, historyOpen, occurrences.length]);

  useEffect(() => {
    if (!historyOpen) return undefined;
    updatePopoverPosition();

    const onViewportResize = () => {
      if (!updatePopoverPosition()) {
        closeHistory(false);
      }
    };
    const onViewportScroll = (event: Event) => {
      if (historyPopoverRef.current?.contains(event.target as Node)) return;
      if (!updatePopoverPosition()) {
        closeHistory(false);
      }
    };
    window.addEventListener('resize', onViewportResize);
    window.addEventListener('scroll', onViewportScroll, true);

    if (!supportsNativePopover) {
      const onPointerDown = (event: PointerEvent) => {
        const target = event.target as Node;
        if (
          !historyTriggerRef.current?.contains(target) &&
          !historyPopoverRef.current?.contains(target)
        ) {
          closeHistory(false);
        }
      };
      const onKeyDown = (event: KeyboardEvent) => {
        if (event.key === 'Escape') {
          event.preventDefault();
          closeHistory(true);
        }
      };
      document.addEventListener('pointerdown', onPointerDown, true);
      window.addEventListener('keydown', onKeyDown);
      return () => {
        window.removeEventListener('resize', onViewportResize);
        window.removeEventListener('scroll', onViewportScroll, true);
        document.removeEventListener('pointerdown', onPointerDown, true);
        window.removeEventListener('keydown', onKeyDown);
      };
    }

    return () => {
      window.removeEventListener('resize', onViewportResize);
      window.removeEventListener('scroll', onViewportScroll, true);
    };
  }, [closeHistory, historyOpen, supportsNativePopover, updatePopoverPosition]);

  const isLive = schedule.status === 'active' || schedule.status === 'paused';
  const isRecurring = schedule.rule.kind !== 'once';

  const statusTone =
    schedule.status === 'active'
      ? {
          bar: 'bg-success',
          badge: 'border-success/25 bg-success/10 text-success',
          dot: 'bg-success',
        }
      : schedule.status === 'paused'
        ? {
            bar: 'bg-warning',
            badge: 'border-warning/25 bg-warning/10 text-warning',
            dot: 'bg-warning',
          }
        : {
            bar: 'bg-ink-quaternary/35',
            badge: 'border-line bg-surface-muted text-ink-tertiary',
            dot: 'bg-ink-quaternary',
          };

  const ruleText = (() => {
    const rule: RouterScheduleRule = schedule.rule;
    if (rule.kind === 'once') {
      return t('schedules.ruleSummary.once', {
        time: formatScheduleDateTime(rule.at, schedule.timezone, locale, nowMs),
      });
    }
    if (rule.kind === 'weekly') {
      const days = rule.daysOfWeek
        .map((day) => t(`schedules.weekdaysShort.${day}`))
        .join(locale.startsWith('zh') ? '、' : ', ');
      return t('schedules.ruleSummary.weekly', { days, time: rule.time });
    }
    if (rule.kind === 'monthly') {
      return t('schedules.ruleSummary.monthly', { day: rule.dayOfMonth, time: rule.time });
    }
    if (rule.kind === 'weekdays') {
      return t('schedules.ruleSummary.weekdays', { time: rule.time });
    }
    return t('schedules.ruleSummary.daily', { time: rule.time });
  })();

  return (
    <article className="group relative overflow-hidden rounded-xl border border-line bg-surface transition-colors hover:border-line-strong">
      <span
        aria-hidden
        className={cn('absolute inset-y-0 left-0 w-[3px]', statusTone.bar)}
      />

      <div className="p-4 pl-5">
        {/* Header Row */}
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              {isLive ? (
                <button
                  type="button"
                  onClick={onEdit}
                  className="truncate text-left text-base font-semibold text-ink transition-colors hover:text-accent-ink"
                >
                  {schedule.title}
                </button>
              ) : (
                <h3 className="truncate text-base font-semibold text-ink">{schedule.title}</h3>
              )}

              <span
                className={cn(
                  'inline-flex shrink-0 items-center gap-1.5 rounded-full border px-2 py-0.5 text-3xs font-medium',
                  statusTone.badge,
                )}
              >
                <span className={cn('size-1.5 rounded-full', statusTone.dot)} />
                {t(`schedules.status.${schedule.status}`)}
              </span>

              <span className="inline-flex shrink-0 items-center gap-1 rounded-md border border-line bg-surface-muted/60 px-1.5 py-0.5 text-3xs text-ink-secondary">
                {isRecurring ? <Repeat size={11} /> : <Clock size={11} />}
                {ruleText}
              </span>
            </div>

            <p className="mt-1.5 line-clamp-2 text-xs-plus leading-relaxed text-ink-secondary">
              {schedule.instruction}
            </p>
          </div>

          {/* Right Countdown / Next Trigger */}
          <div className="shrink-0 text-right">
            {schedule.status === 'active' && schedule.nextRunAt ? (
              <>
                <div className="text-sm font-semibold text-accent-ink tabular-nums">
                  {formatRelativeCountdown(schedule.nextRunAt, nowMs, locale)}
                </div>
                <div className="mt-0.5 font-mono text-2xs text-ink-tertiary tabular-nums">
                  {formatScheduleDateTime(schedule.nextRunAt, schedule.timezone, locale, nowMs)}
                </div>
              </>
            ) : schedule.status === 'paused' ? (
              <span className="text-xs text-warning">{t('schedules.status.paused')}</span>
            ) : schedule.lastRunAt ? (
              <div className="font-mono text-2xs text-ink-quaternary tabular-nums">
                {t('schedules.lastRunAt', {
                  time: formatScheduleDateTime(schedule.lastRunAt, schedule.timezone, locale, nowMs),
                })}
              </div>
            ) : null}
          </div>
        </div>

        {/* Footer Metadata + Quick Actions */}
        <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-line/70 pt-2.5">
          <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-2xs text-ink-quaternary">
            <span className="font-mono">{schedule.timezone}</span>
            {schedule.lastRunAt && schedule.status === 'active' ? (
              <>
                <span aria-hidden>·</span>
                <span>
                  {t('schedules.lastRunAt', {
                    time: formatScheduleDateTime(schedule.lastRunAt, schedule.timezone, locale, nowMs),
                  })}
                </span>
              </>
            ) : null}
            {occurrences.length > 0 ? (
              <>
                <span aria-hidden>·</span>
                <button
                  ref={historyTriggerRef}
                  type="button"
                  aria-expanded={historyOpen}
                  aria-controls={popoverId}
                  {...(supportsNativePopover
                    ? { popoverTarget: popoverId }
                    : {
                        onClick: () => {
                          if (!historyOpen) updatePopoverPosition();
                          setHistoryOpen((prev) => !prev);
                        },
                      })}
                  className={cn(
                    'inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-2xs font-medium transition hover:bg-surface-muted hover:text-ink',
                    historyOpen ? 'bg-surface-muted text-ink' : 'text-ink-secondary',
                  )}
                >
                  <span>{t('schedules.historyToggle', { count: occurrences.length })}</span>
                  <ChevronDown
                    size={12}
                    className={cn('transition-transform duration-150', historyOpen && 'rotate-180')}
                  />
                </button>
              </>
            ) : null}
          </div>

          <div className="flex items-center gap-1">
            {isLive ? (
              <>
                <button
                  type="button"
                  title={t('schedules.actions.edit')}
                  aria-label={t('schedules.actions.edit')}
                  onClick={onEdit}
                  className="grid size-7 place-items-center rounded-md text-ink-tertiary transition hover:bg-surface-muted hover:text-ink"
                >
                  <Pencil size={14} />
                </button>
                <button
                  type="button"
                  title={t(
                    schedule.status === 'active'
                      ? 'schedules.actions.pause'
                      : 'schedules.actions.resume',
                  )}
                  aria-label={t(
                    schedule.status === 'active'
                      ? 'schedules.actions.pause'
                      : 'schedules.actions.resume',
                  )}
                  onClick={onToggle}
                  className="grid size-7 place-items-center rounded-md text-ink-tertiary transition hover:bg-surface-muted hover:text-ink"
                >
                  {schedule.status === 'active' ? <Pause size={14} /> : <Play size={14} />}
                </button>
                <button
                  type="button"
                  title={t('schedules.actions.duplicate')}
                  aria-label={t('schedules.actions.duplicate')}
                  onClick={onDuplicate}
                  className="grid size-7 place-items-center rounded-md text-ink-tertiary transition hover:bg-surface-muted hover:text-ink"
                >
                  <Copy size={14} />
                </button>
                {confirmCancel ? (
                  <button
                    type="button"
                    onClick={() => {
                      setConfirmCancel(false);
                      onCancel();
                    }}
                    className="h-7 rounded-md border border-danger/35 bg-danger/10 px-2 text-2xs font-medium text-danger transition hover:bg-danger/15"
                  >
                    {t('schedules.actions.confirmCancel')}
                  </button>
                ) : (
                  <button
                    type="button"
                    title={t('schedules.actions.cancel')}
                    aria-label={t('schedules.actions.cancel')}
                    onClick={() => setConfirmCancel(true)}
                    className="grid size-7 place-items-center rounded-md text-ink-quaternary transition hover:bg-danger/10 hover:text-danger"
                  >
                    <Trash2 size={14} />
                  </button>
                )}
              </>
            ) : (
              <button
                type="button"
                onClick={onDuplicate}
                className="inline-flex h-7 items-center gap-1 rounded-md border border-line bg-surface-muted/50 px-2 text-2xs font-medium text-ink-secondary transition hover:border-line-strong hover:text-ink"
              >
                <Copy size={12} />
                {t('schedules.actions.reuse')}
              </button>
            )}
          </div>
        </div>

        {/* Lightweight Execution History Popover */}
        {occurrences.length > 0
          ? (() => {
              const popoverStyle = popoverPos
                ? {
                    position: 'fixed' as const,
                    left: popoverPos.left,
                    width: popoverPos.width,
                    maxHeight: popoverPos.maxHeight,
                    transformOrigin: popoverPos.placement === 'top' ? 'bottom left' : 'top left',
                    ...(popoverPos.top !== undefined
                      ? { top: popoverPos.top }
                      : { bottom: popoverPos.bottom }),
                  }
                : undefined;

              const popoverContent = (
                <>
                  <div className="flex shrink-0 items-center justify-between gap-2 border-b border-line/80 px-3 py-2">
                    <div className="flex items-center gap-1.5">
                      <span className="text-xs font-semibold text-ink">
                        {t('schedules.historyPopoverTitle')}
                      </span>
                      <span className="rounded-full bg-surface-muted px-1.5 py-0.5 font-mono text-[10px] font-medium text-ink-tertiary tabular-nums">
                        {occurrences.length}
                      </span>
                    </div>
                    <button
                      type="button"
                      aria-label={t('common.close')}
                      {...(supportsNativePopover
                        ? {
                            popoverTarget: popoverId,
                            popoverTargetAction: 'hide' as const,
                            onClick: () =>
                              requestAnimationFrame(() => historyTriggerRef.current?.focus()),
                          }
                        : { onClick: () => closeHistory(true) })}
                      className="grid size-5 place-items-center rounded text-ink-quaternary transition hover:bg-surface-muted hover:text-ink"
                    >
                      <X size={12} />
                    </button>
                  </div>

                  <ul className="min-h-0 flex-1 divide-y divide-line/60 overflow-y-auto overscroll-contain py-1">
                    {occurrences.map((item) => (
                      <li
                        key={item.id}
                        className="flex items-center justify-between gap-2 px-3 py-1.5 text-2xs transition-colors hover:bg-surface-muted/45"
                      >
                        <div className="flex min-w-0 items-center gap-2 tabular-nums">
                          <span
                            aria-hidden
                            className={cn(
                              'size-1.5 shrink-0 rounded-full',
                              triageDotTone(item.triage),
                            )}
                          />
                          <span className="truncate font-mono text-ink-secondary">
                            {formatScheduleDateTime(
                              item.scheduledFor,
                              schedule.timezone,
                              locale,
                              nowMs,
                            )}
                          </span>
                          {item.missedCount > 0 ? (
                            <span
                              title={t('schedules.missedMerged', { count: item.missedCount })}
                              className="shrink-0 rounded bg-warning/10 px-1.5 py-0.5 text-3xs font-medium text-warning"
                            >
                              {t('schedules.missedShort', { count: item.missedCount })}
                            </span>
                          ) : null}
                        </div>
                        <span
                          className={cn(
                            'shrink-0 rounded-full px-2 py-0.5 text-3xs font-medium',
                            triageBadgeTone(item.triage),
                          )}
                        >
                          {t(`schedules.triage.${item.triage}`)}
                        </span>
                      </li>
                    ))}
                  </ul>
                </>
              );

              if (supportsNativePopover) {
                return (
                  <div
                    ref={historyPopoverRef}
                    id={popoverId}
                    popover="auto"
                    role="region"
                    aria-label={t('schedules.historyPopoverTitle')}
                    style={popoverStyle}
                    onBeforeToggle={(event) => {
                      if (event.newState === 'open') {
                        updatePopoverPosition();
                      }
                    }}
                    onToggle={(event) => {
                      setHistoryOpen(event.newState === 'open');
                    }}
                    className="opc-history-popover rounded-xl border border-line bg-surface text-ink shadow-popover"
                  >
                    {popoverContent}
                  </div>
                );
              }

              return historyOpen && popoverPos && typeof document !== 'undefined'
                ? createPortal(
                    <div
                      ref={historyPopoverRef}
                      id={popoverId}
                      role="region"
                      aria-label={t('schedules.historyPopoverTitle')}
                      data-popover-open="true"
                      style={popoverStyle}
                      className="opc-history-popover z-[60] rounded-xl border border-line bg-surface text-ink shadow-popover"
                    >
                      {popoverContent}
                    </div>,
                    document.body,
                  )
                : null;
            })()
          : null}
      </div>
    </article>
  );
}

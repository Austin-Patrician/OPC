import { useEffect, useRef, useState } from 'react';
import { Copy, Globe, Pause, PenLine, Play, RotateCcw, Trash2, X } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type { RouterSchedule, RouterScheduleOccurrence } from '@opc/shared/domain';
import { cn } from '@/shared/lib/cn';
import {
  formatRelativeCountdown,
  formatScheduleDateTime,
  formatZoneClock,
  formatZoneMonthDay,
  formatZoneWeekday,
  occurrenceTriageMeta,
} from '../lib/scheduleTime';
import { isFinishedSchedule } from '../lib/scheduleList';
import {
  DesktopRuleIcon,
  DesktopScheduleRunStrip,
  DesktopStatusBadge,
  formatDesktopRuleLabel,
} from './DesktopScheduleAtoms';

interface ScheduleDetailDrawerProps {
  schedule: RouterSchedule | null;
  occurrences: readonly RouterScheduleOccurrence[];
  nowMs: number;
  locale: string;
  onClose: () => void;
  onEdit: (schedule: RouterSchedule) => void;
  onTogglePause: (schedule: RouterSchedule) => void;
  onDuplicate: (schedule: RouterSchedule) => void;
  onCancelSchedule: (schedule: RouterSchedule) => void;
}

const INITIAL_RECORDS = 8;

/** Desktop native slide-over detail drawer aligned with Buddy tokens.css light/dark themes. */
export function ScheduleDetailDrawer({
  schedule,
  occurrences,
  nowMs,
  locale,
  onClose,
  onEdit,
  onTogglePause,
  onDuplicate,
  onCancelSchedule,
}: ScheduleDetailDrawerProps) {
  const { t } = useTranslation();
  const isZh = locale.startsWith('zh');
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const [promptOpen, setPromptOpen] = useState(false);
  const [showAll, setShowAll] = useState(false);
  const [confirmCancel, setConfirmCancel] = useState(false);

  useEffect(() => {
    setPromptOpen(false);
    setShowAll(false);
    setConfirmCancel(false);
  }, [schedule?.id]);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (schedule) {
      if (!dialog.open) dialog.showModal();
    } else if (dialog.open) {
      dialog.close();
    }
  }, [schedule]);

  // Fallback light-dismiss for engines without closedby="any" support.
  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog || 'closedBy' in HTMLDialogElement.prototype) return;
    const onPointerClick = (event: MouseEvent) => {
      if (event.target === dialog) {
        onClose();
      }
    };
    dialog.addEventListener('click', onPointerClick);
    return () => dialog.removeEventListener('click', onPointerClick);
  }, [onClose]);

  useEffect(() => {
    if (!confirmCancel) return undefined;
    const timer = window.setTimeout(() => setConfirmCancel(false), 3500);
    return () => window.clearTimeout(timer);
  }, [confirmCancel]);

  if (!schedule) {
    return (
      <dialog
        ref={dialogRef}
        {...({ closedby: 'any' } as Record<string, string>)}
        onCancel={onClose}
        className="sched-drawer-dialog"
      />
    );
  }

  const finished = isFinishedSchedule(schedule);
  const deliveredCount = occurrences.filter(
    (occ) => occ.triage === 'routed' || occ.triage === 'accepted',
  ).length;
  const skippedCount = occurrences.filter((occ) => occ.triage === 'dropped').length;
  const pendingCount = occurrences.filter((occ) => occ.triage === 'pending').length;
  const deliveryRate = occurrences.length
    ? Math.round((deliveredCount / occurrences.length) * 100)
    : 0;
  const visibleRecords = showAll ? occurrences : occurrences.slice(0, INITIAL_RECORDS);

  const firstFact = finished
    ? {
        label: schedule.status === 'completed' ? (isZh ? '完成于' : 'Completed') : isZh ? '取消于' : 'Cancelled',
        value: formatZoneMonthDay(schedule.lastRunAt ?? schedule.updatedAt, schedule.timezone, locale),
        note: formatZoneClock(schedule.lastRunAt ?? schedule.updatedAt, schedule.timezone),
      }
    : {
        label: schedule.status === 'paused' ? (isZh ? '上次执行' : 'Last run') : isZh ? '下次运行' : 'Next run',
        value:
          schedule.status === 'paused'
            ? schedule.lastRunAt
              ? formatScheduleDateTime(schedule.lastRunAt, schedule.timezone, locale, nowMs)
              : isZh
                ? '暂未运行'
                : 'Not yet'
            : schedule.nextRunAt
              ? formatScheduleDateTime(schedule.nextRunAt, schedule.timezone, locale, nowMs)
              : '—',
        note:
          schedule.status === 'paused'
            ? t('schedules.status.paused')
            : schedule.nextRunAt
              ? formatRelativeCountdown(schedule.nextRunAt, nowMs, locale)
              : '',
      };

  const facts = [
    firstFact,
    {
      label: isZh ? '触发记录' : 'Recorded runs',
      value: isZh ? `${occurrences.length} 条` : `${occurrences.length}`,
      note: isZh
        ? `创建于 ${formatZoneMonthDay(schedule.createdAt, schedule.timezone, locale)}`
        : `Created ${formatZoneMonthDay(schedule.createdAt, schedule.timezone, locale)}`,
    },
    {
      label: isZh ? '送达率' : 'Delivery rate',
      value: occurrences.length > 0 ? `${deliveryRate}%` : '—',
      note: occurrences.length > 0 ? (isZh ? `近 ${occurrences.length} 次` : `Last ${occurrences.length}`) : isZh ? '暂无记录' : 'No runs',
    },
  ];

  return (
    <dialog
      ref={dialogRef}
      aria-label={schedule.title}
      {...({ closedby: 'any' } as Record<string, string>)}
      onClose={onClose}
      className="sched-drawer-dialog"
    >
      <div className="flex h-full w-full justify-end sm:p-3">
        <div
          onClick={(e) => e.stopPropagation()}
          className="sched-drawer-panel flex h-full w-full max-w-[460px] flex-col overflow-hidden border border-line bg-panel text-ink shadow-popover sm:rounded-2xl"
        >
          <div className="min-h-0 flex-1 overflow-y-auto px-5 pt-5 pb-6">
            {/* Top Status + Rule + Close */}
            <div className="flex items-center justify-between gap-3">
              <div className="flex min-w-0 items-center gap-2">
                <DesktopStatusBadge status={schedule.status} />
                <span className="inline-flex min-w-0 items-center gap-1 rounded-md border border-line bg-surface-muted/65 px-2 py-0.5 text-2xs text-ink-secondary">
                  <DesktopRuleIcon kind={schedule.rule.kind} size={11} />
                  <span className="truncate tabular-nums">
                    {formatDesktopRuleLabel(schedule.rule, schedule.timezone, locale, nowMs, t)}
                  </span>
                </span>
              </div>
              <button
                type="button"
                aria-label={t('common.close', { defaultValue: 'Close' })}
                onClick={onClose}
                className="grid size-8 shrink-0 place-items-center rounded-lg border border-line bg-surface text-ink-tertiary transition hover:border-line-strong hover:text-ink"
              >
                <X size={15} strokeWidth={1.75} />
              </button>
            </div>

            <h2 className="mt-3.5 text-lg leading-snug font-bold tracking-tight text-ink">
              {schedule.title}
            </h2>
            <div className="mt-1.5 inline-flex items-center gap-1.5 font-mono text-2xs text-ink-tertiary">
              <Globe size={12} strokeWidth={1.75} aria-hidden="true" />
              {schedule.timezone}
            </div>

            {/* 3 Key Facts */}
            <div className="mt-4 grid grid-cols-3 rounded-xl border border-line bg-surface shadow-card">
              {facts.map((fact, idx) => (
                <div
                  key={fact.label}
                  className={cn('min-w-0 px-3 py-3', idx > 0 && 'border-l border-line')}
                >
                  <div className="text-3xs text-ink-quaternary">{fact.label}</div>
                  <div className="mt-1 truncate text-sm font-semibold tabular-nums text-ink">
                    {fact.value}
                  </div>
                  <div
                    className={cn(
                      'mt-0.5 truncate text-3xs',
                      idx === 0 && schedule.status === 'active'
                        ? 'font-medium text-accent-ink'
                        : 'text-ink-tertiary',
                    )}
                  >
                    {fact.note}
                  </div>
                </div>
              ))}
            </div>

            {/* Instruction */}
            <section className="mt-5">
              <h3 className="text-xs font-medium text-ink-secondary">
                {t('schedules.dialog.instruction')}
              </h3>
              <div className="relative mt-2 rounded-xl border border-line bg-surface p-3.5">
                <span className="absolute top-3.5 bottom-3.5 left-0 w-[2px] rounded-full bg-accent/55" />
                <p
                  className={cn(
                    'text-xs-plus leading-relaxed whitespace-pre-wrap text-ink-secondary',
                    !promptOpen && 'line-clamp-5',
                  )}
                >
                  {schedule.instruction}
                </p>
                {schedule.instruction.length > 100 ? (
                  <button
                    type="button"
                    onClick={() => setPromptOpen((v) => !v)}
                    className="mt-2 text-xs font-medium text-accent-ink hover:underline"
                  >
                    {promptOpen ? (isZh ? '收起' : 'Collapse') : isZh ? '展开全部' : 'Expand'}
                  </button>
                ) : null}
              </div>
            </section>

            {/* Execution History */}
            <section className="mt-5">
              <div className="flex items-baseline justify-between">
                <h3 className="text-xs font-medium text-ink-secondary">
                  {t('schedules.historyPopoverTitle')}
                </h3>
                {occurrences.length > 0 ? (
                  <span className="font-mono text-2xs tabular-nums text-ink-quaternary">
                    {isZh ? `近 ${occurrences.length} 次` : `Last ${occurrences.length}`}
                  </span>
                ) : null}
              </div>

              {occurrences.length === 0 ? (
                <div className="mt-2.5 rounded-xl border border-dashed border-line-strong px-4 py-6 text-center">
                  <p className="text-xs font-medium text-ink-secondary">
                    {isZh ? '还没有执行记录' : 'No run records yet'}
                  </p>
                  <p className="mt-1 text-2xs text-ink-quaternary">
                    {isZh ? '到达约定时间后，每次触发结果将显示在这里' : 'Trigger records will appear here once due.'}
                  </p>
                </div>
              ) : (
                <>
                  <div className="mt-2.5 rounded-xl border border-line bg-surface p-3.5">
                    <DesktopScheduleRunStrip
                      occurrences={occurrences}
                      timezone={schedule.timezone}
                      locale={locale}
                      nowMs={nowMs}
                      count={20}
                      fluid
                      muted={finished}
                    />
                    <div className="mt-2.5 flex items-center justify-between text-3xs text-ink-quaternary">
                      <span>{isZh ? '较早' : 'Earlier'}</span>
                      <span className="flex items-center gap-3 tabular-nums">
                        <span className="inline-flex items-center gap-1">
                          <span className="size-1.5 rounded-full bg-success" />
                          {isZh ? `送达 ${deliveredCount}` : `Delivered ${deliveredCount}`}
                        </span>
                        <span className="inline-flex items-center gap-1">
                          <span className="size-1.5 rounded-full bg-warning" />
                          {isZh ? `待处理 ${pendingCount}` : `Pending ${pendingCount}`}
                        </span>
                        <span className="inline-flex items-center gap-1">
                          <span className="size-1.5 rounded-full bg-ink-quaternary/45" />
                          {isZh ? `跳过 ${skippedCount}` : `Skipped ${skippedCount}`}
                        </span>
                      </span>
                      <span>{isZh ? '最近' : 'Latest'}</span>
                    </div>
                  </div>

                  <ol className="mt-4">
                    {visibleRecords.map((occ, idx) => {
                      const meta = occurrenceTriageMeta(occ.triage, locale);
                      const dotCls =
                        meta.tone === 'success'
                          ? 'bg-success'
                          : meta.tone === 'amber'
                            ? 'bg-warning'
                            : 'bg-panel ring-[1.5px] ring-inset ring-ink-quaternary';
                      const textToneCls =
                        meta.tone === 'success'
                          ? 'text-success'
                          : meta.tone === 'amber'
                            ? 'text-warning'
                            : 'text-ink-quaternary';

                      return (
                        <li key={occ.id} className="relative grid grid-cols-[18px_1fr] gap-x-2.5">
                          {idx < visibleRecords.length - 1 ? (
                            <span className="absolute top-[18px] bottom-0 left-[8.5px] w-px bg-line" />
                          ) : null}
                          <span
                            className={cn(
                              'relative mt-[6px] size-[9px] justify-self-center rounded-full',
                              dotCls,
                            )}
                          />
                          <div className="min-w-0 pb-3.5">
                            <div className="flex items-baseline justify-between gap-2">
                              <span className="flex min-w-0 items-baseline gap-1.5 text-xs font-medium tabular-nums text-ink">
                                {formatZoneMonthDay(occ.scheduledFor, schedule.timezone, locale)}
                                <span className="font-normal text-ink-tertiary">
                                  {formatZoneWeekday(occ.scheduledFor, schedule.timezone, locale)} ·{' '}
                                  {formatZoneClock(occ.scheduledFor, schedule.timezone)}
                                </span>
                                {idx === 0 ? (
                                  <span className="rounded bg-surface-muted px-1.5 py-px text-3xs font-normal text-ink-secondary">
                                    {isZh ? '最新' : 'Latest'}
                                  </span>
                                ) : null}
                              </span>
                              <span className={cn('shrink-0 text-2xs tabular-nums', textToneCls)}>
                                {meta.label}
                              </span>
                            </div>
                            {occ.missedCount > 0 ? (
                              <p className="mt-0.5 text-2xs text-warning">
                                {t('schedules.missedMerged', { count: occ.missedCount })}
                              </p>
                            ) : null}
                          </div>
                        </li>
                      );
                    })}
                  </ol>

                  {occurrences.length > INITIAL_RECORDS ? (
                    <button
                      type="button"
                      onClick={() => setShowAll((v) => !v)}
                      className="h-8 w-full rounded-lg border border-line bg-surface text-xs font-medium text-ink-secondary transition hover:border-line-strong hover:text-ink"
                    >
                      {showAll
                        ? isZh
                          ? '收起记录'
                          : 'Collapse'
                        : isZh
                          ? `查看全部 ${occurrences.length} 条记录`
                          : `View all ${occurrences.length} runs`}
                    </button>
                  ) : null}
                </>
              )}
            </section>
          </div>

          {/* Sticky Bottom Actions */}
          <div className="border-t border-line bg-surface/90 px-5 py-3.5 backdrop-blur-md">
            <div className="flex items-center gap-2">
              {!confirmCancel && !finished ? (
                <button
                  type="button"
                  onClick={() => onEdit(schedule)}
                  className="inline-flex h-9 flex-1 items-center justify-center gap-1.5 rounded-lg bg-accent px-3.5 text-xs-plus font-medium text-white shadow-xs transition hover:bg-accent-hover"
                >
                  <PenLine size={14} strokeWidth={1.85} />
                  {t('schedules.actions.edit')}
                </button>
              ) : null}

              {!confirmCancel ? (
                finished ? (
                  <button
                    type="button"
                    onClick={() => onDuplicate(schedule)}
                    className="inline-flex h-9 flex-1 items-center justify-center gap-1.5 rounded-lg bg-accent px-3.5 text-xs-plus font-medium text-white shadow-xs transition hover:bg-accent-hover"
                  >
                    <RotateCcw size={14} strokeWidth={1.85} />
                    {t('schedules.actions.reuse')}
                  </button>
                ) : (
                  <>
                    <button
                      type="button"
                      onClick={() => onTogglePause(schedule)}
                      className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-line bg-surface px-3 text-xs font-medium text-ink transition hover:border-line-strong hover:bg-surface-muted"
                    >
                      {schedule.status === 'active' ? (
                        <Pause size={13} strokeWidth={1.85} />
                      ) : (
                        <Play size={13} strokeWidth={1.85} />
                      )}
                      {schedule.status === 'active'
                        ? t('schedules.actions.pause')
                        : t('schedules.actions.resume')}
                    </button>
                    <button
                      type="button"
                      aria-label={t('schedules.actions.duplicate')}
                      title={t('schedules.actions.duplicate')}
                      onClick={() => onDuplicate(schedule)}
                      className="grid size-9 shrink-0 place-items-center rounded-lg border border-line bg-surface text-ink-secondary transition hover:border-line-strong hover:text-ink"
                    >
                      <Copy size={14} strokeWidth={1.85} />
                    </button>
                  </>
                )
              ) : null}

              {!finished ? (
                confirmCancel ? (
                  <>
                    <button
                      type="button"
                      onClick={() => setConfirmCancel(false)}
                      className="h-9 flex-1 rounded-lg border border-line bg-surface text-xs font-medium text-ink hover:border-line-strong"
                    >
                      {isZh ? '保留计划' : 'Keep'}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setConfirmCancel(false);
                        onCancelSchedule(schedule);
                      }}
                      className="inline-flex h-9 flex-1 items-center justify-center gap-1.5 rounded-lg bg-danger text-xs font-medium text-white transition hover:opacity-90"
                    >
                      <Trash2 size={14} strokeWidth={1.85} />
                      {t('schedules.actions.confirmCancel')}
                    </button>
                  </>
                ) : (
                  <button
                    type="button"
                    aria-label={t('schedules.actions.cancel')}
                    title={t('schedules.actions.cancel')}
                    onClick={() => setConfirmCancel(true)}
                    className="grid size-9 shrink-0 place-items-center rounded-lg border border-danger/30 bg-surface text-danger transition hover:bg-danger/10"
                  >
                    <Trash2 size={14} strokeWidth={1.85} />
                  </button>
                )
              ) : null}
            </div>
          </div>
        </div>
      </div>
    </dialog>
  );
}

import { useEffect, useRef, useState } from 'react';
import { Copy, Globe, Pause, PenLine, Play, RotateCcw, Trash2, X } from 'lucide-react';
import type { RouterSchedule, RouterScheduleOccurrence } from '@opc/shared/domain';
import {
  describeScheduleRule,
  formatRelativeCountdown,
  formatScheduleDateTime,
  formatZoneClock,
  formatZoneMonthDay,
  formatZoneWeekday,
  isFinishedSchedule,
  occurrenceTriageMeta,
} from '@opc/shared/schedules';
import { hapticTap } from '../native/androidBridge';
import { useMobileI18n } from '../shared/mobileI18n';
import {
  ScheduleRuleIcon,
  ScheduleRunStrip,
  ScheduleStatusBadge,
} from './MobileScheduleControls';

interface MobileScheduleDetailSheetProps {
  schedule: RouterSchedule | null;
  occurrences: readonly RouterScheduleOccurrence[];
  nowMs: number;
  onClose: () => void;
  onEdit: (schedule: RouterSchedule) => void;
  onTogglePause: (schedule: RouterSchedule) => void;
  onDuplicate: (schedule: RouterSchedule) => void;
  onCancelSchedule: (schedule: RouterSchedule) => void;
}

const INITIAL_RECORDS = 6;

export function MobileScheduleDetailSheet({
  schedule,
  occurrences,
  nowMs,
  onClose,
  onEdit,
  onTogglePause,
  onDuplicate,
  onCancelSchedule,
}: MobileScheduleDetailSheetProps) {
  const { lang, t } = useMobileI18n();
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const [promptOpen, setPromptOpen] = useState(false);
  const [showAll, setShowAll] = useState(false);
  const [confirmCancel, setConfirmCancel] = useState(false);

  // Reset transient expansion state whenever inspecting another schedule.
  useEffect(() => {
    setPromptOpen(false);
    setShowAll(false);
    setConfirmCancel(false);
  }, [schedule?.id]);

  // Sync declarative open state with native top-layer showModal().
  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (schedule) {
      if (!dialog.open) dialog.showModal();
    } else if (dialog.open) {
      dialog.close();
    }
  }, [schedule]);

  // Fallback light-dismiss for WebViews without native <dialog closedby="any"> support.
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
    if (!confirmCancel) return;
    const timer = window.setTimeout(() => setConfirmCancel(false), 3000);
    return () => window.clearTimeout(timer);
  }, [confirmCancel]);

  if (!schedule) {
    return (
      <dialog
        ref={dialogRef}
        {...({ closedby: 'any' } as Record<string, string>)}
        onCancel={onClose}
        className="m-sched-sheet-dialog"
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
        label: schedule.status === 'completed' ? t('完成于', 'Completed') : t('取消于', 'Cancelled'),
        value: formatZoneMonthDay(schedule.lastRunAt ?? schedule.updatedAt, schedule.timezone, lang),
        note: formatZoneClock(schedule.lastRunAt ?? schedule.updatedAt, schedule.timezone),
      }
    : {
        label: schedule.status === 'paused' ? t('上次执行', 'Last Run') : t('下次运行', 'Next Run'),
        value:
          schedule.status === 'paused'
            ? schedule.lastRunAt
              ? formatScheduleDateTime(schedule.lastRunAt, schedule.timezone, lang, nowMs)
              : t('暂未运行', 'Not run yet')
            : schedule.nextRunAt
              ? formatScheduleDateTime(schedule.nextRunAt, schedule.timezone, lang, nowMs)
              : t('暂无排程', 'Not scheduled'),
        note:
          schedule.status === 'paused'
            ? t('当前已暂停', 'Paused')
            : schedule.nextRunAt
              ? formatRelativeCountdown(schedule.nextRunAt, nowMs, lang)
              : '',
      };

  const facts = [
    firstFact,
    {
      label: t('触发记录', 'Runs'),
      value: t(`${occurrences.length} 条`, `${occurrences.length}`),
      note: t(
        `创建于 ${formatZoneMonthDay(schedule.createdAt, schedule.timezone, lang)}`,
        `Created ${formatZoneMonthDay(schedule.createdAt, schedule.timezone, lang)}`,
      ),
    },
    {
      label: t('送达率', 'Delivery'),
      value: occurrences.length > 0 ? `${deliveryRate}%` : '—',
      note:
        occurrences.length > 0
          ? t(`近 ${occurrences.length} 次`, `Last ${occurrences.length}`)
          : t('暂无记录', 'No runs'),
    },
  ];

  return (
    <dialog
      ref={dialogRef}
      aria-label={schedule.title}
      {...({ closedby: 'any' } as Record<string, string>)}
      onClose={onClose}
      className="m-sched-sheet-dialog"
    >
      <div className="flex h-full w-full items-end justify-center">
        <div
          onClick={(e) => e.stopPropagation()}
          className="m-sched-sheet-panel flex max-h-[92dvh] w-full max-w-[480px] flex-col overflow-hidden rounded-t-[30px] bg-[var(--m-sched-paper)] shadow-[0_-24px_60px_-24px_rgb(0_0_0/0.4)]"
        >
          <div className="flex justify-center pt-2.5 pb-1">
            <span className="h-1 w-10 rounded-full bg-[var(--m-sched-ink)]/15" />
          </div>

          <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 pb-6">
            {/* Header */}
            <div className="flex items-center justify-between gap-3 pt-2">
              <div className="flex min-w-0 items-center gap-2.5">
                <ScheduleStatusBadge status={schedule.status} />
                <span className="h-3 w-px bg-[var(--m-sched-ink)]/10" aria-hidden="true" />
                <span className="inline-flex min-w-0 items-center gap-1 text-[12px] text-[var(--m-sched-ink-2)]">
                  <ScheduleRuleIcon kind={schedule.rule.kind} />
                  <span className="truncate tabular-nums">
                    {describeScheduleRule(schedule.rule, schedule.timezone, lang, nowMs)}
                  </span>
                </span>
              </div>
              <button
                type="button"
                aria-label={t('关闭详情', 'Close details')}
                onClick={onClose}
                className="grid size-9 shrink-0 place-items-center rounded-full bg-[var(--m-sched-paper-deep)] text-[var(--m-sched-ink-2)] active:opacity-80"
              >
                <X size={17} strokeWidth={1.75} />
              </button>
            </div>

            <h2 className="mt-3 text-[23px] leading-[1.3] font-semibold tracking-[-0.02em] text-[var(--m-sched-ink)]">
              {schedule.title}
            </h2>
            <div className="mt-2 inline-flex items-center gap-1.5 font-mono text-[12px] text-[var(--m-sched-ink-3)]">
              <Globe size={12} strokeWidth={1.75} aria-hidden="true" />
              {schedule.timezone}
            </div>

            {/* Key Facts */}
            <div className="mt-5 grid grid-cols-3 rounded-[20px] bg-[var(--m-sched-card)] shadow-[var(--m-sched-card-shadow)] ring-1 ring-[var(--m-sched-line)]">
              {facts.map((fact, idx) => (
                <div
                  key={fact.label}
                  className={`min-w-0 px-3.5 py-3.5 ${
                    idx > 0 ? 'border-l border-[var(--m-sched-line)]' : ''
                  }`}
                >
                  <div className="text-[11px] text-[var(--m-sched-ink-3)]">{fact.label}</div>
                  <div className="mt-1.5 truncate text-[15px] font-medium tracking-[-0.01em] tabular-nums text-[var(--m-sched-ink)]">
                    {fact.value}
                  </div>
                  <div
                    className={`mt-1 truncate text-[11px] ${
                      idx === 0 && schedule.status === 'active'
                        ? 'text-[var(--m-sched-evergreen)]'
                        : 'text-[var(--m-sched-ink-3)]'
                    }`}
                  >
                    {fact.note}
                  </div>
                </div>
              ))}
            </div>

            {/* Instruction */}
            <section className="mt-7">
              <h3 className="text-[13px] font-medium tracking-[0.04em] text-[var(--m-sched-ink-2)]">
                {t('任务指令', 'Instruction')}
              </h3>
              <div className="relative mt-2.5 rounded-[18px] bg-[var(--m-sched-card)]/75 p-4 ring-1 ring-[var(--m-sched-line)]">
                <span className="absolute top-4 bottom-4 left-0 w-[2px] rounded-full bg-[var(--m-sched-ink)]/15" />
                <p
                  className={`text-[14px] leading-[1.8] whitespace-pre-wrap text-[var(--m-sched-ink-2)] ${
                    promptOpen ? '' : 'line-clamp-4'
                  }`}
                >
                  {schedule.instruction}
                </p>
                {schedule.instruction.length > 90 ? (
                  <button
                    type="button"
                    onClick={() => setPromptOpen((v) => !v)}
                    className="mt-2 text-[13px] font-medium text-[var(--m-sched-ink)]"
                  >
                    {promptOpen ? t('收起', 'Collapse') : t('展开全部', 'Show all')}
                  </button>
                ) : null}
              </div>
            </section>

            {/* Run History Timeline */}
            <section className="mt-7">
              <div className="flex items-baseline justify-between">
                <h3 className="text-[13px] font-medium tracking-[0.04em] text-[var(--m-sched-ink-2)]">
                  {t('执行记录', 'Run History')}
                </h3>
                {occurrences.length > 0 ? (
                  <span className="text-[12px] tabular-nums text-[var(--m-sched-ink-3)]">
                    {t(`近 ${occurrences.length} 次`, `Last ${occurrences.length}`)}
                  </span>
                ) : null}
              </div>

              {occurrences.length === 0 ? (
                <div className="mt-3 rounded-[18px] border border-dashed border-[var(--m-sched-ink)]/15 px-4 py-8 text-center">
                  <p className="text-[14px] text-[var(--m-sched-ink-2)]">
                    {t('还没有执行记录', 'No runs recorded yet')}
                  </p>
                  <p className="mt-1 text-[12px] text-[var(--m-sched-ink-3)]">
                    {t(
                      '到约定时间触发后，每次送达与处理状态都会显示在这里',
                      'Delivery status and execution logs will appear here once triggered',
                    )}
                  </p>
                </div>
              ) : (
                <>
                  <div className="mt-3 rounded-[18px] bg-[var(--m-sched-card)]/75 p-4 ring-1 ring-[var(--m-sched-line)]">
                    <ScheduleRunStrip
                      occurrences={occurrences}
                      timezone={schedule.timezone}
                      nowMs={nowMs}
                      count={20}
                      fluid
                      muted={finished}
                    />
                    <div className="mt-3 flex items-center justify-between text-[11px] text-[var(--m-sched-ink-3)]">
                      <span>{t('较早', 'Earlier')}</span>
                      <span className="flex items-center gap-3 tabular-nums">
                        <span className="inline-flex items-center gap-1">
                          <span className="size-1.5 rounded-full bg-[var(--m-sched-evergreen)]" />
                          {t(`送达 ${deliveredCount}`, `Delivered ${deliveredCount}`)}
                        </span>
                        <span className="inline-flex items-center gap-1">
                          <span className="size-1.5 rounded-full bg-[var(--m-sched-amber)]" />
                          {t(`待处理 ${pendingCount}`, `Pending ${pendingCount}`)}
                        </span>
                        <span className="inline-flex items-center gap-1">
                          <span className="size-1.5 rounded-full bg-[var(--m-sched-ink)]/20" />
                          {t(`跳过 ${skippedCount}`, `Skipped ${skippedCount}`)}
                        </span>
                      </span>
                      <span>{t('最近', 'Latest')}</span>
                    </div>
                  </div>

                  <ol className="mt-5">
                    {visibleRecords.map((occ, idx) => {
                      const meta = occurrenceTriageMeta(occ.triage, lang);
                      const dotCls =
                        meta.tone === 'success'
                          ? 'bg-[var(--m-sched-evergreen)]'
                          : meta.tone === 'amber'
                            ? 'bg-[var(--m-sched-amber)]'
                            : 'bg-[var(--m-sched-paper)] ring-[1.5px] ring-inset ring-[var(--m-sched-ink-3)]/70';
                      const textToneCls =
                        meta.tone === 'success'
                          ? 'text-[var(--m-sched-evergreen)]'
                          : meta.tone === 'amber'
                            ? 'text-[var(--m-sched-amber)]'
                            : 'text-[var(--m-sched-ink-3)]';

                      return (
                        <li key={occ.id} className="relative grid grid-cols-[18px_1fr] gap-x-3">
                          {idx < visibleRecords.length - 1 ? (
                            <span className="absolute top-[18px] bottom-0 left-[8.5px] w-px bg-[var(--m-sched-ink)]/10" />
                          ) : null}
                          <span
                            className={`relative mt-[6px] size-[9px] justify-self-center rounded-full ${dotCls}`}
                          />
                          <div className="min-w-0 pb-4">
                            <div className="flex items-baseline justify-between gap-3">
                              <span className="flex min-w-0 items-baseline gap-2 text-[14px] font-medium tabular-nums text-[var(--m-sched-ink)]">
                                {formatZoneMonthDay(occ.scheduledFor, schedule.timezone, lang)}
                                <span className="font-normal text-[var(--m-sched-ink-3)]">
                                  {formatZoneWeekday(occ.scheduledFor, schedule.timezone, lang)} ·{' '}
                                  {formatZoneClock(occ.scheduledFor, schedule.timezone)}
                                </span>
                                {idx === 0 ? (
                                  <span className="rounded-full bg-[var(--m-sched-paper-deep)] px-1.5 py-px text-[10px] font-normal text-[var(--m-sched-ink-2)]">
                                    {t('最新', 'Latest')}
                                  </span>
                                ) : null}
                              </span>
                              <span className={`shrink-0 text-[12px] tabular-nums ${textToneCls}`}>
                                {meta.label}
                              </span>
                            </div>
                            {occ.missedCount > 0 ? (
                              <p className="mt-1 text-[12px] text-[var(--m-sched-amber)]">
                                {t(
                                  `离线期间已自动合并 ${occ.missedCount} 次到期触发`,
                                  `Coalesced ${occ.missedCount} missed run(s) while offline`,
                                )}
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
                      className="h-11 w-full rounded-full bg-[var(--m-sched-card)]/80 text-[13px] text-[var(--m-sched-ink-2)] ring-1 ring-[var(--m-sched-line)] active:bg-[var(--m-sched-card)]"
                    >
                      {showAll
                        ? t('收起记录', 'Collapse history')
                        : t(`查看全部 ${occurrences.length} 条记录`, `Show all ${occurrences.length} runs`)}
                    </button>
                  ) : null}
                </>
              )}
            </section>
          </div>

          {/* Sticky Bottom Actions */}
          <div className="mobile-safe-bottom border-t border-[var(--m-sched-line)] bg-[var(--m-sched-paper)]/95 px-5 pt-3 pb-4 backdrop-blur-xl">
            <div className="flex items-center gap-2.5">
              {!confirmCancel && !finished ? (
                <button
                  type="button"
                  onClick={() => {
                    void hapticTap('light');
                    onEdit(schedule);
                  }}
                  className="flex h-12 flex-1 items-center justify-center gap-2 rounded-full bg-[var(--m-sched-ink)] text-[15px] font-medium text-[var(--m-sched-paper)] transition-transform active:scale-[0.98]"
                >
                  <PenLine size={17} strokeWidth={1.75} />
                  {t('编辑计划', 'Edit Schedule')}
                </button>
              ) : null}

              {!confirmCancel ? (
                finished ? (
                  <button
                    type="button"
                    onClick={() => {
                      void hapticTap('light');
                      onDuplicate(schedule);
                    }}
                    className="flex h-12 flex-1 items-center justify-center gap-2 rounded-full bg-[var(--m-sched-ink)] text-[15px] font-medium text-[var(--m-sched-paper)] transition-transform active:scale-[0.98]"
                  >
                    <RotateCcw size={17} strokeWidth={1.75} />
                    {t('再次创建', 'Create Again')}
                  </button>
                ) : (
                  <>
                    <button
                      type="button"
                      onClick={() => {
                        void hapticTap('light');
                        onTogglePause(schedule);
                      }}
                      className="flex h-12 items-center gap-1.5 rounded-full bg-[var(--m-sched-card)] px-4 text-[14px] text-[var(--m-sched-ink)] ring-1 ring-[var(--m-sched-line)] transition-colors active:bg-[var(--m-sched-paper-deep)]"
                    >
                      {schedule.status === 'active' ? (
                        <Pause size={16} strokeWidth={1.75} />
                      ) : (
                        <Play size={16} strokeWidth={1.75} />
                      )}
                      {schedule.status === 'active' ? t('暂停', 'Pause') : t('恢复', 'Resume')}
                    </button>
                    <button
                      type="button"
                      aria-label={t('复制计划', 'Duplicate schedule')}
                      onClick={() => {
                        void hapticTap('light');
                        onDuplicate(schedule);
                      }}
                      className="grid size-12 shrink-0 place-items-center rounded-full bg-[var(--m-sched-card)] text-[var(--m-sched-ink)] ring-1 ring-[var(--m-sched-line)] transition-colors active:bg-[var(--m-sched-paper-deep)]"
                    >
                      <Copy size={17} strokeWidth={1.75} />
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
                      className="h-12 flex-1 rounded-full bg-[var(--m-sched-card)] text-[14px] text-[var(--m-sched-ink)] ring-1 ring-[var(--m-sched-line)]"
                    >
                      {t('取消', 'Cancel')}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setConfirmCancel(false);
                        void hapticTap('medium');
                        onCancelSchedule(schedule);
                      }}
                      className="flex h-12 flex-1 items-center justify-center gap-1.5 rounded-full bg-[var(--m-sched-brick)] text-[14px] font-medium text-white"
                    >
                      <Trash2 size={17} strokeWidth={1.75} />
                      {t('确认取消计划', 'Confirm Cancel')}
                    </button>
                  </>
                ) : (
                  <button
                    type="button"
                    aria-label={t('取消计划', 'Cancel schedule')}
                    onClick={() => {
                      void hapticTap('light');
                      setConfirmCancel(true);
                    }}
                    className="grid size-12 shrink-0 place-items-center rounded-full bg-[var(--m-sched-card)] text-[var(--m-sched-brick)] ring-1 ring-[var(--m-sched-brick)]/25 active:opacity-80"
                  >
                    <Trash2 size={17} strokeWidth={1.75} />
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

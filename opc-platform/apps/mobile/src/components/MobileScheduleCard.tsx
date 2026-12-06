import type { CSSProperties } from 'react';
import { ChevronRight } from 'lucide-react';
import type { RouterSchedule, RouterScheduleOccurrence } from '@opc/shared/domain';
import {
  describeScheduleRule,
  formatRelativeCountdown,
  formatScheduleDateTime,
  formatZoneMonthDay,
  isFinishedSchedule,
  occurrenceTriageMeta,
} from '@opc/shared/schedules';
import { hapticTap } from '../native/androidBridge';
import { useMobileI18n } from '../shared/mobileI18n';
import { ScheduleRuleIcon, ScheduleSwitch } from './MobileScheduleControls';

interface MobileScheduleCardProps {
  schedule: RouterSchedule;
  occurrences: readonly RouterScheduleOccurrence[];
  nowMs: number;
  onOpen: () => void;
  onTogglePause: () => void;
  style?: CSSProperties;
}

/** Airy frosted Meta Muse journal schedule card: quiet status indicator, clean copy, and direct toggle. */
export function MobileScheduleCard({
  schedule,
  occurrences,
  nowMs,
  onOpen,
  onTogglePause,
  style,
}: MobileScheduleCardProps) {
  const { lang, t } = useMobileI18n();
  const finished = isFinishedSchedule(schedule);
  const ruleText = describeScheduleRule(schedule.rule, schedule.timezone, lang, nowMs);
  const recent = occurrences.slice(0, 12);
  const okCount = recent.filter((occ) => occurrenceTriageMeta(occ.triage, lang).tone === 'success').length;

  let timingLabel: string;
  let timingValue: string;
  let timingHint = '';
  let hintCls = 'text-[var(--m-ink-tertiary)]';

  if (schedule.status === 'active') {
    timingLabel = t('下次运行', 'Next run');
    timingValue = schedule.nextRunAt
      ? formatScheduleDateTime(schedule.nextRunAt, schedule.timezone, lang, nowMs)
      : t('暂无排程', 'Not scheduled');
    timingHint = schedule.nextRunAt
      ? formatRelativeCountdown(schedule.nextRunAt, nowMs, lang)
      : '';
    hintCls = 'text-[var(--m-action-link)]';
  } else if (schedule.status === 'paused') {
    timingLabel = t('已暂停', 'Paused');
    timingValue = schedule.lastRunAt
      ? t(
          `上次 ${formatScheduleDateTime(schedule.lastRunAt, schedule.timezone, lang, nowMs)}`,
          `Last ${formatScheduleDateTime(schedule.lastRunAt, schedule.timezone, lang, nowMs)}`,
        )
      : schedule.timezone;
  } else {
    timingLabel =
      schedule.status === 'completed' ? t('完成于', 'Completed') : t('取消于', 'Cancelled');
    const endedAt = schedule.lastRunAt ?? schedule.updatedAt;
    timingValue = formatZoneMonthDay(endedAt, schedule.timezone, lang);
    timingHint =
      occurrences.length > 0
        ? t(`近期 ${occurrences.length} 次`, `${occurrences.length} runs`)
        : t('已归档', 'Archived');
  }

  const statusDotCls =
    schedule.status === 'active'
      ? 'bg-[var(--m-success)]'
      : schedule.status === 'paused'
        ? 'bg-[var(--m-warning)]'
        : 'bg-[var(--m-ink-quaternary)]';

  const runSummaryText =
    occurrences.length === 0
      ? t('暂无执行记录', 'No runs yet')
      : schedule.rule.kind === 'once'
        ? t('已完成', 'Completed')
        : `${t(`近 ${recent.length} 次`, `Last ${recent.length}`)} · ${okCount}/${recent.length}`;

  return (
    <article
      role="button"
      tabIndex={0}
      aria-label={t(`查看计划 ${schedule.title}`, `Open schedule ${schedule.title}`)}
      onClick={() => {
        void hapticTap('light');
        onOpen();
      }}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          onOpen();
        }
      }}
      style={style}
      className={`m-sched-rise cursor-pointer rounded-[22px] border p-4 backdrop-blur-sm transition-transform duration-200 outline-none focus-visible:ring-2 focus-visible:ring-[var(--m-ink)]/30 active:scale-[0.985] ${
        finished
          ? 'border-[var(--m-border)] bg-[var(--m-surface)]/55'
          : schedule.status === 'paused'
            ? 'border-[var(--m-warning)]/35 bg-[var(--m-surface)]/88 shadow-[var(--m-shadow-card)]'
            : 'border-[var(--m-border)] bg-[var(--m-surface)]/88 shadow-[var(--m-shadow-card)]'
      }`}
    >
      {/* Top Row: Subtle Status Dot + Title + Toggle Switch / Chevron */}
      <div className="flex items-center justify-between gap-3">
        <div className="flex min-w-0 flex-1 items-center gap-2.5">
          <span
            aria-hidden="true"
            className={`size-2 shrink-0 rounded-full ${statusDotCls}`}
          />
          <h3
            className={`min-w-0 truncate text-[16px] leading-snug font-semibold tracking-[-0.015em] ${
              finished ? 'text-[var(--m-ink-secondary)]' : 'text-[var(--m-ink)]'
            }`}
          >
            {schedule.title}
          </h3>
        </div>

        {finished ? (
          <ChevronRight
            size={18}
            strokeWidth={1.75}
            className="shrink-0 text-[var(--m-ink-tertiary)]"
            aria-hidden="true"
          />
        ) : (
          <ScheduleSwitch
            checked={schedule.status === 'active'}
            onChange={() => {
              void hapticTap('light');
              onTogglePause();
            }}
            label={
              schedule.status === 'active'
                ? t(`暂停 ${schedule.title}`, `Pause ${schedule.title}`)
                : t(`恢复 ${schedule.title}`, `Resume ${schedule.title}`)
            }
          />
        )}
      </div>

      {/* Quiet Recurrence Chip */}
      <div className="mt-1.5 flex items-center">
        <span className="inline-flex max-w-full items-center gap-1 rounded-full bg-[var(--m-surface-muted)]/80 px-2.5 py-0.5 text-[11.5px] text-[var(--m-ink-secondary)]">
          <ScheduleRuleIcon kind={schedule.rule.kind} />
          <span className="truncate tabular-nums">{ruleText}</span>
        </span>
      </div>

      {/* Instruction Summary */}
      <p
        className={`mt-2 text-[13px] leading-[1.6] text-[var(--m-ink-tertiary)] ${
          finished ? 'line-clamp-1 opacity-80' : 'line-clamp-2'
        }`}
      >
        {schedule.instruction}
      </p>

      {/* Quiet Single-Line Bottom Metadata */}
      <div className="mt-3 flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-[12px] tabular-nums">
        <div className="flex min-w-0 flex-wrap items-baseline gap-x-1.5">
          <span className="text-[var(--m-ink-tertiary)]">{timingLabel}</span>
          <span aria-hidden="true" className="text-[var(--m-ink-quaternary)]">
            ·
          </span>
          <span
            className={`font-medium ${
              finished ? 'text-[var(--m-ink-secondary)]' : 'text-[var(--m-ink)]'
            }`}
          >
            {timingValue}
          </span>
          {timingHint ? <span className={`font-medium ${hintCls}`}>· {timingHint}</span> : null}
        </div>

        <span className="shrink-0 text-[11.5px] text-[var(--m-ink-tertiary)]">
          {runSummaryText}
        </span>
      </div>
    </article>
  );
}

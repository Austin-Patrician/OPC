import type { CSSProperties } from 'react';
import { ChevronRight } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type { RouterSchedule, RouterScheduleOccurrence } from '@opc/shared/domain';
import { cn } from '@/shared/lib/cn';
import {
  formatRelativeCountdown,
  formatScheduleDateTime,
  formatZoneMonthDay,
  occurrenceTriageMeta,
} from '../lib/scheduleTime';
import { isFinishedSchedule } from '../lib/scheduleList';
import {
  DesktopRuleIcon,
  DesktopScheduleSwitch,
  formatDesktopRuleLabel,
} from './DesktopScheduleAtoms';

interface ScheduleCardProps {
  schedule: RouterSchedule;
  occurrences: readonly RouterScheduleOccurrence[];
  nowMs: number;
  locale: string;
  onOpen: () => void;
  onToggle: () => void;
  style?: CSSProperties;
}

/** Airy frosted desktop journal schedule card: quiet hierarchy, direct Switch toggle, opens detail drawer. */
export function ScheduleCard({
  schedule,
  occurrences,
  nowMs,
  locale,
  onOpen,
  onToggle,
  style,
}: ScheduleCardProps) {
  const { t } = useTranslation();
  const isZh = locale.startsWith('zh');
  const finished = isFinishedSchedule(schedule);
  const ruleText = formatDesktopRuleLabel(schedule.rule, schedule.timezone, locale, nowMs, t);
  const recent = occurrences.slice(0, 12);
  const okCount = recent.filter(
    (occ) => occurrenceTriageMeta(occ.triage, locale).tone === 'success',
  ).length;

  let timingLabel: string;
  let timingValue: string;
  let timingHint = '';
  let hintCls = 'text-ink-quaternary';

  if (schedule.status === 'active') {
    timingLabel = isZh ? '下次运行' : 'Next run';
    timingValue = schedule.nextRunAt
      ? formatScheduleDateTime(schedule.nextRunAt, schedule.timezone, locale, nowMs)
      : '—';
    timingHint = schedule.nextRunAt
      ? formatRelativeCountdown(schedule.nextRunAt, nowMs, locale)
      : '';
    hintCls = 'text-accent-ink';
  } else if (schedule.status === 'paused') {
    timingLabel = isZh ? '已暂停' : 'Paused';
    timingValue = schedule.lastRunAt
      ? t('schedules.lastRunAt', {
          time: formatScheduleDateTime(schedule.lastRunAt, schedule.timezone, locale, nowMs),
        })
      : schedule.timezone;
  } else {
    timingLabel =
      schedule.status === 'completed'
        ? isZh
          ? '完成于'
          : 'Completed'
        : isZh
          ? '取消于'
          : 'Cancelled';
    const endedAt = schedule.lastRunAt ?? schedule.updatedAt;
    timingValue = formatZoneMonthDay(endedAt, schedule.timezone, locale);
    timingHint =
      occurrences.length > 0
        ? isZh
          ? `近期 ${occurrences.length} 次`
          : `${occurrences.length} runs`
        : isZh
          ? '已归档'
          : 'Archived';
  }

  const statusDotCls =
    schedule.status === 'active'
      ? 'bg-success'
      : schedule.status === 'paused'
        ? 'bg-warning'
        : 'bg-ink-quaternary';

  const runSummaryText =
    occurrences.length === 0
      ? isZh
        ? '暂无执行记录'
        : 'No runs yet'
      : schedule.rule.kind === 'once'
        ? t('schedules.status.completed')
        : isZh
          ? `近 ${recent.length} 次 · ${okCount}/${recent.length}`
          : `${recent.length} runs · ${okCount}/${recent.length}`;

  return (
    <article
      role="button"
      tabIndex={0}
      aria-label={schedule.title}
      onClick={onOpen}
      onKeyDown={(event) => {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault();
          onOpen();
        }
      }}
      style={style}
      className={cn(
        'sched-rise group flex cursor-pointer flex-col rounded-[20px] border px-5 py-4 backdrop-blur-sm transition outline-none focus-visible:ring-2 focus-visible:ring-accent',
        schedule.status === 'active'
          ? 'border-line/75 bg-surface/85 shadow-[0_2px_12px_-6px_rgba(15,23,42,0.06)] hover:border-line-strong hover:bg-surface'
          : schedule.status === 'paused'
            ? 'border-warning/30 bg-surface/85 shadow-[0_2px_12px_-6px_rgba(15,23,42,0.05)] hover:border-warning/50 hover:bg-surface'
            : 'border-line/60 bg-surface/55 hover:border-line hover:bg-surface/80',
      )}
    >
      {/* Top Row: Subtle Status Dot + Title + Quiet Recurrence Pill + Direct Switch / Chevron */}
      <div className="flex items-center justify-between gap-3">
        <div className="flex min-w-0 flex-1 items-center gap-2.5">
          <span
            aria-label={t(`schedules.status.${schedule.status}`)}
            className={cn('size-2 shrink-0 rounded-full', statusDotCls)}
          />
          <h3
            className={cn(
              'min-w-0 truncate text-[15.5px] font-semibold tracking-[-0.01em] transition-colors group-hover:text-accent-ink',
              finished ? 'text-ink-secondary' : 'text-ink',
            )}
          >
            {schedule.title}
          </h3>
          <span className="hidden shrink-0 items-center gap-1 rounded-full border border-line/80 bg-surface-muted/55 px-2.5 py-0.5 text-3xs text-ink-secondary sm:inline-flex">
            <DesktopRuleIcon kind={schedule.rule.kind} size={11} />
            <span className="tabular-nums">{ruleText}</span>
          </span>
        </div>

        {finished ? (
          <ChevronRight
            size={16}
            className="shrink-0 text-ink-quaternary transition-transform group-hover:translate-x-0.5 group-hover:text-ink-secondary"
            aria-hidden="true"
          />
        ) : (
          <DesktopScheduleSwitch
            checked={schedule.status === 'active'}
            onChange={onToggle}
            label={
              schedule.status === 'active'
                ? `${t('schedules.actions.pause')} ${schedule.title}`
                : `${t('schedules.actions.resume')} ${schedule.title}`
            }
          />
        )}
      </div>

      {/* Recurrence pill fallback on narrow widths */}
      <div className="mt-1.5 flex items-center gap-1 text-3xs text-ink-tertiary sm:hidden">
        <DesktopRuleIcon kind={schedule.rule.kind} size={11} />
        <span className="tabular-nums">{ruleText}</span>
      </div>

      {/* Instruction Preview */}
      <p
        className={cn(
          'mt-2 text-xs-plus leading-relaxed text-ink-secondary',
          finished ? 'line-clamp-1 opacity-75' : 'line-clamp-2',
        )}
      >
        {schedule.instruction}
      </p>

      {/* Quiet Inline Bottom Metadata */}
      <div className="mt-3 flex flex-wrap items-center justify-between gap-x-4 gap-y-1 text-2xs tabular-nums">
        <div className="flex min-w-0 flex-wrap items-baseline gap-x-1.5">
          <span className="text-ink-quaternary">{timingLabel}</span>
          <span aria-hidden="true" className="text-ink-quaternary">
            ·
          </span>
          <span className={finished ? 'font-medium text-ink-tertiary' : 'font-medium text-ink'}>
            {timingValue}
          </span>
          {timingHint ? (
            <span className={cn('font-medium', hintCls)}>· {timingHint}</span>
          ) : null}
        </div>

        <span className="shrink-0 text-3xs text-ink-quaternary">{runSummaryText}</span>
      </div>
    </article>
  );
}

import type { CSSProperties } from 'react';
import { CheckCircle2, ChevronRight } from 'lucide-react';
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
  DesktopScheduleRunStrip,
  DesktopScheduleSwitch,
  DesktopStatusBadge,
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

/** Native Desktop schedule card: crisp border, direct Switch toggle, compact RunStrip, opens detail drawer. */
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
    timingLabel = isZh ? '已暂停 · 恢复后生效' : 'Paused';
    timingValue = schedule.lastRunAt
      ? t('schedules.lastRunAt', {
          time: formatScheduleDateTime(schedule.lastRunAt, schedule.timezone, locale, nowMs),
        })
      : schedule.timezone;
  } else {
    timingLabel = schedule.status === 'completed' ? (isZh ? '完成于' : 'Completed') : isZh ? '取消于' : 'Cancelled';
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
        'sched-rise group flex cursor-pointer flex-col justify-between rounded-xl border p-4 transition-colors outline-none focus-visible:ring-2 focus-visible:ring-accent',
        schedule.status === 'active'
          ? 'border-line bg-surface shadow-card hover:border-accent/35'
          : schedule.status === 'paused'
            ? 'border-warning/30 bg-surface/90 shadow-card hover:border-warning/50'
            : 'border-line/70 bg-surface/45 hover:border-line-strong hover:bg-surface/75',
      )}
    >
      <div>
        {/* Header Row: Status + Rule Pill + Toggle Switch / Chevron */}
        <div className="flex items-center justify-between gap-2.5">
          <div className="flex min-w-0 items-center gap-2">
            <DesktopStatusBadge status={schedule.status} />
            <span className="inline-flex min-w-0 items-center gap-1 rounded-md border border-line bg-surface-muted/60 px-1.5 py-0.5 text-3xs text-ink-secondary">
              <DesktopRuleIcon kind={schedule.rule.kind} size={11} />
              <span className="truncate tabular-nums">{ruleText}</span>
            </span>
          </div>

          {finished ? (
            <ChevronRight
              size={15}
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

        {/* Title & Instruction Summary */}
        <h3
          className={cn(
            'mt-2.5 truncate text-base font-semibold transition-colors group-hover:text-accent-ink',
            finished ? 'text-ink-secondary' : 'text-ink',
          )}
        >
          {schedule.title}
        </h3>
        <p
          className={cn(
            'mt-1 text-xs-plus leading-relaxed text-ink-secondary',
            finished ? 'line-clamp-1 opacity-80' : 'line-clamp-2',
          )}
        >
          {schedule.instruction}
        </p>
      </div>

      {/* Footer: Timing & Compact Run Strip */}
      <div className="mt-3.5 flex items-end justify-between gap-3 border-t border-line/70 pt-2.5">
        <div className="min-w-0">
          <div className="text-3xs text-ink-quaternary">{timingLabel}</div>
          <div className="mt-0.5 flex flex-wrap items-baseline gap-x-2 tabular-nums">
            <span
              className={cn(
                'text-xs font-medium',
                finished ? 'text-ink-tertiary' : 'text-ink',
              )}
            >
              {timingValue}
            </span>
            {timingHint ? <span className={cn('text-2xs font-medium', hintCls)}>{timingHint}</span> : null}
          </div>
        </div>

        {occurrences.length === 0 ? (
          <span className="shrink-0 text-3xs text-ink-quaternary">
            {isZh ? '暂无执行记录' : 'No runs'}
          </span>
        ) : schedule.rule.kind === 'once' ? (
          <span className="inline-flex shrink-0 items-center gap-1 text-2xs text-ink-tertiary">
            <CheckCircle2 size={13} className="text-success" aria-hidden="true" />
            {t('schedules.status.completed')}
          </span>
        ) : (
          <div className="flex shrink-0 flex-col items-end gap-1">
            <span className="text-3xs tabular-nums text-ink-quaternary">
              {isZh ? `近 ${recent.length} 次 · ` : `${recent.length} runs · `}
              <span className={finished ? '' : 'text-ink-secondary'}>
                {okCount}/{recent.length}
              </span>
            </span>
            <DesktopScheduleRunStrip
              occurrences={occurrences}
              timezone={schedule.timezone}
              locale={locale}
              nowMs={nowMs}
              muted={finished}
            />
          </div>
        )}
      </div>
    </article>
  );
}

import type { CSSProperties } from 'react';
import { CheckCircle2, ChevronRight } from 'lucide-react';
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
import {
  ScheduleRuleIcon,
  ScheduleRunStrip,
  ScheduleStatusBadge,
  ScheduleSwitch,
} from './MobileScheduleControls';

interface MobileScheduleCardProps {
  schedule: RouterSchedule;
  occurrences: readonly RouterScheduleOccurrence[];
  nowMs: number;
  onOpen: () => void;
  onTogglePause: () => void;
  style?: CSSProperties;
}

/** Editorial schedule card inspired by Figma TaskCard: switch toggle, next trigger, and compact RunStrip. */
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
  let hintCls = 'text-[var(--m-sched-ink-3)]';

  if (schedule.status === 'active') {
    timingLabel = t('下次运行', 'Next run');
    timingValue = schedule.nextRunAt
      ? formatScheduleDateTime(schedule.nextRunAt, schedule.timezone, lang, nowMs)
      : t('暂无排程', 'Not scheduled');
    timingHint = schedule.nextRunAt
      ? formatRelativeCountdown(schedule.nextRunAt, nowMs, lang)
      : '';
    hintCls = 'text-[var(--m-sched-evergreen)]';
  } else if (schedule.status === 'paused') {
    timingLabel = t('已暂停 · 恢复后生效', 'Paused · resumes when enabled');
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
        ? t(`近期 ${occurrences.length} 次记录`, `${occurrences.length} recent runs`)
        : t('已归档', 'Archived');
  }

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
      className={`m-sched-rise cursor-pointer rounded-[22px] p-[18px] ring-1 ring-[var(--m-sched-line)] transition-transform duration-200 outline-none focus-visible:ring-2 focus-visible:ring-[var(--m-sched-ink)]/30 active:scale-[0.985] ${
        finished
          ? 'bg-[var(--m-sched-card)]/60'
          : 'bg-[var(--m-sched-card)] shadow-[var(--m-sched-card-shadow)]'
      }`}
    >
      {/* Top Row: Status badge + rule + Toggle Switch / Chevron */}
      <div className="flex items-center justify-between gap-3">
        <div className="flex min-w-0 items-center gap-2.5">
          <ScheduleStatusBadge status={schedule.status} />
          <span className="h-3 w-px shrink-0 bg-[var(--m-sched-ink)]/10" aria-hidden="true" />
          <span className="inline-flex min-w-0 items-center gap-1 text-[12px] text-[var(--m-sched-ink-2)]">
            <ScheduleRuleIcon kind={schedule.rule.kind} />
            <span className="truncate tabular-nums">{ruleText}</span>
          </span>
        </div>

        {finished ? (
          <ChevronRight
            size={18}
            strokeWidth={1.75}
            className="shrink-0 text-[var(--m-sched-ink-3)]"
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

      {/* Title & Instruction Summary */}
      <h3
        className={`mt-3 text-[17px] leading-snug font-semibold tracking-[-0.015em] ${
          finished ? 'text-[var(--m-sched-ink-2)]' : 'text-[var(--m-sched-ink)]'
        }`}
      >
        {schedule.title}
      </h3>
      <p
        className={`mt-1.5 text-[13px] leading-[1.65] text-[var(--m-sched-ink-3)] ${
          finished ? 'line-clamp-1' : 'line-clamp-2'
        }`}
      >
        {schedule.instruction}
      </p>

      {/* Footer Metadata + Compact Run Strip */}
      <div className="mt-4 flex items-end justify-between gap-4 border-t border-[var(--m-sched-line)] pt-3.5">
        <div className="min-w-0">
          <div className="text-[11px] text-[var(--m-sched-ink-3)]">{timingLabel}</div>
          <div className="mt-1 flex flex-wrap items-baseline gap-x-2 tabular-nums">
            <span
              className={`text-[14px] font-medium ${
                finished ? 'text-[var(--m-sched-ink-2)]' : 'text-[var(--m-sched-ink)]'
              }`}
            >
              {timingValue}
            </span>
            {timingHint ? <span className={`text-[12px] ${hintCls}`}>{timingHint}</span> : null}
          </div>
        </div>

        {occurrences.length === 0 ? (
          <span className="shrink-0 text-[12px] text-[var(--m-sched-ink-3)]">
            {t('暂无执行记录', 'No runs yet')}
          </span>
        ) : schedule.rule.kind === 'once' ? (
          <span className="inline-flex shrink-0 items-center gap-1 text-[12px] text-[var(--m-sched-ink-2)]">
            <CheckCircle2
              size={14}
              strokeWidth={1.75}
              className="text-[var(--m-sched-evergreen)]/80"
              aria-hidden="true"
            />
            {t('已完成', 'Completed')}
          </span>
        ) : (
          <div className="flex shrink-0 flex-col items-end gap-1.5">
            <span className="text-[11px] tabular-nums text-[var(--m-sched-ink-3)]">
              {t(`近 ${recent.length} 次`, `Last ${recent.length}`)} ·{' '}
              <span className={finished ? '' : 'text-[var(--m-sched-ink-2)]'}>
                {okCount}/{recent.length}
              </span>
            </span>
            <ScheduleRunStrip
              occurrences={occurrences}
              timezone={schedule.timezone}
              nowMs={nowMs}
              muted={finished}
            />
          </div>
        )}
      </div>
    </article>
  );
}

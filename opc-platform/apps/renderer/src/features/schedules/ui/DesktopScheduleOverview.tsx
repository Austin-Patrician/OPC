import { Activity, CalendarClock, PauseCircle } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type { RouterSchedule, RouterScheduleOccurrence } from '@opc/shared/domain';
import { cn } from '@/shared/lib/cn';
import { summarizeScheduleMetrics } from '../lib/scheduleTime';

interface DesktopScheduleOverviewProps {
  schedules: readonly RouterSchedule[];
  occurrences: Readonly<Record<string, readonly RouterScheduleOccurrence[]>>;
  nowMs: number;
  locale: string;
}

export function DesktopScheduleOverview({
  schedules,
  occurrences,
  nowMs,
  locale,
}: DesktopScheduleOverviewProps) {
  const { t } = useTranslation();
  const isZh = locale.startsWith('zh');
  const m = summarizeScheduleMetrics(schedules, occurrences, nowMs);
  const recurringCount = schedules.filter((s) => s.status === 'active' && s.rule.kind !== 'once').length;
  const onceCount = m.activeCount - recurringCount;

  return (
    <div className="grid h-full grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-1">
      {/* Recent 7-day executions & delivery rate */}
      <div className="flex flex-col justify-between rounded-xl border border-line bg-surface p-4 shadow-card">
        <div className="flex items-center justify-between gap-2">
          <span className="text-xs font-medium text-ink-tertiary">
            {isZh ? '近 7 天执行概览' : 'Last 7d runs'}
          </span>
          <span className="grid size-7 place-items-center rounded-lg border border-success/25 bg-success/10 text-success">
            <Activity size={14} aria-hidden="true" />
          </span>
        </div>

        <div className="mt-3 grid grid-cols-2 gap-3">
          <div>
            <div className="flex items-baseline gap-1">
              <span className="font-mono text-[1.45rem] leading-none font-bold text-ink tabular-nums">
                {m.recentCount}
              </span>
              <span className="text-2xs text-ink-tertiary">{isZh ? '次' : 'runs'}</span>
            </div>
            <div
              className={cn(
                'mt-1.5 text-3xs',
                m.droppedCount > 0 ? 'text-danger' : 'text-ink-quaternary',
              )}
            >
              {m.recentCount === 0
                ? isZh
                  ? '暂无触发记录'
                  : 'No runs yet'
                : m.droppedCount > 0
                  ? isZh
                    ? `${m.droppedCount} 次已跳过`
                    : `${m.droppedCount} skipped`
                  : m.missedTotal > 0
                    ? isZh
                      ? `合并 ${m.missedTotal} 次`
                      : `${m.missedTotal} coalesced`
                    : isZh
                      ? '全部已送达'
                      : 'All delivered'}
            </div>
          </div>

          <div className="border-l border-line pl-3">
            <div className="flex items-baseline gap-0.5">
              <span className="font-mono text-[1.45rem] leading-none font-bold text-ink tabular-nums">
                {m.deliveryRate ?? '—'}
              </span>
              {m.deliveryRate !== null ? (
                <span className="text-2xs text-ink-tertiary">%</span>
              ) : null}
            </div>
            <div className="mt-1.5 text-3xs text-ink-quaternary">
              {isZh ? '有效送达率' : 'Delivery rate'}
            </div>
          </div>
        </div>
      </div>

      {/* Active / Paused / Finished counts */}
      <div className="flex flex-col justify-between rounded-xl border border-line bg-surface p-4 shadow-card">
        <div className="flex items-center justify-between gap-2">
          <span className="text-xs font-medium text-ink-tertiary">
            {t('schedules.metrics.active')} · {t('schedules.metrics.pausedAndDone')}
          </span>
          <span className="grid size-7 place-items-center rounded-lg border border-line bg-surface-muted text-ink-secondary">
            {m.activeCount > 0 ? (
              <CalendarClock size={14} aria-hidden="true" />
            ) : (
              <PauseCircle size={14} aria-hidden="true" />
            )}
          </span>
        </div>

        <div className="mt-3 flex items-baseline gap-4">
          <div>
            <div className="font-mono text-[1.45rem] leading-none font-bold text-ink tabular-nums">
              {m.activeCount}
            </div>
            <div className="mt-1.5 text-3xs text-ink-quaternary tabular-nums">
              {t('schedules.metrics.activeDetail', {
                recurring: recurringCount,
                once: onceCount,
              })}
            </div>
          </div>

          <span className="h-7 w-px bg-line" aria-hidden="true" />

          <div>
            <div className="font-mono text-[1.45rem] leading-none font-bold text-ink-secondary tabular-nums">
              {m.pausedCount}
            </div>
            <div className="mt-1.5 text-3xs text-ink-quaternary">
              {t('schedules.metrics.pausedCount')}
            </div>
          </div>

          <span className="h-7 w-px bg-line" aria-hidden="true" />

          <div>
            <div className="font-mono text-[1.45rem] leading-none font-bold text-ink-tertiary tabular-nums">
              {m.finishedCount}
            </div>
            <div className="mt-1.5 text-3xs text-ink-quaternary">
              {t('schedules.metrics.doneCount')}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

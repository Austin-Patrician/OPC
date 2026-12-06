import type { RouterSchedule, RouterScheduleOccurrence } from '@opc/shared/domain';
import { summarizeScheduleMetrics } from '@opc/shared/schedules';
import { useMobileI18n } from '../shared/mobileI18n';

export function MobileScheduleOverview({
  schedules,
  occurrences,
  nowMs,
}: {
  schedules: readonly RouterSchedule[];
  occurrences: Readonly<Record<string, readonly RouterScheduleOccurrence[]>>;
  nowMs: number;
}) {
  const { isEn, t } = useMobileI18n();
  const m = summarizeScheduleMetrics(schedules, occurrences, nowMs);

  const items = [
    {
      label: t('近 7 天触发', '7-Day Runs'),
      value: m.recentCount,
      unit: isEn ? '' : '次',
      note:
        m.recentCount === 0
          ? t('等待首次触发', 'Awaiting first run')
          : m.droppedCount > 0
            ? t(`${m.droppedCount} 次已跳过`, `${m.droppedCount} skipped`)
            : m.missedTotal > 0
              ? t(`合并 ${m.missedTotal} 次`, `${m.missedTotal} coalesced`)
              : t('全部已送达', 'All delivered'),
      warn: m.droppedCount > 0,
    },
    {
      label: t('送达率', 'Delivery'),
      value: m.deliveryRate ?? '—',
      unit: m.deliveryRate === null ? '' : '%',
      note: t('近 7 天', 'Last 7 days'),
      warn: false,
    },
    {
      label: t('运行中', 'Active'),
      value: m.activeCount,
      unit: isEn ? '' : '项',
      note: t(`未来7天 ${m.future7DayCount} 次`, `${m.future7DayCount} in next 7d`),
      warn: false,
    },
  ];

  return (
    <div className="mt-3 grid grid-cols-3 rounded-[22px] bg-[var(--m-sched-card)]/85 ring-1 ring-[var(--m-sched-line)]">
      {items.map((item, idx) => (
        <div
          key={item.label}
          className={`px-3.5 py-3.5 ${idx > 0 ? 'border-l border-[var(--m-sched-line)]' : ''}`}
        >
          <div className="text-[11px] text-[var(--m-sched-ink-3)]">{item.label}</div>
          <div className="mt-1.5 flex items-baseline gap-0.5">
            <span className="text-[22px] leading-none font-medium tracking-[-0.03em] tabular-nums text-[var(--m-sched-ink)]">
              {item.value}
            </span>
            {item.unit ? (
              <span className="text-[12px] text-[var(--m-sched-ink-3)]">{item.unit}</span>
            ) : null}
          </div>
          <div
            className={`mt-1.5 truncate text-[11px] ${
              item.warn ? 'text-[var(--m-sched-brick)]' : 'text-[var(--m-sched-ink-3)]'
            }`}
          >
            {item.note}
          </div>
        </div>
      ))}
    </div>
  );
}

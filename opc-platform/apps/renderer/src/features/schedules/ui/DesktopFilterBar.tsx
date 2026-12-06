import { Search, X } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { cn } from '@/shared/lib/cn';
import type { ScheduleFilter } from '../lib/scheduleList';

const FILTER_OPTIONS: readonly { id: ScheduleFilter; labelKey: string }[] = [
  { id: 'all', labelKey: 'schedules.filters.all' },
  { id: 'active', labelKey: 'schedules.filters.active' },
  { id: 'paused', labelKey: 'schedules.filters.paused' },
  { id: 'finished', labelKey: 'schedules.filters.finished' },
];

interface DesktopFilterBarProps {
  filter: ScheduleFilter;
  onFilter: (next: ScheduleFilter) => void;
  counts: Record<ScheduleFilter, number>;
  query: string;
  onQuery: (next: string) => void;
}

export function DesktopFilterBar({
  filter,
  onFilter,
  counts,
  query,
  onQuery,
}: DesktopFilterBarProps) {
  const { t } = useTranslation();
  const activeIndex = Math.max(
    0,
    FILTER_OPTIONS.findIndex((item) => item.id === filter),
  );

  return (
    <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
      {/* Soft Frosted Segmented Capsule */}
      <div
        role="tablist"
        aria-label={t('schedules.title')}
        className="relative inline-flex h-9 w-full max-w-[360px] rounded-full border border-line/75 bg-surface/70 p-1 backdrop-blur-md"
      >
        <span
          aria-hidden="true"
          className="absolute top-1 bottom-1 left-1 w-[calc((100%-8px)/4)] rounded-full bg-surface shadow-[0_1px_3px_rgba(0,0,0,0.06)] transition-transform duration-300 ease-[cubic-bezier(0.32,0.72,0,1)]"
          style={{ transform: `translateX(${activeIndex * 100}%)` }}
        />
        {FILTER_OPTIONS.map((opt) => {
          const active = opt.id === filter;
          return (
            <button
              key={opt.id}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => onFilter(opt.id)}
              className={cn(
                'relative z-10 flex flex-1 basis-0 items-center justify-center gap-1.5 text-xs whitespace-nowrap transition-colors',
                active ? 'font-medium text-ink' : 'text-ink-tertiary hover:text-ink',
              )}
            >
              <span>{t(opt.labelKey)}</span>
              <span className="font-mono text-[10px] text-ink-quaternary tabular-nums">
                {counts[opt.id]}
              </span>
            </button>
          );
        })}
      </div>

      <label className="flex h-9 w-full items-center gap-2 rounded-full border border-line/75 bg-surface/75 px-3.5 text-ink-quaternary backdrop-blur-md transition focus-within:border-line-strong focus-within:bg-surface sm:w-[230px]">
        <Search size={14} aria-hidden="true" />
        <input
          value={query}
          onChange={(event) => onQuery(event.target.value)}
          placeholder={t('schedules.searchPlaceholder')}
          className="min-w-0 flex-1 bg-transparent text-xs text-ink outline-none placeholder:text-ink-quaternary"
        />
        {query ? (
          <button
            type="button"
            onClick={() => onQuery('')}
            aria-label={t('schedules.clearSearch')}
            className="rounded-full p-0.5 text-ink-quaternary hover:text-ink"
          >
            <X size={12} />
          </button>
        ) : null}
      </label>
    </div>
  );
}

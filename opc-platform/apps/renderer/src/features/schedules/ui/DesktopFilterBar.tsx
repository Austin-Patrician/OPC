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
  currentZone: string;
}

export function DesktopFilterBar({
  filter,
  onFilter,
  counts,
  query,
  onQuery,
  currentZone,
}: DesktopFilterBarProps) {
  const { t } = useTranslation();
  const activeIndex = Math.max(
    0,
    FILTER_OPTIONS.findIndex((item) => item.id === filter),
  );

  return (
    <div className="mb-3.5 flex flex-wrap items-center justify-between gap-2.5">
      {/* Native Desktop Segmented Capsule aligned with tokens.css */}
      <div
        role="tablist"
        aria-label={t('schedules.title')}
        className="relative inline-flex h-8 w-full max-w-[360px] rounded-lg border border-line bg-surface-muted/75 p-0.5"
      >
        <span
          aria-hidden="true"
          className="absolute top-0.5 bottom-0.5 left-0.5 w-[calc((100%-4px)/4)] rounded-[6px] bg-surface shadow-[0_1px_2px_rgba(0,0,0,0.06)] transition-transform duration-300 ease-[cubic-bezier(0.32,0.72,0,1)]"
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

      <div className="flex w-full items-center gap-2 sm:w-auto">
        <span className="hidden rounded-md bg-surface-muted/80 px-2 py-1 font-mono text-3xs text-ink-quaternary lg:inline-flex">
          {currentZone}
        </span>
        <label className="flex h-8 w-full items-center gap-2 rounded-lg border border-line bg-surface px-2.5 text-ink-quaternary focus-within:border-accent sm:w-[240px]">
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
              className="rounded p-0.5 text-ink-quaternary hover:text-ink"
            >
              <X size={12} />
            </button>
          ) : null}
        </label>
      </div>
    </div>
  );
}

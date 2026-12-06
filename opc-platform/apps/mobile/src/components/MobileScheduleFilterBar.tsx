import { Search, X } from 'lucide-react';
import type { ScheduleFilter } from '@opc/shared/schedules';
import { hapticTap } from '../native/androidBridge';
import { useMobileI18n } from '../shared/mobileI18n';

const FILTER_OPTIONS: readonly { key: ScheduleFilter; labelZh: string; labelEn: string }[] = [
  { key: 'all', labelZh: '全部', labelEn: 'All' },
  { key: 'active', labelZh: '运行中', labelEn: 'Active' },
  { key: 'paused', labelZh: '已暂停', labelEn: 'Paused' },
  { key: 'finished', labelZh: '已结束', labelEn: 'Done' },
];

interface MobileScheduleFilterBarProps {
  filter: ScheduleFilter;
  onFilter: (next: ScheduleFilter) => void;
  counts: Record<ScheduleFilter, number>;
  searchOpen: boolean;
  onSearchOpen: (open: boolean) => void;
  query: string;
  onQuery: (next: string) => void;
}

export function MobileScheduleFilterBar({
  filter,
  onFilter,
  counts,
  searchOpen,
  onSearchOpen,
  query,
  onQuery,
}: MobileScheduleFilterBarProps) {
  const { isEn, t } = useMobileI18n();
  const activeIndex = Math.max(
    0,
    FILTER_OPTIONS.findIndex((item) => item.key === filter),
  );

  return (
    <div className="mt-4 flex items-center gap-2">
      {searchOpen ? (
        <label className="flex h-11 min-w-0 flex-1 items-center gap-2.5 rounded-full bg-[var(--m-surface)]/75 px-4 backdrop-blur-md ring-1 ring-[var(--m-border)] focus-within:ring-[var(--m-border-strong)]">
          <Search
            size={16}
            strokeWidth={1.75}
            className="shrink-0 text-[var(--m-ink-tertiary)]"
            aria-hidden="true"
          />
          <input
            type="search"
            autoFocus
            value={query}
            onChange={(e) => onQuery(e.target.value)}
            placeholder={t('搜索名称、指令或时区', 'Search title, prompt, or timezone')}
            aria-label={t('搜索定时计划', 'Search schedules')}
            className="h-full min-w-0 flex-1 bg-transparent text-[14px] text-[var(--m-ink)] outline-none placeholder:text-[var(--m-ink-quaternary)]"
          />
        </label>
      ) : (
        <div
          role="tablist"
          aria-label={t('定时计划状态筛选', 'Filter schedules by status')}
          className="relative flex h-11 min-w-0 flex-1 rounded-full border border-[var(--m-border)] bg-[var(--m-surface)]/75 p-1 backdrop-blur-md"
        >
          <span
            aria-hidden="true"
            className="absolute top-1 bottom-1 left-1 w-[calc((100%-8px)/4)] rounded-full bg-[var(--m-surface)] shadow-xs transition-transform duration-[380ms] ease-[cubic-bezier(0.32,0.72,0,1)]"
            style={{ transform: `translateX(${activeIndex * 100}%)` }}
          />
          {FILTER_OPTIONS.map((opt) => {
            const active = opt.key === filter;
            return (
              <button
                key={opt.key}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => {
                  void hapticTap('light');
                  onFilter(opt.key);
                }}
                className={`relative z-10 flex flex-1 basis-0 items-center justify-center gap-1 whitespace-nowrap text-[13px] transition-colors ${
                  active
                    ? 'font-medium text-[var(--m-ink)]'
                    : 'text-[var(--m-ink-secondary)]'
                }`}
              >
                <span>{isEn ? opt.labelEn : opt.labelZh}</span>
                <span className="text-[11px] tabular-nums text-[var(--m-ink-tertiary)]">
                  {counts[opt.key]}
                </span>
              </button>
            );
          })}
        </div>
      )}

      <button
        type="button"
        aria-label={searchOpen ? t('关闭搜索', 'Close search') : t('搜索计划', 'Search schedules')}
        onClick={() => {
          void hapticTap('light');
          if (searchOpen) onQuery('');
          onSearchOpen(!searchOpen);
        }}
        className="grid size-11 shrink-0 place-items-center rounded-full border border-[var(--m-border)] bg-[var(--m-surface)]/75 text-[var(--m-ink-secondary)] backdrop-blur-md transition-colors active:opacity-80"
      >
        {searchOpen ? <X size={18} strokeWidth={1.75} /> : <Search size={17} strokeWidth={1.75} />}
      </button>
    </div>
  );
}

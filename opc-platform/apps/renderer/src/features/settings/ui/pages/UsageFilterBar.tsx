import { useId } from 'react';
import { History, Search, X } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type { UsageStatus } from '@opc/shared/ipc';
import { cn } from '@/shared/lib/cn';
import { MultiSelect, type MultiSelectOption } from '@/shared/ui/MultiSelect';
import { ProviderMark } from '@/shared/ui/ProviderMark';
import {
  USAGE_STATUS_ORDER,
  USAGE_STATUS_STYLES,
  type ActiveUsageFilterChip,
  type UsageProviderItem,
} from './usageFilters';

export interface UsageAdvancedFiltersProps {
  providerItems: readonly UsageProviderItem[];
  selectedProviders: readonly string[];
  onProvidersChange: (next: string[]) => void;
  selectedStatuses: readonly UsageStatus[];
  onStatusesChange: (next: UsageStatus[]) => void;
  query: string;
  onQueryChange: (next: string) => void;
  onSubmitQuery: () => void;
  onClearQuery: () => void;
}

export function UsageAdvancedFilters({
  providerItems,
  selectedProviders,
  onProvidersChange,
  selectedStatuses,
  onStatusesChange,
  query,
  onQueryChange,
  onSubmitQuery,
  onClearQuery,
}: UsageAdvancedFiltersProps) {
  const { t } = useTranslation();
  const baseId = useId();
  const providerId = `${baseId}-providers`;
  const statusId = `${baseId}-statuses`;
  const queryId = `${baseId}-query`;

  const providerOptions: MultiSelectOption[] = providerItems.map((item) => ({
    value: item.id,
    label: item.label,
    ...(item.hint ? { hint: item.hint } : {}),
    keywords: item.id,
    icon:
      item.id === 'legacy-history' ? (
        <span
          aria-hidden="true"
          className="inline-flex size-[18px] items-center justify-center rounded-[4px] bg-surface-muted text-ink-tertiary"
        >
          <History className="size-3" />
        </span>
      ) : (
        <ProviderMark providerId={item.id} icon={item.icon} label={item.label} size="2xs" />
      ),
  }));

  const statusOptions: MultiSelectOption[] = USAGE_STATUS_ORDER.map((status) => ({
    value: status,
    label: t(`settings.usage.${status}`),
    icon: (
      <span
        aria-hidden="true"
        className={cn('inline-block size-2 rounded-full', USAGE_STATUS_STYLES[status].dot)}
      />
    ),
  }));

  return (
    <search>
      <form
        aria-label={t('settings.usage.filters')}
        onSubmit={(event) => {
          event.preventDefault();
          onSubmitQuery();
        }}
        className="rounded-xl border border-line bg-surface p-3.5 shadow-[0_1px_2px_rgba(0,0,0,0.03)]"
      >
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-12 sm:items-end">
          <div className="min-w-0 sm:col-span-4">
            <label
              htmlFor={providerId}
              className="mb-1.5 block text-3xs font-medium tracking-wide text-ink-tertiary uppercase"
            >
              {t('settings.usage.providers')}
            </label>
            <MultiSelect
              id={providerId}
              testId="usage-filter-providers"
              options={providerOptions}
              values={selectedProviders}
              onValuesChange={onProvidersChange}
              ariaLabel={t('settings.usage.providers')}
              placeholder={t('settings.usage.allProviders')}
              selectAllLabel={t('settings.usage.selectAll')}
              deselectAllLabel={t('settings.usage.deselectAll')}
              clearLabel={t('settings.usage.clearSelection')}
              selectedCountLabel={(selected, total) =>
                t('settings.usage.selectedCount', { selected, total })
              }
              formatManySummary={(first, count) =>
                t('settings.usage.selectedMany', { first, count })
              }
              emptyText={t('settings.usage.noFilterOptions')}
              minMenuWidth={250}
            />
          </div>

          <div className="min-w-0 sm:col-span-3">
            <label
              htmlFor={statusId}
              className="mb-1.5 block text-3xs font-medium tracking-wide text-ink-tertiary uppercase"
            >
              {t('settings.usage.statuses')}
            </label>
            <MultiSelect
              id={statusId}
              testId="usage-filter-statuses"
              searchable={false}
              options={statusOptions}
              values={selectedStatuses}
              onValuesChange={(next) => onStatusesChange(next as UsageStatus[])}
              ariaLabel={t('settings.usage.statuses')}
              placeholder={t('settings.usage.allStatuses')}
              selectAllLabel={t('settings.usage.selectAll')}
              deselectAllLabel={t('settings.usage.deselectAll')}
              clearLabel={t('settings.usage.clearSelection')}
              selectedCountLabel={(selected, total) =>
                t('settings.usage.selectedCount', { selected, total })
              }
              formatManySummary={(first, count) =>
                t('settings.usage.selectedMany', { first, count })
              }
              minMenuWidth={210}
            />
          </div>

          <div className="min-w-0 sm:col-span-5">
            <label
              htmlFor={queryId}
              className="mb-1.5 block text-3xs font-medium tracking-wide text-ink-tertiary uppercase"
            >
              {t('settings.usage.query')}
            </label>
            <div className="relative flex items-center">
              <Search
                aria-hidden="true"
                className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-ink-quaternary"
              />
              <input
                id={queryId}
                name="query"
                type="text"
                value={query}
                onChange={(event) => onQueryChange(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === 'Enter' && event.nativeEvent.isComposing) {
                    event.preventDefault();
                  }
                }}
                autoCorrect="off"
                autoCapitalize="none"
                spellCheck={false}
                enterKeyHint="search"
                placeholder={t('settings.usage.queryPlaceholder')}
                className={cn(
                  'h-9 w-full rounded-lg border border-line bg-surface pl-8 text-sm text-ink placeholder:text-ink-quaternary outline-none transition-[border-color,box-shadow] hover:border-line-strong focus-visible:border-accent focus-visible:ring-2 focus-visible:ring-accent/15',
                  query ? 'pr-8' : 'pr-3',
                )}
              />
              {query ? (
                <button
                  type="button"
                  onClick={onClearQuery}
                  aria-label={t('settings.usage.clearSelection')}
                  className="absolute top-1/2 right-1.5 inline-flex size-6 -translate-y-1/2 items-center justify-center rounded text-ink-quaternary transition-colors hover:bg-surface-hover hover:text-ink focus-visible:outline-2 focus-visible:outline-accent"
                >
                  <X className="size-3.5" aria-hidden="true" />
                </button>
              ) : null}
            </div>
          </div>
        </div>
      </form>
    </search>
  );
}

export function UsageActiveFiltersBar({
  chips,
  onRemoveChip,
  onClearAll,
}: {
  chips: readonly ActiveUsageFilterChip[];
  onRemoveChip: (chip: ActiveUsageFilterChip) => void;
  onClearAll: () => void;
}) {
  const { t } = useTranslation();
  if (chips.length === 0) return null;

  return (
    <div
      data-testid="usage-active-filters"
      className="flex flex-wrap items-center gap-1.5 rounded-xl border border-line/80 bg-surface-muted/35 px-3 py-2"
    >
      {chips.map((chip) => (
        <span
          key={chip.key}
          className="inline-flex max-w-full items-center gap-1.5 rounded-lg border border-line bg-surface py-0.5 pr-1 pl-2 text-xs text-ink shadow-[0_1px_1px_rgba(0,0,0,0.03)]"
        >
          {chip.kind === 'provider' ? (
            chip.providerId === 'legacy-history' ? (
              <History className="size-3 shrink-0 text-ink-tertiary" aria-hidden="true" />
            ) : (
              <ProviderMark
                providerId={chip.providerId}
                icon={chip.icon}
                label={chip.label}
                size="2xs"
              />
            )
          ) : chip.kind === 'status' ? (
            <span
              aria-hidden="true"
              className={cn('size-2 shrink-0 rounded-full', chip.dotClass)}
            />
          ) : (
            <Search className="size-3 shrink-0 text-ink-tertiary" aria-hidden="true" />
          )}
          <span className="text-ink-tertiary">{chip.categoryLabel}:</span>
          <span className="max-w-[12rem] truncate font-medium text-ink" title={chip.label}>
            {chip.label}
          </span>
          <button
            type="button"
            onClick={() => onRemoveChip(chip)}
            aria-label={t('settings.usage.removeFilter', {
              label: `${chip.categoryLabel}: ${chip.label}`,
            })}
            className="inline-flex size-6 shrink-0 items-center justify-center rounded-md text-ink-quaternary transition-colors hover:bg-surface-hover hover:text-ink focus-visible:outline-2 focus-visible:outline-accent"
          >
            <X className="size-3" aria-hidden="true" />
          </button>
        </span>
      ))}

      <button
        type="button"
        onClick={onClearAll}
        className="ml-auto inline-flex min-h-6 items-center rounded-md px-2 text-xs font-medium text-ink-tertiary transition-colors hover:bg-surface-hover hover:text-ink focus-visible:outline-2 focus-visible:outline-accent"
      >
        {t('settings.usage.clearAllFilters')}
      </button>
    </div>
  );
}

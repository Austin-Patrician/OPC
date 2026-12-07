import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
} from 'react';
import { createPortal } from 'react-dom';
import { Check, ChevronDown, Search, X } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { cn } from '@/shared/lib/cn';
import {
  getSelectMenuPosition,
  nextSelectIndex,
  SELECT_POPOVER_SURFACE_CLASS,
  SELECT_TRIGGER_BASE_CLASS,
  SELECT_TRIGGER_SIZES,
  shouldShowSelectSearch,
  type SelectSize,
} from './Select';

export interface MultiSelectOption {
  value: string;
  label: string;
  /** Secondary helper text (such as raw id) shown subtly and included in search matching. */
  hint?: string;
  /** Extra search terms matched without displaying them in the option row. */
  keywords?: string;
  /** Leading icon or status marker rendered in both option rows and single-selection summary. */
  icon?: ReactNode;
  disabled?: boolean;
}

export interface MultiSelectProps {
  id?: string;
  options: readonly MultiSelectOption[];
  values: readonly string[];
  onValuesChange: (next: string[]) => void;
  ariaLabel: string;
  placeholder: string;
  selectAllLabel: string;
  deselectAllLabel: string;
  clearLabel: string;
  selectedCountLabel: (selected: number, total: number) => string;
  formatManySummary: (firstLabel: string, count: number) => string;
  emptyText?: string;
  disabled?: boolean;
  className?: string;
  size?: SelectSize;
  searchable?: boolean | 'auto';
  minMenuWidth?: number;
  testId?: string;
}

/** Filters multi-select options across label, secondary hint, keywords, and raw value. */
export function filterMultiSelectOptions<T extends Pick<MultiSelectOption, 'value' | 'label' | 'hint' | 'keywords'>>(
  options: readonly T[],
  query: string,
): readonly T[] {
  const needle = query.trim().toLocaleLowerCase();
  if (!needle) return options;
  return options.filter((option) =>
    [option.label, option.hint, option.keywords, option.value]
      .filter(Boolean)
      .some((field) => field!.toLocaleLowerCase().includes(needle)),
  );
}

/** Toggles one option value while keeping selection aligned with canonical option ordering. */
export function toggleMultiSelectValue(
  selected: readonly string[],
  value: string,
  orderedOptions?: readonly Pick<MultiSelectOption, 'value'>[],
): string[] {
  const next = new Set(selected);
  if (next.has(value)) next.delete(value);
  else next.add(value);
  if (!orderedOptions) return [...next];
  const ordered = orderedOptions
    .map((option) => option.value)
    .filter((candidate) => next.has(candidate));
  for (const extra of next) {
    if (!ordered.includes(extra)) ordered.push(extra);
  }
  return ordered;
}

/** Returns true when at least one enabled option exists and every enabled option is selected. */
export function areAllMultiSelectOptionsSelected(
  selected: readonly string[],
  options: readonly Pick<MultiSelectOption, 'value' | 'disabled'>[],
): boolean {
  const enabled = options.filter((option) => !option.disabled);
  if (enabled.length === 0) return false;
  const set = new Set(selected);
  return enabled.every((option) => set.has(option.value));
}

/** Toggles all currently visible enabled options without dropping hidden selected values. */
export function toggleAllVisibleMultiSelectOptions(
  selected: readonly string[],
  visibleOptions: readonly Pick<MultiSelectOption, 'value' | 'disabled'>[],
  orderedOptions?: readonly Pick<MultiSelectOption, 'value'>[],
): string[] {
  const enabledVisible = visibleOptions.filter((option) => !option.disabled);
  if (enabledVisible.length === 0) return [...selected];
  const next = new Set(selected);
  const allSelected = enabledVisible.every((option) => next.has(option.value));
  for (const option of enabledVisible) {
    if (allSelected) next.delete(option.value);
    else next.add(option.value);
  }
  if (!orderedOptions) return [...next];
  const ordered = orderedOptions
    .map((option) => option.value)
    .filter((candidate) => next.has(candidate));
  for (const extra of next) {
    if (!ordered.includes(extra)) ordered.push(extra);
  }
  return ordered;
}

/** Formats concise trigger label and resolves selected option metadata. */
export function summarizeMultiSelectSelection<T extends MultiSelectOption>(
  selected: readonly string[],
  options: readonly T[],
  placeholder: string,
  formatManySummary: (firstLabel: string, count: number) => string,
): {
  count: number;
  selectedOptions: T[];
  firstSelected?: T;
  summaryText: string;
} {
  if (selected.length === 0) {
    return { count: 0, selectedOptions: [], summaryText: placeholder };
  }
  const byValue = new Map(options.map((option) => [option.value, option]));
  const selectedOptions = selected.map(
    (value) => byValue.get(value) ?? ({ value, label: value } as T),
  );
  const firstSelected = selectedOptions[0]!;
  return {
    count: selectedOptions.length,
    selectedOptions,
    firstSelected,
    summaryText:
      selectedOptions.length === 1
        ? firstSelected.label
        : formatManySummary(firstSelected.label, selectedOptions.length),
  };
}

export function MultiSelect({
  id,
  options,
  values,
  onValuesChange,
  ariaLabel,
  placeholder,
  selectAllLabel,
  deselectAllLabel,
  clearLabel,
  selectedCountLabel,
  formatManySummary,
  emptyText,
  disabled = false,
  className,
  size = 'large',
  searchable = 'auto',
  minMenuWidth = 232,
  testId,
}: MultiSelectProps) {
  const { t } = useTranslation();
  const generatedId = useId();
  const listboxId = `multiselect-listbox-${generatedId}`;
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const activeOptionRef = useRef<HTMLDivElement>(null);
  const typeaheadRef = useRef('');
  const typeaheadTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [activeIndex, setActiveIndex] = useState(-1);
  const [position, setPosition] = useState<ReturnType<typeof getSelectMenuPosition> | null>(null);

  const selectedSet = useMemo(() => new Set(values), [values]);
  const hasSearch = shouldShowSelectSearch(options.length, searchable);
  const visibleOptions = useMemo(
    () => filterMultiSelectOptions(options, query),
    [options, query],
  );
  const enabledOptions = useMemo(
    () => visibleOptions.filter((option) => !option.disabled),
    [visibleOptions],
  );
  const activeOption = enabledOptions[activeIndex];
  const allVisibleSelected = useMemo(
    () => areAllMultiSelectOptionsSelected(values, visibleOptions),
    [values, visibleOptions],
  );
  const summary = useMemo(
    () => summarizeMultiSelectSelection(values, options, placeholder, formatManySummary),
    [values, options, placeholder, formatManySummary],
  );

  const close = (restoreFocus = true) => {
    setOpen(false);
    setQuery('');
    setActiveIndex(-1);
    if (restoreFocus) requestAnimationFrame(() => triggerRef.current?.focus());
  };

  const moveFocusFromSearch = (backwards: boolean) => {
    const trigger = triggerRef.current;
    if (!trigger) return;
    const focusable = Array.from(
      document.querySelectorAll<HTMLElement>(
        'button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), a[href], [tabindex]:not([tabindex="-1"])',
      ),
    ).filter(
      (element) => !menuRef.current?.contains(element) && element.getClientRects().length > 0,
    );
    const index = focusable.indexOf(trigger);
    const target = focusable[index + (backwards ? -1 : 1)] ?? trigger;
    close(false);
    requestAnimationFrame(() => target.focus());
  };

  const updatePosition = useCallback(() => {
    const trigger = triggerRef.current;
    if (!trigger) return;
    const rect = trigger.getBoundingClientRect();
    setPosition(
      getSelectMenuPosition(
        rect,
        document.documentElement.clientWidth,
        window.innerHeight,
        minMenuWidth,
      ),
    );
  }, [minMenuWidth]);

  const openMenu = (direction: 'first' | 'last' = 'first') => {
    if (disabled || open) return;
    setQuery('');
    const enabledAll = options.filter((option) => !option.disabled);
    const firstSelectedIndex = enabledAll.findIndex((option) => selectedSet.has(option.value));
    setActiveIndex(
      direction === 'last'
        ? Math.max(0, enabledAll.length - 1)
        : firstSelectedIndex >= 0
          ? firstSelectedIndex
          : enabledAll.length > 0
            ? 0
            : -1,
    );
    updatePosition();
    setOpen(true);
  };

  const toggleOption = (option: MultiSelectOption) => {
    if (option.disabled) return;
    onValuesChange(toggleMultiSelectValue(values, option.value, options));
  };

  const moveActive = (delta: number) => {
    if (enabledOptions.length === 0) return;
    setActiveIndex((current) => nextSelectIndex(current, delta, enabledOptions.length));
  };

  useEffect(() => {
    if (!open) return;
    updatePosition();
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Node;
      if (!triggerRef.current?.contains(target) && !menuRef.current?.contains(target)) {
        close(false);
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        close();
      }
    };
    const onViewportChange = () => updatePosition();
    document.addEventListener('pointerdown', onPointerDown, true);
    window.addEventListener('keydown', onKeyDown, true);
    window.addEventListener('resize', onViewportChange);
    window.addEventListener('scroll', onViewportChange, true);
    const observer =
      typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(onViewportChange);
    if (triggerRef.current) observer?.observe(triggerRef.current);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown, true);
      window.removeEventListener('keydown', onKeyDown, true);
      window.removeEventListener('resize', onViewportChange);
      window.removeEventListener('scroll', onViewportChange, true);
      observer?.disconnect();
    };
  }, [open, updatePosition]);

  useEffect(() => {
    if (!open) return;
    if (hasSearch) searchRef.current?.focus();
  }, [open, hasSearch]);

  useEffect(() => {
    if (activeIndex >= enabledOptions.length) {
      setActiveIndex(enabledOptions.length > 0 ? enabledOptions.length - 1 : -1);
    }
  }, [activeIndex, enabledOptions.length]);

  useEffect(() => {
    activeOptionRef.current?.scrollIntoView({ block: 'nearest' });
  }, [activeIndex, query, open]);

  useEffect(
    () => () => {
      if (typeaheadTimerRef.current) clearTimeout(typeaheadTimerRef.current);
    },
    [],
  );

  const onListKeyDown = (event: ReactKeyboardEvent<HTMLElement>, fromSearch = false) => {
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      moveActive(1);
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      moveActive(-1);
    } else if (event.key === 'Home') {
      event.preventDefault();
      if (enabledOptions.length > 0) setActiveIndex(0);
    } else if (event.key === 'End') {
      event.preventDefault();
      if (enabledOptions.length > 0) setActiveIndex(enabledOptions.length - 1);
    } else if (event.key === 'Enter' || (!fromSearch && event.key === ' ')) {
      if (fromSearch && event.nativeEvent.isComposing) return;
      event.preventDefault();
      if (activeOption) toggleOption(activeOption);
    } else if (event.key === 'Tab') {
      close(false);
    } else if (
      !fromSearch &&
      !hasSearch &&
      event.key.length === 1 &&
      !event.ctrlKey &&
      !event.metaKey &&
      !event.altKey
    ) {
      typeaheadRef.current += event.key.toLocaleLowerCase();
      const match = enabledOptions.findIndex((option) =>
        option.label.toLocaleLowerCase().startsWith(typeaheadRef.current),
      );
      if (match >= 0) setActiveIndex(match);
      if (typeaheadTimerRef.current) clearTimeout(typeaheadTimerRef.current);
      typeaheadTimerRef.current = setTimeout(() => {
        typeaheadRef.current = '';
      }, 700);
    }
  };

  const menu =
    open && position && typeof document !== 'undefined'
      ? createPortal(
          <div
            ref={menuRef}
            style={{
              position: 'fixed',
              left: position.left,
              width: position.width,
              maxHeight: position.maxHeight,
              ...(position.top !== undefined ? { top: position.top } : { bottom: position.bottom }),
            }}
            className={SELECT_POPOVER_SURFACE_CLASS}
          >
            {hasSearch ? (
              <div className="flex shrink-0 items-center gap-2 border-b border-line px-2.5 py-1.5">
                <Search className="size-3.5 shrink-0 text-ink-quaternary" aria-hidden="true" />
                <input
                  ref={searchRef}
                  role="combobox"
                  aria-label={t('common.search')}
                  aria-autocomplete="list"
                  aria-expanded="true"
                  aria-controls={listboxId}
                  aria-activedescendant={
                    activeOption ? `${listboxId}-option-${activeIndex}` : undefined
                  }
                  value={query}
                  onChange={(event) => {
                    setQuery(event.target.value);
                    setActiveIndex(0);
                  }}
                  onKeyDown={(event) => {
                    if (
                      event.key === 'ArrowDown' ||
                      event.key === 'ArrowUp' ||
                      event.key === 'Home' ||
                      event.key === 'End' ||
                      event.key === 'Enter'
                    ) {
                      onListKeyDown(event, true);
                    } else if (event.key === 'Tab') {
                      event.preventDefault();
                      moveFocusFromSearch(event.shiftKey);
                    }
                  }}
                  placeholder={t('common.search')}
                  className="h-6 min-w-0 flex-1 bg-transparent text-sm text-ink outline-none placeholder:text-ink-quaternary"
                />
                {query ? (
                  <button
                    type="button"
                    onClick={() => setQuery('')}
                    aria-label={clearLabel}
                    className="inline-flex size-6 shrink-0 items-center justify-center rounded text-ink-quaternary transition-colors hover:text-ink"
                  >
                    <X className="size-3" aria-hidden="true" />
                  </button>
                ) : null}
              </div>
            ) : null}

            <div className="flex shrink-0 items-center justify-between gap-2 border-b border-line/80 bg-surface-muted/30 px-2.5 py-1.5 text-3xs">
              <span className="truncate font-medium text-ink-tertiary tabular-nums">
                {selectedCountLabel(summary.count, options.length)}
              </span>
              <div className="flex shrink-0 items-center gap-1">
                <button
                  type="button"
                  disabled={enabledOptions.length === 0}
                  onClick={() =>
                    onValuesChange(
                      toggleAllVisibleMultiSelectOptions(values, visibleOptions, options),
                    )
                  }
                  className="rounded px-1.5 py-0.5 font-medium text-accent-ink transition-colors hover:bg-accent-soft disabled:cursor-not-allowed disabled:opacity-40"
                >
                  {allVisibleSelected ? deselectAllLabel : selectAllLabel}
                </button>
                {values.length > 0 ? (
                  <button
                    type="button"
                    onClick={() => onValuesChange([])}
                    className="rounded px-1.5 py-0.5 font-medium text-ink-tertiary transition-colors hover:bg-surface-hover hover:text-ink"
                  >
                    {clearLabel}
                  </button>
                ) : null}
              </div>
            </div>

            <div
              id={listboxId}
              role="listbox"
              aria-label={ariaLabel}
              aria-multiselectable="true"
              aria-activedescendant={
                activeOption ? `${listboxId}-option-${activeIndex}` : undefined
              }
              onKeyDown={(event) => onListKeyDown(event)}
              tabIndex={-1}
              className="min-h-0 overflow-y-auto py-0.5 outline-none"
            >
              {visibleOptions.map((option) => {
                const enabledIndex = enabledOptions.findIndex(
                  (entry) => entry.value === option.value,
                );
                const selected = selectedSet.has(option.value);
                const active = enabledIndex === activeIndex;
                return (
                  <div
                    key={option.value}
                    ref={active ? activeOptionRef : undefined}
                    id={enabledIndex >= 0 ? `${listboxId}-option-${enabledIndex}` : undefined}
                    role="option"
                    aria-selected={selected}
                    aria-disabled={option.disabled || undefined}
                    title={option.hint ? `${option.label} (${option.hint})` : option.label}
                    onMouseMove={() => {
                      if (enabledIndex >= 0) setActiveIndex(enabledIndex);
                    }}
                    onClick={() => toggleOption(option)}
                    className={cn(
                      'flex min-h-8 w-full items-center gap-2 px-2.5 py-1 text-left text-sm transition-colors',
                      active ? 'bg-surface-hover text-ink' : 'text-ink-secondary',
                      option.disabled
                        ? 'cursor-not-allowed opacity-40'
                        : 'cursor-pointer hover:bg-surface-hover hover:text-ink',
                    )}
                  >
                    <span
                      aria-hidden="true"
                      className={cn(
                        'inline-flex size-4 shrink-0 items-center justify-center rounded-[4px] border transition-colors',
                        selected
                          ? 'border-accent bg-accent text-white'
                          : 'border-line-strong bg-surface',
                      )}
                    >
                      {selected ? <Check className="size-3 stroke-[2.5]" /> : null}
                    </span>
                    {option.icon ? <span className="shrink-0">{option.icon}</span> : null}
                    <span className="min-w-0 flex-1 truncate font-medium text-ink">
                      {option.label}
                    </span>
                    {option.hint && option.hint !== option.label ? (
                      <span className="max-w-[7rem] shrink-0 truncate font-mono text-3xs text-ink-quaternary">
                        {option.hint}
                      </span>
                    ) : null}
                  </div>
                );
              })}
              {visibleOptions.length === 0 ? (
                <p className="px-3 py-3 text-center text-xs text-ink-tertiary">
                  {emptyText || t('common.noOptions')}
                </p>
              ) : null}
            </div>
          </div>,
          document.body,
        )
      : null;

  const hasClearButton = summary.count > 0 && !disabled;

  return (
    <div className="relative flex w-full min-w-0 items-center">
      <button
        id={id}
        ref={triggerRef}
        type="button"
        role={hasSearch ? undefined : 'combobox'}
        aria-label={ariaLabel}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? listboxId : undefined}
        aria-activedescendant={
          open && !hasSearch && activeOption ? `${listboxId}-option-${activeIndex}` : undefined
        }
        disabled={disabled}
        data-testid={testId}
        onClick={() => (open ? close(false) : openMenu())}
        onKeyDown={(event) => {
          if (open) {
            onListKeyDown(event);
            return;
          }
          if (event.key === 'ArrowDown') {
            event.preventDefault();
            openMenu();
          } else if (event.key === 'ArrowUp') {
            event.preventDefault();
            openMenu('last');
          }
        }}
        className={cn(
          SELECT_TRIGGER_BASE_CLASS,
          SELECT_TRIGGER_SIZES[size],
          'rounded-lg',
          hasClearButton && 'pr-14',
          summary.count > 0 && 'border-accent/40 bg-accent-soft/20',
          className,
        )}
      >
        {summary.count === 1 && summary.firstSelected?.icon ? (
          <span className="shrink-0">{summary.firstSelected.icon}</span>
        ) : null}
        <span
          className={cn(
            'min-w-0 flex-1 truncate',
            summary.count === 0 ? 'text-ink-tertiary' : 'font-medium text-ink',
          )}
        >
          {summary.summaryText}
        </span>
        {summary.count > 1 ? (
          <span className="inline-flex h-4 min-w-4 shrink-0 items-center justify-center rounded-full bg-accent px-1 text-[10px] font-semibold text-white tabular-nums">
            {summary.count}
          </span>
        ) : null}
        {!hasClearButton ? (
          <ChevronDown
            aria-hidden="true"
            className={cn(
              'size-3.5 shrink-0 text-ink-quaternary transition-transform',
              open && 'rotate-180',
            )}
          />
        ) : (
          <ChevronDown
            aria-hidden="true"
            className={cn(
              'pointer-events-none absolute top-1/2 right-2.5 size-3.5 -translate-y-1/2 text-ink-quaternary transition-transform',
              open && 'rotate-180',
            )}
          />
        )}
      </button>

      {hasClearButton ? (
        <button
          type="button"
          onClick={(event) => {
            event.stopPropagation();
            onValuesChange([]);
          }}
          aria-label={clearLabel}
          className="absolute top-1/2 right-7 inline-flex size-6 -translate-y-1/2 items-center justify-center rounded text-ink-quaternary transition-colors hover:bg-surface-hover hover:text-ink focus-visible:outline-2 focus-visible:outline-accent"
        >
          <X className="size-3" aria-hidden="true" />
        </button>
      ) : null}

      {menu}
    </div>
  );
}

import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { ChevronDown, ChevronLeft, ChevronRight } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type {
  RealtimeFlow,
  RealtimeFlowCheckOutcome,
  RealtimeFlowCheckRecord,
  RealtimeFlowTriggerRecord,
} from '@opc/shared/domain';
import { cn } from '@/shared/lib/cn';
import { formatSampleValue } from '../lib/realtimeTemplates';

interface RealtimeHistorySectionProps {
  flow: RealtimeFlow;
  checks: readonly RealtimeFlowCheckRecord[];
  triggers: readonly RealtimeFlowTriggerRecord[];
  locale: string;
}

type HistoryTab = 'checks' | 'triggers';
type CheckFilter = 'all' | 'triggered' | 'error';

export const HISTORY_PREVIEW_LIMIT = 5;
export const HISTORY_PAGE_SIZE = 10;
const STRIP_COUNT = 30;

function checkOutcomeBadgeClass(outcome: RealtimeFlowCheckOutcome): string {
  switch (outcome) {
    case 'triggered':
      return 'border-success/30 bg-success/10 text-success';
    case 'sampled':
      return 'border-line/80 bg-surface-muted/65 text-ink-secondary';
    case 'not_modified':
      return 'border-line/70 bg-surface-muted/40 text-ink-tertiary';
    case 'error':
      return 'border-danger/35 bg-danger/10 text-danger';
  }
}

function checkStripBarStyle(outcome: RealtimeFlowCheckOutcome): { colorCls: string; heightCls: string } {
  switch (outcome) {
    case 'triggered':
      return { colorCls: 'bg-success', heightCls: 'h-full' };
    case 'error':
      return { colorCls: 'bg-danger', heightCls: 'h-full' };
    case 'sampled':
      return { colorCls: 'bg-accent/55', heightCls: 'h-[65%]' };
    case 'not_modified':
      return { colorCls: 'bg-ink-quaternary/35', heightCls: 'h-[38%]' };
  }
}

interface PaginationMeta {
  total: number;
  totalPages: number;
  safePage: number;
  startIndex: number;
  endIndex: number;
  isPaginated: boolean;
}

interface PaginatedResult<T> extends PaginationMeta {
  visible: readonly T[];
}

export function paginateHistoryItems<T>(
  items: readonly T[],
  expanded: boolean,
  page: number,
  previewLimit = HISTORY_PREVIEW_LIMIT,
  pageSize = HISTORY_PAGE_SIZE,
): PaginatedResult<T> {
  const total = items.length;
  if (!expanded || total <= previewLimit) {
    const visible = items.slice(0, previewLimit);
    return {
      visible,
      total,
      totalPages: 1,
      safePage: 1,
      startIndex: total === 0 ? 0 : 1,
      endIndex: visible.length,
      isPaginated: false,
    };
  }

  if (total <= pageSize) {
    return {
      visible: items,
      total,
      totalPages: 1,
      safePage: 1,
      startIndex: 1,
      endIndex: total,
      isPaginated: false,
    };
  }

  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const safePage = Math.min(Math.max(1, page), totalPages);
  const start = (safePage - 1) * pageSize;
  const visible = items.slice(start, start + pageSize);
  return {
    visible,
    total,
    totalPages,
    safePage,
    startIndex: start + 1,
    endIndex: start + visible.length,
    isPaginated: true,
  };
}

function formatCheckInlinePreview(item: RealtimeFlowCheckRecord): string | null {
  if (item.error) return item.error;
  if (item.reasons && item.reasons.length > 0) return item.reasons[0]!;
  if (!item.sample) return null;
  const entries = Object.entries(item.sample);
  if (entries.length === 0) return null;
  const [key, val] = entries[0]!;
  const extra = entries.length > 1 ? ` +${entries.length - 1}` : '';
  return `${key}: ${formatSampleValue(val, { compact: true })}${extra}`;
}

function CheckHeartbeatStrip({
  checks,
  locale,
}: {
  checks: readonly RealtimeFlowCheckRecord[];
  locale: string;
}) {
  const { t } = useTranslation();
  const recent = checks.slice(0, STRIP_COUNT).reverse();
  const slotCount = Math.min(STRIP_COUNT, Math.max(12, recent.length));
  const emptyCount = Math.max(0, slotCount - recent.length);

  let triggeredCount = 0;
  let errorCount = 0;
  let sampledCount = 0;
  let notModifiedCount = 0;
  for (const item of checks) {
    if (item.outcome === 'triggered') triggeredCount += 1;
    else if (item.outcome === 'error') errorCount += 1;
    else if (item.outcome === 'not_modified') notModifiedCount += 1;
    else sampledCount += 1;
  }

  return (
    <div className="mb-2.5 rounded-xl border border-line/80 bg-surface p-3">
      <div className="flex h-7 w-full items-end gap-[3px]" aria-hidden="true">
        {Array.from({ length: emptyCount }).map((_, idx) => (
          <span
            key={`empty-${idx}`}
            className="h-[3px] flex-1 rounded-[2px] bg-line-strong/70"
          />
        ))}
        {recent.map((item) => {
          const style = checkStripBarStyle(item.outcome);
          const timeText = new Date(item.checkedAt).toLocaleTimeString(locale, { hour12: false });
          return (
            <span
              key={item.id}
              title={`${timeText} · ${t(`realtime.checkOutcome.${item.outcome}`)}`}
              className={cn('flex-1 rounded-[2px]', style.heightCls, style.colorCls)}
            />
          );
        })}
      </div>

      <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-3xs text-ink-quaternary">
        <span>{t('realtime.historyStrip.earlier')}</span>
        <span className="flex flex-wrap items-center gap-2.5 tabular-nums">
          {triggeredCount > 0 ? (
            <span className="inline-flex items-center gap-1 text-success">
              <span className="size-1.5 rounded-full bg-success" />
              {t('realtime.checkOutcome.triggered')} {triggeredCount}
            </span>
          ) : null}
          {sampledCount > 0 ? (
            <span className="inline-flex items-center gap-1">
              <span className="size-1.5 rounded-full bg-accent/65" />
              {t('realtime.checkOutcome.sampled')} {sampledCount}
            </span>
          ) : null}
          {notModifiedCount > 0 ? (
            <span className="inline-flex items-center gap-1">
              <span className="size-1.5 rounded-full bg-ink-quaternary/45" />
              304 {notModifiedCount}
            </span>
          ) : null}
          {errorCount > 0 ? (
            <span className="inline-flex items-center gap-1 text-danger">
              <span className="size-1.5 rounded-full bg-danger" />
              {t('realtime.checkOutcome.error')} {errorCount}
            </span>
          ) : null}
        </span>
        <span>{t('realtime.historyStrip.latest')}</span>
      </div>
    </div>
  );
}

function HistoryPaginationFooter({
  expanded,
  pagination,
  onToggleExpand,
  onPageChange,
}: {
  expanded: boolean;
  pagination: PaginationMeta;
  onToggleExpand: () => void;
  onPageChange: (nextPage: number) => void;
}) {
  const { t } = useTranslation();
  if (pagination.total <= HISTORY_PREVIEW_LIMIT) return null;

  if (!expanded) {
    const label =
      pagination.total <= HISTORY_PAGE_SIZE
        ? t('realtime.historyPagination.expandSmall', { count: pagination.total })
        : t('realtime.historyPagination.expandPaginated', { count: pagination.total });
    return (
      <button
        type="button"
        aria-expanded={false}
        onClick={onToggleExpand}
        className="mt-2.5 inline-flex h-8 w-full items-center justify-center gap-1.5 rounded-xl border border-line bg-surface px-3 text-xs font-medium text-ink-secondary transition hover:border-line-strong hover:text-ink"
      >
        <ChevronDown size={13} aria-hidden="true" />
        <span>{label}</span>
      </button>
    );
  }

  return (
    <div className="mt-2.5 space-y-2">
      {pagination.isPaginated ? (
        <div className="flex items-center justify-between gap-2 rounded-xl border border-line/75 bg-surface px-3 py-1.5 text-3xs">
          <span className="font-mono text-ink-tertiary tabular-nums">
            {t('realtime.historyPagination.rangeSummary', {
              start: pagination.startIndex,
              end: pagination.endIndex,
              total: pagination.total,
            })}
          </span>
          <div className="flex items-center gap-1">
            <button
              type="button"
              disabled={pagination.safePage <= 1}
              onClick={() => onPageChange(pagination.safePage - 1)}
              aria-label={t('realtime.historyPagination.prevPage')}
              className="inline-flex h-7 items-center gap-0.5 rounded-lg border border-line bg-surface-muted/45 px-2 text-3xs font-medium text-ink-secondary transition hover:border-line-strong hover:text-ink disabled:cursor-not-allowed disabled:opacity-40"
            >
              <ChevronLeft size={12} aria-hidden="true" />
              <span>{t('realtime.historyPagination.prevPage')}</span>
            </button>
            <span className="min-w-10 text-center font-mono text-ink-secondary tabular-nums">
              {pagination.safePage}/{pagination.totalPages}
            </span>
            <button
              type="button"
              disabled={pagination.safePage >= pagination.totalPages}
              onClick={() => onPageChange(pagination.safePage + 1)}
              aria-label={t('realtime.historyPagination.nextPage')}
              className="inline-flex h-7 items-center gap-0.5 rounded-lg border border-line bg-surface-muted/45 px-2 text-3xs font-medium text-ink-secondary transition hover:border-line-strong hover:text-ink disabled:cursor-not-allowed disabled:opacity-40"
            >
              <span>{t('realtime.historyPagination.nextPage')}</span>
              <ChevronRight size={12} aria-hidden="true" />
            </button>
          </div>
        </div>
      ) : null}

      <button
        type="button"
        aria-expanded={true}
        onClick={onToggleExpand}
        className="inline-flex h-8 w-full items-center justify-center gap-1.5 rounded-xl border border-line bg-surface px-3 text-xs font-medium text-ink-secondary transition hover:border-line-strong hover:text-ink"
      >
        <ChevronDown size={13} aria-hidden="true" className="rotate-180" />
        <span>{t('realtime.historyPagination.collapseToLatest', { count: HISTORY_PREVIEW_LIMIT })}</span>
      </button>
    </div>
  );
}

/** Tabbed check log & trigger history with heartbeat strip, quick filters, and default-collapsed pagination. */
export function RealtimeHistorySection({
  flow,
  checks,
  triggers,
  locale,
}: RealtimeHistorySectionProps) {
  const { t } = useTranslation();
  const isZh = locale.startsWith('zh');
  const checksTabId = useId();
  const triggersTabId = useId();
  const checksTabRef = useRef<HTMLButtonElement | null>(null);
  const triggersTabRef = useRef<HTMLButtonElement | null>(null);

  const [tabOverrideByFlow, setTabOverrideByFlow] = useState<Record<string, HistoryTab>>({});
  const [checkFilter, setCheckFilter] = useState<CheckFilter>('all');
  const [checksExpanded, setChecksExpanded] = useState(false);
  const [checksPage, setChecksPage] = useState(1);
  const [triggersExpanded, setTriggersExpanded] = useState(false);
  const [triggersPage, setTriggersPage] = useState(1);
  const [rowDetailsOpen, setRowDetailsOpen] = useState<Record<string, boolean>>({});

  useEffect(() => {
    setCheckFilter('all');
    setChecksExpanded(false);
    setChecksPage(1);
    setTriggersExpanded(false);
    setTriggersPage(1);
    setRowDetailsOpen({});
  }, [flow.id]);

  const activeTab: HistoryTab =
    tabOverrideByFlow[flow.id] ?? (triggers.length > 0 ? 'triggers' : 'checks');

  const selectTab = (next: HistoryTab) => {
    setTabOverrideByFlow((prev) => ({ ...prev, [flow.id]: next }));
  };

  const handleTabKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === 'ArrowRight' || event.key === 'End') {
      event.preventDefault();
      selectTab('triggers');
      triggersTabRef.current?.focus();
    } else if (event.key === 'ArrowLeft' || event.key === 'Home') {
      event.preventDefault();
      selectTab('checks');
      checksTabRef.current?.focus();
    }
  };

  const checkFilterCounts = useMemo(() => {
    let triggered = 0;
    let error = 0;
    for (const item of checks) {
      if (item.outcome === 'triggered') triggered += 1;
      else if (item.outcome === 'error') error += 1;
    }
    return { all: checks.length, triggered, error };
  }, [checks]);

  const filteredChecks = useMemo(() => {
    if (checkFilter === 'all') return checks;
    return checks.filter((item) => item.outcome === checkFilter);
  }, [checkFilter, checks]);

  const checksPagination = useMemo(
    () => paginateHistoryItems(filteredChecks, checksExpanded, checksPage),
    [checksExpanded, checksPage, filteredChecks],
  );

  const triggersPagination = useMemo(
    () => paginateHistoryItems(triggers, triggersExpanded, triggersPage),
    [triggers, triggersExpanded, triggersPage],
  );

  return (
    <div className="mt-5">
      {/* Accessible History Tablist */}
      <div className="mb-2.5 flex items-center justify-between gap-2">
        <div
          role="tablist"
          aria-label={t('realtime.checkHistory')}
          onKeyDown={handleTabKeyDown}
          className="inline-flex items-center gap-1 rounded-full border border-line/75 bg-surface-muted/60 p-0.5"
        >
          <button
            ref={checksTabRef}
            id={checksTabId}
            type="button"
            role="tab"
            tabIndex={activeTab === 'checks' ? 0 : -1}
            aria-selected={activeTab === 'checks'}
            onClick={() => selectTab('checks')}
            className={cn(
              'inline-flex h-7 items-center gap-1 rounded-full border px-2.5 text-3xs transition',
              activeTab === 'checks'
                ? 'border-line/85 bg-surface font-medium text-ink shadow-xs'
                : 'border-transparent text-ink-tertiary hover:text-ink',
            )}
          >
            <span>{t('realtime.checkHistory')}</span>
            <span className="font-mono text-[10px] text-ink-quaternary tabular-nums">
              {checks.length}
            </span>
          </button>
          <button
            ref={triggersTabRef}
            id={triggersTabId}
            type="button"
            role="tab"
            tabIndex={activeTab === 'triggers' ? 0 : -1}
            aria-selected={activeTab === 'triggers'}
            onClick={() => selectTab('triggers')}
            className={cn(
              'inline-flex h-7 items-center gap-1 rounded-full border px-2.5 text-3xs transition',
              activeTab === 'triggers'
                ? 'border-line/85 bg-surface font-medium text-ink shadow-xs'
                : 'border-transparent text-ink-tertiary hover:text-ink',
            )}
          >
            <span>{t('realtime.triggerHistory')}</span>
            <span className="font-mono text-[10px] text-ink-quaternary tabular-nums">
              {triggers.length}
            </span>
          </button>
        </div>
      </div>

      {activeTab === 'checks' ? (
        <div role="tabpanel" aria-labelledby={checksTabId}>
          {checks.length === 0 ? (
            <p className="rounded-xl border border-line/70 bg-surface/60 px-3.5 py-3 text-xs text-ink-quaternary">
              {flow.status === 'paused'
                ? t('realtime.noChecksYetPaused')
                : t('realtime.noChecksYetActive')}
            </p>
          ) : (
            <>
              <CheckHeartbeatStrip checks={checks} locale={locale} />

              {/* Quick Outcome Filters */}
              <div className="mb-2.5 flex flex-wrap items-center gap-1.5">
                {(['all', 'triggered', 'error'] as const).map((key) => {
                  const count = checkFilterCounts[key];
                  const active = checkFilter === key;
                  return (
                    <button
                      key={key}
                      type="button"
                      aria-pressed={active}
                      onClick={() => {
                        setCheckFilter(key);
                        setChecksPage(1);
                      }}
                      className={cn(
                        'inline-flex h-7 items-center gap-1 rounded-full border px-2.5 text-3xs tabular-nums transition',
                        active
                          ? 'border-accent/40 bg-accent-soft font-medium text-accent-ink'
                          : 'border-line/75 bg-surface text-ink-tertiary hover:border-line-strong hover:text-ink',
                      )}
                    >
                      <span>{t(`realtime.historyFilter.${key}`)}</span>
                      <span className="font-mono text-[10px] opacity-75">{count}</span>
                    </button>
                  );
                })}
              </div>

              {filteredChecks.length === 0 ? (
                <p className="rounded-xl border border-line/70 bg-surface/60 px-3.5 py-3 text-xs text-ink-quaternary">
                  {t('realtime.historyFilter.emptyFiltered')}
                </p>
              ) : (
                <>
                  <ul className="space-y-1.5">
                    {checksPagination.visible.map((item) => {
                      const isNotable = item.outcome === 'triggered' || item.outcome === 'error';
                      const hasExtraDetail =
                        Boolean(item.error) ||
                        Boolean(item.reasons && item.reasons.length > 0) ||
                        Boolean(item.sample && Object.keys(item.sample).length > 0);
                      const isRowOpen = rowDetailsOpen[item.id] ?? isNotable;
                      const inlinePreview = formatCheckInlinePreview(item);

                      return (
                        <li
                          key={item.id}
                          className={cn(
                            'rounded-xl border bg-surface/85 text-xs',
                            item.outcome === 'error'
                              ? 'border-danger/30'
                              : item.outcome === 'triggered'
                                ? 'border-success/30'
                                : 'border-line/75',
                          )}
                        >
                          {hasExtraDetail ? (
                            <button
                              type="button"
                              aria-expanded={isRowOpen}
                              aria-label={`${t(`realtime.checkOutcome.${item.outcome}`)} ${
                                isRowOpen
                                  ? t('realtime.historyPagination.collapseRow')
                                  : t('realtime.historyPagination.expandRow')
                              }`}
                              onClick={() =>
                                setRowDetailsOpen((prev) => ({
                                  ...prev,
                                  [item.id]: !isRowOpen,
                                }))
                              }
                              className="flex min-h-8 w-full items-center justify-between gap-2 px-3 py-1.5 text-left"
                            >
                              <div className="flex min-w-0 flex-1 items-center gap-1.5">
                                <span
                                  className={cn(
                                    'inline-flex shrink-0 items-center rounded-full border px-2 py-0.5 text-[10.5px] font-medium',
                                    checkOutcomeBadgeClass(item.outcome),
                                  )}
                                >
                                  {t(`realtime.checkOutcome.${item.outcome}`)}
                                </span>
                                {item.latencyMs !== undefined ? (
                                  <span className="shrink-0 font-mono text-3xs text-ink-quaternary tabular-nums">
                                    {item.latencyMs}ms
                                  </span>
                                ) : null}
                                {!isRowOpen && inlinePreview ? (
                                  <span className="min-w-0 truncate font-mono text-3xs text-ink-tertiary">
                                    {inlinePreview}
                                  </span>
                                ) : null}
                              </div>

                              <span className="flex shrink-0 items-center gap-1 font-mono text-3xs text-ink-quaternary tabular-nums">
                                <span>
                                  {new Date(item.checkedAt).toLocaleTimeString(locale, {
                                    hour12: false,
                                  })}
                                </span>
                                <ChevronDown
                                  size={12}
                                  aria-hidden="true"
                                  className={cn(
                                    'transition-transform duration-150',
                                    !isRowOpen && '-rotate-90',
                                  )}
                                />
                              </span>
                            </button>
                          ) : (
                            <div className="flex min-h-8 items-center justify-between gap-2 px-3 py-1.5">
                              <div className="flex min-w-0 items-center gap-1.5">
                                <span
                                  className={cn(
                                    'inline-flex shrink-0 items-center rounded-full border px-2 py-0.5 text-[10.5px] font-medium',
                                    checkOutcomeBadgeClass(item.outcome),
                                  )}
                                >
                                  {t(`realtime.checkOutcome.${item.outcome}`)}
                                </span>
                                {item.latencyMs !== undefined ? (
                                  <span className="shrink-0 font-mono text-3xs text-ink-quaternary tabular-nums">
                                    {item.latencyMs}ms
                                  </span>
                                ) : null}
                              </div>
                              <span className="shrink-0 font-mono text-3xs text-ink-quaternary tabular-nums">
                                {new Date(item.checkedAt).toLocaleTimeString(locale, {
                                  hour12: false,
                                })}
                              </span>
                            </div>
                          )}

                          {hasExtraDetail && isRowOpen ? (
                            <div className="border-t border-line/60 px-3 pt-1.5 pb-2">
                              {item.error ? (
                                <p className="text-2xs break-all text-danger">{item.error}</p>
                              ) : item.sample ? (
                                <div className="flex flex-wrap gap-1">
                                  {Object.entries(item.sample)
                                    .slice(0, 6)
                                    .map(([k, v]) => (
                                      <span
                                        key={k}
                                        title={`${k}: ${formatSampleValue(v)}`}
                                        className="rounded-md border border-line/60 bg-surface-muted/45 px-1.5 py-0.5 font-mono text-3xs text-ink-secondary"
                                      >
                                        <span className="text-ink-quaternary">{k}: </span>
                                        <span className="font-medium text-ink">
                                          {formatSampleValue(v, { compact: true })}
                                        </span>
                                      </span>
                                    ))}
                                </div>
                              ) : null}

                              {item.reasons && item.reasons.length > 0 ? (
                                <p className="mt-1 text-3xs text-success">
                                  {item.reasons.join('；')}
                                </p>
                              ) : null}
                            </div>
                          ) : null}
                        </li>
                      );
                    })}
                  </ul>

                  <HistoryPaginationFooter
                    expanded={checksExpanded}
                    pagination={checksPagination}
                    onToggleExpand={() => {
                      setChecksExpanded((prev) => !prev);
                      setChecksPage(1);
                    }}
                    onPageChange={setChecksPage}
                  />
                </>
              )}
            </>
          )}
        </div>
      ) : (
        <div role="tabpanel" aria-labelledby={triggersTabId}>
          {triggers.length === 0 ? (
            <p className="rounded-xl border border-line/70 bg-surface/60 px-3.5 py-3 text-xs text-ink-quaternary">
              {t('realtime.noTriggersYet')}
            </p>
          ) : (
            <>
              <ul className="space-y-2">
                {triggersPagination.visible.map((item) => (
                  <li
                    key={item.id}
                    className="rounded-xl border border-line/75 bg-surface/85 px-3.5 py-2.5 text-xs"
                  >
                    <div className="flex items-center justify-between gap-2 text-3xs text-ink-quaternary">
                      <span className="tabular-nums">
                        {new Date(item.triggeredAt).toLocaleString(locale)}
                      </span>
                      <span>
                        {item.deliveredFast
                          ? isZh
                            ? '已直推提醒'
                            : 'Fast alerted'
                          : item.eventId
                            ? isZh
                              ? '已回调分析'
                              : 'Routed'
                            : '—'}
                      </span>
                    </div>
                    <p className="mt-1 text-xs text-ink">{item.summary}</p>
                  </li>
                ))}
              </ul>

              <HistoryPaginationFooter
                expanded={triggersExpanded}
                pagination={triggersPagination}
                onToggleExpand={() => {
                  setTriggersExpanded((prev) => !prev);
                  setTriggersPage(1);
                }}
                onPageChange={setTriggersPage}
              />
            </>
          )}
        </div>
      )}
    </div>
  );
}

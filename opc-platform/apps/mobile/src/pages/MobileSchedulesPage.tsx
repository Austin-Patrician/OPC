import { useCallback, useEffect, useMemo, useState, type CSSProperties } from 'react';
import { ChevronDown, ChevronRight, Plus, RefreshCw, SearchX, Sparkles } from 'lucide-react';
import type {
  RouterSchedule,
  RouterScheduleDraft,
  RouterScheduleOccurrence,
} from '@opc/shared/domain';
import {
  formatRelativeCountdown,
  formatScheduleDateTime,
  formatSyncClock,
  groupVisibleSchedules,
  isFinishedSchedule,
  sortSchedulesForDisplay,
  type ScheduleFilter,
  type ScheduleTemplatePreset,
} from '@opc/shared/schedules';
import { useDockVisible, useOpenDrawer } from '../app/MobileShell';
import { useRemote } from '../app/RemoteContext';
import scheduleAmbientDark from '../assets/schedule-ambient-dark.webp';
import scheduleAmbientLight from '../assets/schedule-ambient-light.webp';
import { MobileBuddyMark } from '../components/MobileBuddyMark';
import { MobileScheduleCard } from '../components/MobileScheduleCard';
import { MobileScheduleDetailSheet } from '../components/MobileScheduleDetailSheet';
import { MobileScheduleFilterBar } from '../components/MobileScheduleFilterBar';
import {
  MobileScheduleSheet,
  type MobileScheduleSeedSource,
} from '../components/MobileScheduleSheet';
import { hapticTap } from '../native/androidBridge';
import { useMobileI18n } from '../shared/mobileI18n';
import { MOBILE_SCHEDULE_QUICK_TEMPLATES } from '../shared/mobileScheduleI18n';

/**
 * Serene Meta Muse personal-journal Mobile Schedules page:
 * soft watercolor/silk top ambient wash, minimal top chrome, whisper-quiet "Next Up" strip,
 * frosted segmented filter bar, breathing single-column schedule cards, and detail/create sheets.
 */
export function MobileSchedulesPage() {
  const { bridge, connection, assistantDisplayName } = useRemote();
  const dockVisible = useDockVisible();
  const openDrawer = useOpenDrawer();
  const { lang, isEn, t } = useMobileI18n();
  const [schedules, setSchedules] = useState<RouterSchedule[]>([]);
  const [occurrences, setOccurrences] = useState<Record<string, RouterScheduleOccurrence[]>>({});
  const [loading, setLoading] = useState(false);
  const [syncedAtMs, setSyncedAtMs] = useState(() => Date.now());
  const [error, setError] = useState<string | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());

  const [filter, setFilter] = useState<ScheduleFilter>('all');
  const [searchOpen, setSearchOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [finishedExpanded, setFinishedExpanded] = useState(false);
  const [collapsedInSearchQuery, setCollapsedInSearchQuery] = useState<string | null>(null);

  const [detailScheduleId, setDetailScheduleId] = useState<string | null>(null);
  const [sheetOpen, setSheetOpen] = useState(false);
  const [editing, setEditing] = useState<RouterSchedule | null>(null);
  const [seed, setSeed] = useState<ScheduleTemplatePreset | MobileScheduleSeedSource | null>(null);
  const [saving, setSaving] = useState(false);
  const [sheetError, setSheetError] = useState<string | null>(null);
  const [toast, setToast] = useState<{ id: number; text: string } | null>(null);

  const notify = useCallback((text: string) => {
    setToast({ id: Date.now(), text });
  }, []);

  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast(null), 2000);
    return () => window.clearTimeout(timer);
  }, [toast]);

  const loadSchedules = useCallback(
    async (withToast = false) => {
      if (connection.phase !== 'connected') return;
      setLoading(true);
      setError(null);
      try {
        const list = await bridge.call<RouterSchedule[]>('router.listSchedules');
        setSchedules(list);
        const historyPairs = await Promise.all(
          list.map(async (item) => {
            try {
              const rows = await bridge.call<RouterScheduleOccurrence[]>(
                'router.listScheduleOccurrences',
                { id: item.id },
              );
              return [item.id, rows] as const;
            } catch {
              return [item.id, [] as RouterScheduleOccurrence[]] as const;
            }
          }),
        );
        setOccurrences(Object.fromEntries(historyPairs));
        setSyncedAtMs(Date.now());
        if (withToast) notify(t('已同步最新状态', 'Schedules synced'));
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err));
      } finally {
        setLoading(false);
      }
    },
    [bridge, connection.phase, notify, t],
  );

  useEffect(() => {
    void loadSchedules();
    const unsub = bridge.on('router:scheduleChanged', () => {
      void loadSchedules();
    });
    const ticker = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => {
      unsub();
      window.clearInterval(ticker);
    };
  }, [bridge, loadSchedules]);

  const activeSchedules = useMemo(
    () => schedules.filter((item) => item.status === 'active'),
    [schedules],
  );
  const pausedSchedules = useMemo(
    () => schedules.filter((item) => item.status === 'paused'),
    [schedules],
  );
  const finishedSchedules = useMemo(
    () => schedules.filter((item) => isFinishedSchedule(item)),
    [schedules],
  );

  const counts: Record<ScheduleFilter, number> = useMemo(
    () => ({
      all: schedules.length,
      active: activeSchedules.length,
      paused: pausedSchedules.length,
      finished: finishedSchedules.length,
    }),
    [activeSchedules.length, finishedSchedules.length, pausedSchedules.length, schedules.length],
  );

  const nextUpcoming = useMemo(
    () =>
      activeSchedules
        .filter((s): s is RouterSchedule & { nextRunAt: number } => typeof s.nextRunAt === 'number')
        .sort((a, b) => a.nextRunAt - b.nextRunAt)[0] ?? null,
    [activeSchedules],
  );

  const effectiveFilter: ScheduleFilter = searchOpen ? 'all' : filter;
  const { allMatches, live, finished } = useMemo(
    () => groupVisibleSchedules(schedules, effectiveFilter, query),
    [effectiveFilter, query, schedules],
  );

  const sortedLive = useMemo(() => sortSchedulesForDisplay(live, 'live'), [live]);
  const sortedRunning = useMemo(
    () => sortedLive.filter((s) => s.status === 'active'),
    [sortedLive],
  );
  const sortedPaused = useMemo(
    () => sortedLive.filter((s) => s.status === 'paused'),
    [sortedLive],
  );
  const sortedFinished = useMemo(
    () => sortSchedulesForDisplay(finished, 'finished'),
    [finished],
  );

  const normalizedQuery = query.trim();
  const hasSearchQuery = normalizedQuery.length > 0;
  const finishedSectionOpen = hasSearchQuery
    ? collapsedInSearchQuery !== normalizedQuery
    : finishedExpanded;

  const toggleFinishedSection = () => {
    void hapticTap('light');
    if (hasSearchQuery) {
      setCollapsedInSearchQuery((prev) => (prev === normalizedQuery ? null : normalizedQuery));
      return;
    }
    setFinishedExpanded((prev) => !prev);
  };

  const openCreate = (preset: ScheduleTemplatePreset | MobileScheduleSeedSource | null = null) => {
    void hapticTap('light');
    setDetailScheduleId(null);
    setEditing(null);
    setSeed(preset);
    setSheetError(null);
    setSheetOpen(true);
  };

  const openEdit = (item: RouterSchedule) => {
    setDetailScheduleId(null);
    setEditing(item);
    setSeed(null);
    setSheetError(null);
    setSheetOpen(true);
  };

  const openDuplicate = (item: RouterSchedule) => {
    openCreate({
      title: item.title,
      instruction: item.instruction,
      rule: item.rule,
      timezone: item.timezone,
    });
  };

  const handleSave = async (draft: RouterScheduleDraft) => {
    setSaving(true);
    setSheetError(null);
    try {
      if (editing) {
        await bridge.call('router.updateSchedule', { id: editing.id, patch: draft });
        notify(t(`已更新「${draft.title}」`, `Updated “${draft.title}”`));
      } else {
        await bridge.call('router.createSchedule', draft);
        notify(t(`已创建「${draft.title}」`, `Created “${draft.title}”`));
      }
      setSheetOpen(false);
      setEditing(null);
      setSeed(null);
      void hapticTap('medium');
      await loadSchedules();
    } catch (err) {
      setSheetError(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  };

  const handleTogglePause = async (item: RouterSchedule) => {
    setError(null);
    try {
      const nextStatus = item.status === 'active' ? 'paused' : 'active';
      await bridge.call('router.updateSchedule', { id: item.id, patch: { status: nextStatus } });
      notify(
        nextStatus === 'paused'
          ? t(`已暂停「${item.title}」`, `Paused “${item.title}”`)
          : t(`「${item.title}」已恢复运行`, `Resumed “${item.title}”`),
      );
      await loadSchedules();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const handleCancelSchedule = async (item: RouterSchedule) => {
    setError(null);
    try {
      await bridge.call('router.cancelSchedule', { id: item.id });
      setDetailScheduleId(null);
      notify(t(`已取消「${item.title}」`, `Cancelled “${item.title}”`));
      await loadSchedules();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const detailSchedule = useMemo(
    () => schedules.find((item) => item.id === detailScheduleId) ?? null,
    [detailScheduleId, schedules],
  );

  let cardIndex = 0;
  const renderCard = (item: RouterSchedule) => (
    <MobileScheduleCard
      key={item.id}
      schedule={item}
      occurrences={occurrences[item.id] ?? []}
      nowMs={nowMs}
      onOpen={() => setDetailScheduleId(item.id)}
      onTogglePause={() => void handleTogglePause(item)}
      style={{ animationDelay: `${Math.min(cardIndex++, 6) * 45}ms` }}
    />
  );

  return (
    <div className="relative flex min-h-0 flex-1 flex-col overflow-hidden bg-[var(--m-bg)] text-[var(--m-ink)]">
      {/* Gentle Top Ambient Watercolor & Silk Wash */}
      <div
        aria-hidden="true"
        className="m-sched-ambient-layer pointer-events-none absolute inset-x-0 top-0 z-0 h-[310px] overflow-hidden select-none"
        style={
          {
            '--m-sched-bg-light': `url(${scheduleAmbientLight})`,
            '--m-sched-bg-dark': `url(${scheduleAmbientDark})`,
          } as CSSProperties
        }
      />

      <div className="mobile-scroll-pane relative z-10 min-h-0 flex-1 overflow-y-auto px-4 pt-1 pb-28">
        <div className="mx-auto w-full max-w-[520px]">
          {/* Minimal Meta Muse Floating Top Chrome */}
          <header className="mobile-safe-top flex h-12 items-center justify-between pt-1">
            <button
              type="button"
              aria-label={t('打开路由与功能菜单', 'Open navigation menu')}
              onClick={() => {
                void hapticTap('light');
                openDrawer();
              }}
              className="m-float-btn relative inline-flex size-[44px] items-center justify-center rounded-full text-[var(--m-ink)] transition active:scale-95"
            >
              <span className="flex flex-col items-center gap-[5px]" aria-hidden="true">
                <span className="block h-[1.75px] w-[16px] rounded-full bg-current" />
                <span className="block h-[1.75px] w-[16px] rounded-full bg-current" />
              </span>
            </button>

            <button
              type="button"
              aria-label={t('同步定时计划', 'Sync schedules')}
              disabled={loading || connection.phase !== 'connected'}
              onClick={() => {
                void hapticTap('light');
                void loadSchedules(true);
              }}
              className="inline-flex h-9 items-center gap-1.5 rounded-full border border-[var(--m-border)] bg-[var(--m-surface)]/75 px-3 text-[12px] font-medium tabular-nums text-[var(--m-ink-secondary)] backdrop-blur-md transition active:scale-95 disabled:opacity-50"
            >
              <span>
                {loading
                  ? t('同步中…', 'Syncing…')
                  : t(`已同步 ${formatSyncClock(syncedAtMs)}`, `Synced ${formatSyncClock(syncedAtMs)}`)}
              </span>
              <RefreshCw
                size={13}
                strokeWidth={1.75}
                className={loading ? 'animate-spin' : ''}
              />
            </button>
          </header>

          {/* Editorial Journal Header */}
          <div className="mt-3 px-1">
            <h1 className="text-[26px] leading-tight font-bold tracking-[-0.025em] text-[var(--m-ink)]">
              {t('我的计划', 'My Schedules')}
            </h1>
            <p className="mt-1 text-[12.5px] text-[var(--m-ink-tertiary)] tabular-nums">
              {t(
                `${counts.active} 个运行中 · 共 ${counts.all} 个计划`,
                `${counts.active} active · ${counts.all} total`,
              )}
            </p>
          </div>

          {/* Whisper-Quiet Single-Line Next Up Strip */}
          {nextUpcoming ? (
            <button
              type="button"
              onClick={() => {
                void hapticTap('light');
                setDetailScheduleId(nextUpcoming.id);
              }}
              className="mt-4 flex w-full items-center justify-between gap-2.5 rounded-[20px] border border-[var(--m-border)] bg-[var(--m-surface)]/80 px-4 py-3 text-left backdrop-blur-md transition active:scale-[0.99]"
            >
              <div className="flex min-w-0 flex-1 items-center gap-2 text-[12.5px]">
                <span className="relative flex size-2 shrink-0" aria-hidden="true">
                  <span className="motion-safe:animate-ping absolute inline-flex size-full rounded-full bg-[var(--m-accent)]/55" />
                  <span className="relative size-2 rounded-full bg-[var(--m-accent)]" />
                </span>
                <span className="shrink-0 font-medium text-[var(--m-ink-secondary)]">
                  {t('下一次', 'Up next')}
                </span>
                <span className="shrink-0 tabular-nums text-[var(--m-ink-tertiary)]">
                  {formatScheduleDateTime(nextUpcoming.nextRunAt, nextUpcoming.timezone, lang, nowMs)}
                </span>
                <span className="shrink-0 font-medium tabular-nums text-[var(--m-action-link)]">
                  {formatRelativeCountdown(nextUpcoming.nextRunAt, nowMs, lang)}
                </span>
                <span className="min-w-0 truncate font-medium text-[var(--m-ink)]">
                  {nextUpcoming.title}
                </span>
              </div>
              <ChevronRight
                size={15}
                strokeWidth={1.85}
                className="shrink-0 text-[var(--m-ink-tertiary)]"
                aria-hidden="true"
              />
            </button>
          ) : null}

          <section className="mt-2">
            <MobileScheduleFilterBar
              filter={filter}
              onFilter={setFilter}
              counts={counts}
              searchOpen={searchOpen}
              onSearchOpen={setSearchOpen}
              query={query}
              onQuery={setQuery}
            />

            {error ? (
              <div
                role="alert"
                className="mt-4 rounded-[18px] border border-[var(--m-danger)]/25 bg-[var(--m-danger)]/10 p-3.5 text-xs text-[var(--m-danger)]"
              >
                {error}
              </div>
            ) : null}

            <div className="mt-5 space-y-6">
              {allMatches.length > 0 ? (
                effectiveFilter === 'all' ? (
                  <>
                    {sortedRunning.length > 0 ? (
                      <div>
                        <div className="mb-3 flex items-center gap-2 px-1 text-[12px] font-medium">
                          <span className="inline-flex items-center gap-1.5 text-[var(--m-success)]">
                            <span className="size-1.5 rounded-full bg-[var(--m-success)] ring-[3px] ring-[var(--m-success)]/15" />
                            <span className="tracking-[0.06em]">{t('运行中', 'Active')}</span>
                          </span>
                          <span className="rounded-full bg-[var(--m-success)]/10 px-1.5 py-px text-[11px] text-[var(--m-success)] tabular-nums">
                            {sortedRunning.length}
                          </span>
                          <span className="h-px flex-1 bg-[var(--m-border)]" />
                        </div>
                        <div className="space-y-2.5">{sortedRunning.map(renderCard)}</div>
                      </div>
                    ) : null}

                    {sortedPaused.length > 0 ? (
                      <div>
                        <div className="mb-3 flex items-center gap-2 px-1 text-[12px] font-medium">
                          <span className="inline-flex items-center gap-1.5 text-[var(--m-warning)]">
                            <span className="size-1.5 rounded-full bg-[var(--m-warning)] ring-[3px] ring-[var(--m-warning)]/15" />
                            <span className="tracking-[0.06em]">{t('已暂停', 'Paused')}</span>
                          </span>
                          <span className="rounded-full bg-[var(--m-warning)]/10 px-1.5 py-px text-[11px] text-[var(--m-warning)] tabular-nums">
                            {sortedPaused.length}
                          </span>
                          <span className="h-px flex-1 bg-[var(--m-border)]" />
                        </div>
                        <div className="space-y-2.5">{sortedPaused.map(renderCard)}</div>
                      </div>
                    ) : null}

                    {sortedFinished.length > 0 ? (
                      <div>
                        <button
                          type="button"
                          aria-expanded={finishedSectionOpen}
                          onClick={toggleFinishedSection}
                          className="mb-3 flex w-full items-center gap-2 px-1 py-1 text-[12px] font-medium text-[var(--m-ink-tertiary)]"
                        >
                          <span className="inline-flex items-center gap-1.5">
                            <span className="size-1.5 rounded-full bg-[var(--m-ink-quaternary)] ring-[3px] ring-[var(--m-surface-muted)]" />
                            <span className="tracking-[0.06em]">{t('已结束', 'Finished')}</span>
                          </span>
                          <span className="rounded-full bg-[var(--m-surface-muted)] px-1.5 py-px text-[11px] text-[var(--m-ink-tertiary)] tabular-nums">
                            {sortedFinished.length}
                          </span>
                          <span className="h-px flex-1 bg-[var(--m-border)]" />
                          <span className="inline-flex items-center gap-1">
                            {finishedSectionOpen ? t('收起', 'Hide') : t('展开', 'Show')}
                            <ChevronDown
                              size={13}
                              className={`transition-transform duration-150 ${
                                finishedSectionOpen ? 'rotate-180' : ''
                              }`}
                            />
                          </span>
                        </button>
                        {finishedSectionOpen ? (
                          <div className="space-y-2.5">{sortedFinished.map(renderCard)}</div>
                        ) : null}
                      </div>
                    ) : null}
                  </>
                ) : effectiveFilter === 'finished' ? (
                  <div className="space-y-2.5">{sortedFinished.map(renderCard)}</div>
                ) : (
                  <div className="space-y-2.5">{sortedLive.map(renderCard)}</div>
                )
              ) : schedules.length === 0 ? (
                <div className="rounded-[26px] border border-[var(--m-border)] bg-[var(--m-surface)]/85 px-4 py-7 shadow-[var(--m-shadow-card)] backdrop-blur-md">
                  <div className="mx-auto flex max-w-sm flex-col items-center text-center">
                    <MobileBuddyMark size="lg" phase="idle" interactive />
                    <h2 className="mt-3 text-base font-semibold text-[var(--m-ink)]">
                      {t('还没有定时计划', 'No schedules yet')}
                    </h2>
                    <p className="mt-1 text-xs leading-relaxed text-[var(--m-ink-tertiary)]">
                      {t(
                        `一键套用下方高频场景，或直接告诉 ${assistantDisplayName} 每天定时为你整理汇报。`,
                        `Start with a quick preset below or ask ${assistantDisplayName} to send recurring updates automatically.`,
                      )}
                    </p>
                  </div>

                  <div className="mt-6 border-t border-[var(--m-border)] pt-4">
                    <div className="mb-2.5 flex items-center gap-1.5 text-xs font-medium text-[var(--m-ink-secondary)]">
                      <Sparkles
                        size={13}
                        className="text-[var(--m-accent)]"
                        aria-hidden="true"
                      />
                      <span>{t('常用模板快速开始', 'Quick-start templates')}</span>
                    </div>
                    <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                      {MOBILE_SCHEDULE_QUICK_TEMPLATES.map((preset) => (
                        <button
                          key={preset.id}
                          type="button"
                          disabled={connection.phase !== 'connected'}
                          onClick={() => openCreate(preset)}
                          className="rounded-[18px] border border-[var(--m-border)] bg-[var(--m-bg)]/60 p-3.5 text-left transition active:scale-[0.98] disabled:opacity-50"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-[13px] font-semibold text-[var(--m-ink)]">
                              {isEn ? preset.titleEn : preset.titleZh}
                            </span>
                            <span className="shrink-0 rounded-full border border-[var(--m-border)] bg-[var(--m-surface)] px-2 py-0.5 font-mono text-[10px] text-[var(--m-ink-tertiary)]">
                              {preset.time ?? t('一次性', 'Once')}
                            </span>
                          </div>
                          <p className="mt-1 line-clamp-2 text-[11.5px] leading-relaxed text-[var(--m-ink-tertiary)]">
                            {isEn ? preset.instructionEn : preset.instructionZh}
                          </p>
                        </button>
                      ))}
                    </div>
                  </div>
                </div>
              ) : (
                <div className="flex flex-col items-center rounded-[22px] border border-dashed border-[var(--m-border-strong)] bg-[var(--m-surface)]/70 px-6 py-12 text-center backdrop-blur-sm">
                  <SearchX
                    size={22}
                    strokeWidth={1.5}
                    className="text-[var(--m-ink-tertiary)]"
                    aria-hidden="true"
                  />
                  <p className="mt-3 text-[14px] text-[var(--m-ink-secondary)]">
                    {query
                      ? t('没有找到匹配的计划', 'No matching schedules')
                      : t('这里还没有计划', 'Nothing scheduled here')}
                  </p>
                  <p className="mt-1 text-[12px] text-[var(--m-ink-tertiary)]">
                    {query
                      ? t('换个关键词试试，比如时区或指令内容', 'Try another keyword like a title, prompt, or timezone')
                      : t('点击右下角新建一个定时计划', 'Tap New Schedule below to create one')}
                  </p>
                  {query || filter !== 'all' ? (
                    <button
                      type="button"
                      onClick={() => {
                        setFilter('all');
                        setQuery('');
                        setSearchOpen(false);
                      }}
                      className="mt-4 rounded-full border border-[var(--m-border)] bg-[var(--m-surface)] px-4 py-2 text-xs font-medium text-[var(--m-ink-secondary)]"
                    >
                      {t('查看全部计划', 'Show All Schedules')}
                    </button>
                  ) : null}
                </div>
              )}
            </div>
          </section>
        </div>
      </div>

      {/* Floating Bottom-Right Create Capsule */}
      <div
        className={`${
          dockVisible ? 'pb-3' : 'mobile-safe-bottom pb-4'
        } pointer-events-none absolute inset-x-0 bottom-0 z-30 mx-auto flex max-w-[520px] justify-end bg-gradient-to-t from-[var(--m-bg)] via-[var(--m-bg)]/80 to-transparent px-4 pt-8`}
      >
        <button
          type="button"
          disabled={connection.phase !== 'connected'}
          onClick={() => openCreate(null)}
          className="pointer-events-auto flex h-13 items-center gap-2 rounded-full bg-[var(--m-primary-bg)] pr-5.5 pl-4.5 text-[15px] font-medium text-[var(--m-primary-text)] shadow-[0_12px_26px_-10px_rgb(0_0_0/0.32)] transition-transform active:scale-[0.97] disabled:opacity-45"
        >
          <Plus size={19} strokeWidth={2} aria-hidden="true" />
          {t('新建计划', 'New Schedule')}
        </button>
      </div>

      <MobileScheduleDetailSheet
        schedule={detailSchedule}
        occurrences={detailSchedule ? (occurrences[detailSchedule.id] ?? []) : []}
        nowMs={nowMs}
        onClose={() => setDetailScheduleId(null)}
        onEdit={openEdit}
        onTogglePause={(item) => void handleTogglePause(item)}
        onDuplicate={openDuplicate}
        onCancelSchedule={(item) => void handleCancelSchedule(item)}
      />

      <MobileScheduleSheet
        open={sheetOpen}
        editing={editing}
        seed={seed}
        saving={saving}
        error={sheetError}
        onClose={() => {
          setSheetOpen(false);
          setEditing(null);
          setSeed(null);
          setSheetError(null);
        }}
        onSave={handleSave}
      />

      {toast ? (
        <div className="pointer-events-none absolute inset-x-0 bottom-24 z-50 flex justify-center px-6">
          <div
            key={toast.id}
            role="status"
            className="m-sched-toast rounded-full bg-[var(--m-ink)]/92 px-4 py-2.5 text-[13px] text-[var(--m-bg)] shadow-[0_10px_30px_-10px_rgb(0_0_0/0.45)] backdrop-blur"
          >
            {toast.text}
          </div>
        </div>
      ) : null}
    </div>
  );
}

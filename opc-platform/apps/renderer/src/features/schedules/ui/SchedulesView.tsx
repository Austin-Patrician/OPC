import { useCallback, useEffect, useMemo, useState } from 'react';
import { CalendarClock, ChevronDown, Plus, RefreshCw, SearchX, Sparkles } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type {
  RouterSchedule,
  RouterScheduleDraft,
  RouterScheduleOccurrence,
} from '@opc/shared/domain';
import { assistantName } from '@/entities/company/model/options';
import { useCompanyProfile } from '@/entities/company/model/useCompany';
import { cn } from '@/shared/lib/cn';
import { BuddyMark } from '@/shared/ui/BuddyMark';
import { subscribeShortcutCommand } from '@/shared/shortcuts/shortcutEvents';
import {
  groupVisibleSchedules,
  isFinishedSchedule,
  type ScheduleFilter,
} from '../lib/scheduleList';
import {
  defaultScheduleTimeZone,
  formatSyncClock,
  SCHEDULE_TEMPLATES,
  sortSchedulesForDisplay,
  type ScheduleTemplatePreset,
} from '../lib/scheduleTime';
import { DesktopFilterBar } from './DesktopFilterBar';
import { DesktopNextRunHero } from './DesktopNextRunHero';
import { DesktopScheduleOverview } from './DesktopScheduleOverview';
import { ScheduleCard } from './ScheduleCard';
import { ScheduleDetailDrawer } from './ScheduleDetailDrawer';
import { ScheduleDialog, type ScheduleDraftSource } from './ScheduleDialog';

export function SchedulesView() {
  const { t, i18n } = useTranslation();
  const locale = i18n.language;
  const isZh = locale.startsWith('zh');
  const profile = useCompanyProfile();
  const assistantLabel = assistantName(profile, t('company.assistantFallback'));

  const [schedules, setSchedules] = useState<RouterSchedule[]>([]);
  const [occurrences, setOccurrences] = useState<Record<string, RouterScheduleOccurrence[]>>({});
  const [detailScheduleId, setDetailScheduleId] = useState<string | null>(null);
  const [editing, setEditing] = useState<RouterSchedule | null>(null);
  const [seed, setSeed] = useState<ScheduleTemplatePreset | ScheduleDraftSource | null>(null);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [filter, setFilter] = useState<ScheduleFilter>('all');
  const [query, setQuery] = useState('');
  const [finishedExpanded, setFinishedExpanded] = useState(false);
  const [collapsedInSearchQuery, setCollapsedInSearchQuery] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [syncedAtMs, setSyncedAtMs] = useState(() => Date.now());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [nowMs, setNowMs] = useState(() => Date.now());

  const refresh = useCallback(async () => {
    if (!window.opc?.router) {
      setLoading(false);
      return;
    }
    setLoading(true);
    try {
      const rows = await window.opc.router.listSchedules();
      setSchedules(rows);
      const recent = await Promise.all(
        rows.map(
          async (row) => [row.id, await window.opc!.router.listScheduleOccurrences(row.id)] as const,
        ),
      );
      setOccurrences(Object.fromEntries(recent));
      setSyncedAtMs(Date.now());
      setError('');
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refresh();
    const unsubscribe = window.opc?.router.onScheduleChanged(() => void refresh());
    const ticker = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => {
      unsubscribe?.();
      window.clearInterval(ticker);
    };
  }, [refresh]);

  const activeSchedules = useMemo(
    () => schedules.filter((schedule) => schedule.status === 'active'),
    [schedules],
  );
  const pausedSchedules = useMemo(
    () => schedules.filter((schedule) => schedule.status === 'paused'),
    [schedules],
  );
  const finishedSchedules = useMemo(
    () => schedules.filter((schedule) => isFinishedSchedule(schedule)),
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

  const nextUpcoming = useMemo(() => {
    return (
      activeSchedules
        .filter((s): s is RouterSchedule & { nextRunAt: number } => typeof s.nextRunAt === 'number')
        .sort((a, b) => a.nextRunAt - b.nextRunAt)[0] ?? null
    );
  }, [activeSchedules]);

  const {
    allMatches: visibleSchedules,
    live: liveVisibleSchedules,
    finished: finishedVisibleSchedules,
  } = useMemo(() => groupVisibleSchedules(schedules, filter, query), [filter, query, schedules]);

  const sortedLive = useMemo(
    () => sortSchedulesForDisplay(liveVisibleSchedules, 'live'),
    [liveVisibleSchedules],
  );
  const sortedRunning = useMemo(
    () => sortedLive.filter((s) => s.status === 'active'),
    [sortedLive],
  );
  const sortedPaused = useMemo(
    () => sortedLive.filter((s) => s.status === 'paused'),
    [sortedLive],
  );
  const sortedFinished = useMemo(
    () => sortSchedulesForDisplay(finishedVisibleSchedules, 'finished'),
    [finishedVisibleSchedules],
  );

  const normalizedQuery = query.trim();
  const hasSearchQuery = normalizedQuery.length > 0;
  const finishedSectionOpen = hasSearchQuery
    ? collapsedInSearchQuery !== normalizedQuery
    : finishedExpanded;

  const toggleFinishedSection = () => {
    if (hasSearchQuery) {
      setCollapsedInSearchQuery((prev) => (prev === normalizedQuery ? null : normalizedQuery));
      return;
    }
    setFinishedExpanded((prev) => !prev);
  };

  const openCreate = useCallback(
    (preset: ScheduleTemplatePreset | ScheduleDraftSource | null = null) => {
      setDetailScheduleId(null);
      setEditing(null);
      setSeed(preset);
      setError('');
      setDialogOpen(true);
    },
    [],
  );

  useEffect(() => {
    return subscribeShortcutCommand((command) => {
      if (command === 'new-schedule' && !dialogOpen) {
        openCreate(null);
      }
    });
  }, [dialogOpen, openCreate]);

  const openEdit = (schedule: RouterSchedule) => {
    setDetailScheduleId(null);
    setEditing(schedule);
    setSeed(null);
    setError('');
    setDialogOpen(true);
  };

  const openDuplicate = (schedule: RouterSchedule) => {
    openCreate({
      title: isZh ? `${schedule.title}（副本）` : `${schedule.title} (Copy)`,
      instruction: schedule.instruction,
      rule: schedule.rule,
      timezone: schedule.timezone,
    });
  };

  const save = async (draft: RouterScheduleDraft) => {
    setBusy(true);
    setError('');
    try {
      if (editing) {
        await window.opc!.router.updateSchedule(editing.id, draft);
      } else {
        await window.opc!.router.createSchedule(draft);
      }
      setEditing(null);
      setSeed(null);
      setDialogOpen(false);
      await refresh();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setBusy(false);
    }
  };

  const toggleStatus = async (schedule: RouterSchedule) => {
    setError('');
    const nextStatus = schedule.status === 'active' ? 'paused' : 'active';
    try {
      await window.opc!.router.updateSchedule(schedule.id, { status: nextStatus });
      await refresh();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    }
  };

  const cancelSchedule = async (schedule: RouterSchedule) => {
    setError('');
    try {
      await window.opc!.router.cancelSchedule(schedule.id);
      setDetailScheduleId(null);
      await refresh();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    }
  };

  const detailSchedule = useMemo(
    () => schedules.find((item) => item.id === detailScheduleId) ?? null,
    [detailScheduleId, schedules],
  );

  const currentZone = defaultScheduleTimeZone();
  const finishedCompletedCount = sortedFinished.filter((s) => s.status === 'completed').length;
  const finishedCancelledCount = sortedFinished.length - finishedCompletedCount;
  const finishedBreakdown = [
    finishedCompletedCount > 0
      ? t('schedules.finishedSection.completedCount', { count: finishedCompletedCount })
      : null,
    finishedCancelledCount > 0
      ? t('schedules.finishedSection.cancelledCount', { count: finishedCancelledCount })
      : null,
  ]
    .filter(Boolean)
    .join(' · ');

  let cardIndex = 0;
  const renderScheduleCard = (schedule: RouterSchedule) => (
    <ScheduleCard
      key={schedule.id}
      schedule={schedule}
      occurrences={occurrences[schedule.id] ?? []}
      nowMs={nowMs}
      locale={locale}
      onOpen={() => setDetailScheduleId(schedule.id)}
      onToggle={() => void toggleStatus(schedule)}
      style={{ animationDelay: `${Math.min(cardIndex++, 6) * 35}ms` }}
    />
  );

  return (
    <main className="min-h-0 flex-1 overflow-y-auto bg-panel text-ink">
      <div className="mx-auto w-full max-w-[1120px] px-5 pt-11 pb-10 sm:px-8">
        {/* Native Buddy Desktop Header Bar */}
        <header className="mb-6 flex flex-wrap items-center justify-between gap-4">
          <div className="flex min-w-0 items-center gap-3.5">
            <span className="grid size-10 shrink-0 place-items-center rounded-xl border border-accent/20 bg-accent-soft text-accent-ink">
              <CalendarClock size={19} strokeWidth={1.85} aria-hidden="true" />
            </span>
            <div className="min-w-0">
              <h1 className="text-xl font-bold tracking-tight text-ink">
                {t('schedules.title')}
              </h1>
              <p className="mt-0.5 text-xs-plus text-ink-tertiary">
                {t('schedules.subtitle', { assistant: assistantLabel })}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => void refresh()}
              disabled={loading}
              title={t('schedules.refresh')}
              className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-line bg-surface px-3 text-xs-plus font-medium text-ink-secondary tabular-nums transition hover:border-line-strong hover:text-ink disabled:opacity-50"
            >
              <RefreshCw size={14} className={cn(loading && 'animate-spin')} aria-hidden="true" />
              <span className="hidden sm:inline">
                {loading
                  ? isZh
                    ? '同步中…'
                    : 'Syncing…'
                  : isZh
                    ? `已同步 ${formatSyncClock(syncedAtMs)}`
                    : `Synced ${formatSyncClock(syncedAtMs)}`}
              </span>
            </button>

            <button
              type="button"
              onClick={() => openCreate(null)}
              className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-accent px-3.5 text-sm font-medium text-white shadow-xs transition hover:bg-accent-hover"
            >
              <Plus size={16} aria-hidden="true" />
              {t('schedules.newPlan')}
            </button>
          </div>
        </header>

        {/* Native Top Summary Row: Left Spotlight Countdown + 7-Day Calendar | Right Execution & Status Metrics */}
        <section className="mb-6 grid grid-cols-1 gap-3.5 lg:grid-cols-12">
          <div className="lg:col-span-7">
            <DesktopNextRunHero
              schedules={schedules}
              nextUpcoming={nextUpcoming}
              nowMs={nowMs}
              locale={locale}
              onOpenSchedule={(target) => setDetailScheduleId(target.id)}
            />
          </div>
          <div className="lg:col-span-5">
            <DesktopScheduleOverview
              schedules={schedules}
              occurrences={occurrences}
              nowMs={nowMs}
              locale={locale}
            />
          </div>
        </section>

        {/* Filter Toolbar & Schedule Card Grid */}
        <section aria-label={t('schedules.title')}>
          <DesktopFilterBar
            filter={filter}
            onFilter={setFilter}
            counts={counts}
            query={query}
            onQuery={setQuery}
            currentZone={currentZone}
          />

          {error && !dialogOpen ? (
            <p
              role="alert"
              className="mb-3 rounded-xl border border-danger/35 bg-danger/10 px-3.5 py-2.5 text-xs text-danger"
            >
              {error}
            </p>
          ) : null}

          {visibleSchedules.length > 0 ? (
            filter === 'all' ? (
              <div className="space-y-5">
                {sortedRunning.length > 0 ? (
                  <div>
                    <div className="mb-2.5 flex items-center gap-2 px-0.5 text-2xs font-medium">
                      <span className="inline-flex items-center gap-1.5 text-success">
                        <span className="size-1.5 rounded-full bg-success ring-[3px] ring-success/15" />
                        <span>{t('schedules.status.active')}</span>
                      </span>
                      <span className="rounded-full bg-success/10 px-1.5 py-px font-mono text-3xs font-semibold text-success tabular-nums">
                        {sortedRunning.length}
                      </span>
                      <span className="h-px flex-1 bg-line" />
                    </div>
                    <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                      {sortedRunning.map(renderScheduleCard)}
                    </div>
                  </div>
                ) : null}

                {sortedPaused.length > 0 ? (
                  <div>
                    <div className="mb-2.5 flex items-center gap-2 px-0.5 text-2xs font-medium">
                      <span className="inline-flex items-center gap-1.5 text-warning">
                        <span className="size-1.5 rounded-full bg-warning ring-[3px] ring-warning/15" />
                        <span>{t('schedules.status.paused')}</span>
                      </span>
                      <span className="rounded-full bg-warning/10 px-1.5 py-px font-mono text-3xs font-semibold text-warning tabular-nums">
                        {sortedPaused.length}
                      </span>
                      <span className="h-px flex-1 bg-line" />
                    </div>
                    <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                      {sortedPaused.map(renderScheduleCard)}
                    </div>
                  </div>
                ) : null}

                {sortedFinished.length > 0 ? (
                  <div>
                    <button
                      type="button"
                      aria-expanded={finishedSectionOpen}
                      onClick={toggleFinishedSection}
                      className="group mb-2.5 flex w-full items-center gap-2 px-0.5 py-0.5 text-left text-2xs font-medium"
                    >
                      <span className="inline-flex items-center gap-1.5 text-ink-tertiary transition-colors group-hover:text-ink-secondary">
                        <span className="size-1.5 rounded-full bg-ink-quaternary ring-[3px] ring-surface-muted" />
                        <span>{t('schedules.finishedSection.title')}</span>
                      </span>
                      <span className="rounded-full bg-surface-muted px-1.5 py-px font-mono text-3xs font-semibold text-ink-tertiary tabular-nums">
                        {sortedFinished.length}
                      </span>
                      {finishedBreakdown ? (
                        <span className="font-normal text-ink-quaternary">{finishedBreakdown}</span>
                      ) : null}
                      <span className="h-px flex-1 bg-line" />
                      <span className="inline-flex shrink-0 items-center gap-1 text-3xs text-ink-quaternary transition-colors group-hover:text-ink-secondary">
                        <span>
                          {finishedSectionOpen
                            ? t('schedules.finishedSection.collapse')
                            : t('schedules.finishedSection.expand')}
                        </span>
                        <ChevronDown
                          size={13}
                          className={cn(
                            'transition-transform duration-150',
                            !finishedSectionOpen && '-rotate-90',
                          )}
                        />
                      </span>
                    </button>

                    {finishedSectionOpen ? (
                      <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                        {sortedFinished.map(renderScheduleCard)}
                      </div>
                    ) : null}
                  </div>
                ) : null}
              </div>
            ) : filter === 'finished' ? (
              <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                {sortedFinished.map(renderScheduleCard)}
              </div>
            ) : (
              <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                {sortedLive.map(renderScheduleCard)}
              </div>
            )
          ) : schedules.length === 0 ? (
            <div className="rounded-2xl border border-line bg-surface px-6 py-9">
              <div className="mx-auto flex max-w-md flex-col items-center text-center">
                <BuddyMark size="lg" phase="idle" interactive />
                <h2 className="mt-2 text-base font-semibold text-ink">
                  {t('schedules.empty.title')}
                </h2>
                <p className="mt-1 text-xs-plus leading-relaxed text-ink-tertiary">
                  {t('schedules.empty.subtitle', { assistant: assistantLabel })}
                </p>
                <button
                  type="button"
                  onClick={() => openCreate(null)}
                  className="mt-4 inline-flex h-9 items-center gap-1.5 rounded-lg bg-accent px-4 text-sm font-medium text-white transition hover:bg-accent-hover"
                >
                  <Plus size={15} />
                  {t('schedules.newPlan')}
                </button>
              </div>

              <div className="mt-7 border-t border-line pt-5">
                <div className="mb-3 flex items-center gap-1.5 text-xs font-medium text-ink-tertiary">
                  <Sparkles size={13} className="text-accent-ink" />
                  <span>{t('schedules.empty.quickStart')}</span>
                </div>
                <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                  {SCHEDULE_TEMPLATES.map((preset) => (
                    <button
                      key={preset.id}
                      type="button"
                      onClick={() => openCreate(preset)}
                      className="group rounded-xl border border-line bg-surface-muted/35 p-3.5 text-left transition hover:border-accent/45 hover:bg-accent-soft/40"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-sm font-medium text-ink group-hover:text-accent-ink">
                          {t(preset.titleKey)}
                        </span>
                        <span className="rounded-md border border-line bg-surface px-1.5 py-0.5 font-mono text-3xs text-ink-tertiary">
                          {t(`schedules.ruleKinds.${preset.kind}`)}
                          {preset.time ? ` · ${preset.time}` : ''}
                        </span>
                      </div>
                      <p className="mt-1 line-clamp-2 text-xs leading-relaxed text-ink-tertiary">
                        {t(preset.instructionKey)}
                      </p>
                    </button>
                  ))}
                </div>
              </div>
            </div>
          ) : (
            <div className="flex flex-col items-center justify-center rounded-2xl border border-line bg-surface px-6 py-12 text-center">
              <span className="mb-3 grid size-10 place-items-center rounded-full bg-surface-muted text-ink-quaternary">
                <SearchX size={18} aria-hidden="true" />
              </span>
              <p className="text-sm font-medium text-ink">{t('schedules.empty.noMatchTitle')}</p>
              <p className="mt-1 text-xs text-ink-tertiary">
                {t('schedules.empty.noMatchSubtitle')}
              </p>
              <button
                type="button"
                onClick={() => {
                  setFilter('all');
                  setQuery('');
                }}
                className="mt-4 h-8 rounded-lg border border-line px-3 text-xs font-medium text-ink-secondary transition hover:border-line-strong hover:text-ink"
              >
                {t('schedules.empty.resetFilters')}
              </button>
            </div>
          )}
        </section>
      </div>

      <ScheduleDetailDrawer
        schedule={detailSchedule}
        occurrences={detailSchedule ? (occurrences[detailSchedule.id] ?? []) : []}
        nowMs={nowMs}
        locale={locale}
        onClose={() => setDetailScheduleId(null)}
        onEdit={openEdit}
        onTogglePause={(target) => void toggleStatus(target)}
        onDuplicate={openDuplicate}
        onCancelSchedule={(target) => void cancelSchedule(target)}
      />

      <ScheduleDialog
        open={dialogOpen}
        editing={editing}
        seed={seed}
        busy={busy}
        error={error}
        locale={locale}
        onClose={() => {
          setDialogOpen(false);
          setEditing(null);
          setSeed(null);
          setError('');
        }}
        onSave={save}
      />
    </main>
  );
}

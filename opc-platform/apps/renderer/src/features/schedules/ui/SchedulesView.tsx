import { useCallback, useEffect, useId, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent } from 'react';
import { ChevronDown, ChevronRight, Plus, RefreshCw, SearchX, Sparkles } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type {
  RealtimeFlow,
  RouterSchedule,
  RouterScheduleDraft,
  RouterScheduleOccurrence,
  TodoDraft,
  TodoItem,
} from '@opc/shared/domain';
import { assistantName } from '@/entities/company/model/options';
import { useCompanyProfile } from '@/entities/company/model/useCompany';
import { cn } from '@/shared/lib/cn';
import { BuddyMark } from '@/shared/ui/BuddyMark';
import { subscribeShortcutCommand } from '@/shared/shortcuts/shortcutEvents';
import scheduleAmbientDark from '../assets/schedule-ambient-dark.webp';
import scheduleAmbientLight from '../assets/schedule-ambient-light.webp';
import {
  groupVisibleSchedules,
  isFinishedSchedule,
  type ScheduleFilter,
} from '../lib/scheduleList';
import {
  formatRelativeCountdown,
  formatScheduleDateTime,
  formatSyncClock,
  SCHEDULE_TEMPLATES,
  sortSchedulesForDisplay,
  type ScheduleTemplatePreset,
} from '../lib/scheduleTime';
import { DesktopFilterBar } from './DesktopFilterBar';
import { ScheduleCard } from './ScheduleCard';
import { ScheduleDetailDrawer } from './ScheduleDetailDrawer';
import { ScheduleDialog, type ScheduleDraftSource } from './ScheduleDialog';
import { isAttentionOrErrorFlow } from '../../realtime/lib/realtimeTemplates';
import { RealtimeFlowsPanel } from '../../realtime/ui/RealtimeFlowsPanel';
import { TodoDialog } from './TodoDialog';
import { TodoPanel } from './TodoPanel';

export type SchedulesTab = 'todos' | 'schedules' | 'realtime';

const TAB_ORDER: readonly SchedulesTab[] = ['todos', 'schedules', 'realtime'];

export function SchedulesView({ initialTab = 'todos' }: { initialTab?: SchedulesTab } = {}) {
  const { t, i18n } = useTranslation();
  const locale = i18n.language;
  const isZh = locale.startsWith('zh');
  const profile = useCompanyProfile();
  const assistantLabel = assistantName(profile, t('company.assistantFallback'));

  const [schedules, setSchedules] = useState<RouterSchedule[]>([]);
  const [occurrences, setOccurrences] = useState<Record<string, RouterScheduleOccurrence[]>>({});
  const [todos, setTodos] = useState<TodoItem[]>([]);
  const [realtimeFlows, setRealtimeFlows] = useState<RealtimeFlow[]>([]);
  const [webhookBaseUrl, setWebhookBaseUrl] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<SchedulesTab>(initialTab);
  const [realtimeCreateNonce, setRealtimeCreateNonce] = useState(0);
  const todosTabId = useId();
  const plansTabId = useId();
  const realtimeTabId = useId();
  const todosTabRef = useRef<HTMLButtonElement | null>(null);
  const plansTabRef = useRef<HTMLButtonElement | null>(null);
  const realtimeTabRef = useRef<HTMLButtonElement | null>(null);
  const [detailScheduleId, setDetailScheduleId] = useState<string | null>(null);
  const [editing, setEditing] = useState<RouterSchedule | null>(null);
  const [seed, setSeed] = useState<ScheduleTemplatePreset | ScheduleDraftSource | null>(null);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [todoDialogOpen, setTodoDialogOpen] = useState(false);
  const [todoBusy, setTodoBusy] = useState(false);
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
      const [rows, todoRows, flows, hookBase] = await Promise.all([
        window.opc.router.listSchedules(),
        window.opc.router.listTodos?.() ?? Promise.resolve([]),
        window.opc.router.listRealtimeFlows?.() ?? Promise.resolve([]),
        window.opc.router.getRealtimeWebhookBaseUrl?.() ?? Promise.resolve(null),
      ]);
      setSchedules(rows);
      setTodos(todoRows);
      setRealtimeFlows(flows);
      setWebhookBaseUrl(hookBase);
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

  const refreshRealtimeFlows = useCallback(async () => {
    if (!window.opc?.router) return;
    try {
      const [flows, hookBase] = await Promise.all([
        window.opc.router.listRealtimeFlows?.() ?? Promise.resolve([]),
        window.opc.router.getRealtimeWebhookBaseUrl?.() ?? Promise.resolve(null),
      ]);
      setRealtimeFlows(flows);
      setWebhookBaseUrl(hookBase);
      setSyncedAtMs(Date.now());
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    }
  }, []);

  const refreshTodos = useCallback(async () => {
    if (!window.opc?.router?.listTodos) return;
    try {
      const todoRows = await window.opc.router.listTodos();
      setTodos(todoRows);
      setSyncedAtMs(Date.now());
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    }
  }, []);

  useEffect(() => {
    void refresh();
    const unsubscribe = window.opc?.router.onScheduleChanged(() => void refresh());
    const unsubscribeTodos = window.opc?.router.onTodoChanged?.(() => void refreshTodos());
    const unsubscribeRealtime = window.opc?.router.onRealtimeFlowChanged?.(
      () => void refreshRealtimeFlows(),
    );
    const ticker = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => {
      unsubscribe?.();
      unsubscribeTodos?.();
      unsubscribeRealtime?.();
      window.clearInterval(ticker);
    };
  }, [refresh, refreshRealtimeFlows, refreshTodos]);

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

  const openCreateTodo = useCallback(() => {
    setError('');
    setTodoDialogOpen(true);
  }, []);

  useEffect(() => {
    return subscribeShortcutCommand((command) => {
      if (command !== 'new-schedule') return;
      if (activeTab === 'todos') {
        if (!todoDialogOpen) openCreateTodo();
      } else if (activeTab === 'realtime') {
        setRealtimeCreateNonce((n) => n + 1);
      } else if (!dialogOpen) {
        openCreate(null);
      }
    });
  }, [activeTab, dialogOpen, openCreate, openCreateTodo, todoDialogOpen]);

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

  const openTodoCount = useMemo(
    () => todos.filter((item) => item.status === 'open').length,
    [todos],
  );
  const activeRealtimeCount = useMemo(
    () => realtimeFlows.filter((f) => f.status === 'active').length,
    [realtimeFlows],
  );
  const attentionRealtimeCount = useMemo(
    () => realtimeFlows.filter((f) => isAttentionOrErrorFlow(f)).length,
    [realtimeFlows],
  );

  const saveTodo = async (draft: TodoDraft) => {
    setTodoBusy(true);
    setError('');
    try {
      await window.opc?.router.createTodo?.(draft);
      setTodoDialogOpen(false);
      await refreshTodos();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setTodoBusy(false);
    }
  };

  const completeTodo = async (id: string) => {
    setError('');
    try {
      await window.opc?.router.completeTodo?.(id);
      await refreshTodos();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    }
  };

  const reopenTodo = async (id: string) => {
    setError('');
    try {
      await window.opc?.router.reopenTodo?.(id);
      await refreshTodos();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    }
  };

  const snoozeTodoTomorrow = async (id: string) => {
    setError('');
    try {
      await window.opc?.router.snoozeTodo?.(id, Date.now() + 24 * 60 * 60_000);
      await refreshTodos();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    }
  };

  const deleteTodo = async (id: string) => {
    setError('');
    try {
      await window.opc?.router.deleteTodo?.(id);
      await refreshTodos();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    }
  };

  const focusTab = (tab: SchedulesTab) => {
    setActiveTab(tab);
    const refMap: Record<SchedulesTab, HTMLButtonElement | null> = {
      todos: todosTabRef.current,
      schedules: plansTabRef.current,
      realtime: realtimeTabRef.current,
    };
    refMap[tab]?.focus();
  };

  const handleTabKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const idx = TAB_ORDER.indexOf(activeTab);
    if (event.key === 'ArrowRight') {
      event.preventDefault();
      focusTab(TAB_ORDER[(idx + 1) % TAB_ORDER.length]!);
    } else if (event.key === 'ArrowLeft') {
      event.preventDefault();
      focusTab(TAB_ORDER[(idx - 1 + TAB_ORDER.length) % TAB_ORDER.length]!);
    } else if (event.key === 'Home') {
      event.preventDefault();
      focusTab(TAB_ORDER[0]!);
    } else if (event.key === 'End') {
      event.preventDefault();
      focusTab(TAB_ORDER[TAB_ORDER.length - 1]!);
    }
  };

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
    <main className="relative min-h-0 flex-1 overflow-y-auto bg-panel text-ink">
      {/* Gentle Top Ambient Watercolor & Silk Wash */}
      <div
        aria-hidden="true"
        className="sched-ambient-layer pointer-events-none absolute inset-x-0 top-0 z-0 h-[380px] overflow-hidden select-none"
        style={
          {
            '--sched-bg-light': `url(${scheduleAmbientLight})`,
            '--sched-bg-dark': `url(${scheduleAmbientDark})`,
          } as CSSProperties
        }
      />

      <div className="relative z-10 mx-auto w-full max-w-[760px] px-6 pt-12 pb-14 sm:px-8">
        {/* Minimal Editorial Header */}
        <header className="mb-4 flex items-start justify-between gap-4 sm:items-center">
          <div className="min-w-0 flex-1">
            <h1 className="text-[24px] font-bold tracking-tight text-ink">
              {activeTab === 'todos'
                ? t('todos.title')
                : activeTab === 'realtime'
                  ? t('realtime.title')
                  : t('schedules.title')}
            </h1>
            <p className="mt-1 text-xs-plus text-ink-tertiary">
              {activeTab === 'todos'
                ? t('todos.subtitle', { assistant: assistantLabel })
                : activeTab === 'realtime'
                  ? t('realtime.subtitle', { assistant: assistantLabel })
                  : t('schedules.subtitle', { assistant: assistantLabel })}
            </p>
          </div>

          <div className="flex shrink-0 items-center gap-2">
            <button
              type="button"
              onClick={() => void refresh()}
              disabled={loading}
              title={t('schedules.refresh')}
              className="inline-flex h-9 items-center gap-1.5 rounded-full border border-line/80 bg-surface/75 px-3.5 text-xs-plus font-medium text-ink-secondary tabular-nums backdrop-blur-md transition hover:border-line-strong hover:bg-surface hover:text-ink disabled:opacity-50"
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
              onClick={() => {
                if (activeTab === 'todos') {
                  openCreateTodo();
                } else if (activeTab === 'realtime') {
                  setRealtimeCreateNonce((n) => n + 1);
                } else {
                  openCreate(null);
                }
              }}
              className="inline-flex h-9 items-center gap-1.5 rounded-full bg-primary-btn px-4 text-sm font-medium text-primary-btn-text shadow-xs transition hover:bg-primary-btn-hover"
            >
              <Plus size={16} aria-hidden="true" />
              {activeTab === 'todos'
                ? t('todos.newTodo')
                : activeTab === 'realtime'
                  ? t('realtime.newFlow')
                  : t('schedules.newPlan')}
            </button>
          </div>
        </header>

        {/* Quiet Accessible Section Switcher with Border Underline Indicator (forced-colors safe) */}
        <div
          role="tablist"
          aria-label={t('schedules.title')}
          onKeyDown={handleTabKeyDown}
          className="mb-5 flex flex-nowrap items-center gap-6 overflow-x-auto border-b border-line/70"
        >
          <button
            ref={todosTabRef}
            id={todosTabId}
            type="button"
            role="tab"
            tabIndex={activeTab === 'todos' ? 0 : -1}
            aria-selected={activeTab === 'todos'}
            onClick={() => setActiveTab('todos')}
            className={cn(
              'relative inline-flex shrink-0 items-center gap-2 pb-2.5 text-sm font-medium transition-colors outline-none focus-visible:text-ink',
              activeTab === 'todos'
                ? 'text-ink'
                : 'text-ink-tertiary hover:text-ink-secondary',
            )}
          >
            <span>{t('schedules.tabs.todos')}</span>
            {openTodoCount > 0 ? (
              <span className="rounded-full bg-surface-muted px-1.5 py-px font-mono text-3xs text-ink-secondary tabular-nums">
                {openTodoCount}
              </span>
            ) : null}
            {activeTab === 'todos' ? (
              <span
                aria-hidden="true"
                className="pointer-events-none absolute inset-x-0 bottom-0 border-b-2 border-accent"
              />
            ) : null}
          </button>

          <button
            ref={plansTabRef}
            id={plansTabId}
            type="button"
            role="tab"
            tabIndex={activeTab === 'schedules' ? 0 : -1}
            aria-selected={activeTab === 'schedules'}
            onClick={() => setActiveTab('schedules')}
            className={cn(
              'relative inline-flex shrink-0 items-center gap-2 pb-2.5 text-sm font-medium transition-colors outline-none focus-visible:text-ink',
              activeTab === 'schedules'
                ? 'text-ink'
                : 'text-ink-tertiary hover:text-ink-secondary',
            )}
          >
            <span>{t('schedules.tabs.plans')}</span>
            {activeSchedules.length > 0 ? (
              <span className="rounded-full bg-surface-muted px-1.5 py-px font-mono text-3xs text-ink-secondary tabular-nums">
                {activeSchedules.length}
              </span>
            ) : null}
            {activeTab === 'schedules' ? (
              <span
                aria-hidden="true"
                className="pointer-events-none absolute inset-x-0 bottom-0 border-b-2 border-accent"
              />
            ) : null}
          </button>

          <button
            ref={realtimeTabRef}
            id={realtimeTabId}
            type="button"
            role="tab"
            tabIndex={activeTab === 'realtime' ? 0 : -1}
            aria-selected={activeTab === 'realtime'}
            onClick={() => setActiveTab('realtime')}
            className={cn(
              'relative inline-flex shrink-0 items-center gap-2 pb-2.5 text-sm font-medium transition-colors outline-none focus-visible:text-ink',
              activeTab === 'realtime'
                ? 'text-ink'
                : 'text-ink-tertiary hover:text-ink-secondary',
            )}
          >
            <span>{t('schedules.tabs.realtime')}</span>
            {activeRealtimeCount > 0 || realtimeFlows.length > 0 ? (
              <span className="rounded-full bg-surface-muted px-1.5 py-px font-mono text-3xs text-ink-secondary tabular-nums">
                {activeRealtimeCount}
              </span>
            ) : null}
            {attentionRealtimeCount > 0 ? (
              <span
                aria-label={t('realtime.filters.attention')}
                className="size-1.5 rounded-full bg-warning"
              />
            ) : null}
            {activeTab === 'realtime' ? (
              <span
                aria-hidden="true"
                className="pointer-events-none absolute inset-x-0 bottom-0 border-b-2 border-accent"
              />
            ) : null}
          </button>
        </div>

        {activeTab === 'todos' ? (
          <div role="tabpanel" aria-labelledby={todosTabId}>
            <TodoPanel
              assistantLabel={assistantLabel}
              locale={locale}
              nowMs={nowMs}
              todos={todos}
              error={todoDialogOpen ? '' : error}
              onOpenCreate={openCreateTodo}
              onComplete={completeTodo}
              onReopen={reopenTodo}
              onSnoozeTomorrow={snoozeTodoTomorrow}
              onDelete={deleteTodo}
            />
          </div>
        ) : activeTab === 'realtime' ? (
          <div role="tabpanel" aria-labelledby={realtimeTabId} tabIndex={0}>
            <RealtimeFlowsPanel
              assistantLabel={assistantLabel}
              locale={locale}
              nowMs={nowMs}
              flows={realtimeFlows}
              webhookBaseUrl={webhookBaseUrl}
              error={error}
              createRequestNonce={realtimeCreateNonce}
              onRefresh={refreshRealtimeFlows}
              onError={setError}
            />
          </div>
        ) : (
          <div role="tabpanel" aria-labelledby={plansTabId}>
        {/* Whisper-Quiet Single-Line Next Up Strip */}
        {nextUpcoming ? (
          <button
            type="button"
            onClick={() => setDetailScheduleId(nextUpcoming.id)}
            className="group mb-5 flex w-full items-center justify-between gap-3 rounded-xl border border-line/75 bg-surface/75 px-4 py-2.5 text-left backdrop-blur-md transition hover:border-line-strong hover:bg-surface"
          >
            <div className="flex min-w-0 flex-1 items-center gap-2.5 text-xs">
              <span className="relative flex size-2 shrink-0" aria-hidden="true">
                <span className="motion-safe:animate-ping absolute inline-flex size-full rounded-full bg-accent/55" />
                <span className="relative size-2 rounded-full bg-accent" />
              </span>
              <span className="shrink-0 font-medium text-ink-secondary">
                {t('schedules.spotlight.label')}
              </span>
              <span className="shrink-0 tabular-nums text-ink-tertiary">
                {formatScheduleDateTime(nextUpcoming.nextRunAt, nextUpcoming.timezone, locale, nowMs)}
              </span>
              <span className="shrink-0 font-medium tabular-nums text-accent-ink">
                {formatRelativeCountdown(nextUpcoming.nextRunAt, nowMs, locale)}
              </span>
              <span className="min-w-0 truncate font-medium text-ink group-hover:text-accent-ink">
                {nextUpcoming.title}
              </span>
            </div>
            <ChevronRight
              size={15}
              className="shrink-0 text-ink-quaternary transition-transform group-hover:translate-x-0.5 group-hover:text-ink-secondary"
              aria-hidden="true"
            />
          </button>
        ) : null}

        {/* Filter Toolbar & Breathing Single-Column Schedule List */}
        <section aria-label={t('schedules.title')}>
          <DesktopFilterBar
            filter={filter}
            onFilter={setFilter}
            counts={counts}
            query={query}
            onQuery={setQuery}
          />

          {error && !dialogOpen ? (
            <p
              role="alert"
              className="mb-3 rounded-xl border border-danger/35 bg-danger/10 px-4 py-2.5 text-xs text-danger backdrop-blur-sm"
            >
              {error}
            </p>
          ) : null}

          {visibleSchedules.length > 0 ? (
            filter === 'all' ? (
              <div className="space-y-6">
                {sortedRunning.length > 0 ? (
                  <div>
                    <div className="mb-2.5 flex items-center gap-2 px-1 text-2xs font-medium">
                      <span className="inline-flex items-center gap-1.5 text-success">
                        <span className="size-1.5 rounded-full bg-success ring-[3px] ring-success/15" />
                        <span>{t('schedules.status.active')}</span>
                      </span>
                      <span className="rounded-full bg-success/10 px-1.5 py-px font-mono text-3xs font-semibold text-success tabular-nums">
                        {sortedRunning.length}
                      </span>
                      <span className="h-px flex-1 bg-line/70" />
                    </div>
                    <div className="space-y-2.5">{sortedRunning.map(renderScheduleCard)}</div>
                  </div>
                ) : null}

                {sortedPaused.length > 0 ? (
                  <div>
                    <div className="mb-2.5 flex items-center gap-2 px-1 text-2xs font-medium">
                      <span className="inline-flex items-center gap-1.5 text-warning">
                        <span className="size-1.5 rounded-full bg-warning ring-[3px] ring-warning/15" />
                        <span>{t('schedules.status.paused')}</span>
                      </span>
                      <span className="rounded-full bg-warning/10 px-1.5 py-px font-mono text-3xs font-semibold text-warning tabular-nums">
                        {sortedPaused.length}
                      </span>
                      <span className="h-px flex-1 bg-line/70" />
                    </div>
                    <div className="space-y-2.5">{sortedPaused.map(renderScheduleCard)}</div>
                  </div>
                ) : null}

                {sortedFinished.length > 0 ? (
                  <div>
                    <button
                      type="button"
                      aria-expanded={finishedSectionOpen}
                      onClick={toggleFinishedSection}
                      className="group mb-2.5 flex w-full items-center gap-2 px-1 py-0.5 text-left text-2xs font-medium"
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
                      <span className="h-px flex-1 bg-line/70" />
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
                      <div className="space-y-2.5">{sortedFinished.map(renderScheduleCard)}</div>
                    ) : null}
                  </div>
                ) : null}
              </div>
            ) : filter === 'finished' ? (
              <div className="space-y-2.5">{sortedFinished.map(renderScheduleCard)}</div>
            ) : (
              <div className="space-y-2.5">{sortedLive.map(renderScheduleCard)}</div>
            )
          ) : schedules.length === 0 ? (
            <div className="rounded-xl border border-line/75 bg-surface/82 px-6 py-10 backdrop-blur-md">
              <div className="mx-auto flex max-w-md flex-col items-center text-center">
                <BuddyMark size="lg" phase="idle" interactive />
                <h2 className="mt-2.5 text-base font-semibold text-ink">
                  {t('schedules.empty.title')}
                </h2>
                <p className="mt-1.5 text-xs-plus leading-relaxed text-ink-tertiary">
                  {t('schedules.empty.subtitle', { assistant: assistantLabel })}
                </p>
                <button
                  type="button"
                  onClick={() => openCreate(null)}
                  className="mt-5 inline-flex h-9 items-center gap-1.5 rounded-full bg-primary-btn px-5 text-sm font-medium text-primary-btn-text transition hover:bg-primary-btn-hover"
                >
                  <Plus size={15} />
                  {t('schedules.newPlan')}
                </button>
              </div>

              <div className="mt-8 border-t border-line/75 pt-5">
                <div className="mb-3 flex items-center gap-1.5 text-xs font-medium text-ink-tertiary">
                  <Sparkles size={13} className="text-accent-ink" />
                  <span>{t('schedules.empty.quickStart')}</span>
                </div>
                <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
                  {SCHEDULE_TEMPLATES.slice(0, 3).map((preset) => (
                    <button
                      key={preset.id}
                      type="button"
                      onClick={() => openCreate(preset)}
                      className="group rounded-lg border border-line/80 bg-surface/75 p-3.5 text-left transition hover:border-line-strong hover:bg-surface"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="truncate text-sm font-medium text-ink group-hover:text-accent-ink">
                          {t(preset.titleKey)}
                        </span>
                      </div>
                      <span className="mt-1 inline-block rounded-full border border-line/75 bg-surface-muted/65 px-2 py-0.5 font-mono text-3xs text-ink-tertiary">
                        {t(`schedules.ruleKinds.${preset.kind}`)}
                        {preset.time ? ` · ${preset.time}` : ''}
                      </span>
                      <p className="mt-2 line-clamp-2 text-xs leading-relaxed text-ink-tertiary">
                        {t(preset.instructionKey)}
                      </p>
                    </button>
                  ))}
                </div>
              </div>
            </div>
          ) : (
            <div className="flex flex-col items-center justify-center rounded-xl border border-line/75 bg-surface/82 px-6 py-12 text-center backdrop-blur-md">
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
                className="mt-4 h-8 rounded-full border border-line bg-surface px-4 text-xs font-medium text-ink-secondary transition hover:border-line-strong hover:text-ink"
              >
                {t('schedules.empty.resetFilters')}
              </button>
            </div>
          )}
        </section>
          </div>
        )}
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

      <TodoDialog
        open={todoDialogOpen}
        assistantLabel={assistantLabel}
        busy={todoBusy}
        error={error}
        onClose={() => {
          setTodoDialogOpen(false);
          setError('');
        }}
        onSave={saveTodo}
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

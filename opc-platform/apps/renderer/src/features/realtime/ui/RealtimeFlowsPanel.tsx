import { useCallback, useEffect, useMemo, useState } from 'react';
import { MessageSquare, Plus, Search, SearchX, X } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useInRouterContext, useNavigate } from 'react-router-dom';
import type {
  RealtimeFlow,
  RealtimeFlowCheckRecord,
  RealtimeFlowDraft,
  RealtimeFlowDryRunResult,
  RealtimeFlowSpec,
  RealtimeFlowTriggerRecord,
} from '@opc/shared/domain';
import { cn } from '@/shared/lib/cn';
import { BuddyMark } from '@/shared/ui/BuddyMark';
import {
  filterRealtimeFlows,
  isAttentionOrErrorFlow,
  isFinishedFlow,
  type RealtimeFilter,
} from '../lib/realtimeTemplates';
import { RealtimeFlowCard } from './RealtimeFlowCard';
import { RealtimeFlowDetailDrawer } from './RealtimeFlowDetailDrawer';
import { RealtimeFlowDialog } from './RealtimeFlowDialog';

const DETAIL_HISTORY_LIMIT = 100;

const FILTER_OPTIONS: readonly { id: RealtimeFilter; labelKey: string }[] = [
  { id: 'all', labelKey: 'realtime.filters.all' },
  { id: 'active', labelKey: 'realtime.filters.active' },
  { id: 'attention', labelKey: 'realtime.filters.attention' },
  { id: 'paused', labelKey: 'realtime.filters.paused' },
  { id: 'finished', labelKey: 'realtime.filters.finished' },
];

function RouterGoChatButton({ label }: { label: string }) {
  const navigate = useNavigate();
  return (
    <button
      type="button"
      onClick={() => navigate('/chat')}
      className="inline-flex h-9 items-center gap-1.5 rounded-full bg-primary-btn px-5 text-sm font-medium text-primary-btn-text transition hover:bg-primary-btn-hover"
    >
      <MessageSquare size={15} aria-hidden="true" />
      <span>{label}</span>
    </button>
  );
}

function SafeGoChatButton({ label }: { label: string }) {
  const inRouter = useInRouterContext();
  if (inRouter) {
    return <RouterGoChatButton label={label} />;
  }
  return (
    <button
      type="button"
      onClick={() => {
        if (typeof window !== 'undefined') window.location.hash = '#/chat';
      }}
      className="inline-flex h-9 items-center gap-1.5 rounded-full bg-primary-btn px-5 text-sm font-medium text-primary-btn-text transition hover:bg-primary-btn-hover"
    >
      <MessageSquare size={15} aria-hidden="true" />
      <span>{label}</span>
    </button>
  );
}

interface RealtimeFlowsPanelProps {
  assistantLabel: string;
  locale: string;
  nowMs: number;
  flows: readonly RealtimeFlow[];
  webhookBaseUrl: string | null;
  error: string;
  createRequestNonce?: number;
  onRefresh: () => Promise<void>;
  onError: (msg: string) => void;
}

export function RealtimeFlowsPanel({
  assistantLabel,
  locale,
  nowMs,
  flows,
  webhookBaseUrl,
  error,
  createRequestNonce = 0,
  onRefresh,
  onError,
}: RealtimeFlowsPanelProps) {
  const { t } = useTranslation();
  const [filter, setFilter] = useState<RealtimeFilter>('all');
  const [query, setQuery] = useState('');
  const [detailFlowId, setDetailFlowId] = useState<string | null>(null);
  const [triggersByFlow, setTriggersByFlow] = useState<Record<string, RealtimeFlowTriggerRecord[]>>(
    {},
  );
  const [checksByFlow, setChecksByFlow] = useState<Record<string, RealtimeFlowCheckRecord[]>>({});
  const [dialogOpen, setDialogOpen] = useState(false);
  const [editing, setEditing] = useState<RealtimeFlow | null>(null);
  const [busy, setBusy] = useState(false);

  const openCreate = useCallback(() => {
    setDetailFlowId(null);
    setEditing(null);
    onError('');
    setDialogOpen(true);
  }, [onError]);

  useEffect(() => {
    if (createRequestNonce > 0) {
      openCreate();
    }
  }, [createRequestNonce, openCreate]);

  useEffect(() => {
    if (!detailFlowId || !window.opc?.router) return;
    let cancelled = false;
    void Promise.all([
      window.opc.router.listRealtimeFlowTriggers(detailFlowId, DETAIL_HISTORY_LIMIT),
      window.opc.router.listRealtimeFlowChecks?.(detailFlowId, DETAIL_HISTORY_LIMIT) ??
        Promise.resolve([]),
    ])
      .then(([triggerRows, checkRows]) => {
        if (cancelled) return;
        setTriggersByFlow((prev) => ({ ...prev, [detailFlowId]: triggerRows }));
        setChecksByFlow((prev) => ({ ...prev, [detailFlowId]: checkRows }));
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [detailFlowId, flows]);

  const counts: Record<RealtimeFilter, number> = useMemo(
    () => ({
      all: flows.length,
      active: flows.filter((f) => f.status === 'active').length,
      attention: flows.filter((f) => isAttentionOrErrorFlow(f)).length,
      paused: flows.filter((f) => f.status === 'paused').length,
      finished: flows.filter((f) => isFinishedFlow(f)).length,
    }),
    [flows],
  );

  const visible = useMemo(
    () => filterRealtimeFlows(flows, filter, query),
    [filter, flows, query],
  );

  const detailFlow = useMemo(
    () => flows.find((f) => f.id === detailFlowId) ?? null,
    [detailFlowId, flows],
  );

  const handleTogglePause = async (flow: RealtimeFlow) => {
    onError('');
    try {
      if (flow.status === 'active') {
        await window.opc!.router.pauseRealtimeFlow(flow.id);
      } else {
        await window.opc!.router.updateRealtimeFlow(flow.id, { status: 'active' });
      }
      await onRefresh();
    } catch (reason) {
      onError(reason instanceof Error ? reason.message : String(reason));
    }
  };

  const handleProbeAndResume = async (flow: RealtimeFlow) => {
    onError('');
    try {
      const testRes = await window.opc!.router.testRealtimeFlow(flow.spec);
      if (!testRes.ok) {
        onError(testRes.error ?? '试跑失败');
        setDetailFlowId(flow.id);
        return;
      }
      await window.opc!.router.updateRealtimeFlow(flow.id, { status: 'active' });
      await onRefresh();
    } catch (reason) {
      onError(reason instanceof Error ? reason.message : String(reason));
    }
  };

  const handleDryRun = async (flow: RealtimeFlow): Promise<RealtimeFlowDryRunResult | null> => {
    if (!window.opc?.router) return null;
    return window.opc.router.testRealtimeFlow(flow.spec);
  };

  const handleUpdateInterval = async (flow: RealtimeFlow, intervalMs: number) => {
    if (flow.spec.source.kind !== 'http' && flow.spec.source.kind !== 'browser_cdp') return;
    onError('');
    try {
      await window.opc!.router.updateRealtimeFlow(flow.id, {
        spec: {
          ...flow.spec,
          source: {
            ...flow.spec.source,
            intervalMs,
          },
        },
      });
      await onRefresh();
    } catch (reason) {
      onError(reason instanceof Error ? reason.message : String(reason));
    }
  };

  const handleSave = async (draft: RealtimeFlowDraft) => {
    setBusy(true);
    onError('');
    try {
      if (editing) {
        await window.opc!.router.updateRealtimeFlow(editing.id, {
          title: draft.title,
          ...(draft.description !== undefined ? { description: draft.description } : {}),
          spec: draft.spec,
        });
      } else {
        await window.opc!.router.createRealtimeFlow(draft);
      }
      setDialogOpen(false);
      setEditing(null);
      await onRefresh();
    } catch (reason) {
      onError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setBusy(false);
    }
  };

  const handleDelete = async (flow: RealtimeFlow) => {
    onError('');
    try {
      await window.opc!.router.deleteRealtimeFlow(flow.id);
      setDetailFlowId(null);
      await onRefresh();
    } catch (reason) {
      onError(reason instanceof Error ? reason.message : String(reason));
    }
  };

  const handleDialogTest = async (spec: RealtimeFlowSpec): Promise<RealtimeFlowDryRunResult> => {
    return window.opc!.router.testRealtimeFlow(spec);
  };

  return (
    <section aria-label={t('realtime.title')}>
      {/* Frosted Filter Strip */}
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div className="inline-flex flex-wrap items-center gap-1 rounded-full border border-line/75 bg-surface/70 p-1 backdrop-blur-md">
          {FILTER_OPTIONS.map((opt) => {
            const active = opt.id === filter;
            return (
              <button
                key={opt.id}
                type="button"
                aria-pressed={active}
                onClick={() => setFilter(opt.id)}
                className={cn(
                  'inline-flex h-7 items-center gap-1.5 rounded-full px-3 text-xs transition',
                  active
                    ? 'bg-surface font-medium text-ink shadow-xs'
                    : 'text-ink-tertiary hover:text-ink',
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
            onChange={(event) => setQuery(event.target.value)}
            placeholder={t('realtime.searchPlaceholder')}
            className="min-w-0 flex-1 bg-transparent text-xs text-ink outline-none placeholder:text-ink-quaternary"
          />
          {query ? (
            <button
              type="button"
              onClick={() => setQuery('')}
              aria-label={t('realtime.clearSearch')}
              className="rounded-full p-0.5 text-ink-quaternary hover:text-ink"
            >
              <X size={12} />
            </button>
          ) : null}
        </label>
      </div>

      {error && !dialogOpen ? (
        <p
          role="alert"
          className="mb-3 rounded-2xl border border-danger/35 bg-danger/10 px-4 py-2.5 text-xs text-danger backdrop-blur-sm"
        >
          {error}
        </p>
      ) : null}

      {visible.length > 0 ? (
        <div className="space-y-2.5">
          {visible.map((flow, index) => (
            <RealtimeFlowCard
              key={flow.id}
              flow={flow}
              nowMs={nowMs}
              locale={locale}
              onOpen={() => setDetailFlowId(flow.id)}
              onToggle={() => void handleTogglePause(flow)}
              onProbeAndResume={() => void handleProbeAndResume(flow)}
              style={{ animationDelay: `${Math.min(index, 6) * 35}ms` }}
            />
          ))}
        </div>
      ) : flows.length === 0 ? (
        <div className="rounded-3xl border border-line/75 bg-surface/82 px-6 py-10 backdrop-blur-md">
          <div className="mx-auto flex max-w-md flex-col items-center text-center">
            <BuddyMark size="lg" phase="idle" interactive />
            <h2 className="mt-2.5 text-base font-semibold text-ink">
              {t('realtime.empty.title')}
            </h2>
            <p className="mt-1.5 text-xs-plus leading-relaxed text-ink-tertiary">
              {t('realtime.empty.subtitle', { assistant: assistantLabel })}
            </p>
            <div className="mt-5 flex flex-wrap items-center justify-center gap-2.5">
              <SafeGoChatButton label={t('realtime.empty.goChat')} />
              <button
                type="button"
                onClick={openCreate}
                className="inline-flex h-9 items-center gap-1.5 rounded-full border border-line bg-surface px-4 text-xs font-medium text-ink-secondary transition hover:border-line-strong hover:text-ink"
              >
                <Plus size={14} aria-hidden="true" />
                <span>{t('realtime.empty.manualCreate')}</span>
              </button>
            </div>
          </div>
        </div>
      ) : (
        <div className="flex flex-col items-center justify-center rounded-3xl border border-line/75 bg-surface/82 px-6 py-12 text-center backdrop-blur-md">
          <span className="mb-3 grid size-10 place-items-center rounded-full bg-surface-muted text-ink-quaternary">
            <SearchX size={18} aria-hidden="true" />
          </span>
          <p className="text-sm font-medium text-ink">{t('realtime.empty.noMatchTitle')}</p>
          <p className="mt-1 text-xs text-ink-tertiary">{t('realtime.empty.noMatchSubtitle')}</p>
          <button
            type="button"
            onClick={() => {
              setFilter('all');
              setQuery('');
            }}
            className="mt-4 h-8 rounded-full border border-line bg-surface px-4 text-xs font-medium text-ink-secondary transition hover:border-line-strong hover:text-ink"
          >
            {t('realtime.empty.resetFilters')}
          </button>
        </div>
      )}

      <RealtimeFlowDetailDrawer
        flow={detailFlow}
        triggers={detailFlow ? (triggersByFlow[detailFlow.id] ?? []) : []}
        checks={detailFlow ? (checksByFlow[detailFlow.id] ?? []) : []}
        webhookBaseUrl={webhookBaseUrl}
        nowMs={nowMs}
        locale={locale}
        onClose={() => setDetailFlowId(null)}
        onEdit={(flow) => {
          setDetailFlowId(null);
          setEditing(flow);
          onError('');
          setDialogOpen(true);
        }}
        onTogglePause={(flow) => void handleTogglePause(flow)}
        onUpdateInterval={handleUpdateInterval}
        onDelete={(flow) => void handleDelete(flow)}
        onDryRun={handleDryRun}
      />

      <RealtimeFlowDialog
        open={dialogOpen}
        editing={editing}
        busy={busy}
        error={error}
        locale={locale}
        onClose={() => {
          setDialogOpen(false);
          setEditing(null);
          onError('');
        }}
        onSave={handleSave}
        onTest={handleDialogTest}
      />
    </section>
  );
}

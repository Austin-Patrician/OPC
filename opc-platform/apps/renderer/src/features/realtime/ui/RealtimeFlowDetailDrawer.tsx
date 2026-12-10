import { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Check,
  Copy,
  Pause,
  PenLine,
  Play,
  RotateCcw,
  Trash2,
  X,
} from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type {
  RealtimeFlow,
  RealtimeFlowCheckRecord,
  RealtimeFlowDryRunResult,
  RealtimeFlowTriggerRecord,
} from '@opc/shared/domain';
import { cn } from '@/shared/lib/cn';
import { RealtimeConditionSection } from './RealtimeConditionSection';
import { RealtimeSourceIcon } from './RealtimeFlowCard';
import { RealtimeHistorySection } from './RealtimeHistorySection';
import {
  formatIntervalShort,
  formatRelativeCheckedAt,
  formatSampleValue,
  formatSourceCadence,
  formatSourceTarget,
  isAttentionOrErrorFlow,
  isFinishedFlow,
  POLL_INTERVAL_PRESETS_MS,
} from '../lib/realtimeTemplates';

interface RealtimeFlowDetailDrawerProps {
  flow: RealtimeFlow | null;
  triggers: readonly RealtimeFlowTriggerRecord[];
  checks?: readonly RealtimeFlowCheckRecord[];
  webhookBaseUrl: string | null;
  nowMs: number;
  locale: string;
  onClose: () => void;
  onEdit: (flow: RealtimeFlow) => void;
  onTogglePause: (flow: RealtimeFlow) => void;
  onUpdateInterval?: (flow: RealtimeFlow, intervalMs: number) => Promise<void>;
  onDelete: (flow: RealtimeFlow) => void;
  onDryRun: (flow: RealtimeFlow) => Promise<RealtimeFlowDryRunResult | null>;
}

/** Right-side frosted slide-over detail drawer for inspecting, testing, and managing a live watcher. */
export function RealtimeFlowDetailDrawer({
  flow,
  triggers,
  checks = [],
  webhookBaseUrl,
  nowMs,
  locale,
  onClose,
  onEdit,
  onTogglePause,
  onUpdateInterval,
  onDelete,
  onDryRun,
}: RealtimeFlowDetailDrawerProps) {
  const { t } = useTranslation();
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [probing, setProbing] = useState(false);
  const [probeResult, setProbeResult] = useState<RealtimeFlowDryRunResult | null>(null);
  const [copiedWebhook, setCopiedWebhook] = useState(false);
  const [updatingInterval, setUpdatingInterval] = useState(false);

  useEffect(() => {
    setConfirmDelete(false);
    setProbeResult(null);
    setCopiedWebhook(false);
    setUpdatingInterval(false);
  }, [flow?.id]);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (flow) {
      if (!dialog.open) dialog.showModal();
    } else if (dialog.open) {
      dialog.close();
    }
  }, [flow]);

  // Fallback light-dismiss for engines without `closedby="any"`.
  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog || 'closedBy' in HTMLDialogElement.prototype) return;
    const onPointerClick = (event: MouseEvent) => {
      if (event.target === dialog) {
        onClose();
      }
    };
    dialog.addEventListener('click', onPointerClick);
    return () => dialog.removeEventListener('click', onPointerClick);
  }, [onClose]);

  useEffect(() => {
    if (!confirmDelete) return undefined;
    const timer = window.setTimeout(() => setConfirmDelete(false), 3500);
    return () => window.clearTimeout(timer);
  }, [confirmDelete]);

  if (!flow) {
    return (
      <dialog
        ref={dialogRef}
        {...({ closedby: 'any' } as Record<string, string>)}
        onCancel={onClose}
        className="sched-drawer-dialog"
      />
    );
  }

  const finished = isFinishedFlow(flow);
  const attention = isAttentionOrErrorFlow(flow);
  const webhookUrl =
    flow.spec.source.kind === 'webhook'
      ? `${webhookBaseUrl ?? 'http://127.0.0.1:19876'}/hooks/${encodeURIComponent(flow.spec.source.pathKey)}`
      : null;

  const handleProbe = async () => {
    setProbing(true);
    try {
      const res = await onDryRun(flow);
      setProbeResult(res);
    } finally {
      setProbing(false);
    }
  };

  const handleCopyWebhook = async () => {
    if (!webhookUrl) return;
    try {
      await navigator.clipboard.writeText(webhookUrl);
      setCopiedWebhook(true);
      window.setTimeout(() => setCopiedWebhook(false), 1800);
    } catch {
      // Ignore clipboard failures in restricted contexts.
    }
  };

  const statusBadgeCls =
    flow.status === 'active'
      ? 'border-success/25 bg-success/10 text-success'
      : attention
        ? 'border-warning/30 bg-warning/10 text-warning'
        : flow.status === 'paused'
          ? 'border-line bg-surface-muted text-ink-secondary'
          : 'border-line bg-surface-muted text-ink-tertiary';

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby="realtime-drawer-title"
      {...({ closedby: 'any' } as Record<string, string>)}
      onClose={onClose}
      className="sched-drawer-dialog"
    >
      <div className="flex h-full w-full justify-end sm:p-3" onClick={onClose}>
        <div
          onClick={(event) => event.stopPropagation()}
          className="sched-drawer-panel flex h-full w-full max-w-[470px] flex-col overflow-hidden border border-line bg-panel text-ink shadow-popover sm:rounded-2xl"
        >
          <div className="min-h-0 flex-1 overflow-y-auto px-5 pt-5 pb-6">
            {/* Top Status + Source Kind + Close */}
            <div className="flex items-center justify-between gap-3">
              <div className="flex min-w-0 flex-wrap items-center gap-2">
                <span
                  className={cn(
                    'inline-flex shrink-0 items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-3xs font-medium',
                    statusBadgeCls,
                  )}
                >
                  {t(`realtime.status.${flow.status}`)}
                </span>
                <span className="inline-flex min-w-0 items-center gap-1 rounded-md border border-line bg-surface-muted/65 px-2 py-0.5 text-2xs text-ink-secondary">
                  <RealtimeSourceIcon kind={flow.spec.source.kind} size={11} />
                  <span>{t(`realtime.sources.${flow.spec.source.kind}`)}</span>
                </span>
                <span className="inline-flex shrink-0 items-center rounded-md border border-line/80 bg-surface/75 px-2 py-0.5 text-2xs text-ink-tertiary tabular-nums">
                  {formatSourceCadence(flow.spec.source, locale)}
                </span>
              </div>
              <button
                type="button"
                aria-label={t('common.close', { defaultValue: 'Close' })}
                onClick={onClose}
                className="grid size-8 shrink-0 place-items-center rounded-lg border border-line bg-surface text-ink-tertiary transition hover:border-line-strong hover:text-ink"
              >
                <X size={15} strokeWidth={1.75} />
              </button>
            </div>

            <h2
              id="realtime-drawer-title"
              className="mt-3.5 text-lg leading-snug font-bold tracking-tight text-ink"
            >
              {flow.title}
            </h2>
            {flow.description ? (
              <p className="mt-1 text-xs leading-relaxed text-ink-tertiary">{flow.description}</p>
            ) : null}

            {/* Source & Webhook Endpoint */}
            <div className="mt-3.5 rounded-xl border border-line bg-surface/85 px-3.5 py-2.5 text-xs">
              <div className="font-mono text-2xs break-all text-ink-secondary">
                {webhookUrl ?? formatSourceTarget(flow.spec.source)}
              </div>
              {webhookUrl ? (
                <button
                  type="button"
                  onClick={() => void handleCopyWebhook()}
                  className="mt-2 inline-flex items-center gap-1 rounded-full border border-line bg-surface-muted/60 px-2.5 py-0.5 text-3xs text-ink-secondary transition hover:border-line-strong hover:text-ink"
                >
                  {copiedWebhook ? <Check size={11} /> : <Copy size={11} />}
                  <span>
                    {copiedWebhook ? t('realtime.copied') : t('realtime.copyWebhook')}
                  </span>
                </button>
              ) : null}
              {(flow.spec.source.kind === 'http' || flow.spec.source.kind === 'browser_cdp') &&
              !finished &&
              onUpdateInterval ? (
                <div className="mt-2.5 flex flex-wrap items-center gap-1.5 border-t border-line/60 pt-2">
                  <span className="text-3xs text-ink-quaternary">
                    {t('realtime.pollingInterval')}
                  </span>
                  {(() => {
                    const source = flow.spec.source;
                    const sourceKind = source.kind;
                    const currentMs = source.intervalMs;
                    const basePresets = POLL_INTERVAL_PRESETS_MS[sourceKind];
                    const presets = basePresets.includes(currentMs)
                      ? basePresets
                      : [...basePresets, currentMs].sort((a, b) => a - b);
                    return presets.map((ms) => {
                      const active = currentMs === ms;
                      return (
                        <button
                          key={ms}
                          type="button"
                          disabled={updatingInterval || active}
                          onClick={async () => {
                            setUpdatingInterval(true);
                            try {
                              await onUpdateInterval(flow, ms);
                            } finally {
                              setUpdatingInterval(false);
                            }
                          }}
                          className={cn(
                            'inline-flex h-6 items-center rounded-full border px-2 text-3xs tabular-nums transition disabled:cursor-default',
                            active
                              ? 'border-accent/40 bg-accent/12 font-medium text-accent-ink'
                              : 'border-line bg-surface-muted/50 text-ink-secondary hover:border-line-strong hover:text-ink disabled:opacity-50',
                          )}
                        >
                          {formatIntervalShort(ms, locale)}
                        </button>
                      );
                    });
                  })()}
                </div>
              ) : null}
            </div>

            {attention && flow.state.lastError ? (
              <div className="mt-3 rounded-xl border border-warning/35 bg-warning/10 px-3.5 py-2.5 text-xs leading-relaxed text-warning">
                <div className="flex items-start gap-2">
                  <AlertTriangle size={14} className="mt-0.5 shrink-0" aria-hidden="true" />
                  <span>{flow.state.lastError}</span>
                </div>
              </div>
            ) : null}

            {/* Structured Trigger Condition, Policy & Collapsible Technical Details */}
            <RealtimeConditionSection flow={flow} locale={locale} />

            {/* Live Sample & Instant Dry-Run Probe */}
            <div className="mt-4 rounded-xl border border-line bg-surface px-4 py-3">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-medium text-ink-secondary">
                  {t('realtime.latestSample')} ·{' '}
                  <span className="text-ink-quaternary tabular-nums">
                    {formatRelativeCheckedAt(flow.state.lastCheckedAt, nowMs, locale)}
                  </span>
                  {(flow.checkCount ?? 0) > 0 ? (
                    <span className="text-ink-quaternary tabular-nums">
                      {' '}· {t('realtime.checksCount', { count: flow.checkCount })}
                    </span>
                  ) : null}
                </span>
                <button
                  type="button"
                  disabled={probing}
                  onClick={() => void handleProbe()}
                  className="inline-flex h-7 items-center gap-1 rounded-full border border-line bg-surface-muted/60 px-2.5 text-3xs font-medium text-ink-secondary transition hover:border-line-strong hover:text-ink disabled:opacity-50"
                >
                  <RotateCcw size={11} className={cn(probing && 'animate-spin')} />
                  <span>{probing ? t('realtime.probing') : t('realtime.probeNow')}</span>
                </button>
              </div>

              {flow.state.lastSample ? (
                <div className="mt-2.5 flex flex-wrap gap-1.5">
                  {Object.entries(flow.state.lastSample).map(([k, v]) => {
                    const fullText = formatSampleValue(v);
                    return (
                      <span
                        key={k}
                        title={`${k}: ${fullText}`}
                        className="inline-flex max-w-full items-center gap-1 rounded-md border border-line/70 bg-surface-muted/50 px-2 py-0.5 font-mono text-3xs text-ink-secondary"
                      >
                        <span className="shrink-0 text-ink-quaternary">{k}:</span>
                        <span className="truncate font-semibold text-ink tabular-nums">
                          {formatSampleValue(v, { compact: true })}
                        </span>
                      </span>
                    );
                  })}
                </div>
              ) : (
                <p className="mt-2 text-2xs text-ink-quaternary">{t('realtime.waitingSample')}</p>
              )}

              {probeResult ? (
                <div
                  className={cn(
                    'mt-3 rounded-lg border px-3 py-2 text-2xs leading-relaxed',
                    probeResult.ok
                      ? 'border-success/30 bg-success/8 text-success'
                      : 'border-danger/35 bg-danger/10 text-danger',
                  )}
                >
                  {probeResult.ok ? (
                    <>
                      <div className="font-medium">
                        {t('realtime.probeSuccess', { ms: probeResult.latencyMs })}
                      </div>
                      {probeResult.sample ? (
                        <div className="mt-1 font-mono text-3xs text-ink">
                          {JSON.stringify(probeResult.sample)}
                        </div>
                      ) : null}
                      {probeResult.warnings.length > 0 ? (
                        <div className="mt-1 text-3xs text-warning">
                          {probeResult.warnings.join('；')}
                        </div>
                      ) : null}
                    </>
                  ) : (
                    <div>{probeResult.error}</div>
                  )}
                </div>
              ) : null}
            </div>

            {/* Execution & Trigger History */}
            <RealtimeHistorySection
              flow={flow}
              checks={checks}
              triggers={triggers}
              locale={locale}
            />
          </div>

          {/* Drawer Footer Actions */}
          <footer className="flex flex-wrap items-center justify-between gap-2 border-t border-line bg-surface/90 px-5 py-3.5 backdrop-blur-md">
            <div className="flex items-center gap-2">
              {!finished ? (
                <button
                  type="button"
                  onClick={() => onTogglePause(flow)}
                  className="inline-flex h-8 items-center gap-1.5 rounded-full border border-line bg-surface px-3 text-xs font-medium text-ink-secondary transition hover:border-line-strong hover:text-ink"
                >
                  {flow.status === 'active' ? (
                    <>
                      <Pause size={13} />
                      <span>{t('realtime.actions.pause')}</span>
                    </>
                  ) : (
                    <>
                      <Play size={13} />
                      <span>{t('realtime.actions.resume')}</span>
                    </>
                  )}
                </button>
              ) : null}

              <button
                type="button"
                onClick={() => onEdit(flow)}
                className="inline-flex h-8 items-center gap-1.5 rounded-full border border-line bg-surface px-3 text-xs font-medium text-ink-secondary transition hover:border-line-strong hover:text-ink"
              >
                <PenLine size={13} />
                <span>{t('realtime.actions.edit')}</span>
              </button>
            </div>

            <button
              type="button"
              onClick={() => {
                if (!confirmDelete) {
                  setConfirmDelete(true);
                  return;
                }
                onDelete(flow);
              }}
              className={cn(
                'inline-flex h-8 items-center gap-1.5 rounded-full border px-3 text-xs font-medium transition',
                confirmDelete
                  ? 'border-danger bg-danger text-white'
                  : 'border-line bg-surface text-danger hover:border-danger/50',
              )}
            >
              <Trash2 size={13} />
              <span>
                {confirmDelete
                  ? t('realtime.actions.confirmDelete')
                  : t('realtime.actions.delete')}
              </span>
            </button>
          </footer>
        </div>
      </div>
    </dialog>
  );
}

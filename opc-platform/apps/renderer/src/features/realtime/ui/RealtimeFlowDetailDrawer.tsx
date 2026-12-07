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
  RealtimeFlowCheckOutcome,
  RealtimeFlowCheckRecord,
  RealtimeFlowDryRunResult,
  RealtimeFlowTriggerRecord,
} from '@opc/shared/domain';
import { cn } from '@/shared/lib/cn';
import { RealtimeSourceIcon } from './RealtimeFlowCard';
import {
  formatIntervalShort,
  formatRelativeCheckedAt,
  formatSampleValue,
  formatSourceCadence,
  formatSourceTarget,
  isAttentionOrErrorFlow,
  isFinishedFlow,
  POLL_INTERVAL_PRESETS_MS,
  summarizeConditionExpr,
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
  const isZh = locale.startsWith('zh');
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [probing, setProbing] = useState(false);
  const [probeResult, setProbeResult] = useState<RealtimeFlowDryRunResult | null>(null);
  const [copiedWebhook, setCopiedWebhook] = useState(false);
  const [updatingInterval, setUpdatingInterval] = useState(false);
  const [tabOverrideByFlow, setTabOverrideByFlow] = useState<
    Record<string, 'checks' | 'triggers'>
  >({});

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

            {/* Condition + Callback Summary */}
            <div className="mt-4 space-y-2.5 rounded-xl border border-line bg-surface px-4 py-3 text-xs">
              <div>
                <div className="text-3xs font-medium text-ink-quaternary">
                  {t('realtime.ruleSummary')}
                </div>
                <div className="mt-1 font-mono text-xs text-ink">
                  {summarizeConditionExpr(flow.spec.evaluate)}
                </div>
              </div>
              {flow.spec.reaction.callbackInstruction ? (
                <div className="border-t border-line/70 pt-2">
                  <div className="text-3xs font-medium text-ink-quaternary">
                    {t('realtime.callbackPrompt')}
                  </div>
                  <p className="mt-1 leading-relaxed text-ink-secondary">
                    {flow.spec.reaction.callbackInstruction}
                  </p>
                </div>
              ) : null}
            </div>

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
                  {Object.entries(flow.state.lastSample).map(([k, v]) => (
                    <span
                      key={k}
                      className="rounded-md border border-line/70 bg-surface-muted/50 px-2 py-0.5 font-mono text-3xs text-ink-secondary"
                    >
                      <span className="text-ink-quaternary">{k}: </span>
                      <span className="font-semibold text-ink">{formatSampleValue(v)}</span>
                    </span>
                  ))}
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
            {(() => {
              const activeHistoryTab =
                tabOverrideByFlow[flow.id] ?? (triggers.length > 0 ? 'triggers' : 'checks');
              return (
                <div className="mt-5">
                  <div className="mb-2.5 flex items-center justify-between gap-2">
                    <div
                      role="tablist"
                      aria-label={t('realtime.checkHistory')}
                      className="inline-flex items-center gap-1 rounded-full border border-line/75 bg-surface-muted/60 p-0.5"
                    >
                      <button
                        type="button"
                        role="tab"
                        aria-selected={activeHistoryTab === 'checks'}
                        onClick={() =>
                          setTabOverrideByFlow((prev) => ({ ...prev, [flow.id]: 'checks' }))
                        }
                        className={cn(
                          'inline-flex h-6 items-center gap-1 rounded-full px-2.5 text-3xs transition',
                          activeHistoryTab === 'checks'
                            ? 'bg-surface font-medium text-ink shadow-xs'
                            : 'text-ink-tertiary hover:text-ink',
                        )}
                      >
                        <span>{t('realtime.checkHistory')}</span>
                        <span className="font-mono text-[10px] text-ink-quaternary tabular-nums">
                          {checks.length}
                        </span>
                      </button>
                      <button
                        type="button"
                        role="tab"
                        aria-selected={activeHistoryTab === 'triggers'}
                        onClick={() =>
                          setTabOverrideByFlow((prev) => ({ ...prev, [flow.id]: 'triggers' }))
                        }
                        className={cn(
                          'inline-flex h-6 items-center gap-1 rounded-full px-2.5 text-3xs transition',
                          activeHistoryTab === 'triggers'
                            ? 'bg-surface font-medium text-ink shadow-xs'
                            : 'text-ink-tertiary hover:text-ink',
                        )}
                      >
                        <span>{t('realtime.triggerHistory')}</span>
                        <span className="font-mono text-[10px] text-ink-quaternary tabular-nums">
                          {triggers.length}
                        </span>
                      </button>
                    </div>
                  </div>

                  {activeHistoryTab === 'checks' ? (
                    checks.length === 0 ? (
                      <p className="rounded-xl border border-line/70 bg-surface/60 px-3.5 py-3 text-xs text-ink-quaternary">
                        {flow.status === 'paused'
                          ? t('realtime.noChecksYetPaused')
                          : t('realtime.noChecksYetActive')}
                      </p>
                    ) : (
                      <ul className="space-y-2">
                        {checks.map((item) => (
                          <li
                            key={item.id}
                            className="rounded-xl border border-line/75 bg-surface/85 px-3.5 py-2 text-xs"
                          >
                            <div className="flex items-center justify-between gap-2">
                              <div className="flex items-center gap-1.5">
                                <span
                                  className={cn(
                                    'inline-flex items-center rounded-full border px-2 py-0.5 text-[10.5px] font-medium',
                                    checkOutcomeBadgeClass(item.outcome),
                                  )}
                                >
                                  {t(`realtime.checkOutcome.${item.outcome}`)}
                                </span>
                                {item.latencyMs !== undefined ? (
                                  <span className="font-mono text-3xs text-ink-quaternary tabular-nums">
                                    {item.latencyMs}ms
                                  </span>
                                ) : null}
                              </div>
                              <span className="font-mono text-3xs text-ink-quaternary tabular-nums">
                                {new Date(item.checkedAt).toLocaleTimeString(locale, {
                                  hour12: false,
                                })}
                              </span>
                            </div>

                            {item.error ? (
                              <p className="mt-1.5 text-2xs break-all text-danger">{item.error}</p>
                            ) : item.sample ? (
                              <div className="mt-1.5 flex flex-wrap gap-1">
                                {Object.entries(item.sample)
                                  .slice(0, 4)
                                  .map(([k, v]) => (
                                    <span
                                      key={k}
                                      className="rounded-md border border-line/60 bg-surface-muted/45 px-1.5 py-0.5 font-mono text-3xs text-ink-secondary"
                                    >
                                      <span className="text-ink-quaternary">{k}: </span>
                                      <span className="font-medium text-ink">
                                        {formatSampleValue(v)}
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
                          </li>
                        ))}
                      </ul>
                    )
                  ) : triggers.length === 0 ? (
                    <p className="rounded-xl border border-line/70 bg-surface/60 px-3.5 py-3 text-xs text-ink-quaternary">
                      {t('realtime.noTriggersYet')}
                    </p>
                  ) : (
                    <ul className="space-y-2">
                      {triggers.map((item) => (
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
                  )}
                </div>
              );
            })()}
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

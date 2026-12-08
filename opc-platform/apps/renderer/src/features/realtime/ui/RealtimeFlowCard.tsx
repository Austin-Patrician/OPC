import type { CSSProperties } from 'react';
import {
  Activity,
  AlertTriangle,
  ChevronRight,
  FileText,
  Globe,
  Monitor,
  Radio,
  RotateCcw,
  Webhook,
} from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type { RealtimeFlow, RealtimeSourceSpec } from '@opc/shared/domain';
import { cn } from '@/shared/lib/cn';
import { DesktopScheduleSwitch } from '../../schedules/ui/DesktopScheduleAtoms';
import {
  formatRelativeCheckedAt,
  formatSampleValue,
  formatSourceCadence,
  formatSourceTarget,
  isAttentionOrErrorFlow,
  isFinishedFlow,
  summarizeConditionExpr,
} from '../lib/realtimeTemplates';

interface RealtimeFlowCardProps {
  flow: RealtimeFlow;
  nowMs: number;
  locale: string;
  onOpen: () => void;
  onToggle: () => void;
  onProbeAndResume?: () => void;
  style?: CSSProperties;
}

export function RealtimeSourceIcon({
  kind,
  size = 12,
}: {
  kind: RealtimeSourceSpec['kind'];
  size?: number;
}) {
  const Icon =
    kind === 'http'
      ? Globe
      : kind === 'websocket'
        ? Radio
        : kind === 'sse'
          ? Activity
          : kind === 'webhook'
            ? Webhook
            : kind === 'fs'
              ? FileText
              : Monitor;
  return <Icon size={size} strokeWidth={1.75} className="shrink-0" aria-hidden="true" />;
}

/** Calm frosted card displaying live sampled scalars, condition summary, and single-tap switch. */
export function RealtimeFlowCard({
  flow,
  nowMs,
  locale,
  onOpen,
  onToggle,
  onProbeAndResume,
  style,
}: RealtimeFlowCardProps) {
  const { t } = useTranslation();
  const attention = isAttentionOrErrorFlow(flow);
  const finished = isFinishedFlow(flow);
  const sampleEntries = flow.state.lastSample
    ? Object.entries(flow.state.lastSample).slice(0, 4)
    : [];

  const statusDotCls =
    flow.status === 'active'
      ? 'bg-success'
      : flow.status === 'needs_attention'
        ? 'bg-warning'
        : flow.status === 'error'
          ? 'bg-danger'
          : flow.status === 'paused'
            ? 'bg-warning'
            : 'bg-ink-quaternary';

  const canSwitch = flow.status === 'active' || flow.status === 'paused';

  return (
    <article
      role="button"
      tabIndex={0}
      aria-label={flow.title}
      onClick={onOpen}
      onKeyDown={(event) => {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault();
          onOpen();
        }
      }}
      style={style}
      className={cn(
        'sched-rise group flex cursor-pointer flex-col rounded-[20px] border px-5 py-4 backdrop-blur-sm transition outline-none focus-visible:ring-2 focus-visible:ring-accent',
        flow.status === 'active'
          ? 'border-line/75 bg-surface/85 shadow-[0_2px_12px_-6px_rgba(15,23,42,0.06)] hover:border-line-strong hover:bg-surface'
          : attention
            ? 'border-warning/40 bg-surface/90 shadow-[0_2px_12px_-6px_rgba(245,158,11,0.12)] hover:border-warning/65 hover:bg-surface'
            : flow.status === 'paused'
              ? 'border-line/70 bg-surface/75 hover:border-line-strong hover:bg-surface'
              : 'border-line/60 bg-surface/55 hover:border-line hover:bg-surface/80',
      )}
    >
      {/* Top Row: Status Dot + Title + Source Pill + Switch / Chevron */}
      <div className="flex items-center justify-between gap-3">
        <div className="flex min-w-0 flex-1 items-center gap-2.5">
          <span
            aria-label={t(`realtime.status.${flow.status}`)}
            className={cn('size-2 shrink-0 rounded-full', statusDotCls)}
          />
          <h3
            className={cn(
              'min-w-0 truncate text-[15.5px] font-semibold tracking-[-0.01em] transition-colors group-hover:text-accent-ink',
              finished ? 'text-ink-secondary' : 'text-ink',
            )}
          >
            {flow.title}
          </h3>
          <span className="inline-flex shrink-0 items-center gap-1 rounded-full border border-line/80 bg-surface-muted/55 px-2.5 py-0.5 text-3xs text-ink-secondary">
            <RealtimeSourceIcon kind={flow.spec.source.kind} size={11} />
            <span>
              {t(`realtime.sources.${flow.spec.source.kind}`)} ·{' '}
              {formatSourceCadence(flow.spec.source, locale)}
            </span>
          </span>
        </div>

        {canSwitch ? (
          <DesktopScheduleSwitch
            checked={flow.status === 'active'}
            onChange={onToggle}
            label={
              flow.status === 'active'
                ? t('realtime.actions.pause')
                : t('realtime.actions.resume')
            }
          />
        ) : (
          <ChevronRight
            size={16}
            className="shrink-0 text-ink-quaternary transition-transform group-hover:translate-x-0.5 group-hover:text-ink-secondary"
            aria-hidden="true"
          />
        )}
      </div>

      {/* Middle Row: Source Target & Live Sample Chips / Attention Notice */}
      <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
        <span className="min-w-0 truncate font-mono text-2xs text-ink-tertiary">
          {formatSourceTarget(flow.spec.source)}
        </span>
        <span className="shrink-0 font-mono text-3xs text-ink-quaternary">
          {summarizeConditionExpr(flow.spec.evaluate)}
        </span>
      </div>

      {attention && flow.state.lastError ? (
        <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-warning/30 bg-warning/8 px-3 py-2 text-xs text-warning">
          <span className="flex min-w-0 flex-1 items-center gap-1.5">
            <AlertTriangle size={13} className="shrink-0" aria-hidden="true" />
            <span className="truncate">{flow.state.lastError}</span>
          </span>
          {onProbeAndResume ? (
            <button
              type="button"
              onClick={(event) => {
                event.stopPropagation();
                onProbeAndResume();
              }}
              className="inline-flex shrink-0 items-center gap-1 rounded-full border border-warning/40 bg-surface px-2.5 py-0.5 text-3xs font-medium text-ink transition hover:border-warning"
            >
              <RotateCcw size={11} aria-hidden="true" />
              <span>{t('realtime.probeAndResume')}</span>
            </button>
          ) : null}
        </div>
      ) : sampleEntries.length > 0 ? (
        <div className="mt-2.5 flex flex-wrap gap-1.5">
          {sampleEntries.map(([key, value]) => {
            const fullText = formatSampleValue(value);
            const compactText = formatSampleValue(value, { compact: true });
            return (
              <span
                key={key}
                title={`${key}: ${fullText}`}
                className="inline-flex max-w-[220px] items-center gap-1 rounded-full border border-line/70 bg-surface-muted/50 px-2.5 py-0.5 font-mono text-3xs text-ink-secondary"
              >
                <span className="shrink-0 text-ink-quaternary">{key}:</span>
                <span className="truncate font-semibold text-ink tabular-nums">
                  {compactText}
                </span>
              </span>
            );
          })}
        </div>
      ) : (
        <p className="mt-2 text-2xs text-ink-quaternary">{t('realtime.waitingSample')}</p>
      )}

      {/* Quiet Footer Meta */}
      <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 text-3xs text-ink-tertiary">
        <div className="flex flex-wrap items-center gap-2">
          <span>
            {flow.triggerCount > 0
              ? t('realtime.triggersCount', { count: flow.triggerCount })
              : t('realtime.noTriggersYet')}
          </span>
          {(flow.checkCount ?? 0) > 0 ? (
            <>
              <span className="text-ink-quaternary">·</span>
              <span className="tabular-nums">
                {t('realtime.checksCount', { count: flow.checkCount })}
              </span>
            </>
          ) : null}
          <span className="text-ink-quaternary">·</span>
          <span>{t(`realtime.reactions.${flow.spec.reaction.mode}`)}</span>
        </div>
        <span className="tabular-nums text-ink-quaternary">
          {t('realtime.lastChecked', {
            time: formatRelativeCheckedAt(flow.state.lastCheckedAt, nowMs, locale),
          })}
        </span>
      </div>
    </article>
  );
}

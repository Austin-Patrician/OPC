import { useEffect, useState } from 'react';
import { ChevronRight } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type { RealtimeFlow } from '@opc/shared/domain';
import { cn } from '@/shared/lib/cn';
import {
  buildConditionTree,
  buildExtractFieldDescriptors,
  buildPolicySummaryChips,
  type ConditionTreeNode,
} from '../lib/realtimeConditionFormat';
import { summarizeConditionExpr } from '../lib/realtimeTemplates';

interface RealtimeConditionSectionProps {
  flow: RealtimeFlow;
  locale: string;
}

function ConditionTreeBranch({ node }: { node: ConditionTreeNode }) {
  const { t } = useTranslation();

  if (node.kind === 'group') {
    return (
      <div className="space-y-1.5">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="inline-flex items-center rounded border border-accent/30 bg-accent-soft px-1.5 py-0.5 font-mono text-[10px] font-semibold text-accent-ink">
            {node.badge}
          </span>
          <span className="text-xs font-medium text-ink-secondary">{node.label}</span>
        </div>
        <ul className="space-y-1.5 border-l-2 border-accent/25 pl-3">
          {node.children.map((child, idx) => (
            <li key={idx}>
              <ConditionTreeBranch node={child} />
            </li>
          ))}
        </ul>
      </div>
    );
  }

  return (
    <div className="flex flex-wrap items-center justify-between gap-x-2.5 gap-y-1 rounded-lg border border-line/70 bg-surface-muted/35 px-2.5 py-1.5">
      <div className="flex min-w-0 flex-wrap items-center gap-1.5 text-xs">
        {node.field ? (
          <span className="rounded border border-line/85 bg-surface px-1.5 py-0.5 font-mono text-3xs font-medium text-ink">
            {node.field}
          </span>
        ) : null}
        <span className="text-ink-secondary">{node.operatorLabel}</span>
        {node.targetText ? (
          <span className="font-mono text-xs font-semibold break-all text-ink">
            {node.targetText}
          </span>
        ) : null}
        {node.detailNote ? (
          <span className="rounded-full bg-surface-muted px-1.5 py-0.5 text-[10px] text-ink-tertiary">
            {node.detailNote}
          </span>
        ) : null}
      </div>

      {node.currentValueText !== undefined ? (
        <span className="shrink-0 font-mono text-3xs text-ink-tertiary tabular-nums">
          {t('realtime.currentSampleInline', { value: node.currentValueText })}
        </span>
      ) : null}
    </div>
  );
}

function getConditionStatusMeta(
  flow: RealtimeFlow,
  t: (key: string, opts?: Record<string, unknown>) => string,
): { label: string; dotCls: string; badgeCls: string } {
  const required = flow.spec.policy?.consecutiveMatches ?? 1;
  const streak = flow.state.consecutiveMatches;

  if (flow.state.lastCheckedAt === null) {
    return {
      label: t('realtime.conditionStatus.pending'),
      dotCls: 'bg-ink-quaternary',
      badgeCls: 'border-line bg-surface-muted/60 text-ink-tertiary',
    };
  }
  if (flow.state.isConditionMet) {
    return {
      label: t('realtime.conditionStatus.matched'),
      dotCls: 'bg-success',
      badgeCls: 'border-success/30 bg-success/10 text-success',
    };
  }
  if (required > 1 && streak > 0) {
    return {
      label: t('realtime.conditionStatus.streak', { current: streak, target: required }),
      dotCls: 'bg-warning',
      badgeCls: 'border-warning/30 bg-warning/10 text-warning',
    };
  }
  return {
    label: t('realtime.conditionStatus.unmatched'),
    dotCls: 'bg-ink-quaternary/60',
    badgeCls: 'border-line/80 bg-surface-muted/50 text-ink-tertiary',
  };
}

/** Structured, human-readable trigger condition, policy guardrails, callback, and collapsible technical rules. */
export function RealtimeConditionSection({ flow, locale }: RealtimeConditionSectionProps) {
  const { t } = useTranslation();
  const [callbackExpanded, setCallbackExpanded] = useState(false);

  useEffect(() => {
    setCallbackExpanded(false);
  }, [flow.id]);

  const conditionTree = buildConditionTree(
    flow.spec.evaluate,
    locale,
    flow.state.lastSample,
  );
  const statusMeta = getConditionStatusMeta(flow, t);
  const policyChips = buildPolicySummaryChips(flow, locale);
  const extractFields = buildExtractFieldDescriptors(flow.spec.extract, locale);
  const callbackText = flow.spec.reaction.callbackInstruction?.trim() ?? '';
  const isLongCallback = callbackText.length > 120;

  return (
    <section
      aria-labelledby="realtime-condition-heading"
      className="mt-4 space-y-3 rounded-xl border border-line bg-surface px-4 py-3 text-xs"
    >
      {/* Header + Live Match Status */}
      <div className="flex items-center justify-between gap-2">
        <h3
          id="realtime-condition-heading"
          className="text-xs font-medium text-ink-secondary"
        >
          {t('realtime.ruleSummary')}
        </h3>
        <span
          className={cn(
            'inline-flex shrink-0 items-center gap-1.5 rounded-full border px-2 py-0.5 text-[10.5px] font-medium',
            statusMeta.badgeCls,
          )}
        >
          <span aria-hidden="true" className={cn('size-1.5 rounded-full', statusMeta.dotCls)} />
          <span>{statusMeta.label}</span>
        </span>
      </div>

      {/* Visual Condition Tree */}
      <ConditionTreeBranch node={conditionTree} />

      {/* Policy & Reaction Summary */}
      <div className="border-t border-line/70 pt-2.5">
        <div className="mb-1.5 text-3xs font-medium text-ink-quaternary">
          {t('realtime.policyTitle')}
        </div>
        <div className="flex flex-wrap gap-1.5">
          {policyChips.map((chip) => (
            <span
              key={chip.id}
              className="rounded-full border border-line/80 bg-surface-muted/50 px-2 py-0.5 text-3xs text-ink-secondary"
            >
              {chip.label}
            </span>
          ))}
          <span className="rounded-full border border-accent/25 bg-accent-soft px-2 py-0.5 text-3xs font-medium text-accent-ink">
            {t(`realtime.reactions.${flow.spec.reaction.mode}`)}
          </span>
          {flow.spec.reaction.urgency === 'high' ? (
            <span className="rounded-full border border-warning/35 bg-warning/10 px-2 py-0.5 text-3xs font-medium text-warning">
              {t('realtime.highUrgency')}
            </span>
          ) : null}
        </div>
      </div>

      {/* Callback Instruction */}
      {callbackText ? (
        <div className="relative border-t border-line/70 pt-2.5 pl-3">
          <span
            aria-hidden="true"
            className="absolute top-3 bottom-0.5 left-0 w-[2px] rounded-full bg-accent/55"
          />
          <div className="text-3xs font-medium text-ink-quaternary">
            {t('realtime.callbackPrompt')}
          </div>
          <p
            className={cn(
              'mt-1 leading-relaxed whitespace-pre-wrap text-ink-secondary',
              isLongCallback && !callbackExpanded && 'line-clamp-4',
            )}
          >
            {callbackText}
          </p>
          {isLongCallback ? (
            <button
              type="button"
              onClick={() => setCallbackExpanded((v) => !v)}
              className="mt-1 inline-flex min-h-6 items-center text-3xs font-medium text-accent-ink hover:underline"
            >
              {callbackExpanded ? t('realtime.collapseText') : t('realtime.expandAll')}
            </button>
          ) : null}
        </div>
      ) : null}

      {/* Collapsible Technical Extraction & Raw Expression */}
      <details className="group/tech border-t border-line/70 pt-2">
        <summary className="flex min-h-6 cursor-pointer list-none items-center gap-1 text-3xs font-medium text-ink-tertiary select-none hover:text-ink [&::-webkit-details-marker]:hidden">
          <ChevronRight
            size={12}
            aria-hidden="true"
            className="shrink-0 transition-transform duration-150 group-open/tech:rotate-90"
          />
          <span>{t('realtime.technicalDetails')}</span>
        </summary>

        <div className="mt-2 space-y-2 rounded-lg border border-line/65 bg-surface-muted/35 p-2.5 text-3xs">
          <div>
            <div className="text-ink-quaternary">{t('realtime.rawConditionExpr')}</div>
            <div className="mt-0.5 font-mono break-all text-ink-secondary">
              {summarizeConditionExpr(flow.spec.evaluate)}
            </div>
          </div>

          <div className="border-t border-line/60 pt-2">
            <div className="text-ink-quaternary">{t('realtime.extractFieldsLabel')}</div>
            <ul className="mt-1 space-y-1">
              {extractFields.map((field) => (
                <li
                  key={field.name}
                  className="flex flex-wrap items-baseline gap-1.5 font-mono text-ink-secondary"
                >
                  <span className="font-semibold text-ink">{field.name}</span>
                  <span className="rounded bg-surface px-1 py-px text-[10px] text-ink-tertiary">
                    {field.kindLabel}
                  </span>
                  <span className="break-all text-ink-tertiary">{field.expression}</span>
                  {field.coerce ? (
                    <span className="text-[10px] text-ink-quaternary">({field.coerce})</span>
                  ) : null}
                </li>
              ))}
            </ul>
          </div>
        </div>
      </details>
    </section>
  );
}

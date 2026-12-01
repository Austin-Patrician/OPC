import {
  normalizeCompactionSettings,
  resolveRouterCompactionThresholds,
  resolveWorkerCompactionThresholds,
  type ModelRef,
  type ProviderConfig,
  type ResolvedCompactionThresholds,
} from '@opc/shared/domain';
import { Crown } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useModels } from '@/features/models/model/useModels';
import { cn } from '@/shared/lib/cn';
import { NumberField, PageHeader, Row, Section, Toggle } from '../kit';

const SAFETY_MARGIN_PRESETS = [10, 15, 20, 0] as const;

function resolveModelDisplay(
  providers: readonly ProviderConfig[],
  ref: ModelRef | null,
): { contextWindow?: number; label?: string } {
  if (!ref) return {};
  const provider = providers.find((entry) => entry.id === ref.providerId);
  const model = provider?.models.find((entry) => entry.id === ref.modelId);
  const providerName = provider?.name?.trim() || ref.providerId;
  const modelName = model?.name?.trim() || ref.modelId;
  return {
    contextWindow: model?.contextWindow,
    label: `${providerName} / ${modelName}`,
  };
}

/**
 * Settings → 工作区与压缩.
 *
 * The thresholds are only meaningful relative to a context window, so this page
 * shows both Worker (real window + large-window safety margin) and Router (272K
 * controlled ceiling) thresholds derived live from the user's configuration.
 */
export function CompactionPage() {
  const { t } = useTranslation();
  const models = useModels();

  const llm = models.defaults.llm;
  const explicitRouter = models.defaults.router;
  const routerRef = explicitRouter ?? llm;
  const compaction = normalizeCompactionSettings(models.compaction);

  const workerModel = resolveModelDisplay(models.providers, llm);
  const routerModel = resolveModelDisplay(models.providers, routerRef);
  const workerThresholds = resolveWorkerCompactionThresholds(compaction, workerModel.contextWindow);
  const routerThresholds = resolveRouterCompactionThresholds(compaction, routerModel.contextWindow);
  const recommendedReserve = Math.min(16_384, Math.round(workerThresholds.realWindow * 0.1));

  const patch = (next: Partial<typeof compaction>) =>
    void models.setCompaction(normalizeCompactionSettings({ ...compaction, ...next }));

  const formatThresholdHint = (
    thresholds: ResolvedCompactionThresholds,
    role: 'worker' | 'router',
  ): string => {
    const windowNote = thresholds.usedDefaultWindow
      ? t('settings.compaction.contextFallbackHint', {
          tokens: thresholds.realWindow.toLocaleString(),
        })
      : role === 'router' && thresholds.effectiveWindow < thresholds.realWindow
        ? t('settings.compaction.routerCappedHint', {
            raw: thresholds.realWindow.toLocaleString(),
            cap: thresholds.effectiveWindow.toLocaleString(),
          })
        : t('settings.compaction.contextHint', {
            tokens: thresholds.realWindow.toLocaleString(),
          });

    if (!compaction.enabled) {
      return `${windowNote} · ${t('settings.compaction.previewDisabled')}`;
    }

    const blocking = thresholds.blockingTokens.toLocaleString();
    const bg = thresholds.backgroundTokensTrigger?.toLocaleString();
    const safetyPart =
      thresholds.safetyMarginTokens > 0
        ? ` · ${t('settings.compaction.previewSafety', {
            tokens: thresholds.safetyMarginTokens.toLocaleString(),
          })}`
        : '';

    const triggersPart = bg
      ? t('settings.compaction.previewTriggers', { bg, blocking })
      : t('settings.compaction.previewBlockingOnly', { blocking });

    return `${windowNote} · ${triggersPart}${safetyPart}`;
  };

  return (
    <>
      <PageHeader
        crumbs={[t('settings.title'), t('settings.group.runtime')]}
        title={t('settings.page.compaction')}
        description={t('settings.compaction.desc')}
      />

      <div className="space-y-4">
        <Section
          title={t('settings.compaction.model')}
          description={t('settings.compaction.modelHint')}
        >
          <Row
            label={
              <>
                <span className="text-2xs font-medium text-ink-tertiary">
                  {t('settings.compaction.workerRole')}
                </span>
                <span>{workerModel.label ?? t('models.notConfigured')}</span>
              </>
            }
            hint={formatThresholdHint(workerThresholds, 'worker')}
          >
            <span className="font-mono text-sm text-ink">
              {workerThresholds.realWindow.toLocaleString()} tok
            </span>
          </Row>
          <Row
            label={
              <>
                <span className="text-2xs font-medium text-ink-tertiary">
                  {t('settings.compaction.routerRole')}
                </span>
                <span>{routerModel.label ?? t('models.notConfigured')}</span>
                {!explicitRouter && llm ? (
                  <span className="text-2xs text-ink-quaternary">
                    {t('settings.compaction.routerFollowsLlm')}
                  </span>
                ) : null}
              </>
            }
            hint={formatThresholdHint(routerThresholds, 'router')}
          >
            <span className="font-mono text-sm text-ink">
              {routerThresholds.effectiveWindow.toLocaleString()} tok
            </span>
          </Row>
        </Section>

        <Section
          title={t('settings.compaction.title')}
          description={t('settings.compaction.sectionDesc')}
        >
          <Row label={t('settings.compaction.enabled')}>
            <Toggle
              label={t('settings.compaction.enabled')}
              checked={compaction.enabled}
              onChange={(enabled) => patch({ enabled })}
            />
          </Row>
          <Row
            label={t('settings.compaction.reserve')}
            hint={t('settings.compaction.reserveHint', {
              recommended: recommendedReserve.toLocaleString(),
            })}
            disabled={!compaction.enabled}
          >
            <div className="flex items-center gap-2">
              <NumberField
                label={t('settings.compaction.reserve')}
                value={compaction.reserveTokens}
                min={1024}
                max={1_000_000}
                unit="tok"
                onChange={(reserveTokens) => patch({ reserveTokens })}
              />
              <button
                type="button"
                onClick={() => patch({ reserveTokens: recommendedReserve })}
                className="text-2xs text-accent-ink hover:text-accent"
              >
                {t('settings.compaction.applyRecommended')}
              </button>
            </div>
          </Row>
          <Row
            label={t('settings.compaction.keep')}
            hint={t('settings.compaction.keepHint')}
            disabled={!compaction.enabled}
          >
            <NumberField
              label={t('settings.compaction.keep')}
              value={compaction.keepRecentTokens}
              min={0}
              max={1_000_000}
              unit="tok"
              onChange={(keepRecentTokens) => patch({ keepRecentTokens })}
            />
          </Row>
          <Row
            label={t('settings.compaction.background')}
            hint={t('settings.compaction.backgroundHint')}
            disabled={!compaction.enabled}
          >
            <NumberField
              label={t('settings.compaction.background')}
              value={compaction.backgroundTokens}
              min={0}
              max={1_000_000}
              unit="tok"
              onChange={(backgroundTokens) => patch({ backgroundTokens })}
            />
          </Row>
          <Row
            label={t('settings.compaction.safetyMargin')}
            hint={t('settings.compaction.safetyMarginHint')}
            disabled={!compaction.enabled}
          >
            <div className="flex flex-wrap items-center justify-end gap-2">
              <div className="flex items-center gap-1">
                {SAFETY_MARGIN_PRESETS.map((preset) => {
                  const active = compaction.safetyMarginPercent === preset;
                  const recommended = preset === 15;
                  const recommendedLabel = recommended
                    ? t('settings.compaction.safetyPresetRecommended', { percent: preset })
                    : undefined;
                  return (
                    <button
                      key={preset}
                      type="button"
                      title={recommendedLabel}
                      aria-label={recommendedLabel ?? `${preset}%`}
                      onClick={() => patch({ safetyMarginPercent: preset })}
                      className={cn(
                        'inline-flex items-center gap-1 rounded-md border px-2 py-1 text-2xs transition-colors',
                        active
                          ? 'border-accent bg-accent-soft text-accent-ink font-medium'
                          : 'border-line bg-surface text-ink-tertiary hover:border-line-strong hover:text-ink',
                      )}
                    >
                      {recommended ? (
                        <Crown
                          size={12}
                          strokeWidth={2}
                          className="shrink-0 text-amber-500 [[data-theme='dark']_&]:text-amber-400"
                          aria-hidden="true"
                        />
                      ) : null}
                      <span>{`${preset}%`}</span>
                    </button>
                  );
                })}
              </div>
              <NumberField
                label={t('settings.compaction.safetyMargin')}
                value={compaction.safetyMarginPercent}
                min={0}
                max={40}
                unit="%"
                onChange={(safetyMarginPercent) => patch({ safetyMarginPercent })}
              />
            </div>
          </Row>
        </Section>

        <p className="px-1 text-2xs leading-relaxed text-ink-quaternary">
          {t('settings.compaction.footnote')}
        </p>
      </div>
    </>
  );
}

import type { TFunction } from 'i18next';
import type { ModelCapability, ProviderConfig } from '@opc/shared/domain';

export interface PricingApplyResult {
  providers: ProviderConfig[];
  matched: number;
  unmatched: string[];
}

export interface PricingFeedback {
  message: string;
  tone: 'info' | 'warning';
  applied: number;
}

/**
 * Summarises `applyBuiltinPricing` for the active settings tab (`chat`, `image`, or `classifier`).
 * Scoping to one capability prevents unrelated custom models on another tab from
 * inflating the unmatched count under shared built-in providers such as `openai`.
 */
export function summarizePricingApply(
  t: TFunction,
  result: PricingApplyResult | undefined,
  providerId: string,
  capability: ModelCapability,
): PricingFeedback | null {
  if (!result) return null;
  const provider = result.providers.find((entry) => entry.id === providerId);
  const scopedIds = new Set(
    (provider?.models ?? [])
      .filter((model) => model.capability === capability)
      .map((model) => model.id),
  );
  if (scopedIds.size === 0) {
    return { message: t('settings.pricing.noneToApply'), tone: 'warning', applied: 0 };
  }
  const unmatchedSet = new Set(result.unmatched);
  let unmatched = 0;
  for (const id of scopedIds) {
    if (unmatchedSet.has(id)) unmatched += 1;
  }
  const matched = scopedIds.size - unmatched;
  if (unmatched > 0) {
    return {
      message: t('settings.pricing.applied', { matched, unmatched }),
      tone: matched > 0 ? 'info' : 'warning',
      applied: matched,
    };
  }
  return {
    message: t('settings.pricing.appliedAll', { matched }),
    tone: 'info',
    applied: matched,
  };
}

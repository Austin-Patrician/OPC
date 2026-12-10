import type { ModelCapability, PricingMode, UsageCostSource } from '@opc/shared/domain';
import type { ModelConfigService } from './modelConfigService';
import { calculateTokenCost, resolveChargedCost, type TokenPricingRates } from '../work/usage';

export interface ProviderUsageLike {
  input?: number;
  output?: number;
  cacheRead?: number;
  cacheWrite?: number;
  totalTokens?: number;
  cost?: {
    total?: number;
    totalFromProvider?: boolean;
  };
}

export interface ComputedUsageSummary {
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  totalTokens: number;
  providerCost?: number;
  configuredCost?: number;
  chargedCostUsd?: number;
  costSource: UsageCostSource;
  tokenSource: 'provider' | 'missing';
}

function positiveCost(value?: number): number | undefined {
  return value !== undefined && Number.isFinite(value) && value > 0 ? value : undefined;
}

/**
 * Resolves effective token pricing rates for a provider/model pair, querying live
 * catalog pricing first and falling back to inline stored provider model rates.
 */
export async function resolveModelPricingRates(
  models: ModelConfigService,
  providerId: string,
  modelId: string,
  capability: ModelCapability,
): Promise<TokenPricingRates | undefined> {
  if (typeof models.resolveEffectivePricing === 'function') {
    try {
      const resolved = await models.resolveEffectivePricing(providerId, modelId, capability);
      if (resolved) return resolved;
    } catch {
      // Fall through to inline provider model lookup.
    }
  }
  const provider = models.listProviders().find((entry) => entry.id === providerId);
  const model = provider?.models.find((entry) => entry.id === modelId);
  if (!model) return undefined;
  const inRate = model.inputUsdPerM ?? 0;
  const outRate = model.outputUsdPerM ?? 0;
  const crRate = model.cacheReadUsdPerM ?? 0;
  const cwRate = model.cacheWriteUsdPerM ?? 0;
  const hasTiers = Boolean(model.tiers && model.tiers.length > 0);
  if (inRate <= 0 && outRate <= 0 && crRate <= 0 && cwRate <= 0 && !hasTiers) {
    return undefined;
  }
  return {
    inputUsdPerM: inRate,
    outputUsdPerM: outRate,
    cacheReadUsdPerM: model.cacheReadUsdPerM ?? inRate,
    cacheWriteUsdPerM: model.cacheWriteUsdPerM ?? inRate,
    ...(hasTiers ? { tiers: model.tiers } : {}),
  };
}

/**
 * Computes normalized token counts and provider-vs-configured cost attribution
 * for single-shot main-process model invocations (decisions, selection translation).
 */
export async function computeUsageCostSummary(input: {
  usage?: ProviderUsageLike;
  models: ModelConfigService;
  providerId: string;
  modelId: string;
  capability: ModelCapability;
  pricingMode: PricingMode;
}): Promise<ComputedUsageSummary> {
  const { usage } = input;
  const inputTokens = usage?.input ?? 0;
  const outputTokens = usage?.output ?? 0;
  const cacheReadTokens = usage?.cacheRead ?? 0;
  const cacheWriteTokens = usage?.cacheWrite ?? 0;
  const totalTokens =
    usage?.totalTokens ?? inputTokens + outputTokens + cacheReadTokens + cacheWriteTokens;

  const fromProvider = usage?.cost?.totalFromProvider === true;
  const providerCost = fromProvider ? positiveCost(usage?.cost?.total) : undefined;
  let configuredCost = !fromProvider ? positiveCost(usage?.cost?.total) : undefined;

  if (
    configuredCost === undefined &&
    usage &&
    (inputTokens > 0 || outputTokens > 0 || cacheReadTokens > 0 || cacheWriteTokens > 0)
  ) {
    const rates = await resolveModelPricingRates(
      input.models,
      input.providerId,
      input.modelId,
      input.capability,
    );
    if (rates) {
      configuredCost = positiveCost(
        calculateTokenCost(
          {
            input: inputTokens,
            output: outputTokens,
            cacheRead: cacheReadTokens,
            cacheWrite: cacheWriteTokens,
          },
          rates,
        ),
      );
    }
  }

  const { chargedCostUsd, costSource } = resolveChargedCost(
    input.pricingMode,
    providerCost,
    configuredCost,
  );

  return {
    inputTokens,
    outputTokens,
    cacheReadTokens,
    cacheWriteTokens,
    totalTokens,
    ...(providerCost !== undefined ? { providerCost } : {}),
    ...(configuredCost !== undefined ? { configuredCost } : {}),
    ...(chargedCostUsd !== undefined ? { chargedCostUsd } : {}),
    costSource,
    tokenSource: usage ? 'provider' : 'missing',
  };
}

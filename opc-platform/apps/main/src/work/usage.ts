/**
 * 用量差分的两件小算术。
 *
 * 抽出来的原因很具体：执行体和它派出去的**子代理**都要记同一笔账。两处各写一遍，
 * 迟早有一处忘了把缓存价算进去——而那种错误在账本上看不出来，只会显得"今天便宜"。
 */

import type { Context } from '@earendil-works/chord/context';
import { UsageDoc, type ConversationId, type Harness, type UsageState } from '@earendil-works/pi-durable';
import type { PriceTier, PricingMode } from '@opc/shared/domain';

interface UsageModelEntryLike {
  input: number;
  output: number;
  cacheRead?: number;
  cacheWrite?: number;
  reasoning?: number;
  totalTokens?: number;
  cost?: {
    input?: number;
    output?: number;
    cacheRead?: number;
    cacheWrite?: number;
    total?: number;
    totalFromProvider?: boolean;
  };
}

interface UsageLike {
  models?: Record<string, UsageModelEntryLike>;
}

/** pi 的 usage 是按 provider/model 累计的，只能取两次快照的差。 */
export function diffUsage(
  before: UsageLike,
  after: UsageLike,
): { input: number; output: number } {
  const sum = (usage: UsageLike) =>
    Object.values(usage.models ?? {}).reduce(
      (total, entry) => ({ input: total.input + entry.input, output: total.output + entry.output }),
      { input: 0, output: 0 },
    );
  const from = sum(before);
  const to = sum(after);
  return {
    input: Math.max(0, to.input - from.input),
    output: Math.max(0, to.output - from.output),
  };
}

/** 两次快照之间的完整 token 差分（含缓存与推理 token）。 */
export function diffTokenDetails(
  before: UsageLike,
  after: UsageLike,
): {
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
  reasoning: number;
  total: number;
} {
  const sum = (usage: UsageLike) =>
    Object.values(usage.models ?? {}).reduce<{
      input: number;
      output: number;
      cacheRead: number;
      cacheWrite: number;
      reasoning: number;
    }>(
      (acc, entry) => ({
        input: acc.input + (entry.input ?? 0),
        output: acc.output + (entry.output ?? 0),
        cacheRead: acc.cacheRead + (entry.cacheRead ?? 0),
        cacheWrite: acc.cacheWrite + (entry.cacheWrite ?? 0),
        reasoning: acc.reasoning + (entry.reasoning ?? 0),
      }),
      { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, reasoning: 0 },
    );
  const from = sum(before);
  const to = sum(after);
  const input = Math.max(0, to.input - from.input);
  const output = Math.max(0, to.output - from.output);
  const cacheRead = Math.max(0, to.cacheRead - from.cacheRead);
  const cacheWrite = Math.max(0, to.cacheWrite - from.cacheWrite);
  const reasoning = Math.max(0, to.reasoning - from.reasoning);
  return {
    input,
    output,
    cacheRead,
    cacheWrite,
    reasoning,
    total: input + output + cacheRead + cacheWrite,
  };
}

/** pi 报过钱就用它（它知道缓存价与分档价），没报才按单价算。 */
export function diffCost(before: UsageLike, after: UsageLike): number {
  const sum = (usage: UsageLike) =>
    Object.values(usage.models ?? {}).reduce((total, entry) => total + (entry.cost?.total ?? 0), 0);
  return Math.max(0, sum(after) - sum(before));
}

/** 区分服务商真实计费金额（totalFromProvider === true）与本地/内置单价估算金额。 */
export function diffCostBreakdown(
  before: UsageLike,
  after: UsageLike,
): { providerCostUsd: number; configuredCostUsd: number; totalCostUsd: number } {
  let providerCostUsd = 0;
  let configuredCostUsd = 0;
  for (const [key, afterEntry] of Object.entries(after.models ?? {})) {
    const beforeCost = before.models?.[key]?.cost?.total ?? 0;
    const afterCost = afterEntry.cost?.total ?? 0;
    const delta = Math.max(0, afterCost - beforeCost);
    if (delta <= 0) continue;
    if (afterEntry.cost?.totalFromProvider === true) {
      providerCostUsd += delta;
    } else {
      configuredCostUsd += delta;
    }
  }
  return {
    providerCostUsd,
    configuredCostUsd,
    totalCostUsd: providerCostUsd + configuredCostUsd,
  };
}

export interface TokenPricingRates {
  inputUsdPerM?: number;
  outputUsdPerM?: number;
  cacheReadUsdPerM?: number;
  cacheWriteUsdPerM?: number;
  tiers?: PriceTier[];
}

function resolveEffectiveTokenRates(
  tokens: { input: number; cacheRead?: number; cacheWrite?: number },
  price: TokenPricingRates,
): { inputRate: number; outputRate: number; cacheReadRate: number; cacheWriteRate: number } {
  const inputRate = price.inputUsdPerM ?? 0;
  const outputRate = price.outputUsdPerM ?? 0;
  const cacheReadRate = price.cacheReadUsdPerM ?? inputRate;
  const cacheWriteRate = price.cacheWriteUsdPerM ?? inputRate;
  const tiers = price.tiers;
  if (!tiers || tiers.length === 0) {
    return { inputRate, outputRate, cacheReadRate, cacheWriteRate };
  }
  // 与 pi-ai calculateCost 一致：按 input + cacheRead + cacheWrite 匹配超过阈值的最高上下文分档。
  const contextTokens = (tokens.input ?? 0) + (tokens.cacheRead ?? 0) + (tokens.cacheWrite ?? 0);
  let matchedTier: PriceTier | undefined;
  for (const tier of tiers) {
    if (
      contextTokens > tier.inputTokensAbove &&
      (!matchedTier || tier.inputTokensAbove > matchedTier.inputTokensAbove)
    ) {
      matchedTier = tier;
    }
  }
  if (!matchedTier) {
    return { inputRate, outputRate, cacheReadRate, cacheWriteRate };
  }
  return {
    inputRate: matchedTier.inputUsdPerM,
    outputRate: matchedTier.outputUsdPerM,
    cacheReadRate: matchedTier.cacheReadUsdPerM,
    cacheWriteRate: matchedTier.cacheWriteUsdPerM,
  };
}

/** 根据百万 token 单价（含可选上下文分档）计算费用，未配置单价或非正数时返回 0。 */
export function calculateTokenCost(
  tokens: { input: number; output: number; cacheRead?: number; cacheWrite?: number },
  price: TokenPricingRates | undefined,
): number {
  if (!price) return 0;
  const { inputRate, outputRate, cacheReadRate, cacheWriteRate } = resolveEffectiveTokenRates(
    tokens,
    price,
  );
  const total =
    ((tokens.input ?? 0) * inputRate +
      (tokens.output ?? 0) * outputRate +
      (tokens.cacheRead ?? 0) * cacheReadRate +
      (tokens.cacheWrite ?? 0) * cacheWriteRate) /
    1_000_000;
  return Number.isFinite(total) && total > 0 ? total : 0;
}

/** 按全局计价策略（服务商优先 / 仅服务商 / 仅本地单价）解析最终计费金额与来源。 */
export function resolveChargedCost(
  mode: PricingMode,
  providerCostUsd: number | undefined,
  configuredCostUsd: number | undefined,
): { chargedCostUsd?: number; costSource: 'provider' | 'configured' | 'unpriced' } {
  const provider =
    providerCostUsd !== undefined && Number.isFinite(providerCostUsd) && providerCostUsd > 0
      ? providerCostUsd
      : undefined;
  const configured =
    configuredCostUsd !== undefined && Number.isFinite(configuredCostUsd) && configuredCostUsd > 0
      ? configuredCostUsd
      : undefined;
  const chargedCostUsd =
    mode === 'provider_only'
      ? provider
      : mode === 'configured_only'
        ? configured
        : (provider ?? configured);
  const costSource =
    chargedCostUsd === undefined
      ? 'unpriced'
      : chargedCostUsd === provider && provider !== undefined
        ? 'provider'
        : 'configured';
  return {
    ...(chargedCostUsd !== undefined ? { chargedCostUsd } : {}),
    costSource,
  };
}

/** 一次调用的钱：pi 报的就用 pi 的，否则按配置的单价算。 */
export function priceUsage(
  before: UsageLike,
  after: UsageLike,
  price: { inputUsdPerM: number; outputUsdPerM: number },
): { tokens: number; costUsd: number } {
  const delta = diffUsage(before, after);
  const tokens = delta.input + delta.output;
  const reported = diffCost(before, after);
  const costUsd =
    reported > 0 ? reported : calculateTokenCost(delta, price);
  return { tokens, costUsd };
}

/**
 * Reads one conversation's own `pi.usage` document in O(1) via `harness.snapshot(UsageDoc, id, ctx)`.
 * Falls back to `harness.usage(ctx)` only for unit-test mocks that do not implement `snapshot`.
 */
export async function readConversationUsage(
  harness: Harness,
  conversationId: ConversationId,
  ctx: Context,
): Promise<{ state: UsageState; scoped: boolean }> {
  const maybeSnapshot = (harness as {
    snapshot?: (doc: typeof UsageDoc, id: ConversationId, context: Context) => Promise<UsageState | undefined>;
  }).snapshot;
  if (typeof maybeSnapshot === 'function') {
    const snap = await maybeSnapshot.call(harness, UsageDoc, conversationId, ctx);
    return { state: snap ?? { models: {}, tools: {} }, scoped: true };
  }
  const fallback = typeof harness.usage === 'function' ? await harness.usage(ctx) : undefined;
  return { state: fallback ?? { models: {}, tools: {} }, scoped: false };
}

/** Computes a positive per-model usage delta between two `UsageState` snapshots. */
export function subtractUsageState(before: UsageLike, after: UsageLike): UsageState {
  const models: UsageState['models'] = {};
  for (const [key, afterEntry] of Object.entries(after.models ?? {})) {
    const beforeEntry = before.models?.[key];
    const input = Math.max(0, (afterEntry.input ?? 0) - (beforeEntry?.input ?? 0));
    const output = Math.max(0, (afterEntry.output ?? 0) - (beforeEntry?.output ?? 0));
    const cacheRead = Math.max(0, (afterEntry.cacheRead ?? 0) - (beforeEntry?.cacheRead ?? 0));
    const cacheWrite = Math.max(0, (afterEntry.cacheWrite ?? 0) - (beforeEntry?.cacheWrite ?? 0));
    const reasoning = Math.max(0, (afterEntry.reasoning ?? 0) - (beforeEntry?.reasoning ?? 0));
    const costInput = Math.max(0, (afterEntry.cost?.input ?? 0) - (beforeEntry?.cost?.input ?? 0));
    const costOutput = Math.max(0, (afterEntry.cost?.output ?? 0) - (beforeEntry?.cost?.output ?? 0));
    const costCacheRead = Math.max(0, (afterEntry.cost?.cacheRead ?? 0) - (beforeEntry?.cost?.cacheRead ?? 0));
    const costCacheWrite = Math.max(0, (afterEntry.cost?.cacheWrite ?? 0) - (beforeEntry?.cost?.cacheWrite ?? 0));
    const costTotal = Math.max(0, (afterEntry.cost?.total ?? 0) - (beforeEntry?.cost?.total ?? 0));
    if (input === 0 && output === 0 && cacheRead === 0 && cacheWrite === 0 && reasoning === 0 && costTotal === 0) {
      continue;
    }
    models[key] = {
      input,
      output,
      cacheRead,
      cacheWrite,
      ...(reasoning > 0 ? { reasoning } : {}),
      totalTokens: input + output + cacheRead + cacheWrite,
      cost: {
        input: costInput,
        output: costOutput,
        cacheRead: costCacheRead,
        cacheWrite: costCacheWrite,
        total: costTotal,
        ...(afterEntry.cost?.totalFromProvider === true ? { totalFromProvider: true } : {}),
      },
    } as UsageState['models'][string];
  }
  return { models, tools: {} };
}

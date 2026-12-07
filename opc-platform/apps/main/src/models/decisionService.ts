import {
  hasProviderKeyForScope,
  type DecisionAnswer,
  type DecisionClassifyInput,
  type DecisionClassifyResult,
  type ModelOption,
  type PricingMode,
} from "@opc/shared/domain";
import type { ModelConfigService } from "./modelConfigService";
import type { UsageRepository } from "../data/usageRepository";
import { calculateTokenCost, resolveChargedCost, type TokenPricingRates } from "../work/usage";
import crypto from "node:crypto";

/**
 * Structured decisions (TypeSafe Jev and the other System One classifiers pi
 * knows about).
 *
 * Resolution mirrors `SpeechService`: an explicit model wins, then the
 * configured default, then any enabled model on a provider that has a key. The
 * provider key never leaves the main process.
 *
 * The wire protocol is **not** OpenAI chat completions. pi's `classify()` does
 * the translation: `state` + `questions` in, typed answers with probabilities
 * out. Nothing here ever sees a text completion.
 */
export class DecisionService {
  constructor(
    private readonly models: ModelConfigService,
    private readonly usage?: UsageRepository,
    private readonly pricingMode: () => PricingMode = () => "provider_first",
  ) {}

  classify = async (
    input: DecisionClassifyInput,
  ): Promise<DecisionClassifyResult> => {
    const resolved = this.resolveTarget(input.modelId, input.providerId);
    if ("error" in resolved) return { ok: false, error: resolved.error };

    const state = input.state.trim();
    if (!state) return { ok: false, error: "state 不能为空" };
    if (Object.keys(input.questions).length === 0)
      return { ok: false, error: "至少需要一个 question" };

    const startedAt = Date.now();
    try {
      // pi's ClassifierContext takes a JSON object; Jev also accepts a bare
      // string on the wire. Wrapping keeps the call typed and explicit about
      // which part of the JSON is the document.
      const result = await this.models.runtime.classify(
        resolved.providerId,
        resolved.modelId,
        {
          state: { text: state },
          questions: input.questions,
        },
      );
      const finishedAt = Date.now();
      const inputTokens = result.usage?.input ?? 0;
      const outputTokens = result.usage?.output ?? 0;
      const cacheReadTokens = result.usage?.cacheRead ?? 0;
      const cacheWriteTokens = result.usage?.cacheWrite ?? 0;
      const totalTokens =
        result.usage?.totalTokens ??
        inputTokens + outputTokens + cacheReadTokens + cacheWriteTokens;

      const rawUsageCost = result.usage?.cost as
        | { total?: number; totalFromProvider?: boolean }
        | undefined;
      const positiveCost = (value?: number): number | undefined =>
        value !== undefined && Number.isFinite(value) && value > 0 ? value : undefined;

      const fromProvider = rawUsageCost?.totalFromProvider === true;
      const providerCost = fromProvider ? positiveCost(rawUsageCost?.total) : undefined;
      let configuredCost = !fromProvider ? positiveCost(rawUsageCost?.total) : undefined;

      if (
        configuredCost === undefined &&
        result.usage &&
        (inputTokens > 0 || outputTokens > 0 || cacheReadTokens > 0 || cacheWriteTokens > 0)
      ) {
        const rates = await this.resolveDecisionPricing(resolved.providerId, resolved.modelId);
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
        this.pricingMode(),
        providerCost,
        configuredCost,
      );

      this.usage?.recordSafely({
        idempotencyKey: `decision:${crypto.randomUUID()}`,
        startedAt,
        finishedAt,
        durationMs: finishedAt - startedAt,
        capability: "classifier",
        operation: "structured classification",
        origin: "router",
        providerId: resolved.providerId,
        modelId: resolved.modelId,
        status: result.stopReason === "stop" ? "ok" : "error",
        inputTokens,
        outputTokens,
        cacheReadTokens,
        cacheWriteTokens,
        totalTokens,
        tokenSource: result.usage ? "provider" : "missing",
        billingUnit: "token",
        ...(providerCost !== undefined ? { providerCostUsd: providerCost } : {}),
        ...(configuredCost !== undefined ? { configuredCostUsd: configuredCost } : {}),
        ...(chargedCostUsd !== undefined ? { chargedCostUsd } : {}),
        costSource,
        ...(result.stopReason === "stop"
          ? {}
          : { error: result.errorMessage ?? "决策模型没有返回答案" }),
      });

      if (result.stopReason !== "stop") {
        return {
          ok: false,
          error: result.errorMessage ?? "决策模型没有返回答案",
          model: result.model,
        };
      }

      return {
        ok: true,
        model: result.model,
        answers: normalizeAnswers(result.answers),
        usage: result.usage
          ? {
              inputTokens,
              outputTokens,
              ...(cacheReadTokens > 0 ? { cacheReadTokens } : {}),
              ...(cacheWriteTokens > 0 ? { cacheWriteTokens } : {}),
              ...(chargedCostUsd !== undefined
                ? { costUsd: chargedCostUsd, costSource }
                : {}),
            }
          : undefined,
      };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.usage?.recordSafely({
        idempotencyKey: `decision:${crypto.randomUUID()}`,
        startedAt,
        finishedAt: Date.now(),
        durationMs: Date.now() - startedAt,
        capability: "classifier",
        operation: "structured classification",
        origin: "router",
        providerId: resolved.providerId,
        modelId: resolved.modelId,
        status: "error",
        billingUnit: "token",
        tokenSource: "missing",
        costSource: "unpriced",
        error: message,
      });
      return { ok: false, error: message };
    }
  };

  /** True when at least one enabled decision model has credentials. */
  isAvailable = (): boolean =>
    this.models
      .listProviders()
      .some(
        (provider) =>
          hasProviderKeyForScope(provider, "decision") &&
          provider.models.some(isEnabled),
      );

  private resolveDecisionPricing = async (
    providerId: string,
    modelId: string,
  ): Promise<TokenPricingRates | undefined> => {
    if (typeof this.models.resolveEffectivePricing === "function") {
      try {
        const resolved = await this.models.resolveEffectivePricing(
          providerId,
          modelId,
          "classifier",
        );
        if (resolved) return resolved;
      } catch {
        // Fall through to inline provider model lookup.
      }
    }
    const provider = this.models
      .listProviders()
      .find((entry) => entry.id === providerId);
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
  };

  private resolveTarget(
    requestedModelId?: string,
    requestedProviderId?: string,
  ): { providerId: string; modelId: string } | { error: string } {
    const providers = this.models.listProviders();
    const defaults = this.models.getDefaults().decision;

    if (requestedProviderId) {
      const provider = providers.find((entry) => entry.id === requestedProviderId);
      if (!provider || !hasProviderKeyForScope(provider, "decision")) {
        return { error: `请先在 Decision 页配置 ${requestedProviderId} 的凭证` };
      }
      const modelId =
        requestedModelId ??
        provider.models.find(isEnabled)?.id;
      if (!modelId) {
        return {
          error: `请先在 Decision 页启用 ${requestedProviderId} 下的决策模型`,
        };
      }
      const model = provider.models.find((entry) => entry.id === modelId);
      if (!model || !isEnabled(model)) {
        return {
          error: `所选决策模型 ${requestedProviderId}/${modelId} 未启用（设置 → 模型 → Decision）`,
        };
      }
      return { providerId: requestedProviderId, modelId };
    }

    const explicit = requestedModelId
      ? providers.find((provider) =>
          provider.models.some(
            (model) => model.id === requestedModelId && isEnabled(model),
          ),
        )
      : undefined;
    // When the id is stored but switched off, report that on the provider that
    // owns it instead of blaming whatever provider holds the default.
    const owner = requestedModelId
      ? providers.find((provider) =>
          provider.models.some((model) => model.id === requestedModelId),
        )
      : undefined;
    const fallbackProvider =
      providers.find(
        (provider) =>
          hasProviderKeyForScope(provider, "decision") &&
          provider.models.some(isEnabled),
      ) ?? providers.find((provider) => provider.models.some(isEnabled));

    const providerId =
      explicit?.id ?? owner?.id ?? defaults?.providerId ?? fallbackProvider?.id;
    const modelId =
      requestedModelId ??
      (providerId === defaults?.providerId ? defaults?.modelId : undefined) ??
      providers
        .find((provider) => provider.id === providerId)
        ?.models.find(isEnabled)?.id;

    if (!providerId || !modelId) {
      return { error: "请先添加并选择一个决策模型（设置 → 模型 → Decision）" };
    }

    const provider = providers.find((entry) => entry.id === providerId);
    if (!provider || !hasProviderKeyForScope(provider, "decision"))
      return { error: `请先在 Decision 页配置 ${providerId} 的凭证` };

    const model = provider.models.find((entry) => entry.id === modelId);
    if (!model || !isEnabled(model)) {
      return {
        error: `所选决策模型 ${modelId} 未启用（设置 → 模型 → Decision）`,
      };
    }

    return { providerId, modelId };
  }
}

/** A stored row is not enough: the Decision page's explicit switch must be on. */
function isEnabled(model: ModelOption): boolean {
  return model.capability === "classifier" && model.decisionEnabled === true;
}

/**
 * pi's public answer contract already matches the shared one; this exists so an
 * unknown answer type from a future service is dropped instead of leaking an
 * untyped object into the renderer.
 */
function normalizeAnswers(
  answers: Record<string, unknown>,
): Record<string, DecisionAnswer> {
  const normalized: Record<string, DecisionAnswer> = {};
  for (const [name, raw] of Object.entries(answers)) {
    if (!isRecord(raw)) continue;
    if (raw.type === "choice" && typeof raw.choice === "string") {
      normalized[name] = {
        type: "choice",
        choice: raw.choice,
        confidence: numberOr(raw.confidence, 0),
        probabilities: probabilities(raw.probabilities),
      };
    } else if (raw.type === "score" && typeof raw.score === "number") {
      normalized[name] = {
        type: "score",
        score: raw.score,
        confidence: numberOr(raw.confidence, 0),
        ...(isRecord(raw.legend)
          ? {
              legend: Object.fromEntries(
                Object.entries(raw.legend).map(([k, v]) => [k, String(v)]),
              ),
            }
          : {}),
        ...(isRecord(raw.probabilities)
          ? { probabilities: probabilities(raw.probabilities) }
          : {}),
      };
    } else if (raw.type === "bool") {
      normalized[name] = {
        type: "bool",
        probability: numberOr(raw.probability, 0),
      };
    }
  }
  return normalized;
}

function numberOr(value: unknown, fallback: number): number {
  return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function probabilities(value: unknown): Record<string, number> {
  if (!isRecord(value)) return {};
  const out: Record<string, number> = {};
  for (const [key, entry] of Object.entries(value)) {
    if (typeof entry === "number" && Number.isFinite(entry)) out[key] = entry;
  }
  return out;
}

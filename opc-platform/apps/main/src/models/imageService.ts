import {
  WORDLESS_BASE_URL,
  hasProviderKeyForScope,
  type ImageModelCapabilities,
  type ProviderConfig,
} from "@opc/shared/domain";
import type { ModelConfigService } from "./modelConfigService";
import { generateImage } from "./imageGeneration";
import {
  defaultNetworkClient,
  type NetworkClient,
} from "../network/networkClient";
import { imageCapabilitiesForModel } from "./imageCapabilities";
import type { GenerateImageOptions } from "./imageGeneration";
import type { UsageRepository } from "../data/usageRepository";
import { resolveProviderBaseUrl } from "./wordless";
import crypto from "node:crypto";

interface ResolvedTarget {
  providerId: string;
  modelId: string;
  baseUrl: string;
  apiKey: string;
  /** `ModelOption.api` — selects the wire protocol in `generateImage`. */
  protocol: string;
}

/**
 * Image generation for the agent tool (`generateBytes`); the settings page only
 * configures providers/models. The tool writes the returned bytes into the task
 * workspace, so artifacts/acceptance pick them up.
 *
 * Provider resolution: explicit model → configured default image model → any
 * configured image model (preferring one that has a key).
 */
export class ImageService {
  constructor(
    private readonly models: ModelConfigService,
    private readonly network: NetworkClient = defaultNetworkClient,
    private readonly usage?: UsageRepository,
  ) {}

  generateBytes = async (input: {
    prompt: string;
    modelId?: string;
    options?: GenerateImageOptions;
  }) => {
    const resolved = this.resolveTarget(input);
    if ("error" in resolved)
      return { ok: false as const, error: resolved.error };

    const startedAt = Date.now();
    try {
      const image = await generateImage({
        baseUrl: resolved.baseUrl,
        apiKey: resolved.apiKey,
        model: resolved.modelId,
        prompt: input.prompt,
        options: input.options,
        providerId: resolved.providerId,
        protocol: resolved.protocol,
        network: this.network,
      });
      this.usage?.recordSafely({
        idempotencyKey: `image:${crypto.randomUUID()}`,
        startedAt,
        finishedAt: Date.now(),
        capability: "image",
        operation: "image generation",
        origin: "worker",
        providerId: resolved.providerId,
        modelId: resolved.modelId,
        status: "ok",
        billingUnit: "image",
        billedQuantity: 1,
        tokenSource: "request-count",
        costSource: "unpriced",
      });
      return {
        ok: true as const,
        bytes: new Uint8Array(image.bytes),
        mimeType: image.mimeType,
        model: resolved.modelId,
      };
    } catch (error) {
      this.usage?.recordSafely({
        idempotencyKey: `image:${crypto.randomUUID()}`,
        startedAt,
        finishedAt: Date.now(),
        capability: "image",
        operation: "image generation",
        origin: "worker",
        providerId: resolved.providerId,
        modelId: resolved.modelId,
        status: "error",
        billingUnit: "image",
        tokenSource: "request-count",
        costSource: "unpriced",
        error: error instanceof Error ? error.message : String(error),
      });
      return {
        ok: false as const,
        error: error instanceof Error ? error.message : String(error),
      };
    }
  };

  /** True when at least one provider owns an image model and has credentials (metadata check without DPAPI decrypt). */
  isAvailable = (): boolean => !("error" in this.resolveTargetMeta({}));

  getCapabilities = (): ImageModelCapabilities | null => {
    const target = this.resolveTargetMeta({});
    if ("error" in target) return null;
    const model = target.provider.models.find((entry) => entry.id === target.modelId);
    return model ? imageCapabilitiesForModel(model) : null;
  };

  private resolveTargetMeta(input: {
    modelId?: string;
  }): { providerId: string; modelId: string; provider: ProviderConfig } | { error: string } {
    const providers = this.models.listProviders();
    const defaults = this.models.getDefaults();
    const ownsImage = (provider: ProviderConfig) =>
      provider.models.some(
        (model) => model.capability === "image" && model.imageEnabled === true,
      );

    const explicit = input.modelId
      ? providers.find((provider) =>
          provider.models.some(
            (model) =>
              model.id === input.modelId && model.imageEnabled === true,
          ),
        )
      : undefined;
    // Prefer a provider that can actually authenticate: after importing several
    // built-ins (OpenRouter + OpenAI + Gemini), the first one in the list may
    // still be keyless.
    const fallbackProvider =
      providers.find(
        (provider) =>
          hasProviderKeyForScope(provider, "image") && ownsImage(provider),
      ) ??
      providers.find(ownsImage);
    const providerId =
      input.modelId && explicit
        ? explicit.id
        : (defaults.image?.providerId ?? fallbackProvider?.id);
    const modelId =
      input.modelId ??
      (providerId === defaults.image?.providerId
        ? defaults.image?.modelId
        : undefined) ??
      providers
        .find((provider) => provider.id === providerId)
        ?.models.find(
          (model) => model.capability === "image" && model.imageEnabled === true,
        )?.id;

    if (!providerId || !modelId) {
      return { error: "请先添加并选择一个图像模型（设置 → 模型 → Image）" };
    }

    const provider = providers.find((entry) => entry.id === providerId);
    if (
      !provider?.models.some(
        (model) =>
          model.id === modelId &&
          model.capability === "image" &&
          model.imageEnabled === true,
      )
    ) {
      return { error: `图片模型未启用：${modelId}` };
    }
    if (!provider || !hasProviderKeyForScope(provider, "image"))
      return { error: `请先在 Image 页配置 ${providerId} 的凭证` };

    return { providerId, modelId, provider };
  }

  private resolveTarget(input: {
    modelId?: string;
  }): ResolvedTarget | { error: string } {
    const meta = this.resolveTargetMeta(input);
    if ("error" in meta) return meta;
    const { providerId, modelId, provider } = meta;

    const apiKey = this.models.readKey(providerId, "image");
    // OAuth-backed providers keep tokens in pi's credential store; the HTTP image
    // endpoint needs a plain bearer key, so say so instead of failing obscurely.
    if (!apiKey)
      return {
        error: `${providerId} 没有可用的 API Key（OAuth 凭证不支持图像接口）`,
      };

    const protocol =
      provider.models.find((model) => model.id === modelId)?.api ??
      "openai-images";
    const rawBaseUrl =
      provider.baseUrl ||
      DEFAULT_BASE_URLS[protocol] ||
      DEFAULT_BASE_URLS["openai-images"] ||
      WORDLESS_BASE_URL;
    return {
      providerId,
      modelId,
      // A row saved without a base URL still has to reach the right host; it
      // follows the model's protocol rather than always defaulting to OpenRouter.
      baseUrl: resolveProviderBaseUrl(providerId, rawBaseUrl, protocol),
      apiKey,
      protocol,
    };
  }
}

const DEFAULT_BASE_URLS: Record<string, string> = {
  "openai-images": "https://api.openai.com/v1",
  "openrouter-images": "https://openrouter.ai/api/v1",
  "openrouter-chat-images": "https://openrouter.ai/api/v1",
  "google-images": "https://generativelanguage.googleapis.com/v1beta",
  "volcengine-ark-images": "https://ark.cn-beijing.volces.com/api/v3",
  "dashscope-images": "https://dashscope.aliyuncs.com/api/v1",
};

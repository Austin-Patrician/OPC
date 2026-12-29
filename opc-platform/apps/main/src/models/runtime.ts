import type {
  ModelKeyScope,
  ModelOption,
  ProviderConfig,
  ProviderTestResult,
} from '@opc/shared/domain';
import {
  WORDLESS_BASE_URL,
  WORDLESS_PROVIDER_ID,
  WORDLESS_PROVIDER_NAME,
  effectiveContextWindow,
  isChatModelEnabled,
} from '@opc/shared/domain';
import type { createProvider, Models } from '@earendil-works/pi-ai/models';

/** Provider stream implementation (pi's `ProviderStreams`). */
type ProviderStreams = NonNullable<
  Parameters<typeof createProvider>[0] extends { api?: infer A } ? A : never
>;
import type { ModelConfigRepository } from '../data/modelConfigRepository';
import type { FileCredentialStore } from './credentialStore';
import { defaultNetworkClient, type NetworkClient } from '../network/networkClient';
import { withNetworkFetch } from '../network/modelNetwork';
import { normalizeModelId } from './pricingMatch';
import { normalizeBuiltinClassifierCost } from './catalog';
import { resolveProviderBaseUrl, WORDLESS_CATALOG_MODELS } from './wordless';

interface ProviderPreset {
  id: string;
  name: string;
  baseUrl: string;
  api: 'openai-completions' | 'anthropic-messages';
}

/** One entry of a provider's `/models` payload; only `id` is guaranteed. */
interface ListedModel {
  id?: string;
  /** OpenRouter-style modality metadata. */
  architecture?: { input_modalities?: string[]; modality?: string };
  /** Some gateways report a capability flag instead. */
  capabilities?: { vision?: boolean };
  supports_vision?: boolean;
}

/** The subset of pi's built-in model definition we fall back to. */
interface BuiltinCostLike {
  input?: number;
  output?: number;
  cacheRead?: number;
  cacheWrite?: number;
  tiers?: {
    inputTokensAbove: number;
    input: number;
    output: number;
    cacheRead: number;
    cacheWrite: number;
  }[];
}

interface BuiltinChatLike {
  id: string;
  api?: string;
  input?: readonly string[];
  reasoning?: boolean;
  maxTokens?: number;
  cost?: BuiltinCostLike;
  compat?: Record<string, unknown>;
  thinkingLevelMap?: Record<string, string | null>;
}

const INTRINSIC_COMPAT_KEYS = [
  'cacheControlFormat',
  'requiresReasoningContentOnAssistantMessages',
  'requiresToolResultName',
  'requiresAssistantAfterToolResult',
] as const;

/**
 * Extracts only model-intrinsic, transport-safe compat fields from another provider's
 * built-in entry so third-party relays inherit protocol requirements (e.g. Claude
 * `cacheControlFormat`, DeepSeek `requiresReasoningContentOnAssistantMessages`) without
 * leaking host-specific routing or unsupported extension flags.
 */
function extractIntrinsicCompat(
  compat: Record<string, unknown> | undefined,
): Record<string, unknown> | undefined {
  if (!compat) return undefined;
  const out: Record<string, unknown> = {};
  for (const key of INTRINSIC_COMPAT_KEYS) {
    if (compat[key] !== undefined) out[key] = compat[key];
  }
  if (compat.supportsReasoningEffort === false) {
    out.supportsReasoningEffort = false;
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

const CLAUDE_MODEL_ID_PATTERN = /(?:^|\/)claude-/i;
const DEEPSEEK_MODEL_ID_PATTERN = /(?:^|\/)deepseek-/i;
const REASONING_FAMILY_PATTERNS = [
  /^kimi-k[23](?:[.-]|$)/i,
  /^deepseek-(?:r1|v4)(?:[.-]|$)/i,
  /^deepseek-reasoner(?:[.-]|$)/i,
  /^glm-5(?:[.-]|$)/i,
  /^minimax-m[34](?:[.-]|$)/i,
  /^gpt-[56](?:[.-]|$)/i,
  /^o[134](?:[.-]|$)/i,
  /^grok-4(?:[.-]|$)/i,
  /^claude-(?:opus|sonnet|haiku|fable)-[45](?:[.-]|$)/i,
  /^gemini-(?:2\.5|3|4|helium|argon|carbon|neon|hydrogen)(?:[.-]|$)/i,
  /^mistral-5(?:[.-]|$)/i,
] as const;

/**
 * Fallback inference for newly released point-version reasoning models on third-party
 * relays (e.g. `kimi-k3.2-flash`, `deepseek-v4.2-flash`) when neither the stored row
 * nor built-in catalogs declare `reasoning` explicitly. Never overrides an explicit
 * `false` from stored config or catalog metadata.
 */
export function inferReasoningByModelFamily(modelId: string): boolean {
  const normalized = normalizeModelId(modelId);
  const bare = normalized.includes('/') ? normalized.slice(normalized.lastIndexOf('/') + 1) : normalized;
  return REASONING_FAMILY_PATTERNS.some((pattern) => pattern.test(bare));
}
const KNOWN_DIRECT_OPENAI_COMPAT_HOSTS = [
  'api.openai.com',
  'openrouter.ai',
  'api.deepseek.com',
  'open.bigmodel.cn',
  'api.z.ai',
  'api.moonshot.',
  'api.together.ai',
  'api.together.xyz',
  'integrate.api.nvidia.com',
  'cerebras.ai',
  'api.x.ai',
  'chutes.ai',
  'api.cloudflare.com',
  'gateway.ai.cloudflare.com',
  'api.ant-ling.com',
] as const;

function isGenericOpenAIRelay(
  baseUrl: string,
  isCustom: boolean,
  hasBuiltinProvider: boolean,
): boolean {
  if (!isCustom && hasBuiltinProvider) return false;
  const lower = baseUrl.toLowerCase();
  return !KNOWN_DIRECT_OPENAI_COMPAT_HOSTS.some((host) => lower.includes(host));
}

/**
 * Preserves pi's built-in `compat` metadata (dropped previously when projecting
 * stored provider rows) and applies generic protocol compatibility defaults for
 * OpenAI-compatible gateways/relays:
 * - Anthropic ephemeral prompt-cache control for Claude models over `openai-completions`.
 * - DeepSeek reasoning-content replay requirement for DeepSeek models behind relays.
 * - Universal session affinity headers + `prompt_cache_key` for any generic/custom
 *   OpenAI-compatible relay (excluding strict direct non-OpenAI official hosts).
 */
export function resolveModelCompat(input: {
  modelId: string;
  modelApi: string;
  baseUrl: string;
  isCustom: boolean;
  hasBuiltinProvider: boolean;
  builtinCompat?: Record<string, unknown>;
  intrinsicCompat?: Record<string, unknown>;
}): Record<string, unknown> | undefined {
  const merged: Record<string, unknown> = {
    ...(input.intrinsicCompat ?? {}),
    ...(input.builtinCompat ?? {}),
  };
  const genericRelay = isGenericOpenAIRelay(
    input.baseUrl,
    input.isCustom,
    input.hasBuiltinProvider,
  );

  if (input.modelApi === 'openai-completions') {
    if (merged.cacheControlFormat === undefined && CLAUDE_MODEL_ID_PATTERN.test(input.modelId)) {
      merged.cacheControlFormat = 'anthropic';
    }
    if (
      merged.requiresReasoningContentOnAssistantMessages === undefined &&
      DEEPSEEK_MODEL_ID_PATTERN.test(input.modelId)
    ) {
      merged.requiresReasoningContentOnAssistantMessages = true;
    }
    if (genericRelay) {
      if (merged.sendSessionAffinityHeaders === undefined) {
        merged.sendSessionAffinityHeaders = true;
      }
      if (merged.promptCacheKeyMode === undefined) {
        merged.promptCacheKeyMode = 'enabled';
      }
      if (merged.supportsLongCacheRetention === undefined) {
        merged.supportsLongCacheRetention = false;
      }
    }
  } else if (input.modelApi === 'openai-responses') {
    if (genericRelay) {
      if (merged.promptCacheKeyMode === undefined) {
        merged.promptCacheKeyMode = 'enabled';
      }
      if (merged.supportsLongCacheRetention === undefined) {
        merged.supportsLongCacheRetention = false;
      }
    }
  } else if (input.modelApi === 'anthropic-messages') {
    if (input.isCustom || !input.hasBuiltinProvider) {
      if (merged.supportsLongCacheRetention === undefined) {
        merged.supportsLongCacheRetention = false;
      }
    }
  }
  return Object.keys(merged).length > 0 ? merged : undefined;
}

/**
 * Resolves output token budget (`maxTokens`). Reasoning models share `maxTokens`
 * between thinking and final/tool output tokens, so capping them at 8192 starves
 * tool calls whenever thinking runs long.
 */
export function resolveModelMaxTokens(input: {
  contextWindow?: number;
  reasoning?: boolean;
  builtinMaxTokens?: number;
}): number {
  const contextWindow = effectiveContextWindow(input.contextWindow);
  const hardCap = Math.max(4_096, Math.floor(contextWindow / 2));
  if (input.builtinMaxTokens && input.builtinMaxTokens > 0) {
    return Math.min(input.builtinMaxTokens, hardCap);
  }
  const target = input.reasoning
    ? Math.min(32_768, Math.max(16_384, Math.round(contextWindow / 4)))
    : Math.min(16_384, Math.round(contextWindow / 8));
  return Math.min(Math.max(4_096, target), hardCap);
}

function hasPositiveBuiltinCost(cost?: BuiltinCostLike): boolean {
  return (
    (cost?.input ?? 0) > 0 ||
    (cost?.output ?? 0) > 0 ||
    (cost?.cacheRead ?? 0) > 0 ||
    (cost?.cacheWrite ?? 0) > 0 ||
    Boolean(cost?.tiers && cost.tiers.length > 0)
  );
}

function mapStoredTiers(tiers?: ModelOption['tiers']): BuiltinCostLike['tiers'] | undefined {
  if (!tiers || tiers.length === 0) return undefined;
  return tiers.map((tier) => ({
    inputTokensAbove: tier.inputTokensAbove,
    input: tier.inputUsdPerM,
    output: tier.outputUsdPerM,
    cacheRead: tier.cacheReadUsdPerM,
    cacheWrite: tier.cacheWriteUsdPerM,
  }));
}

function resolveModelRuntimeCost(
  model: ModelOption,
  fallbackCost: BuiltinCostLike | undefined,
  options: { respectExplicitZero?: boolean } = {},
) {
  const hasExplicitPositive =
    (model.inputUsdPerM ?? 0) > 0 ||
    (model.outputUsdPerM ?? 0) > 0 ||
    (model.cacheReadUsdPerM ?? 0) > 0 ||
    (model.cacheWriteUsdPerM ?? 0) > 0 ||
    Boolean(model.tiers && model.tiers.length > 0);
  const hasDefinedRate =
    model.inputUsdPerM !== undefined ||
    model.outputUsdPerM !== undefined ||
    model.cacheReadUsdPerM !== undefined ||
    model.cacheWriteUsdPerM !== undefined ||
    Boolean(model.tiers && model.tiers.length > 0);

  if (hasExplicitPositive || (options.respectExplicitZero && hasDefinedRate)) {
    const storedTiers = mapStoredTiers(model.tiers);
    const effectiveTiers = storedTiers ?? (hasExplicitPositive ? fallbackCost?.tiers : undefined);
    const defaultCacheRead = fallbackCost?.cacheRead ?? model.inputUsdPerM ?? 0;
    const defaultCacheWrite = fallbackCost?.cacheWrite ?? model.inputUsdPerM ?? 0;
    return {
      input: model.inputUsdPerM ?? 0,
      output: model.outputUsdPerM ?? 0,
      cacheRead: model.cacheReadUsdPerM ?? (hasExplicitPositive ? defaultCacheRead : 0),
      cacheWrite: model.cacheWriteUsdPerM ?? (hasExplicitPositive ? defaultCacheWrite : 0),
      ...(effectiveTiers && effectiveTiers.length > 0 ? { tiers: effectiveTiers } : {}),
    };
  }

  if (fallbackCost) {
    return {
      input: fallbackCost.input ?? 0,
      output: fallbackCost.output ?? 0,
      cacheRead: fallbackCost.cacheRead ?? fallbackCost.input ?? 0,
      cacheWrite: fallbackCost.cacheWrite ?? fallbackCost.input ?? 0,
      ...(fallbackCost.tiers && fallbackCost.tiers.length > 0 ? { tiers: fallbackCost.tiers } : {}),
    };
  }

  return {
    input: 0,
    output: 0,
    cacheRead: 0,
    cacheWrite: 0,
  };
}

/**
 * Presets mirror the two API families pi-ai ships (`openai-completions`,
 * `anthropic-messages`). DeepSeek / Moonshot / Groq / OpenRouter are all
 * OpenAI-compatible, so they share one code path instead of one integration each.
 */
export const PROVIDER_PRESETS: readonly ProviderPreset[] = [
  { id: WORDLESS_PROVIDER_ID, name: WORDLESS_PROVIDER_NAME, baseUrl: WORDLESS_BASE_URL, api: 'openai-completions' },
  { id: 'openai', name: 'OpenAI', baseUrl: 'https://api.openai.com/v1', api: 'openai-completions' },
  { id: 'deepseek', name: 'DeepSeek', baseUrl: 'https://api.deepseek.com/v1', api: 'openai-completions' },
  { id: 'moonshotai', name: 'Moonshot（Kimi）', baseUrl: 'https://api.moonshot.cn/v1', api: 'openai-completions' },
  { id: 'openrouter', name: 'OpenRouter', baseUrl: 'https://openrouter.ai/api/v1', api: 'openai-completions' },
  { id: 'groq', name: 'Groq', baseUrl: 'https://api.groq.com/openai/v1', api: 'openai-completions' },
  { id: 'anthropic', name: 'Anthropic', baseUrl: 'https://api.anthropic.com', api: 'anthropic-messages' },
];

/**
 * Builds pi-ai `Models` from stored provider configs.
 *
 * `pi-ai` is the only path to a model call: the brain, the connection test and
 * (later) image generation all go through the same object.
 */
export class ModelRuntime {
  constructor(
    private readonly repository: ModelConfigRepository,
    private readonly readKey: (providerId: string, scope?: ModelKeyScope) => string | undefined,
    private readonly credentials?: FileCredentialStore,
    private readonly network: NetworkClient = defaultNetworkClient,
    private readonly getLiveModels?: () => Promise<Models>,
  ) {}

  /** Builds a fresh `Models` for the current config (cheap; providers are lazy). */
  async createModels(): Promise<Models> {
    const { createModels, createProvider } = await import('@earendil-works/pi-ai/models');
    const models = createModels(this.credentials ? { credentials: this.credentials } : undefined);

    for (const config of this.repository.listProviders()) {
      const provider = await this.toProvider(config, { createProvider });
      if (provider) models.setProvider(provider);
    }

    // Explicitly route provider SDK requests through the app's network client.
    // Google adapters are the documented exception (they require globalThis.fetch).
    return withNetworkFetch(models, this.network);
  }

  /** Resolved model object for a provider/model pair, if both are configured. */
  async resolveModel(providerId: string, modelId: string) {
    const models = await this.createModels();
    return models.getModel(providerId, modelId);
  }

  /**
   * Runs one structured-decision request. Classifier models are registered by
   * `toProvider` under `classifiers`, never under `api`, so they are resolved by
   * type instead of by id alone.
   */
  async classify(
    providerId: string,
    modelId: string,
    context: { state: Record<string, unknown>; questions: Record<string, unknown> },
  ): Promise<Awaited<ReturnType<Models['classify']>>> {
    const decisionApiKey = this.readKey(providerId, 'decision');
    if (!decisionApiKey) {
      throw new Error(`请先在 Decision 页配置 ${providerId} 的凭证`);
    }
    const models = this.getLiveModels ? await this.getLiveModels() : await this.createModels();
    const model = models.getModelOfType('classifier', providerId, modelId);
    if (!model) throw new Error(`决策模型未启用：${providerId}/${modelId}`);
    return models.classify(model, context as never, { apiKey: decisionApiKey });
  }

  /**
   * Connection test. For OpenAI-compatible endpoints we ask `/models` (cheap,
   * read-only) and import the ids; for other APIs we only confirm the key exists.
   */
  async testProvider(
    config: ProviderConfig,
    scope: ModelKeyScope = 'llm',
  ): Promise<ProviderTestResult> {
    const startedAt = performance.now();
    const apiKey =
      this.readKey(config.id, scope) ??
      (scope === 'llm' ? await this.resolveCredentialBearerToken(config.id) : undefined);
    if (!apiKey) {
      return { ok: false, message: '未配置 API Key' };
    }

    const testBaseUrl = resolveProviderBaseUrl(config.id, config.baseUrl, config.api);
    if (
      (config.api !== 'openai-completions' && config.api !== 'openai-responses') ||
      !testBaseUrl
    ) {
      return {
        ok: true,
        message: '凭证已保存（该接口不支持列举模型，未做网络探测）',
        durationMs: Math.round(performance.now() - startedAt),
      };
    }

    try {
      const response = await this.network.fetch(
        `${testBaseUrl}/models`,
        { headers: { authorization: `Bearer ${apiKey}` } },
        { purpose: 'model', providerId: config.id, timeoutMs: 15_000 },
      );

      if (!response.ok) {
        return {
          ok: false,
          message: `HTTP ${response.status} ${response.statusText}`,
          durationMs: Math.round(performance.now() - startedAt),
        };
      }

      const payload = (await response.json()) as { data?: ListedModel[] };
      const models = (payload.data ?? [])
        .filter((entry): entry is ListedModel & { id: string } => typeof entry.id === 'string')
        .map<ModelOption>((entry) => ({
          id: entry.id,
          name: entry.id,
          capability: 'chat',
          // Capability hints are optional and provider-specific; only trust an
          // explicit declaration, otherwise leave it unknown (undefined).
          ...(declaresVision(entry) ? { vision: true } : {}),
        }))
        .sort((a, b) => a.id.localeCompare(b.id));

      return {
        ok: true,
        message: `连接成功，发现 ${models.length} 个模型`,
        models,
        durationMs: Math.round(performance.now() - startedAt),
      };
    } catch (error) {
      return {
        ok: false,
        message: error instanceof Error ? error.message : String(error),
        durationMs: Math.round(performance.now() - startedAt),
      };
    }
  }

  /** Resolves a bearer token from stored OAuth / API-key credentials (refreshing expired OAuth tokens). */
  private async resolveCredentialBearerToken(providerId: string): Promise<string | undefined> {
    if (!this.credentials) return undefined;
    const stored = await this.credentials.read(providerId);
    if (!stored) return undefined;
    if (stored.type === 'api_key') return stored.key;
    const builtin = await findBuiltinProvider(providerId);
    if (!builtin?.auth.oauth) return stored.access;
    const { createModels } = await import('@earendil-works/pi-ai/models');
    const models = createModels({ credentials: this.credentials });
    models.setProvider(builtin);
    const resolved = await models.getAuth(providerId);
    if (resolved?.auth.apiKey) return resolved.auth.apiKey;
    const header = resolved?.auth.headers?.Authorization ?? resolved?.auth.headers?.authorization;
    return header?.replace(/^Bearer\s+/i, '').trim() || undefined;
  }

  private async toProvider(
    config: ProviderConfig,
    helpers: { createProvider: typeof createProvider },
  ) {
    // Two sources by design: our encrypted SQLite table, and pi's credential file
    // (written by OAuth/API-key login). LLM chat models read only the `llm` key,
    // while Decision models require an explicit `decision` key so credentials never leak across pages.
    const storedCredential = await this.credentials?.read(config.id);
    const chatApiKey =
      this.readKey(config.id, 'llm') ??
      (storedCredential?.type === 'api_key' ? storedCredential.key : undefined);
    const decisionApiKey = this.readKey(config.id, 'decision');
    // OAuth-only providers have no key; pi resolves their tokens through the store.
    const builtin = await findBuiltinProvider(config.id);
    const hasBuiltinProvider = Boolean(builtin);
    const hasOAuth = Boolean(builtin?.auth.oauth);
    const activeOAuth = storedCredential?.type === 'oauth' && hasOAuth;
    const canChat = Boolean(chatApiKey || hasOAuth);
    const canClassify = Boolean(decisionApiKey);
    if (!canChat && !canClassify) return undefined;

    const baseUrl = resolveProviderBaseUrl(config.id, config.baseUrl, config.api);
    // Built-in definitions carry `input`/`reasoning` even for models the user
    // configured before those flags existed. Use them as a read-time fallback so
    // vision works without forcing a re-import.
    const builtinModels = await builtinModelsFor(config.id);
    // Custom relays (OpenRouter, a company gateway) are not built-in providers,
    // but their model ids often are; a global index keeps those rows correct.
    const globalCapabilities = builtinModels.length === 0 ? await globalBuiltinCapabilities() : null;
    const builtinClassifiers = canClassify ? await builtinClassifiersFor(config.id) : [];
    const globalClassifiers =
      canClassify && builtinClassifiers.length === 0 ? await globalClassifierCosts() : null;
    const chatModels = canChat
      ? config.models
          // A model switched off on the LLM page is not registered at all, so the
          // runtime cannot resolve it and the provider's list stays curated.
          .filter((model) => model.capability === 'chat' && isChatModelEnabled(model))
          .map((model) => {
            const builtinModel = findBuiltinLike(builtinModels, model.id);
            const rawApi = model.api ?? config.api;
            // OpenAI ChatGPT OAuth tokens only reach the Responses API, never Chat Completions.
            const modelApi =
              config.id === 'openai' && activeOAuth && rawApi === 'openai-completions'
                ? (builtinModel?.api ?? 'openai-responses')
                : rawApi;
            const modelBaseUrl = resolveProviderBaseUrl(
              config.id,
              config.baseUrl,
              modelApi,
              config.api,
            );
            const builtin = builtinModel;
            const normalizedKey = normalizeModelId(model.id);
            const wordlessCatalogModel =
              config.id === WORDLESS_PROVIDER_ID
                ? WORDLESS_CATALOG_MODELS.find(
                    (entry) =>
                      entry.type === 'chat' &&
                      (entry.id === model.id || normalizeModelId(entry.id) === normalizedKey),
                  )
                : undefined;
            const known =
              globalCapabilities?.get(`${modelApi}::${normalizedKey}`) ??
              globalCapabilities?.get(normalizedKey);
            const vision =
              model.vision ??
              builtin?.input?.includes('image') ??
              wordlessCatalogModel?.vision ??
              known?.vision ??
              false;
            const reasoning =
              model.reasoning ??
              builtin?.reasoning ??
              wordlessCatalogModel?.reasoning ??
              known?.reasoning ??
              inferReasoningByModelFamily(model.id);
            const fallbackCost = hasPositiveBuiltinCost(builtin?.cost)
              ? builtin?.cost
              : hasPositiveBuiltinCost(known?.cost)
                ? known?.cost
                : undefined;
            const resolvedCost = resolveModelRuntimeCost(model, fallbackCost);
            const resolvedCompat = resolveModelCompat({
              modelId: model.id,
              modelApi,
              baseUrl: modelBaseUrl,
              isCustom: Boolean(config.isCustom),
              hasBuiltinProvider,
              builtinCompat: builtin?.compat,
              intrinsicCompat: known?.compat,
            });
            const resolvedThinkingLevelMap =
              builtin?.thinkingLevelMap ?? known?.thinkingLevelMap;
            return {
              id: model.id,
              name: model.name,
              api: modelApi,
              provider: config.id,
              baseUrl: modelBaseUrl,
              input: (vision ? ['text', 'image'] : ['text']) as ('text' | 'image')[],
              // pi's ModelCost: USD per 1M tokens, cache rates included, plus optional
              // context-bucket tiers (`inputTokensAbove`).
              cost: resolvedCost,
              reasoning,
              contextWindow: effectiveContextWindow(model.contextWindow),
              maxTokens: resolveModelMaxTokens({
                contextWindow: model.contextWindow,
                reasoning,
                builtinMaxTokens: builtin?.maxTokens ?? known?.maxTokens,
              }),
              ...(resolvedCompat ? { compat: resolvedCompat } : {}),
              ...(resolvedThinkingLevelMap ? { thinkingLevelMap: resolvedThinkingLevelMap } : {}),
            };
          })
      : [];

    /**
     * Decision models are a separate operation, not a chat variant: they take a
     * structured `state` plus typed questions and return answers with
     * probabilities. Only the explicit `decisionEnabled` flag registers one, so a
     * provider's leftover catalog row cannot be called by accident.
     */
    const decisionModels = canClassify
      ? config.models
          .filter((model) => model.capability === 'classifier' && model.decisionEnabled === true)
          .map((model) => {
            const modelApi = model.api ?? config.api;
            const builtinClassifier = findBuiltinLike(builtinClassifiers, model.id);
            const normalizedKey = normalizeModelId(model.id);
            const knownCost =
              globalClassifiers?.get(model.id) ??
              (normalizedKey ? globalClassifiers?.get(normalizedKey) : undefined);
            const fallbackCost = hasPositiveBuiltinCost(builtinClassifier?.cost)
              ? builtinClassifier?.cost
              : hasPositiveBuiltinCost(knownCost)
                ? knownCost
                : undefined;
            const rate = resolveModelRuntimeCost(model, fallbackCost, {
              respectExplicitZero: true,
            });
            return {
              type: 'classifier' as const,
              id: model.id,
              name: model.name,
              api: modelApi,
              provider: config.id,
              baseUrl: resolveProviderBaseUrl(config.id, config.baseUrl, modelApi, config.api),
              input: (model.vision ? ['text', 'image'] : ['text']) as ('text' | 'image')[],
              cost: rate,
              contextWindow: model.contextWindow ?? 64_000,
            };
          })
      : [];

    if (chatModels.length === 0 && decisionModels.length === 0) return undefined;

    // Mix only API kinds used by the active models registered on this provider.
    const kinds = Array.from(
      new Set([...chatModels, ...decisionModels].map((model) => model.api ?? config.api)),
    );
    const api: Record<string, ProviderStreams> = {};
    const classifiers: Record<string, unknown> = {};
    for (const kind of kinds) {
      const streams = await apiFor(kind);
      if (streams) api[kind] = streams as ProviderStreams;
      const classifier = await classifierFor(kind);
      if (classifier) classifiers[kind] = classifier;
    }
    if (Object.keys(api).length === 0 && Object.keys(classifiers).length === 0) return undefined;

    return helpers.createProvider({
      id: config.id,
      name: config.name,
      baseUrl,
      auth: {
        apiKey: {
          name: `${config.name} API key`,
          resolve: async ({ credential }) => {
            const resolvedKey =
              (credential?.type === 'api_key' ? credential.key : undefined) ?? chatApiKey;
            return resolvedKey
              ? { auth: { apiKey: resolvedKey }, source: 'app-settings' }
              : undefined;
          },
        },
        ...(builtin?.auth.oauth ? { oauth: builtin.auth.oauth } : {}),
      },
      models: [...chatModels, ...decisionModels] as never,
      // A per-API map: pi resolves the stream implementation per model.api.
      ...(Object.keys(api).length > 0
        ? { api: api as Parameters<typeof createProvider>[0]['api'] }
        : {}),
      // One-shot operations dispatch on `model.api` the same way.
      ...(Object.keys(classifiers).length > 0
        ? { classifiers: classifiers as Parameters<typeof createProvider>[0]['classifiers'] }
        : {}),
    });
  }
}


/**
 * Maps a pi API kind to its lazy implementation. Every kind pi ships is covered,
 * so a provider is not limited to the two APIs we happened to import first.
 */
async function apiFor(kind: string): Promise<unknown> {
  switch (kind) {
    case 'anthropic-messages':
      return (await import('@earendil-works/pi-ai/api/anthropic-messages.lazy')).anthropicMessagesApi();
    case 'openai-completions':
      return (await import('@earendil-works/pi-ai/api/openai-completions.lazy')).openAICompletionsApi();
    case 'openai-responses':
      return (await import('@earendil-works/pi-ai/api/openai-responses.lazy')).openAIResponsesApi();
    case 'azure-openai-responses':
      return (await import('@earendil-works/pi-ai/api/azure-openai-responses.lazy')).azureOpenAIResponsesApi();
    case 'bedrock-converse-stream':
      return (await import('@earendil-works/pi-ai/api/bedrock-converse-stream.lazy')).bedrockConverseStreamApi();
    case 'google-generative-ai':
      return (await import('@earendil-works/pi-ai/api/google-generative-ai.lazy')).googleGenerativeAIApi();
    case 'google-interactions':
      return (await import('@earendil-works/pi-ai/api/google-interactions.lazy')).googleInteractionsApi();
    case 'google-vertex':
      return (await import('@earendil-works/pi-ai/api/google-vertex.lazy')).googleVertexApi();
    case 'mistral-conversations':
      return (await import('@earendil-works/pi-ai/api/mistral-conversations.lazy')).mistralConversationsApi();
    case 'openai-codex-responses':
      return (await import('@earendil-works/pi-ai/api/openai-codex-responses.lazy')).openAICodexResponsesApi();
    case 'pi-messages':
      return (await import('@earendil-works/pi-ai/api/pi-messages.lazy')).piMessagesApi();
    default:
      // Image/classifier-only APIs are not chat streams.
      return undefined;
  }
}


/**
 * Maps a classifier API kind to its lazy implementation. Chat `apiFor` must not
 * see these kinds: they are one-shot operations, not streams.
 */
async function classifierFor(kind: string): Promise<unknown> {
  switch (kind) {
    case 'typesafe-system-one':
      return (await import('@earendil-works/pi-ai/api/typesafe-system-one.lazy')).typesafeSystemOneApi();
    case 'openai-decisions':
      return (await import('@earendil-works/pi-ai/api/openai-decisions.lazy')).openAIDecisionsApi();
    case 'cloudflare-workers-ai-system-one':
      return (await import('@earendil-works/pi-ai/api/cloudflare-workers-ai-system-one.lazy'))
        .cloudflareWorkersAISystemOneApi();
    case 'llama-cpp-classify':
      return (await import('@earendil-works/pi-ai/api/llama-cpp-classify.lazy')).llamaCppClassifyApi();
    default:
      return undefined;
  }
}


/** pi ships the OAuth flow inside its built-in provider objects. */
async function findBuiltinProvider(providerId: string) {
  const { builtinProviders } = await import('@earendil-works/pi-ai/providers/all');
  return builtinProviders().find((provider) => provider.id === providerId);
}

/**
 * Only trust an explicit capability declaration from a listing endpoint:
 * OpenAI-compatible gateways are wildly inconsistent here, and guessing from a
 * model name is exactly how a text-only model gets advertised as vision-capable.
 */
function declaresVision(entry: ListedModel): boolean {
  const modalities = entry.architecture?.input_modalities;
  return (
    entry.supports_vision === true ||
    entry.capabilities?.vision === true ||
    modalities?.includes('image') === true ||
    entry.architecture?.modality?.includes('image') === true
  );
}

/** Built-in definitions for a provider, or `[]` for custom/unknown providers. */
async function builtinModelsFor(providerId: string): Promise<BuiltinChatLike[]> {
  try {
    const { getBuiltinModels } = await import('@earendil-works/pi-ai/providers/all');
    // The runtime indexes by provider id; the generated types ask for the object.
    return getBuiltinModels(providerId as never) as unknown as BuiltinChatLike[];
  } catch {
    return [];
  }
}

function findBuiltinLike(models: readonly BuiltinChatLike[], modelId: string) {
  const exact = models.find((model) => model.id === modelId);
  if (exact) return exact;
  const normalized = normalizeModelId(modelId);
  return normalized ? models.find((model) => normalizeModelId(model.id) === normalized) : undefined;
}

interface GlobalCapabilityEntry {
  vision: boolean;
  reasoning: boolean;
  maxTokens?: number;
  cost?: BuiltinCostLike;
  compat?: Record<string, unknown>;
  thinkingLevelMap?: Record<string, string | null>;
}

/**
 * id (and `api::id`) → capability, pricing, thinkingLevelMap & intrinsic compat
 * across every built-in provider, built once per process.
 */
let globalCapabilities: Map<string, GlobalCapabilityEntry> | null = null;

async function globalBuiltinCapabilities(): Promise<Map<string, GlobalCapabilityEntry>> {
  if (globalCapabilities) return globalCapabilities;
  const map = new Map<string, GlobalCapabilityEntry>();
  const upsert = (key: string, model: BuiltinChatLike) => {
    const existing = map.get(key);
    const cost = hasPositiveBuiltinCost(model.cost) ? model.cost : undefined;
    const maxTokens =
      typeof model.maxTokens === 'number' && model.maxTokens > 0 ? model.maxTokens : undefined;
    const compat = extractIntrinsicCompat(model.compat);
    const thinkingLevelMap = model.thinkingLevelMap;
    if (!existing) {
      map.set(key, {
        vision: model.input?.includes('image') === true,
        reasoning: model.reasoning === true,
        ...(maxTokens ? { maxTokens } : {}),
        ...(cost ? { cost } : {}),
        ...(compat ? { compat } : {}),
        ...(thinkingLevelMap ? { thinkingLevelMap } : {}),
      });
    } else {
      if (!existing.cost && cost) existing.cost = cost;
      if (!existing.maxTokens && maxTokens) existing.maxTokens = maxTokens;
      if (!existing.compat && compat) existing.compat = compat;
      if (!existing.thinkingLevelMap && thinkingLevelMap) {
        existing.thinkingLevelMap = thinkingLevelMap;
      }
    }
  };
  try {
    const { builtinProviders, getBuiltinModels } = await import('@earendil-works/pi-ai/providers/all');
    for (const provider of builtinProviders()) {
      const models = getBuiltinModels(provider.id as never) as unknown as BuiltinChatLike[];
      for (const model of models) {
        const key = normalizeModelId(model.id);
        if (!key) continue;
        upsert(key, model);
        if (model.api) {
          upsert(`${model.api}::${key}`, model);
        }
      }
    }
  } catch {
    // A catalog failure must not stop model creation; capabilities stay unknown.
  }
  globalCapabilities = map;
  return map;
}

/** Built-in classifier definitions for a provider (including Wordless), normalized. */
async function builtinClassifiersFor(providerId: string): Promise<BuiltinChatLike[]> {
  try {
    const { getBuiltinClassifierModels } = await import('@earendil-works/pi-ai/providers/all');
    const raw =
      providerId === WORDLESS_PROVIDER_ID
        ? WORDLESS_CATALOG_MODELS.filter((model) => model.type === 'classifier').map((model) => ({
            id: model.id,
            api: model.api,
            input: model.vision ? ['text', 'image'] : ['text'],
            cost: model.price,
          }))
        : (getBuiltinClassifierModels(providerId as never) as unknown as BuiltinChatLike[]);
    return raw.map((model) => ({
      ...model,
      cost: normalizeBuiltinClassifierCost(providerId, model.id, model.cost),
    }));
  } catch {
    return [];
  }
}

let globalClassifierMap: Map<string, BuiltinCostLike> | null = null;

async function globalClassifierCosts(): Promise<Map<string, BuiltinCostLike>> {
  if (globalClassifierMap) return globalClassifierMap;
  const map = new Map<string, BuiltinCostLike>();
  try {
    const { builtinProviders, getBuiltinClassifierModels } = await import(
      '@earendil-works/pi-ai/providers/all'
    );
    const register = (providerId: string, modelId: string, rawCost?: BuiltinCostLike) => {
      const normalizedCost = normalizeBuiltinClassifierCost(providerId, modelId, rawCost);
      if (!hasPositiveBuiltinCost(normalizedCost) || !normalizedCost) return;
      if (!map.has(modelId)) map.set(modelId, normalizedCost);
      const norm = normalizeModelId(modelId);
      if (norm && !map.has(norm)) map.set(norm, normalizedCost);
    };
    for (const provider of builtinProviders()) {
      const models = getBuiltinClassifierModels(
        provider.id as never,
      ) as unknown as BuiltinChatLike[];
      for (const model of models) {
        register(provider.id, model.id, model.cost);
      }
    }
    for (const model of WORDLESS_CATALOG_MODELS) {
      if (model.type === 'classifier') {
        register(WORDLESS_PROVIDER_ID, model.id, model.price);
      }
    }
  } catch {
    // A catalog failure must not stop classifier creation; rates stay zero.
  }
  globalClassifierMap = map;
  return map;
}

import {
  DEFAULT_COMPACTION_SETTINGS,
  WORDLESS_BASE_URL,
  WORDLESS_PROVIDER_ID,
  WORDLESS_PROVIDER_NAME,
  normalizeCompactionSettings,
  type CompactionSettings,
  type ModelDefaults,
  type ModelKeyScope,
  type ModelOption,
  type ModelRef,
  type ModelRole,
  type ProviderConfig,
  type ProviderDraft,
  type ProviderTestResult,
} from '@opc/shared/domain';
import type { Models } from '@earendil-works/pi-ai/models';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { CompanyDatabase } from '../data/companyDatabase';
import { ModelConfigRepository } from '../data/modelConfigRepository';
import { decryptSecret, encryptSecret } from './keyCipher';
import type { FileCredentialStore } from './credentialStore';
import { matchBuiltinModel, type BuiltinModelEntry } from './pricingMatch';
import { normalizeBuiltinClassifierCost } from './catalog';
import { ModelRuntime, PROVIDER_PRESETS } from './runtime';
import type { TokenPricingRates } from '../work/usage';
import { defaultNetworkClient, type NetworkClient } from '../network/networkClient';
import { discoverVideoModels } from './videoDiscovery';
import {
  WORDLESS_CATALOG_MODELS,
  WORDLESS_PROVIDER_PRESET,
  WORDLESS_STARTER_REVISION,
  buildWordlessStarterChatModels,
  isRetiredWordlessStarterModel,
} from './wordless';

/** What a model-list refresh actually did, in words the UI can show. */
export interface RefreshModelsResult {
  providers: ProviderConfig[];
  ok: boolean;
  message: string;
  /** Ids that were not present before this refresh. */
  added: string[];
  /** Size of the list the provider returned. */
  total: number;
}

/** What "use official pricing" actually managed to map. */
export interface ApplyPricingResult {
  providers: ProviderConfig[];
  matched: number;
  unmatched: string[];
}

const DEFAULT_LLM_KEY = 'default.llm';
/** Router 会话单独一档：它读的是事件批次，通常不需要和干活的执行体同一个模型。 */
const DEFAULT_ROUTER_KEY = 'default.router';
/** 划词/右键翻译单独一档：未配置时自动跟随 Router → LLM。 */
const DEFAULT_TRANSLATION_KEY = 'default.translation';
const DEFAULT_IMAGE_KEY = 'default.image';
const DEFAULT_VIDEO_KEY = 'default.video';
const DEFAULT_ASR_KEY = 'default.asr';
const DEFAULT_TTS_KEY = 'default.tts';
const DEFAULT_DECISION_KEY = 'default.decision';
const COMPACTION_KEY = 'compaction';
const THINKING_KEY = 'default.thinking';
/** Router 的思考档位单独一档；没配时默认 `'low'`（若全局为 `'off'` / `'minimal'` 则跟随全局）。 */
const ROUTER_THINKING_KEY = 'default.router.thinking';
const BELOW_LOW_THINKING = new Set(['off', 'minimal']);
const WORDLESS_STARTER_REVISION_KEY = 'wordless.starterRevision';
const AUTH_DEVICE_ID_KEY = 'auth.deviceId';
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** pi 认的思考档位，`set*` 只接受这几个值。 */
const THINKING_LEVELS = ['off', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'];

/** Every role key; deleting a provider must not leave a dangling default. */
const DEFAULT_KEYS = [
  DEFAULT_LLM_KEY,
  DEFAULT_ROUTER_KEY,
  DEFAULT_TRANSLATION_KEY,
  DEFAULT_IMAGE_KEY,
  DEFAULT_VIDEO_KEY,
  DEFAULT_ASR_KEY,
  DEFAULT_TTS_KEY,
  DEFAULT_DECISION_KEY,
] as const;

const DEFAULT_KEY_CAPABILITY: Record<(typeof DEFAULT_KEYS)[number], ModelOption['capability']> = {
  [DEFAULT_LLM_KEY]: 'chat',
  [DEFAULT_ROUTER_KEY]: 'chat',
  [DEFAULT_TRANSLATION_KEY]: 'chat',
  [DEFAULT_IMAGE_KEY]: 'image',
  [DEFAULT_VIDEO_KEY]: 'video',
  [DEFAULT_ASR_KEY]: 'asr',
  [DEFAULT_TTS_KEY]: 'tts',
  [DEFAULT_DECISION_KEY]: 'classifier',
};

export class ModelConfigService {
  private readonly repository: ModelConfigRepository;
  private readonly credentials?: FileCredentialStore;
  private readonly network: NetworkClient;
  readonly runtime: ModelRuntime;
  private liveModels: Models | null = null;
  private liveModelsVersion = 0;
  private liveModelsBuiltVersion = -1;
  private liveModelsPromise: Promise<Models> | null = null;
  private liveModelsActive = false;
  private providersCache: { credRevision: number; providers: ProviderConfig[] } | null = null;
  private compactionCache: CompactionSettings | null = null;
  private defaultsCache: ModelDefaults | null = null;
  private thinkingCache: string | null = null;
  private routerThinkingExplicitCache: string | null | undefined = undefined;
  private _configVersion = 0;

  constructor(
    db: CompanyDatabase,
    credentials?: FileCredentialStore,
    network: NetworkClient = defaultNetworkClient,
  ) {
    this.repository = new ModelConfigRepository(db);
    this.credentials = credentials;
    this.network = network;
    this.runtime = new ModelRuntime(
      this.repository,
      (providerId, scope) => this.readKey(providerId, scope),
      credentials,
      network,
      () => this.ensureLiveModels(),
    );

    // First run: seed the presets so the page is not an empty form.
    if (this.repository.listProviders().length === 0) {
      for (const preset of PROVIDER_PRESETS) {
        this.repository.saveProvider({ ...preset, isCustom: false });
      }
    }

    // Backfill & protect the built-in Wordless gateway on both fresh installs and upgraded DBs.
    this.ensureBuiltinWordlessProvider();
  }

  private ensureBuiltinWordlessProvider(): void {
    const existing = this.repository.getProvider(WORDLESS_PROVIDER_ID);
    const starterChats = buildWordlessStarterChatModels();
    if (!existing) {
      this.repository.saveProvider(WORDLESS_PROVIDER_PRESET);
      this.repository.saveModels(WORDLESS_PROVIDER_ID, starterChats);
      this.repository.setSetting(WORDLESS_STARTER_REVISION_KEY, WORDLESS_STARTER_REVISION);
      return;
    }
    if (existing.isCustom || existing.scope !== 'llm' || !existing.baseUrl.trim()) {
      this.repository.saveProvider({
        id: WORDLESS_PROVIDER_ID,
        name: existing.name.trim() || WORDLESS_PROVIDER_NAME,
        baseUrl: existing.baseUrl.trim() || WORDLESS_BASE_URL,
        api: existing.api || 'openai-completions',
        isCustom: false,
        scope: 'llm',
      });
    }
    const revision = this.repository.getSetting(WORDLESS_STARTER_REVISION_KEY);
    const shouldUpgradeRevision = revision !== WORDLESS_STARTER_REVISION;
    const starterApiById = new Map(starterChats.map((model) => [model.id, model.api]));
    let upgradedExistingApis = false;
    const baseModels = (
      shouldUpgradeRevision
        ? existing.models.filter((model) => !isRetiredWordlessStarterModel(model))
        : existing.models
    ).map((model) => {
      if (!shouldUpgradeRevision || model.capability !== 'chat') return model;
      const targetApi = starterApiById.get(model.id);
      if (
        targetApi &&
        targetApi !== 'openai-completions' &&
        (!model.api || model.api === 'openai-completions')
      ) {
        upgradedExistingApis = true;
        return { ...model, api: targetApi };
      }
      return model;
    });
    const baseIds = new Set(baseModels.map((model) => model.id));
    const missing = starterChats.filter((model) => !baseIds.has(model.id));
    if (baseModels.length !== existing.models.length || missing.length > 0 || upgradedExistingApis) {
      this.repository.saveModels(WORDLESS_PROVIDER_ID, [...baseModels, ...missing]);
    }
    if (shouldUpgradeRevision) {
      this.clearRetiredWordlessDefaults();
      this.repository.setSetting(WORDLESS_STARTER_REVISION_KEY, WORDLESS_STARTER_REVISION);
    }
  }

  private clearRetiredWordlessDefaults(): void {
    for (const key of DEFAULT_KEYS) {
      const ref = this.readRef(key);
      if (
        ref?.providerId === WORDLESS_PROVIDER_ID &&
        isRetiredWordlessStarterModel({ id: ref.modelId, capability: DEFAULT_KEY_CAPABILITY[key] })
      ) {
        this.repository.setSetting(key, '');
      }
    }
  }

  /** Monotonic version incremented on provider/model/key/compaction/OAuth mutations. */
  get configVersion(): number {
    return this._configVersion + (this.credentials?.getRevision() ?? 0);
  }

  listProviders = (): ProviderConfig[] => {
    const credRevision = this.credentials?.getRevision() ?? 0;
    if (this.providersCache && this.providersCache.credRevision === credRevision) {
      return this.providersCache.providers;
    }
    const credentialProviders = this.credentials?.listProviderIdsSync();
    const providers = this.repository
      .listProviders()
      .map((provider) => {
        if (!credentialProviders?.has(provider.id)) return provider;
        return {
          ...provider,
          hasKey: true,
          keyScopes: { ...provider.keyScopes, llm: true },
        };
      })
      .sort((a, b) => {
        if (a.id === WORDLESS_PROVIDER_ID && b.id !== WORDLESS_PROVIDER_ID) return -1;
        if (b.id === WORDLESS_PROVIDER_ID && a.id !== WORDLESS_PROVIDER_ID) return 1;
        return 0;
      });
    this.providersCache = { credRevision, providers };
    return providers;
  };

  /**
   * Stable per-installation UUID persisted in `app_setting`. Required by OAuth
   * flows such as OpenAI Sign in with ChatGPT (`ext_agent_host_id`).
   */
  getOrCreateDeviceId = (): string => {
    const existing = this.repository.getSetting(AUTH_DEVICE_ID_KEY)?.trim();
    if (existing && UUID_PATTERN.test(existing)) return existing;
    const created = randomUUID();
    this.repository.setSetting(AUTH_DEVICE_ID_KEY, created);
    return created;
  };

  /**
   * Materializes a built-in catalog provider and its chat models in SQLite if
   * missing or empty (e.g. right after OAuth login on `openai` or `openai-codex`),
   * then invalidates live models so inference and the settings UI pick it up immediately.
   */
  ensureCatalogProvider = async (providerId: string): Promise<ProviderConfig[]> => {
    const { getCatalog } = await import('./catalog');
    const catalogEntry = (await getCatalog()).find((entry) => entry.id === providerId);
    if (catalogEntry) {
      const existing = this.repository.getProvider(providerId);
      if (!existing) {
        const { builtinProviders } = await import('@earendil-works/pi-ai/providers/all');
        const builtin = builtinProviders().find((entry) => entry.id === providerId);
        this.repository.saveProvider({
          id: providerId,
          name: builtin?.name ?? providerId,
          baseUrl: catalogEntry.baseUrl,
          api: catalogEntry.apis[0] ?? 'openai-completions',
          isCustom: false,
          scope: 'llm',
        });
      }
      if (!existing || existing.models.length === 0) {
        const models: ModelOption[] = catalogEntry.models
          .filter(
            (model) =>
              model.type !== 'asr' &&
              model.type !== 'tts' &&
              model.type !== 'classifier',
          )
          .map((model) => ({
            id: model.id,
            name: model.name,
            capability: model.type,
            api: model.api,
            contextWindow: model.contextWindow,
            vision: model.vision,
            reasoning: model.reasoning,
            inputUsdPerM: model.price?.input,
            outputUsdPerM: model.price?.output,
            cacheReadUsdPerM: model.price?.cacheRead,
            cacheWriteUsdPerM: model.price?.cacheWrite,
            ...(model.price?.tiers && model.price.tiers.length > 0
              ? {
                  tiers: model.price.tiers.map((tier) => ({
                    inputTokensAbove: tier.inputTokensAbove,
                    inputUsdPerM: tier.input,
                    outputUsdPerM: tier.output,
                    cacheReadUsdPerM: tier.cacheRead,
                    cacheWriteUsdPerM: tier.cacheWrite,
                  })),
                }
              : {}),
          }));
        if (models.length > 0) {
          this.repository.saveModels(providerId, models);
        }
      }
    }
    this.invalidateLiveModels();
    return this.listProviders();
  };

  saveProvider = (draft: ProviderDraft): ProviderConfig[] => {
    const normalizedDraft: ProviderDraft =
      draft.id === WORDLESS_PROVIDER_ID
        ? {
            ...draft,
            name: draft.name.trim() || WORDLESS_PROVIDER_NAME,
            baseUrl: draft.baseUrl.trim() || WORDLESS_BASE_URL,
            api: draft.api || 'openai-completions',
            isCustom: false,
            scope: 'llm',
          }
        : draft;
    this.repository.saveProvider(normalizedDraft);
    // The dialog can collect the key up-front, so creating a provider is one step.
    const apiKey = normalizedDraft.apiKey?.trim();
    if (apiKey) {
      const keyScope: ModelKeyScope =
        normalizedDraft.apiKeyScope ??
        (normalizedDraft.scope === 'decision'
          ? 'decision'
          : normalizedDraft.scope === 'video'
            ? 'video'
            : 'llm');
      this.repository.saveCredential(normalizedDraft.id, encryptSecret(apiKey), keyScope);
    }
    this.invalidateLiveModels();
    return this.listProviders();
  };

  /**
   * Only providers this app created can be deleted. pi's built-in providers and
   * the default Wordless gateway are part of the product (and carry OAuth/builtin
   * pricing), so deleting one would leave a hole the UI cannot explain — they
   * are refused, not hidden.
   *
   * Defaults pointing at the removed row are cleared in the same step: a
   * `default.decision` (or `default.llm`) left behind would make every call fail
   * with "model not found" instead of falling back to the remaining models.
   */
  removeProvider = (providerId: string): ProviderConfig[] => {
    const provider = this.repository.getProvider(providerId);
    if (!provider) throw new Error('未知 provider');
    if (provider.id === WORDLESS_PROVIDER_ID || !provider.isCustom) {
      throw new Error(
        provider.id === WORDLESS_PROVIDER_ID
          ? '内置提供商不可删除：Wordless 为系统默认提供商（只能清空 API Key）'
          : 'pi 内置提供商不可删除（只能清空 API Key）',
      );
    }
    this.repository.removeProvider(providerId);
    for (const key of DEFAULT_KEYS) {
      if (this.readRef(key)?.providerId === providerId) this.repository.setSetting(key, '');
    }
    this.invalidateLiveModels();
    return this.listProviders();
  };

  setKey = (
    providerId: string,
    apiKey: string,
    scope: ModelKeyScope = 'llm',
  ): ProviderConfig[] => {
    if (!this.repository.getProvider(providerId)) throw new Error('未知 provider');
    if (apiKey.trim().length === 0) {
      this.repository.clearCredential(providerId, scope);
    } else {
      this.repository.saveCredential(providerId, encryptSecret(apiKey.trim()), scope);
    }
    this.invalidateLiveModels();
    return this.listProviders();
  };

  test = async (
    providerId: string,
    scope: ModelKeyScope = 'llm',
  ): Promise<ProviderTestResult> => {
    const config = this.repository.getProvider(providerId);
    if (!config) return { ok: false, message: '未知 provider' };
    return this.runtime.testProvider(config, scope);
  };

  /**
   * Adds a model the provider's `/models` endpoint does not list (fine-tuning,
   * self-hosted gateways, brand-new ids). Prices start empty: 0 means "unknown",
   * which the UI shows as a dash instead of a fake number.
   */
  addModel = (
    providerId: string,
    input: {
      id: string;
      name?: string;
      contextWindow?: number;
      api?: string;
      capability?: ModelOption['capability'];
      inputUsdPerM?: number;
      outputUsdPerM?: number;
      cacheReadUsdPerM?: number;
      cacheWriteUsdPerM?: number;
      usdPerSecond?: number;
    },
  ): ProviderConfig[] => {
    const provider = this.repository.getProvider(providerId);
    if (!provider) throw new Error('未知 provider');
    const id = input.id.trim();
    if (!id) throw new Error('模型 id 不能为空');
    if (provider.models.some((model) => model.id === id)) throw new Error(`模型已存在：${id}`);

    this.repository.saveModels(providerId, [
      ...provider.models,
      {
        id,
        name: input.name?.trim() || id,
        api: input.api?.trim() || provider.api,
        // Chat is the default a hand-added model has until proven otherwise;
        // the Image page passes `image` explicitly.
        capability: input.capability ?? 'chat',
        // A hand-added model is enabled for the feature it was added under;
        // the LLM page's default `chat` leaves both switches off.
        imageEnabled: input.capability === 'image' ? true : undefined,
        videoEnabled: input.capability === 'video' ? true : undefined,
        voiceEnabled: input.capability === 'asr' || input.capability === 'tts' ? true : undefined,
        decisionEnabled: input.capability === 'classifier' ? true : undefined,
        contextWindow: input.contextWindow ?? 0,
        inputUsdPerM: input.inputUsdPerM ?? 0,
        outputUsdPerM: input.outputUsdPerM ?? 0,
        cacheReadUsdPerM: input.cacheReadUsdPerM ?? 0,
        cacheWriteUsdPerM: input.cacheWriteUsdPerM ?? 0,
        ...(input.usdPerSecond !== undefined ? { usdPerSecond: input.usdPerSecond } : {}),
      },
    ]);
    this.invalidateLiveModels();
    return this.listProviders();
  };

  /** Whether this provider can log in through OAuth (most use an API key). */
  supportsOauth = async (providerId: string): Promise<boolean> => {
    const { builtinProviders } = await import('@earendil-works/pi-ai/providers/all');
    const builtin = builtinProviders().find((provider) => provider.id === providerId);
    return Boolean(builtin?.auth && (builtin.auth as { oauth?: unknown }).oauth);
  };

  /**
   * Fetch the provider's model list and import it, reporting what changed.
   *
   * Many OpenAI-compatible gateways have no `/models` endpoint (or answer with an
   * error page), so the caller must be able to say "this endpoint cannot list
   * models" instead of leaving the user staring at an unchanged table.
   */
  refreshModels = async (
    providerId: string,
    scope?: 'llm' | 'video',
  ): Promise<RefreshModelsResult> => {
    const config = this.repository.getProvider(providerId);
    if (!config) throw new Error('未知 provider');

    if (scope === 'video' || (scope === undefined && config.scope === 'video')) {
      return this.refreshVideoModels(config);
    }

    const before = new Set(config.models.map((model) => model.id));
    const result = await this.runtime.testProvider(config, 'llm');
    const listed = result.models ?? [];

    if (!result.ok) {
      return {
        providers: this.listProviders(),
        ok: false,
        message: result.message,
        added: [],
        total: config.models.length,
      };
    }
    if (listed.length === 0) {
      return {
        providers: this.listProviders(),
        ok: false,
        message: '该服务商没有返回模型列表（接口不支持或需要额外权限）',
        added: [],
        total: config.models.length,
      };
    }

    // Merge instead of replace: the endpoint only tells us ids. Existing prices,
    // context windows, capabilities and manually added models are the user's data
    // and must survive a refresh.
    const catalogue = await this.builtinCatalogue();
    const existing = new Map(config.models.map((model) => [model.id, model]));
    const wordlessKnown =
      providerId === WORDLESS_PROVIDER_ID
        ? new Map(WORDLESS_CATALOG_MODELS.map((model) => [model.id, model]))
        : null;
    const listedIds = new Set(listed.map((model) => model.id));
    const imported = listed.map((model) => {
      const previous = existing.get(model.id);
      const catalogEntry = wordlessKnown?.get(model.id);
      const catalogCapability =
        !previous &&
        catalogEntry &&
        (catalogEntry.type === 'image' || catalogEntry.type === 'classifier')
          ? catalogEntry.type
          : undefined;
      const builtin = matchBuiltinModel(catalogue, {
        providerId,
        modelId: model.id,
        capability: previous?.capability ?? catalogCapability ?? model.capability,
      });
      const hasPrice =
        (previous?.inputUsdPerM ?? 0) > 0 ||
        (previous?.outputUsdPerM ?? 0) > 0 ||
        (previous?.cacheReadUsdPerM ?? 0) > 0 ||
        (previous?.cacheWriteUsdPerM ?? 0) > 0 ||
        Boolean(previous?.tiers && previous.tiers.length > 0);
      const builtinPrice =
        !hasPrice &&
        builtin &&
        (builtin.inputUsdPerM > 0 ||
          builtin.outputUsdPerM > 0 ||
          builtin.cacheReadUsdPerM > 0 ||
          builtin.cacheWriteUsdPerM > 0 ||
          Boolean(builtin.tiers && builtin.tiers.length > 0))
          ? {
              inputUsdPerM: builtin.inputUsdPerM,
              outputUsdPerM: builtin.outputUsdPerM,
              cacheReadUsdPerM: builtin.cacheReadUsdPerM,
              cacheWriteUsdPerM: builtin.cacheWriteUsdPerM,
              ...(builtin.tiers && builtin.tiers.length > 0 ? { tiers: builtin.tiers } : {}),
            }
          : {};
      if (previous) {
        return {
          ...previous,
          id: model.id,
          name: previous.name || model.name,
          // Fill capabilities for rows stored before they were tracked; keep
          // whatever the user/previous refresh already knew.
          vision: previous.vision ?? builtin?.vision,
          reasoning: previous.reasoning ?? builtin?.reasoning,
          contextWindow: previous.contextWindow || builtin?.contextWindow,
          ...builtinPrice,
        };
      }
      return {
        ...model,
        ...(catalogCapability ? { capability: catalogCapability } : {}),
        ...(catalogEntry?.api ? { api: catalogEntry.api } : {}),
        vision: model.vision ?? catalogEntry?.vision ?? builtin?.vision,
        reasoning: model.reasoning ?? catalogEntry?.reasoning ?? builtin?.reasoning,
        contextWindow: model.contextWindow ?? catalogEntry?.contextWindow ?? builtin?.contextWindow,
        ...builtinPrice,
      };
    });
    const kept = config.models.filter((model) => !listedIds.has(model.id));
    this.repository.saveModels(providerId, [...imported, ...kept]);
    this.invalidateLiveModels();

    const added = listed.filter((model) => !before.has(model.id)).map((model) => model.id);
    return {
      providers: this.listProviders(),
      ok: true,
      message: `拉取到 ${listed.length} 个模型`,
      added,
      total: listed.length,
    };
  };

  private refreshVideoModels = async (config: ProviderConfig): Promise<RefreshModelsResult> => {
    const before = new Set(
      config.models.filter((m) => m.capability === 'video').map((m) => m.id),
    );
    const discovery = await discoverVideoModels(
      config,
      this.readKey(config.id, 'video'),
      this.network,
    );
    if (!discovery.ok) {
      return {
        providers: this.listProviders(),
        ok: false,
        message: discovery.message,
        added: [],
        total: before.size,
      };
    }

    const existing = new Map(config.models.map((model) => [model.id, model]));
    const discoveredIds = new Set(discovery.models.map((model) => model.id));

    const updatedVideos: ModelOption[] = discovery.models.map((item) => {
      const prev = existing.get(item.id);
      if (prev) {
        return {
          ...prev,
          name: prev.name || item.name,
          capability: 'video',
          api: prev.api ?? item.api,
          ...(prev.usdPerSecond && prev.usdPerSecond > 0
            ? {}
            : item.usdPerSecond !== undefined
              ? { usdPerSecond: item.usdPerSecond }
              : {}),
        };
      }
      return {
        id: item.id,
        name: item.name,
        capability: 'video',
        api: item.api,
        videoEnabled: false,
        ...(item.usdPerSecond !== undefined ? { usdPerSecond: item.usdPerSecond } : {}),
      };
    });

    const kept = config.models.filter((model) => !discoveredIds.has(model.id));
    this.repository.saveModels(config.id, [...updatedVideos, ...kept]);
    this.invalidateLiveModels();

    const added = discovery.models
      .filter((item) => !before.has(item.id))
      .map((item) => item.id);
    return {
      providers: this.listProviders(),
      ok: true,
      message: discovery.message,
      added,
      total: discovery.models.length,
    };
  };

  /**
   * Resolves effective token pricing (USD / 1M tokens) for a provider+model:
   * explicit configured price wins, otherwise pi's built-in catalog price.
   */
  resolveEffectivePricing = async (
    providerId: string,
    modelId: string,
    capability?: ModelOption['capability'],
  ): Promise<TokenPricingRates | undefined> => {
    const resolver = await this.createPricingResolver();
    return resolver(providerId, modelId, capability);
  };

  /**
   * Builds a fast synchronous pricing resolver backed by current configured
   * models and pi's built-in official pricing catalog.
   */
  createPricingResolver = async (): Promise<
    (
      providerId: string,
      modelId: string,
      capability?: ModelOption['capability'],
    ) => TokenPricingRates | undefined
  > => {
    const providers = this.listProviders();
    const catalogue = await this.builtinCatalogue().catch(() => [] as BuiltinModelEntry[]);
    const configured = new Map<string, TokenPricingRates>();
    const modelCapabilities = new Map<string, ModelOption['capability']>();
    const explicitZeroClassifiers = new Set<string>();

    const toBuiltinRates = (builtin: BuiltinModelEntry): TokenPricingRates => ({
      inputUsdPerM: builtin.inputUsdPerM,
      outputUsdPerM: builtin.outputUsdPerM,
      cacheReadUsdPerM: builtin.cacheReadUsdPerM,
      cacheWriteUsdPerM: builtin.cacheWriteUsdPerM,
      ...(builtin.tiers && builtin.tiers.length > 0 ? { tiers: builtin.tiers } : {}),
    });

    for (const provider of providers) {
      for (const model of provider.models) {
        const key = `${provider.id}::${model.id}`;
        const capKey = `${key}::${model.capability ?? 'chat'}`;
        if (!modelCapabilities.has(key) && model.capability) {
          modelCapabilities.set(key, model.capability);
        }
        const inRate = model.inputUsdPerM ?? 0;
        const outRate = model.outputUsdPerM ?? 0;
        const crRate = model.cacheReadUsdPerM ?? 0;
        const cwRate = model.cacheWriteUsdPerM ?? 0;
        const hasTiers = Boolean(model.tiers && model.tiers.length > 0);
        const hasPositive =
          inRate > 0 || outRate > 0 || crRate > 0 || cwRate > 0 || hasTiers;
        if (hasPositive) {
          const builtinFallback =
            model.capability === 'classifier' &&
            (model.cacheReadUsdPerM === undefined ||
              model.cacheWriteUsdPerM === undefined ||
              !hasTiers)
              ? matchBuiltinModel(catalogue, {
                  providerId: provider.id,
                  modelId: model.id,
                  capability: model.capability,
                })
              : undefined;
          const rates: TokenPricingRates = {
            inputUsdPerM: inRate,
            outputUsdPerM: outRate,
            cacheReadUsdPerM:
              model.cacheReadUsdPerM ?? builtinFallback?.cacheReadUsdPerM ?? inRate,
            cacheWriteUsdPerM:
              model.cacheWriteUsdPerM ?? builtinFallback?.cacheWriteUsdPerM ?? inRate,
            ...((hasTiers ? model.tiers : builtinFallback?.tiers)?.length
              ? { tiers: hasTiers ? model.tiers : builtinFallback?.tiers }
              : {}),
          };
          configured.set(capKey, rates);
          if (!configured.has(key)) configured.set(key, rates);
        } else if (
          model.capability === 'classifier' &&
          model.inputUsdPerM === 0 &&
          model.outputUsdPerM === 0 &&
          model.cacheReadUsdPerM === 0 &&
          model.cacheWriteUsdPerM === 0
        ) {
          explicitZeroClassifiers.add(capKey);
          explicitZeroClassifiers.add(key);
        }
      }
    }

    return (providerId: string, modelId: string, capability?: ModelOption['capability']) => {
      const key = `${providerId}::${modelId}`;
      const capKey = capability ? `${key}::${capability}` : undefined;
      const explicit = (capKey ? configured.get(capKey) : undefined) ?? configured.get(key);
      if (explicit) return explicit;
      if (
        (capKey && explicitZeroClassifiers.has(capKey)) ||
        explicitZeroClassifiers.has(key)
      ) {
        return undefined;
      }
      const targetCapability = capability ?? modelCapabilities.get(key);
      const builtin = matchBuiltinModel(catalogue, {
        providerId,
        modelId,
        ...(targetCapability ? { capability: targetCapability } : {}),
      });
      if (
        builtin &&
        (builtin.inputUsdPerM > 0 ||
          builtin.outputUsdPerM > 0 ||
          builtin.cacheReadUsdPerM > 0 ||
          builtin.cacheWriteUsdPerM > 0 ||
          (builtin.tiers && builtin.tiers.length > 0))
      ) {
        return toBuiltinRates(builtin);
      }
      return undefined;
    };
  };

  /**
   * Fills prices from pi's built-in catalogue. Exact ids win; otherwise the matcher
   * normalises gateway/date/vendor decoration. Unmatched models keep price 0
   * ("unknown") and are reported back, so the UI can say what it could not map
   * instead of leaving a silently half-filled table.
   */
  applyBuiltinPricing = async (providerId: string): Promise<ApplyPricingResult> => {
    const provider = this.repository.getProvider(providerId);
    if (!provider) throw new Error('未知 provider');

    const catalogue = await this.builtinCatalogue();
    const unmatched: string[] = [];
    let matched = 0;

    const models = provider.models.map((model) => {
      const builtin = matchBuiltinModel(catalogue, {
        providerId,
        modelId: model.id,
        capability: model.capability,
      });
      if (!builtin) {
        unmatched.push(model.id);
        return model;
      }
      matched += 1;
      return {
        ...model,
        contextWindow: model.contextWindow || builtin.contextWindow || 0,
        // Filling capability flags here repairs lists saved before the flags
        // existed, in the same pass that already matched the built-in entry.
        vision: builtin.vision ?? model.vision,
        reasoning: builtin.reasoning ?? model.reasoning,
        inputUsdPerM: builtin.inputUsdPerM,
        outputUsdPerM: builtin.outputUsdPerM,
        cacheReadUsdPerM: builtin.cacheReadUsdPerM,
        cacheWriteUsdPerM: builtin.cacheWriteUsdPerM,
        tiers: builtin.tiers && builtin.tiers.length > 0 ? builtin.tiers : undefined,
      };
    });

    this.repository.saveModels(providerId, models);
    this.invalidateLiveModels();
    return { providers: this.listProviders(), matched, unmatched };
  };

  /** Built once per process: 42 providers × their models, read from pi, not typed in. */
  private catalogue: BuiltinModelEntry[] | null = null;

  private builtinCatalogue = async (): Promise<BuiltinModelEntry[]> => {
    if (this.catalogue) return this.catalogue;
    const { builtinProviders } = await import('@earendil-works/pi-ai/providers/all');
    const { getCatalog, roundCatalogPrice } = await import('./catalog');
    const entries: BuiltinModelEntry[] = [];

    for (const provider of builtinProviders()) {
      const list = provider as unknown as {
        id: string;
        getAllModels?: () => Promise<unknown[]>;
      };
      if (typeof list.getAllModels !== 'function') continue;
      // Some providers expose a synchronous list, others a promise; accept both.
      const maybe = (() => {
        try {
          return list.getAllModels!();
        } catch {
          return [] as unknown[];
        }
      })();
      const models = Array.isArray(maybe) ? maybe : await (maybe as Promise<unknown[]>).catch(() => []);
      for (const raw of models) {
        const model = raw as {
          id?: string;
          type?: string;
          cost?: {
            input?: number;
            output?: number;
            cacheRead?: number;
            cacheWrite?: number;
            imageOutput?: number;
            tiers?: {
              inputTokensAbove: number;
              input: number;
              output: number;
              cacheRead: number;
              cacheWrite: number;
            }[];
          };
          contextWindow?: number;
          input?: string[];
          reasoning?: boolean;
        };
        if (!model.id || !model.cost) continue;
        const capability = typeof model.type === 'string' ? model.type : undefined;
        const round = capability === 'image' ? roundCatalogPrice : (value: number) => value;
        const effectiveCost =
          capability === 'classifier'
            ? (normalizeBuiltinClassifierCost(list.id, model.id, model.cost) ?? model.cost)
            : model.cost;
        const tiers = effectiveCost.tiers?.map((tier) => ({
          inputTokensAbove: tier.inputTokensAbove,
          inputUsdPerM: round(tier.input ?? 0),
          outputUsdPerM: round(tier.output ?? 0),
          cacheReadUsdPerM: round(tier.cacheRead ?? 0),
          cacheWriteUsdPerM: round(tier.cacheWrite ?? 0),
        }));
        entries.push({
          providerId: list.id,
          modelId: model.id,
          capability,
          inputUsdPerM: round(effectiveCost.input ?? 0),
          outputUsdPerM: round(
            capability === 'image'
              ? ((effectiveCost as { imageOutput?: number }).imageOutput ?? effectiveCost.output ?? 0)
              : (effectiveCost.output ?? 0),
          ),
          cacheReadUsdPerM: round(effectiveCost.cacheRead ?? 0),
          cacheWriteUsdPerM: round(effectiveCost.cacheWrite ?? 0),
          ...(tiers && tiers.length > 0 ? { tiers } : {}),
          contextWindow: model.contextWindow,
          vision: model.input?.includes('image') ?? false,
          reasoning: model.reasoning ?? false,
        });
      }
    }

    // Include first-party image models, normalized classifiers, and built-in
    // Wordless models so "使用官方定价" and the pricing resolver cover every capability.
    const seenKeys = new Set(
      entries.map((entry) => `${entry.providerId}::${entry.modelId}::${entry.capability ?? ''}`),
    );
    for (const provider of await getCatalog()) {
      for (const model of provider.models) {
        if (!model.price) continue;
        if (
          model.type !== 'image' &&
          model.type !== 'classifier' &&
          provider.id !== WORDLESS_PROVIDER_ID
        ) {
          continue;
        }
        const key = `${provider.id}::${model.id}::${model.type}`;
        if (seenKeys.has(key)) continue;
        seenKeys.add(key);
        const tiers = model.price.tiers?.map((tier) => ({
          inputTokensAbove: tier.inputTokensAbove,
          inputUsdPerM: tier.input,
          outputUsdPerM: tier.output,
          cacheReadUsdPerM: tier.cacheRead,
          cacheWriteUsdPerM: tier.cacheWrite,
        }));
        entries.push({
          providerId: provider.id,
          modelId: model.id,
          capability: model.type,
          inputUsdPerM: model.price.input,
          outputUsdPerM: model.price.output,
          cacheReadUsdPerM: model.price.cacheRead,
          cacheWriteUsdPerM: model.price.cacheWrite,
          ...(tiers && tiers.length > 0 ? { tiers } : {}),
          ...(model.contextWindow !== undefined ? { contextWindow: model.contextWindow } : {}),
          ...(model.vision !== undefined ? { vision: model.vision } : {}),
          ...(model.reasoning !== undefined ? { reasoning: model.reasoning } : {}),
        });
      }
    }

    this.catalogue = entries;
    return entries;
  };

  getThinking = (): string => {
    if (this.thinkingCache !== null) return this.thinkingCache;
    this.thinkingCache = this.repository.getSetting(THINKING_KEY) || 'medium';
    return this.thinkingCache;
  };

  /** `null` = 清掉显式选择，回到系统默认（`medium`）。 */
  setThinking = (level: string | null): string => {
    if (level === null) this.repository.setSetting(THINKING_KEY, '');
    else this.repository.setSetting(THINKING_KEY, THINKING_LEVELS.includes(level) ? level : 'medium');
    this.thinkingCache = null;
    return this.getThinking();
  };

  private defaultRouterThinking(): string {
    const globalLevel = this.getThinking();
    return BELOW_LOW_THINKING.has(globalLevel) ? globalLevel : 'low';
  }

  /**
   * Router 的思考档位。
   *
   * 没单独配时默认 `'low'`（主流推理模型与中转 API 普遍接受的最低安全档位；若全局为 `'off'` / `'minimal'` 则跟随），
   * 用户可在设置里显式调整任意档位。
   */
  getRouterThinking = (): string => {
    if (this.routerThinkingExplicitCache === undefined) {
      this.routerThinkingExplicitCache = this.repository.getSetting(ROUTER_THINKING_KEY) || null;
    }
    return this.routerThinkingExplicitCache ?? this.defaultRouterThinking();
  };

  /** `null` = 清掉 Router 自己的档位，回到低思考默认策略。 */
  setRouterThinking = (level: string | null): string => {
    if (level === null) this.repository.setSetting(ROUTER_THINKING_KEY, '');
    else
      this.repository.setSetting(
        ROUTER_THINKING_KEY,
        THINKING_LEVELS.includes(level) ? level : this.defaultRouterThinking(),
      );
    this.routerThinkingExplicitCache = undefined;
    return this.getRouterThinking();
  };

  getCompaction = (): CompactionSettings => {
    if (this.compactionCache) return this.compactionCache;
    const raw = this.repository.getSetting(COMPACTION_KEY);
    if (!raw) {
      this.compactionCache = DEFAULT_COMPACTION_SETTINGS;
      return DEFAULT_COMPACTION_SETTINGS;
    }
    try {
      this.compactionCache = normalizeCompactionSettings(JSON.parse(raw) as Partial<CompactionSettings>);
      return this.compactionCache;
    } catch {
      this.compactionCache = DEFAULT_COMPACTION_SETTINGS;
      return DEFAULT_COMPACTION_SETTINGS;
    }
  };

  setCompaction = (next: CompactionSettings | Partial<CompactionSettings>): CompactionSettings => {
    const current = this.getCompaction();
    const clean = normalizeCompactionSettings({
      ...next,
      safetyMarginPercent: next.safetyMarginPercent ?? current.safetyMarginPercent,
    });
    this.repository.setSetting(COMPACTION_KEY, JSON.stringify(clean));
    this.compactionCache = clean;
    this._configVersion += 1;
    return clean;
  };

  setModels = (providerId: string, models: ModelOption[]): ProviderConfig[] => {
    const existing = this.repository.getProvider(providerId);
    if (!existing) throw new Error('未知 provider');

    // Merge instead of replace: the catalog supplies ids/context, but pricing and
    // any manual context override belong to the user and must survive a re-import.
    this.repository.saveModels(
      providerId,
      models.map((model) => {
        const previous = existing.models.find((entry) => entry.id === model.id);
        return {
          id: model.id,
          name: model.name,
          capability: model.capability,
          api: model.api ?? previous?.api,
          contextWindow: model.contextWindow ?? previous?.contextWindow,
          // Capability flags travel with the model; the UI sends them from the
          // catalog, and a re-import must not erase what was already known.
          vision: model.vision ?? previous?.vision,
          reasoning: model.reasoning ?? previous?.reasoning,
          // Feature switches are part of the row: a re-import or price save
          // must not silently disable an image/voice model.
          imageEnabled: model.imageEnabled ?? previous?.imageEnabled,
          imageParameters: model.imageParameters ?? previous?.imageParameters,
          videoEnabled: model.videoEnabled ?? previous?.videoEnabled,
          voiceEnabled: model.voiceEnabled ?? previous?.voiceEnabled,
          chatEnabled: model.chatEnabled ?? previous?.chatEnabled,
          decisionEnabled: model.decisionEnabled ?? previous?.decisionEnabled,
          inputUsdPerM: previous?.inputUsdPerM ?? model.inputUsdPerM,
          outputUsdPerM: previous?.outputUsdPerM ?? model.outputUsdPerM,
          cacheReadUsdPerM: previous?.cacheReadUsdPerM ?? model.cacheReadUsdPerM,
          cacheWriteUsdPerM: previous?.cacheWriteUsdPerM ?? model.cacheWriteUsdPerM,
          ...(model.usdPerSecond !== undefined || previous?.usdPerSecond !== undefined
            ? { usdPerSecond: model.usdPerSecond ?? previous?.usdPerSecond }
            : {}),
          tiers: model.tiers ?? previous?.tiers,
        };
      }),
    );
    this.invalidateLiveModels();
    return this.listProviders();
  };

  /** Persists the context window the compaction thresholds are computed against. */
  setModelContext = (providerId: string, modelId: string, contextWindow: number): ProviderConfig[] => {
    const provider = this.repository.getProvider(providerId);
    if (!provider) throw new Error('未知 provider');
    const clamped = clamp(Math.round(contextWindow), 1024, 10_000_000);
    const exists = provider.models.some((model) => model.id === modelId);
    const models = exists
      ? provider.models.map((model) =>
          model.id === modelId ? { ...model, contextWindow: clamped } : model,
        )
      : [
          ...provider.models,
          {
            id: modelId,
            name: modelId,
            capability: 'chat' as const,
            api: provider.api,
            contextWindow: clamped,
          },
        ];
    this.repository.saveModels(providerId, models);
    this.invalidateLiveModels();
    return this.listProviders();
  };

  /** Persists a per-model wire protocol override (`model.api`). */
  setModelApi = (providerId: string, modelId: string, api: string): ProviderConfig[] => {
    const provider = this.repository.getProvider(providerId);
    if (!provider) throw new Error('未知 provider');
    const cleanApi = api.trim();
    if (!cleanApi) throw new Error('模型协议不能为空');
    const exists = provider.models.some((model) => model.id === modelId);
    const models = exists
      ? provider.models.map((model) => (model.id === modelId ? { ...model, api: cleanApi } : model))
      : [
          ...provider.models,
          {
            id: modelId,
            name: modelId,
            capability: 'chat' as const,
            api: cleanApi,
          },
        ];
    this.repository.saveModels(providerId, models);
    this.invalidateLiveModels();
    return this.listProviders();
  };

  setModelPricing = (
    providerId: string,
    modelId: string,
    price: { input: number; output: number; cacheRead: number; cacheWrite: number },
  ): ProviderConfig[] => {
    const provider = this.repository.getProvider(providerId);
    if (!provider) throw new Error('未知 provider');
    const rate = (value: number) => clamp(Math.round(value * 10_000) / 10_000, 0, 10_000);

    this.repository.saveModels(
      providerId,
      provider.models.map((model) =>
        model.id === modelId
          ? {
              ...model,
              inputUsdPerM: rate(price.input),
              outputUsdPerM: rate(price.output),
              cacheReadUsdPerM: rate(price.cacheRead),
              cacheWriteUsdPerM: rate(price.cacheWrite),
            }
          : model,
      ),
    );
    this.invalidateLiveModels();
    return this.listProviders();
  };

  getDefaults = (): ModelDefaults => {
    if (this.defaultsCache) return this.defaultsCache;
    this.defaultsCache = {
      llm: this.readRef(DEFAULT_LLM_KEY),
      router: this.readRef(DEFAULT_ROUTER_KEY),
      translation: this.readRef(DEFAULT_TRANSLATION_KEY),
      image: this.readRef(DEFAULT_IMAGE_KEY),
      video: this.readRef(DEFAULT_VIDEO_KEY),
      asr: this.readRef(DEFAULT_ASR_KEY),
      tts: this.readRef(DEFAULT_TTS_KEY),
      decision: this.readRef(DEFAULT_DECISION_KEY),
    };
    return this.defaultsCache;
  };

  setDefault = (role: ModelRole, ref: ModelRef | null): ModelDefaults => {
    const key = {
      llm: DEFAULT_LLM_KEY,
      router: DEFAULT_ROUTER_KEY,
      translation: DEFAULT_TRANSLATION_KEY,
      image: DEFAULT_IMAGE_KEY,
      video: DEFAULT_VIDEO_KEY,
      asr: DEFAULT_ASR_KEY,
      tts: DEFAULT_TTS_KEY,
      decision: DEFAULT_DECISION_KEY,
    }[role];
    if (ref) this.repository.setSetting(key, `${ref.providerId}::${ref.modelId}`);
    else this.repository.setSetting(key, '');
    this.defaultsCache = null;
    return this.getDefaults();
  };

  /** Explicit action: imports the provider block of an existing pi config. */
  importFromPi = (): { imported: number; providers: ProviderConfig[] } => {
    const file = path.join(os.homedir(), '.pi', 'agent', 'models.json');
    if (!fs.existsSync(file)) throw new Error('未找到 ~/.pi/agent/models.json');

    const raw = JSON.parse(fs.readFileSync(file, 'utf8')) as {
      providers?: Record<
        string,
        { name?: string; baseUrl?: string; api?: string; apiKey?: string; models?: { id: string; name?: string }[] }
      >;
    };

    let imported = 0;
    for (const [id, provider] of Object.entries(raw.providers ?? {})) {
      const models: ModelOption[] = (provider.models ?? []).map((model) => ({
        id: model.id,
        name: model.name ?? model.id,
        capability: 'chat',
      }));

      const existing = this.repository.getProvider(id);
      this.repository.saveProvider({
        id,
        name: provider.name ?? id,
        baseUrl: provider.baseUrl ?? '',
        api: provider.api ?? 'openai-completions',
        isCustom: true,
      });
      if (models.length > 0) {
        this.repository.saveModels(
          id,
          models.map((model) => {
            const previous = existing?.models.find((entry) => entry.id === model.id);
            return {
              ...model,
              contextWindow: previous?.contextWindow ?? model.contextWindow,
              inputUsdPerM: previous?.inputUsdPerM ?? model.inputUsdPerM,
              outputUsdPerM: previous?.outputUsdPerM ?? model.outputUsdPerM,
            };
          }),
        );
      }
      if (provider.apiKey) {
        this.repository.saveCredential(id, encryptSecret(provider.apiKey));
      }
      if (models[0]) {
        this.repository.setSetting(DEFAULT_LLM_KEY, `${id}::${models[0].id}`);
      }
      imported += 1;
    }

    if (imported > 0) this.invalidateLiveModels();
    return { imported, providers: this.listProviders() };
  };

  /**
   * Loads and caches a live `Models` registry snapshot. Once activated, any
   * model or contextWindow change triggers an async rebuild so open Harnesses
   * pick up updates via `HarnessOptions.models: () => Models` without restart.
   */
  ensureLiveModels = async (): Promise<Models> => {
    this.liveModelsActive = true;
    while (!this.liveModels || this.liveModelsBuiltVersion < this.liveModelsVersion) {
      await (this.liveModelsPromise ?? this.rebuildLiveModels());
    }
    return this.liveModels;
  };

  /** Synchronous accessor for `HarnessOptions.models: () => Models`. */
  getLiveModelsSync = (): Models => {
    if (!this.liveModels) {
      throw new Error('Live models snapshot is not ready; call ensureLiveModels() first');
    }
    return this.liveModels;
  };

  invalidateLiveModels(): void {
    this.providersCache = null;
    this.defaultsCache = null;
    this._configVersion += 1;
    this.liveModelsVersion += 1;
    if (this.liveModelsActive) {
      void this.rebuildLiveModels().catch(() => undefined);
    }
  }

  private rebuildLiveModels(): Promise<Models> {
    const version = this.liveModelsVersion;
    const pending = this.runtime
      .createModels()
      .then((models) => {
        if (version >= this.liveModelsBuiltVersion) {
          this.liveModels = models;
          this.liveModelsBuiltVersion = version;
        }
        return this.liveModels ?? models;
      })
      .finally(() => {
        if (this.liveModelsPromise === pending) {
          this.liveModelsPromise = null;
        }
      });
    this.liveModelsPromise = pending;
    return pending;
  }

  readKey = (providerId: string, scope: ModelKeyScope = 'llm'): string | undefined => {
    const ciphertext = this.repository.readCredential(providerId, scope);
    if (!ciphertext) return undefined;
    try {
      return decryptSecret(ciphertext);
    } catch {
      return undefined;
    }
  };

  private readRef(key: string): ModelRef | null {
    const raw = this.repository.getSetting(key);
    if (!raw) return null;
    const [providerId, modelId] = raw.split('::');
    return providerId && modelId ? { providerId, modelId } : null;
  }
}

/** Clamps without rounding: prices are fractional USD, not token counts. */
function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.min(max, Math.max(min, value));
}

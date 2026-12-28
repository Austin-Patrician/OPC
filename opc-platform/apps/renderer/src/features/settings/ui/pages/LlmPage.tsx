import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Brain, ChevronDown, Eye, KeyRound, Loader2, Pencil, Plus, Search, Trash2, X } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type { CatalogModel, ModelOption, ProviderDraft } from '@opc/shared/domain';
import {
  CHAT_PROTOCOLS,
  PRIMARY_CHAT_PROTOCOLS,
  WORDLESS_PROVIDER_ID,
  inferNativeChatProtocol,
  isChatModelEnabled,
} from '@opc/shared/domain';
import { useModels } from '@/features/models/model/useModels';
import { useCatalog } from '@/features/models/model/useCatalog';
import { useModelToggle } from '@/features/settings/model/useModelToggle';
import {
  PROVIDER_GROUPS,
  THINKING_LEVELS,
  providerMeta,
  type ThinkingLevel,
} from '@/shared/providers/catalog';
import { providerIconUrl } from '@/shared/providers/visuals';
import { ProviderMark } from '@/shared/ui/ProviderMark';
import { ModelPicker, pickerGroups } from '@/shared/ui/ModelPicker';
import { Select } from '@/shared/ui/Select';
import { cn } from '@/shared/lib/cn';
import {
  buttonClass,
  KeyTag,
  PageHeader,
  Section,
  SecretField,
  Segmented,
  SelectField,
  StatusBadge,
  TextField,
  Toggle,
} from '../kit';
import { AddProviderDialog } from './AddProviderDialog';
import { AuthLoginPanel } from './AuthLoginPanel';
import {
  buildLlmProviders,
  formatContextWindowInput,
  OTHER_GROUP,
  parseContextWindowInput,
  type DisplayProvider,
} from './llmProviders';
import { summarizePricingApply } from './pricingNotice';
import { ProviderIconDialog, type ProviderIconChoice } from './ProviderIconDialog';

/** Remembers whether the cache price columns are expanded. */
const COLUMNS_STORAGE_KEY = 'opc.llm.columns.v1';

/** Price columns always shown; the cache pair is behind the column switch. */
const BASE_PRICE_FIELDS = ['input', 'output'] as const;
const ADVANCED_PRICE_FIELDS = ['cacheRead', 'cacheWrite'] as const;
const ALL_PRICE_FIELDS = [...BASE_PRICE_FIELDS, ...ADVANCED_PRICE_FIELDS] as const;
type PriceField = (typeof ALL_PRICE_FIELDS)[number];

/** A blank row at the bottom of the model table; its columns are edited in place. */
const EMPTY_MODEL_DRAFT = {
  id: '',
  name: '',
  api: '',
  contextWindow: '',
  input: '',
  output: '',
  cacheRead: '',
  cacheWrite: '',
};

const CHAT_PROTOCOL_SET: ReadonlySet<string> = new Set(CHAT_PROTOCOLS);

/** Builds ordered chat protocol options for a model row: 4 primary protocols first, plus any specialized protocol in use. */
function protocolOptionsFor(currentApi: string, providerApis: readonly string[]): string[] {
  const options: string[] = [...PRIMARY_CHAT_PROTOCOLS];
  for (const candidate of [...providerApis, currentApi]) {
    if (candidate && CHAT_PROTOCOL_SET.has(candidate) && !options.includes(candidate)) {
      options.push(candidate);
    }
  }
  if (currentApi && !options.includes(currentApi)) {
    options.push(currentApi);
  }
  return options;
}

/**
 * A catalog row in the stored shape. Speech and classifier ids never reach this
 * helper — the LLM page filters them out, because Image/Voice/Decision own those
 * capabilities and upgrade them explicitly.
 */
function toStoredModel(model: CatalogModel): ModelOption {
  return {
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
  };
}

/**
 * LLM settings over pi's **entire** catalog (42 providers, all 14 API kinds),
 * with the model list rendered as a table whose price columns are prefilled from
 * pi and editable per model.
 */
/** Module-level fallback cache when a catalog entry omits `supportsOauth` (e.g. test mocks). */
const oauthSupportCache = new Map<string, boolean>();

/** OAuth only exists for a few providers; the rest log in with an API key. */
function OauthSection({
  providerId,
  knownSupported,
  onAuthChanged,
}: {
  providerId: string;
  knownSupported?: boolean;
  onAuthChanged: () => void | Promise<void>;
}) {
  const { t } = useTranslation();
  const [fetched, setFetched] = useState<{ providerId: string; value: boolean } | null>(null);

  const supported =
    knownSupported !== undefined
      ? knownSupported
      : oauthSupportCache.has(providerId)
        ? oauthSupportCache.get(providerId)!
        : fetched?.providerId === providerId
          ? fetched.value
          : null;

  useEffect(() => {
    if (knownSupported !== undefined || oauthSupportCache.has(providerId)) return;
    let alive = true;
    void window.opc?.models
      .supportsOauth(providerId)
      .then((value) => {
        oauthSupportCache.set(providerId, value);
        if (alive) setFetched({ providerId, value });
      })
      .catch(() => {
        oauthSupportCache.set(providerId, false);
        if (alive) setFetched({ providerId, value: false });
      });
    return () => {
      alive = false;
    };
  }, [providerId, knownSupported]);

  if (supported === null) {
    // Reserve the single-line height while resolving so Base URL and the model table never jump.
    return (
      <p aria-hidden="true" className="invisible min-h-4 text-xs">
        &nbsp;
      </p>
    );
  }
  if (!supported) {
    return (
      <p data-testid="apikey-only" className="min-h-4 text-xs text-ink-quaternary">
        {t('settings.llm.apiKeyOnly')}
      </p>
    );
  }
  return <AuthLoginPanel providerId={providerId} onAuthChanged={onAuthChanged} />;
}

export function LlmPage({ initialProviderId }: { initialProviderId?: string } = {}) {
  const { t } = useTranslation();
  const models = useModels();
  const { catalog, loading } = useCatalog();
  const [query, setQuery] = useState('');
  const [modelQuery, setModelQuery] = useState('');
  const [enabledOnly, setEnabledOnly] = useState(false);
  const [selectedId, setSelectedId] = useState<string>(() => initialProviderId ?? '');
  const [keyDraft, setKeyDraft] = useState('');
  const [savedKey, setSavedKey] = useState('');
  const [baseUrlDraft, setBaseUrlDraft] = useState('');
  const [providerApiDraft, setProviderApiDraft] = useState('');
  const [iconDraft, setIconDraft] = useState('');
  const [iconDialogOpen, setIconDialogOpen] = useState(false);
  const [addOpen, setAddOpen] = useState(false);
  const [priceDraft, setPriceDraft] = useState<Record<string, { input: number; output: number; cacheRead: number; cacheWrite: number }>>({});
  const [apiDraft, setApiDraft] = useState<Record<string, string>>({});
  const [contextDraft, setContextDraft] = useState<Record<string, string>>({});
  const [contextInvalid, setContextInvalid] = useState<Record<string, boolean>>({});
  const [customOpen, setCustomOpen] = useState(false);
  const [customModel, setCustomModel] = useState(EMPTY_MODEL_DRAFT);
  const [customApiTouched, setCustomApiTouched] = useState(false);
  const customRowRef = useRef<HTMLTableRowElement>(null);
  const detailBodyRef = useRef<HTMLDivElement>(null);
  const tableScrollRef = useRef<HTMLDivElement>(null);
  const keyCacheRef = useRef<Map<string, string>>(new Map());
  const prevProviderIdRef = useRef<string | undefined>(undefined);
  const [customError, setCustomError] = useState<string | null>(null);
  const [modelNotice, setModelNotice] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [savedNotice, setSavedNotice] = useState(false);
  const rowToggles = useModelToggle();
  /**
   * Column folding: the table defaults to name / capability / context / input /
   * output / enabled. The cache prices are the advanced pair, remembered across
   * visits because it is a reading preference, not provider state.
   */
  const [showAdvancedColumns, setShowAdvancedColumns] = useState(
    () => localStorage.getItem(COLUMNS_STORAGE_KEY) === 'all',
  );

  const priceFields: readonly PriceField[] = showAdvancedColumns ? ALL_PRICE_FIELDS : BASE_PRICE_FIELDS;

  const toggleAdvancedColumns = () => {
    setShowAdvancedColumns((previous) => {
      const next = !previous;
      localStorage.setItem(COLUMNS_STORAGE_KEY, next ? 'all' : 'base');
      return next;
    });
  };

  const configured = useMemo(
    () => new Map(models.providers.map((provider) => [provider.id, provider])),
    [models.providers],
  );

  const providers: DisplayProvider[] = useMemo(
    () => buildLlmProviders(catalog, models.providers, providerMeta),
    [catalog, models.providers],
  );

  // The icon picker offers every icon the catalogue actually ships, once each
  // (several provider ids share one brand file), labelled with a provider name.
  const iconChoices = useMemo<ProviderIconChoice[]>(() => {
    const seen = new Set<string>();
    const choices: ProviderIconChoice[] = [];
    for (const provider of providers) {
      const url = providerIconUrl(provider.id);
      if (!url || seen.has(url)) continue;
      seen.add(url);
      choices.push({ id: provider.id, name: provider.name });
    }
    return choices;
  }, [providers]);

  const selected = providers.find((provider) => provider.id === selectedId) ?? providers[0];
  const selectedConfig = selected ? configured.get(selected.id) : undefined;
  const chatModels = selected?.models.filter((model) => model.type === 'chat') ?? [];
  const headerApis = useMemo(() => {
    if (!selected) return { visible: [] as string[], hidden: [] as string[] };
    const chatApis = selected.apis.filter((api) => CHAT_PROTOCOL_SET.has(api));
    const list = chatApis.length > 0 ? chatApis : selected.apis;
    return { visible: list.slice(0, 2), hidden: list.slice(2) };
  }, [selected]);
  const statusOf = (providerId: string) => {
    const config = configured.get(providerId);
    if (!config) return { tone: 'gray' as const, label: t('settings.llm.unconfigured') };
    if (!config.hasKey) return { tone: 'amber' as const, label: t('settings.llm.keyMissing') };
    return { tone: 'green' as const, label: t('settings.llm.keyReady') };
  };

  /** Materialises the provider + its models in SQLite before the first edit. */
  const ensureProvider = async (provider: DisplayProvider) => {
    if (configured.has(provider.id)) return;
    await models.saveProvider({
      id: provider.id,
      name: provider.name,
      baseUrl: provider.baseUrl,
      api: provider.apis[0] ?? 'openai-completions',
      isCustom: provider.id !== WORDLESS_PROVIDER_ID && provider.group === OTHER_GROUP.id,
    });
    await models.setModels(
      provider.id,
      provider.models
        // Speech models belong to the Voice page; classifiers belong to the
        // Decision page. Materialising either as chat rows would register an ASR
        // or Jev id as a chat model in the runtime, and it would then show up in
        // the default-model dropdown.
        .filter(
          (model) =>
            model.type !== 'asr' &&
            model.type !== 'tts' &&
            model.type !== 'classifier',
        )
        .map((model) => toStoredModel(model)),
    );
  };

  /**
   * One row's switch. Writes straight away (like the Image/Voice pages): a
   * switch is a decision, not a draft, and the Save button belongs to the
   * key/base-URL/price edits.
   *
   * The current list is read from the bridge rather than from `configured`,
   * which is a render-time snapshot: `ensureProvider` may have just written
   * hundreds of rows, and writing back a stale list would drop them.
   */
  const setModelEnabled = (provider: DisplayProvider, model: CatalogModel, enabled: boolean) => {
    const bridge = window.opc?.models;
    if (!bridge || !selectedConfig?.hasKey) return;
    return rowToggles.runToggle(`${provider.id}:${model.id}`, enabled, async () => {
      setSaveError(null);
      setModelNotice(null);
      try {
        await ensureProvider(provider);
        const stored = (await bridge.list()).find((entry) => entry.id === provider.id)?.models ?? [];
        const next = stored.some((entry) => entry.id === model.id)
          ? stored.map((entry) =>
              entry.id === model.id ? { ...entry, capability: 'chat' as const, chatEnabled: enabled } : entry,
            )
          : [...stored, { ...toStoredModel(model), chatEnabled: enabled }];
        await models.setModels(provider.id, next);

        // A disabled default would make every agent reply fail at resolve time.
        const current = models.defaults.llm;
        if (!enabled && current?.providerId === provider.id && current.modelId === model.id) {
          await models.setDefault('llm', null);
          setModelNotice(t('settings.llm.defaultCleared', { name: model.name }));
        }
        // Router 的那一档引用的是同一个模型行。停用它却把 `default.router` 留着，
        // 下一轮调度就会配置到一个已经不再注册的模型上——静默失败，最难查。
        const router = models.defaults.router;
        if (!enabled && router?.providerId === provider.id && router.modelId === model.id) {
          await models.setDefault('router', null);
        }
        const translation = models.defaults.translation;
        if (!enabled && translation?.providerId === provider.id && translation.modelId === model.id) {
          await models.setDefault('translation', null);
        }
      } catch (error) {
        setSaveError(error instanceof Error ? error.message : String(error));
      }
    });
  };

  const readyCount = providers.filter((provider) => statusOf(provider.id).tone === 'green').length;
  const needle = query.trim().toLowerCase();
  const visible = providers.filter(
    (provider) =>
      !needle ||
      provider.id.includes(needle) ||
      provider.name.toLowerCase().includes(needle) ||
      provider.models.some((model) => model.id.toLowerCase().includes(needle)),
  );

  /**
   * 默认模型的候选：已配密钥、已启用的对话模型。Provider 之下没有可用模型时
   * 整组不出现，这是 `pickerGroups` 的责任，页面不再自己拼 optgroup。
   */
  const llmGroups = useMemo(
    () =>
      pickerGroups(
        models.providers,
        (model) => model.capability === 'chat' && isChatModelEnabled(model),
        catalog,
      ),
    [models.providers, catalog],
  );

  const storedById = selectedConfig
    ? new Map(selectedConfig.models.map((model) => [model.id, model]))
    : new Map<string, ModelOption>();

  // Load the stored key lazily per selection, using a per-provider cache so
  // switching between providers does not trigger stale-frame flashes or extra
  // full-table re-renders for unconfigured providers.
  const activeProviderId = selected?.id;
  const activeHasKey = Boolean(selectedConfig?.hasKey);
  const selectedBaseUrl = selected?.baseUrl;
  const selectedProviderApi = selectedConfig?.api ?? selected?.apis[0] ?? 'openai-completions';
  const selectedIcon = selectedConfig?.icon;

  const selectProvider = (nextId: string) => {
    if (nextId === activeProviderId) return;
    const nextProvider = providers.find((provider) => provider.id === nextId);
    const nextConfig = nextProvider ? configured.get(nextProvider.id) : undefined;
    const cachedKey = nextConfig?.hasKey ? (keyCacheRef.current.get(nextId) ?? '') : '';
    prevProviderIdRef.current = nextId;
    setSelectedId(nextId);
    setKeyDraft(cachedKey);
    setSavedKey(cachedKey);
    setBaseUrlDraft(nextProvider?.baseUrl ?? '');
    setProviderApiDraft(nextConfig?.api ?? nextProvider?.apis[0] ?? 'openai-completions');
    setIconDraft(nextConfig?.icon ?? '');
    setModelQuery('');
    setEnabledOnly(false);
    setCustomOpen(false);
    setCustomModel(EMPTY_MODEL_DRAFT);
    setCustomApiTouched(false);
    setCustomError(null);
    setModelNotice(null);
    setPriceDraft({});
    setApiDraft({});
    setContextDraft({});
    setContextInvalid({});
    setSaveError(null);
    setSavedNotice(false);
    setIconDialogOpen(false);
  };

  useEffect(() => {
    if (activeProviderId === prevProviderIdRef.current) return;
    prevProviderIdRef.current = activeProviderId;
    const cachedKey = activeProviderId && activeHasKey ? (keyCacheRef.current.get(activeProviderId) ?? '') : '';
    setKeyDraft(cachedKey);
    setSavedKey(cachedKey);
    setBaseUrlDraft(selectedBaseUrl ?? '');
    setProviderApiDraft(selectedProviderApi);
    setIconDraft(selectedIcon ?? '');
    setModelQuery('');
    setEnabledOnly(false);
    setCustomOpen(false);
    setCustomModel(EMPTY_MODEL_DRAFT);
    setCustomApiTouched(false);
    setCustomError(null);
    setModelNotice(null);
    setPriceDraft({});
    setApiDraft({});
    setContextDraft({});
    setContextInvalid({});
    setSaveError(null);
    setSavedNotice(false);
    setIconDialogOpen(false);
  }, [activeProviderId, activeHasKey, selectedBaseUrl, selectedProviderApi, selectedIcon]);

  useEffect(() => {
    let alive = true;
    if (!activeProviderId) return () => { alive = false; };
    if (!activeHasKey) {
      keyCacheRef.current.delete(activeProviderId);
      setSavedKey((previous) => (previous === '' ? previous : ''));
      setKeyDraft((previous) => (previous === '' ? previous : ''));
      return () => { alive = false; };
    }
    void window.opc?.models
      .getKey(activeProviderId, 'llm')
      .then((key) => {
        keyCacheRef.current.set(activeProviderId, key);
        if (!alive) return;
        setSavedKey((previous) => (previous === key ? previous : key));
        setKeyDraft((previous) => (previous === key ? previous : key));
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [activeProviderId, activeHasKey]);

  useEffect(() => {
    setBaseUrlDraft((previous) => (previous === (selectedBaseUrl ?? '') ? previous : (selectedBaseUrl ?? '')));
  }, [selectedBaseUrl]);
  useEffect(() => {
    setProviderApiDraft((previous) => (previous === selectedProviderApi ? previous : selectedProviderApi));
  }, [selectedProviderApi]);
  useEffect(() => {
    setIconDraft((previous) => (previous === (selectedIcon ?? '') ? previous : (selectedIcon ?? '')));
  }, [selectedIcon]);

  // Reset detail & table scroll position synchronously before paint so switching
  // away from a scrolled long model list never flashes the previous scroll offset.
  useLayoutEffect(() => {
    if (detailBodyRef.current) detailBodyRef.current.scrollTop = 0;
    if (tableScrollRef.current) {
      tableScrollRef.current.scrollTop = 0;
      tableScrollRef.current.scrollLeft = 0;
    }
  }, [activeProviderId]);

  // The draft row lives at the bottom of a scrollable table: bring it into view,
  // otherwise "+ 自定义模型" looks like it did nothing on long model lists.
  useEffect(() => {
    if (!customOpen) return;
    customRowRef.current?.scrollIntoView({ block: 'nearest' });
  }, [customOpen]);

  const priceOf = (model: CatalogModel) => {
    const local = storedById.get(model.id);
    return (
      priceDraft[model.id] ?? {
        input: local?.inputUsdPerM ?? model.price?.input ?? 0,
        output: local?.outputUsdPerM ?? model.price?.output ?? 0,
        cacheRead: local?.cacheReadUsdPerM ?? model.price?.cacheRead ?? 0,
        cacheWrite: local?.cacheWriteUsdPerM ?? model.price?.cacheWrite ?? 0,
      }
    );
  };

  const apiOf = (model: CatalogModel) =>
    apiDraft[model.id] ?? storedById.get(model.id)?.api ?? model.api ?? selectedProviderApi;

  const savedContextOf = (model: CatalogModel): number | undefined => {
    const stored = storedById.get(model.id)?.contextWindow;
    if (typeof stored === 'number' && stored > 0) return stored;
    return typeof model.contextWindow === 'number' && model.contextWindow > 0
      ? model.contextWindow
      : undefined;
  };

  const contextValueOf = (model: CatalogModel): string =>
    contextDraft[model.id] ?? formatContextWindowInput(savedContextOf(model));

  const modelNeedle = modelQuery.trim().toLowerCase();
  const isFilteringModels = Boolean(modelNeedle) || enabledOnly;
  const filteredChatModels = chatModels.filter((model) => {
    if (enabledOnly) {
      const enabled = rowToggles.checkedOf(
        `${selected?.id ?? ''}:${model.id}`,
        isChatModelEnabled(storedById.get(model.id) ?? {}),
      );
      if (!enabled) return false;
    }
    if (!modelNeedle) return true;
    return (
      model.name.toLowerCase().includes(modelNeedle) ||
      model.id.toLowerCase().includes(modelNeedle) ||
      apiOf(model).toLowerCase().includes(modelNeedle)
    );
  });

  // Everything in the detail panel is a draft until the single Save button runs:
  // key, base URL, provider/model protocols, price cells and the pending custom-model row.
  const customRowFilled = [
    customModel.id,
    customModel.name,
    customModel.contextWindow,
    customModel.input,
    customModel.output,
    customModel.cacheRead,
    customModel.cacheWrite,
  ].some((value) => value.trim() !== '');
  const keyDirty = Boolean(selected) && keyDraft !== savedKey;
  const baseUrlDirty =
    Boolean(selectedConfig?.isCustom) && baseUrlDraft.trim() !== (selectedBaseUrl ?? '').trim();
  const providerApiDirty =
    Boolean(selectedConfig?.isCustom) &&
    providerApiDraft.trim() !== '' &&
    providerApiDraft !== (selectedConfig?.api ?? selectedProviderApi);
  const iconDirty =
    Boolean(selectedConfig?.isCustom) && iconDraft !== (selectedConfig?.icon ?? '');
  const pricesDirty = Object.keys(priceDraft).length > 0;
  const apisDirty = Object.keys(apiDraft).length > 0;
  const contextsDirty = Object.keys(contextDraft).length > 0;
  const dirty =
    keyDirty ||
    baseUrlDirty ||
    providerApiDirty ||
    iconDirty ||
    pricesDirty ||
    apisDirty ||
    contextsDirty ||
    (customOpen && customRowFilled);

  const cancelCustomModel = () => {
    setCustomOpen(false);
    setCustomModel(EMPTY_MODEL_DRAFT);
    setCustomApiTouched(false);
    setCustomError(null);
  };

  const discardChanges = () => {
    setKeyDraft(savedKey);
    setBaseUrlDraft(selectedBaseUrl ?? '');
    setProviderApiDraft(selectedProviderApi);
    setIconDraft(selectedConfig?.icon ?? '');
    setIconDialogOpen(false);
    setPriceDraft({});
    setApiDraft({});
    setContextDraft({});
    setContextInvalid({});
    setCustomOpen(false);
    setCustomModel(EMPTY_MODEL_DRAFT);
    setCustomApiTouched(false);
    setCustomError(null);
    setSaveError(null);
    setSavedNotice(false);
  };

  const saveAll = async () => {
    const bridge = window.opc?.models;
    if (!selected || !bridge) return;
    if (customOpen && customRowFilled && !customModel.id.trim()) {
      setCustomError(t('settings.llm.modelIdRequired'));
      return;
    }
    const parsedContexts = new Map<string, number>();
    const invalidContextIds: Record<string, boolean> = {};
    let firstInvalidContextId: string | null = null;
    for (const [modelId, rawContext] of Object.entries(contextDraft)) {
      const parsed = parseContextWindowInput(rawContext);
      if (parsed === null) {
        invalidContextIds[modelId] = true;
        firstInvalidContextId ??= modelId;
      } else {
        parsedContexts.set(modelId, parsed);
      }
    }
    if (firstInvalidContextId) {
      setContextInvalid(invalidContextIds);
      setSaveError(t('settings.llm.contextInvalid', { id: firstInvalidContextId }));
      const inputs = tableScrollRef.current?.querySelectorAll<HTMLInputElement>(
        'input[data-testid="llm-model-context"]',
      );
      if (inputs) {
        for (const input of inputs) {
          if (input.dataset.modelId === firstInvalidContextId) {
            input.focus();
            break;
          }
        }
      }
      return;
    }
    let parsedCustomContext: number | undefined;
    if (customOpen && customModel.id.trim() && customModel.contextWindow.trim()) {
      const parsed = parseContextWindowInput(customModel.contextWindow);
      if (parsed === null) {
        setCustomError(t('settings.llm.contextInvalid', { id: customModel.id.trim() }));
        return;
      }
      parsedCustomContext = parsed;
    }
    setSaveError(null);
    setCustomError(null);
    setSaving(true);
    try {
      await ensureProvider(selected);
      if (keyDirty) {
        await bridge.setKey(selected.id, keyDraft, 'llm');
        if (keyDraft) keyCacheRef.current.set(selected.id, keyDraft);
        else keyCacheRef.current.delete(selected.id);
        setSavedKey(keyDraft);
      }
      if (baseUrlDirty || providerApiDirty || iconDirty) {
        await bridge.saveProvider({
          id: selected.id,
          name: selected.name,
          baseUrl: baseUrlDraft.trim(),
          api: providerApiDraft.trim() || selectedConfig?.api || selected.apis[0] || 'openai-completions',
          isCustom: true,
          icon: iconDraft,
        });
      }
      const touchedIds = new Set([...Object.keys(apiDraft), ...parsedContexts.keys()]);
      const missingIds = [...touchedIds].filter((modelId) => !storedById.has(modelId));
      if (missingIds.length > 0) {
        const stored = (await bridge.list()).find((entry) => entry.id === selected.id)?.models ?? [];
        const storedIds = new Set(stored.map((entry) => entry.id));
        const toAppend: ModelOption[] = [];
        for (const modelId of missingIds) {
          if (storedIds.has(modelId)) continue;
          const catalogModel = chatModels.find((entry) => entry.id === modelId);
          if (catalogModel) {
            toAppend.push({
              ...toStoredModel(catalogModel),
              ...(apiDraft[modelId] ? { api: apiDraft[modelId] } : {}),
              ...(parsedContexts.has(modelId) ? { contextWindow: parsedContexts.get(modelId) } : {}),
            });
          }
        }
        if (toAppend.length > 0) {
          await bridge.setModels(selected.id, [...stored, ...toAppend]);
        }
      }
      for (const [modelId, api] of Object.entries(apiDraft)) {
        await bridge.setModelApi(selected.id, modelId, api);
      }
      setApiDraft({});
      for (const [modelId, contextWindow] of parsedContexts.entries()) {
        await bridge.setModelContext(selected.id, modelId, contextWindow);
      }
      setContextDraft({});
      setContextInvalid({});
      for (const [modelId, price] of Object.entries(priceDraft)) {
        await bridge.setModelPricing(selected.id, modelId, price);
      }
      setPriceDraft({});
      if (customOpen && customModel.id.trim()) {
        const resolvedApi =
          customModel.api.trim() ||
          providerApiDraft.trim() ||
          selectedConfig?.api ||
          selected.apis[0] ||
          'openai-completions';
        await bridge.addModel(selected.id, {
          id: customModel.id.trim(),
          name: customModel.name.trim() || undefined,
          api: resolvedApi,
          contextWindow: parsedCustomContext,
          inputUsdPerM: Math.max(0, Number(customModel.input) || 0),
          outputUsdPerM: Math.max(0, Number(customModel.output) || 0),
          cacheReadUsdPerM: Math.max(0, Number(customModel.cacheRead) || 0),
          cacheWriteUsdPerM: Math.max(0, Number(customModel.cacheWrite) || 0),
        });
        setCustomModel(EMPTY_MODEL_DRAFT);
        setCustomApiTouched(false);
        setCustomOpen(false);
      }
      await models.reload();
      setSavedNotice(true);
    } catch (error) {
      setSaveError(error instanceof Error ? error.message : String(error));
    } finally {
      setSaving(false);
    }
  };

  return (
    <>
      <PageHeader
        crumbs={[t('settings.group.models'), 'LLM']}
        title={t('settings.llm.title')}
        description={t('settings.llm.descAll', { providers: providers.length, models: providers.reduce((sum, provider) => sum + provider.models.length, 0) })}
        actions={
          <StatusBadge
            tone={readyCount > 0 ? 'blue' : 'amber'}
            label={t('settings.llm.readyCount', { count: readyCount })}
          />
        }
      />

      <div className="space-y-4">
        <Section title={t('settings.llm.defaultTitle')} description={t('settings.llm.defaultDesc')}>
          <div className="flex items-center gap-6 border-t border-line px-4 py-3 first:border-t-0">
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2 text-base text-ink">
                {t('settings.llm.default')}
              </div>
              <div className="mt-0.5 text-xs-plus text-ink-tertiary">
                {models.defaults.llm ? (
                  <span className="font-mono select-text">
                    {models.defaults.llm.providerId}/{models.defaults.llm.modelId}
                  </span>
                ) : (
                  t('settings.llm.defaultAuto')
                )}
              </div>
            </div>
            <div className="w-[17.5rem] shrink-0">
              <ModelPicker
                ariaLabel={t('settings.llm.default')}
                title={t('settings.llm.default')}
                groups={llmGroups}
                value={models.defaults.llm}
                thinking={models.thinking}
                emptyLabel={t('settings.llm.defaultAuto')}
                clearLabel={t('settings.llm.defaultAuto')}
                onClear={() => void models.setDefault('llm', null)}
                onSelect={(selection) => {
                  // 选档位就等于同时改"默认模型"和全局思考等级；只点模型名
                  // 不动思考等级——换模型不该顺手改掉一个人的推理偏好。
                  void models.setDefault('llm', {
                    providerId: selection.providerId,
                    modelId: selection.modelId,
                  });
                  if (selection.thinking !== undefined) {
                    void models.setThinking(selection.thinking);
                  }
                }}
              />
            </div>
          </div>
          <div className="border-t border-line px-4 py-3">
            <div className="flex items-center gap-6">
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2 text-base text-ink">
                  {t('settings.llm.thinking')}
                </div>
                <div className="mt-0.5 text-xs-plus text-ink-tertiary">{t('settings.llm.thinkingHint')}</div>
              </div>
              <Segmented<ThinkingLevel>
                label={t('settings.llm.thinking')}
                value={models.thinking as ThinkingLevel}
                onChange={(next) => void models.setThinking(next)}
                options={THINKING_LEVELS.map((level) => ({ value: level.value, label: level.label }))}
              />
            </div>
          </div>
          <div className="flex items-center gap-6 border-t border-line px-4 py-3">
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2 text-base text-ink">
                {t('settings.llm.translationModel')}
              </div>
              <div className="mt-0.5 text-xs-plus text-ink-tertiary">
                {models.defaults.translation ? (
                  <span className="font-mono select-text">
                    {models.defaults.translation.providerId}/{models.defaults.translation.modelId}
                  </span>
                ) : (
                  t('settings.llm.translationAutoHint', {
                    model: (models.defaults.router ?? models.defaults.llm)
                      ? `${(models.defaults.router ?? models.defaults.llm)!.providerId}/${(models.defaults.router ?? models.defaults.llm)!.modelId}`
                      : t('settings.llm.defaultAuto'),
                  })
                )}
              </div>
            </div>
            <div className="w-[17.5rem] shrink-0">
              <ModelPicker
                ariaLabel={t('settings.llm.translationModel')}
                title={t('settings.llm.translationModel')}
                testId="llm-translation-model"
                groups={llmGroups}
                value={models.defaults.translation}
                allowThinking={false}
                emptyLabel={t('settings.llm.translationAuto')}
                clearLabel={t('settings.llm.translationAuto')}
                onClear={() => void models.setDefault('translation', null)}
                onSelect={(selection) => {
                  void models.setDefault('translation', {
                    providerId: selection.providerId,
                    modelId: selection.modelId,
                  });
                }}
              />
            </div>
          </div>
        </Section>

        <Section
          title={t('settings.llm.providersTitle')}
          description={t('settings.llm.providersDescAll', { count: providers.length })}
          action={
            <button type="button" data-testid="add-provider" onClick={() => setAddOpen(true)} className={buttonClass.secondary}>
              <Plus className="size-3.5" />
              {t('settings.llm.addProvider')}
            </button>
          }
        >
          <div className="flex h-[clamp(38rem,calc(100dvh-9rem),48rem)]">
            <div className="flex w-[14.75rem] shrink-0 flex-col border-r border-line bg-sidebar [contain:layout_style_paint]">
              <div className="shrink-0 p-2.5">
                <div className="relative">
                  <Search className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-ink-quaternary" />
                  <TextField
                    ariaLabel={t('settings.llm.search')}
                    value={query}
                    onChange={setQuery}
                    placeholder={t('settings.llm.search')}
                    className="pl-8"
                  />
                </div>
              </div>
              <nav className="min-h-0 flex-1 overflow-y-auto overscroll-contain [scrollbar-gutter:stable] px-2 pb-3">
                {[...PROVIDER_GROUPS, { id: OTHER_GROUP.id, label: OTHER_GROUP.label }].map((group) => {
                  const items = visible.filter((provider) => provider.group === group.id);
                  if (items.length === 0) return null;
                  return (
                    <div key={group.id} className="mb-2">
                      <div className="px-2 pt-1.5 pb-1 text-xs font-medium text-ink-tertiary">{group.label}</div>
                      {items.map((provider) => {
                        const status = statusOf(provider.id);
                        const active = provider.id === selected?.id;
                        return (
                          <button
                            key={provider.id}
                            type="button"
                            data-testid="provider-row"
                            onClick={() => selectProvider(provider.id)}
                            aria-current={active ? 'true' : undefined}
                            className={cn(
                              'flex h-11 w-full items-center gap-2.5 rounded-lg px-2 text-left transition-colors',
                              active ? 'bg-surface-active' : 'hover:bg-ink/5',
                            )}
                          >
                            <ProviderMark
                              providerId={provider.id}
                              icon={provider.icon}
                              label={provider.name}
                              size="sm"
                            />
                            <span className="min-w-0 flex-1">
                              <span className="block truncate text-sm-plus font-medium text-ink">
                                {provider.name}
                              </span>
                              <span className="block truncate font-mono text-2xs text-ink-tertiary">
                                {provider.counts.chat} chat
                              </span>
                            </span>
                            <span
                              className="size-2 shrink-0 rounded-full"
                              title={status.label}
                              style={{
                                background:
                                  status.tone === 'green'
                                    ? 'var(--success)'
                                    : status.tone === 'amber'
                                      ? 'var(--warning)'
                                      : 'var(--text-quaternary)',
                              }}
                            />
                          </button>
                        );
                      })}
                    </div>
                  );
                })}
                {loading ? <p className="px-3 py-4 text-sm text-ink-tertiary">…</p> : null}
              </nav>
            </div>

            <div className="flex min-h-0 min-w-0 flex-1 flex-col [contain:layout_style_paint]">
              {!selected ? null : (
                <>
                  <div className="shrink-0 border-b border-line px-5 py-4">
                    <div className="flex items-start gap-3">
                      {selectedConfig?.isCustom ? (
                        <button
                          type="button"
                          data-testid="provider-icon-picker"
                          onClick={() => setIconDialogOpen(true)}
                          aria-label={t('settings.llm.iconChoose')}
                          title={t('settings.llm.iconChoose')}
                          className="group relative shrink-0 self-start rounded-xl outline-none focus-visible:ring-2 focus-visible:ring-accent"
                        >
                          <ProviderMark
                            key={selected.id}
                            providerId={selected.id}
                            icon={iconDraft || selected.icon}
                            label={selected.name}
                            size="lg"
                          />
                          <span className="pointer-events-none absolute inset-0 flex items-center justify-center rounded-xl bg-black/45 text-white opacity-0 transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100">
                            <Pencil className="size-4" />
                          </span>
                        </button>
                      ) : (
                        <ProviderMark key={selected.id} providerId={selected.id} size="lg" />
                      )}
                      <div className="min-w-0 flex-1">
                        <div className="flex items-start justify-between gap-3">
                          <div className="flex min-w-0 items-center gap-2 pt-0.5">
                            <h4 title={selected.name} className="truncate text-lg font-bold text-ink">
                              {selected.name}
                            </h4>
                            <StatusBadge {...statusOf(selected.id)} />
                          </div>
                          <div className="flex shrink-0 flex-col items-end gap-1">
                            <div className="flex items-center justify-end gap-2">
                              {/* Fixed slot: mounting/unmounting or swapping this text must not
                                  resize the header, which re-wraps the title beside it. */}
                              <span
                                aria-live="polite"
                                className={cn(
                                  'w-12 shrink-0 text-right text-2xs',
                                  dirty ? 'text-ink-tertiary' : 'text-success',
                                )}
                              >
                                {dirty ? t('settings.llm.unsaved') : savedNotice ? t('settings.llm.saved') : null}
                              </span>
                              {selectedConfig?.isCustom && selected.id !== WORDLESS_PROVIDER_ID ? (
                                <button
                                  type="button"
                                  data-testid="remove-provider"
                                  disabled={saving}
                                  onClick={async () => {
                                    if (!window.confirm(t('settings.llm.removeConfirm', { name: selected.name }))) return;
                                    keyCacheRef.current.delete(selected.id);
                                    await models.removeProvider(selected.id);
                                    setSelectedId('');
                                  }}
                                  aria-label={t('settings.llm.removeProvider')}
                                  title={t('settings.llm.removeProvider')}
                                  className="flex size-7 items-center justify-center rounded-md text-danger transition-colors hover:bg-danger/10 disabled:opacity-50"
                                >
                                  <Trash2 className="size-3.5" />
                                </button>
                              ) : null}
                              <button
                                type="button"
                                disabled={!dirty || saving}
                                onClick={discardChanges}
                                className={buttonClass.secondary}
                              >
                                {t('settings.llm.discard')}
                              </button>
                              <button
                                type="button"
                                data-testid="save-provider"
                                disabled={!dirty || saving}
                                aria-busy={saving}
                                onClick={() => void saveAll()}
                                className={cn(buttonClass.primary, 'relative')}
                              >
                                {/* Keep the label centered when idle and preserve button width while spinning. */}
                                <span className={cn(saving && 'invisible')}>{t('common.save')}</span>
                                {saving ? (
                                  <Loader2
                                    className="pointer-events-none absolute inset-0 m-auto size-3.5 animate-spin motion-reduce:animate-[spin_6s_linear_infinite]"
                                    aria-hidden="true"
                                  />
                                ) : null}
                              </button>
                            </div>
                            {saveError ? <p role="alert" className="max-w-[16rem] text-right text-2xs text-danger">{saveError}</p> : null}
                          </div>
                        </div>
                        <p
                          title={selected.description ?? selected.apis.join(' · ')}
                          className="mt-1 line-clamp-2 [line-clamp:2] min-h-[2.5rem] text-sm leading-5 text-ink-tertiary"
                        >
                          {selected.description ?? `${selected.apis.join(' · ')}`}
                        </p>
                        <div className="mt-2 flex min-h-5 flex-wrap items-center gap-1.5">
                          {headerApis.visible.map((api) => (
                            <KeyTag key={api}>{api}</KeyTag>
                          ))}
                          {headerApis.hidden.length > 0 ? (
                            <KeyTag title={headerApis.hidden.join(', ')}>+{headerApis.hidden.length}</KeyTag>
                          ) : null}
                          <span className="ml-0.5 text-xs text-ink-tertiary">
                            {t('settings.llm.counts', {
                              chat: selected.counts.chat,
                              image: selected.counts.image,
                              classifier: selected.counts.classifier,
                            })}
                          </span>
                          {chatModels.length > 0 ? (
                            <span className="text-xs text-ink-tertiary">
                              ·{' '}
                              {t('settings.llm.enabledCount', {
                                enabled: chatModels.filter((model) =>
                                  isChatModelEnabled(storedById.get(model.id) ?? {}),
                                ).length,
                                total: chatModels.length,
                              })}
                            </span>
                          ) : null}
                        </div>
                      </div>
                    </div>
                  </div>

                  <div
                    ref={detailBodyRef}
                    className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto overscroll-contain [scrollbar-gutter:stable] px-5 py-4"
                  >
                    <div className="shrink-0">
                      <div className="mb-1.5 flex min-h-5 items-center justify-between">
                        <span className="flex items-center gap-1.5 text-sm font-medium text-ink-secondary">
                          <KeyRound className="size-3.5 text-ink-tertiary" />
                          {t('models.field.key')}
                        </span>
                        {selectedConfig?.hasKey ? <KeyTag>{t('settings.llm.keyReady')}</KeyTag> : null}
                      </div>
                      <SecretField
                        ariaLabel={t('models.field.key')}
                        value={keyDraft}
                        onChange={(next) => {
                          setKeyDraft(next);
                          setSavedNotice(false);
                        }}
                        placeholder={t('settings.llm.keyPlaceholder', { name: selected.name })}
                      />
                    </div>

                    <div className="shrink-0">
                      <OauthSection
                        providerId={selected.id}
                        knownSupported={selected.supportsOauth}
                        onAuthChanged={() => models.reload()}
                      />
                    </div>

                    <div className="shrink-0">
                      <div className="mb-1.5 flex min-h-5 items-center justify-between gap-3">
                        <span className="shrink-0 text-sm font-medium text-ink-secondary">Base URL</span>
                        {!selectedConfig?.isCustom ? (
                          <KeyTag
                            className="max-w-[24rem] truncate"
                            title={selected.baseUrl || undefined}
                          >
                            {selected.baseUrl || '—'}
                          </KeyTag>
                        ) : null}
                      </div>
                      {selectedConfig?.isCustom ? (
                        <input
                          data-testid="provider-base-url"
                          value={baseUrlDraft}
                          onChange={(event) => {
                            setBaseUrlDraft(event.target.value);
                            setSavedNotice(false);
                          }}
                          placeholder="https://api.example.com/v1"
                          autoCorrect="off"
                          autoCapitalize="none"
                          spellCheck={false}
                          className="h-[30px] w-full rounded-md border border-line bg-surface px-2.5 font-mono text-sm text-ink focus-visible:border-accent focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-accent/30"
                        />
                      ) : null}
                    </div>

                    {selectedConfig?.isCustom ? (
                      <div className="shrink-0">
                        <span className="mb-1.5 block text-sm font-medium text-ink-secondary">
                          {t('settings.llm.defaultProtocolLabel')}
                        </span>
                        <SelectField
                          ariaLabel={t('settings.llm.defaultProtocolLabel')}
                          value={providerApiDraft || selectedProviderApi}
                          onChange={(next) => {
                            setProviderApiDraft(next);
                            setSavedNotice(false);
                          }}
                        >
                          {protocolOptionsFor(providerApiDraft || selectedProviderApi, CHAT_PROTOCOLS).map(
                            (kind) => (
                              <option key={kind} value={kind}>
                                {kind}
                              </option>
                            ),
                          )}
                        </SelectField>
                        <p className="mt-1 text-2xs text-ink-quaternary">
                          {t('settings.llm.defaultProtocolHint')}
                        </p>
                      </div>
                    ) : null}

                    <div className="flex min-h-[15rem] flex-1 flex-col">
                      <div className="mb-1.5 flex shrink-0 items-center justify-between gap-2">
                        <span id="llm-models-table-title" className="text-sm font-medium text-ink-secondary">
                          {t('settings.llm.tableTitle')}
                        </span>
                        <div className="flex items-center gap-3">
                          <button
                            type="button"
                            data-testid="toggle-columns"
                            aria-pressed={showAdvancedColumns}
                            title={
                              showAdvancedColumns
                                ? t('settings.llm.columnsHide')
                                : t('settings.llm.columnsShow')
                            }
                            onClick={toggleAdvancedColumns}
                            className="flex items-center gap-0.5 text-xs text-accent-ink hover:text-accent"
                          >
                            {showAdvancedColumns
                              ? t('settings.llm.columnsHide')
                              : t('settings.llm.columnsShow')}
                            <ChevronDown
                              className={cn(
                                'size-3 transition-transform',
                                showAdvancedColumns && 'rotate-180',
                              )}
                            />
                          </button>
                          <button
                            type="button"
                            data-testid="refresh-models"
                            onClick={async () => {
                              await ensureProvider(selected);
                              const result = await models.refreshModels(selected.id);
                              setModelNotice(
                                !result
                                  ? null
                                  : result.ok
                                    ? `${result.message}${
                                        result.added.length > 0
                                          ? t('settings.llm.fetchAdded', {
                                              ids: result.added.slice(0, 5).join('、'),
                                              more:
                                                result.added.length > 5
                                                  ? `${t('settings.llm.more')} ${result.added.length - 5}`
                                                  : '',
                                            })
                                          : t('settings.llm.fetchNothingNew')
                                      }`
                                    : `${result.message}`,
                              );
                            }}
                            className="text-xs text-accent-ink hover:text-accent"
                          >
                            {t('settings.llm.fetchModels')}
                          </button>
                          <button
                            type="button"
                            data-testid="add-custom-model"
                            onClick={() => {
                              setCustomError(null);
                              setCustomApiTouched(false);
                              setCustomModel((current) => ({
                                ...current,
                                api: current.api || selectedProviderApi,
                              }));
                              setCustomOpen(true);
                            }}
                            className="text-xs text-accent-ink hover:text-accent"
                          >
                            {t('settings.llm.addModel')}
                          </button>
                          <button
                            type="button"
                            data-testid="apply-builtin-pricing"
                            disabled={saving}
                            onClick={async () => {
                              setSaveError(null);
                              setModelNotice(null);
                              setSaving(true);
                              try {
                                await ensureProvider(selected);
                                const result = await models.applyBuiltinPricing(selected.id);
                                // Official prices replace whatever was staged for this provider.
                                setPriceDraft({});
                                const feedback = summarizePricingApply(t, result, selected.id, 'chat');
                                if (feedback) {
                                  setModelNotice(feedback.message);
                                  if (feedback.applied > 0) setSavedNotice(true);
                                }
                              } catch (error) {
                                setSaveError(error instanceof Error ? error.message : String(error));
                              } finally {
                                setSaving(false);
                              }
                            }}
                            className="text-xs text-accent-ink hover:text-accent disabled:opacity-40"
                          >
                            {t('settings.pricing.useOfficial')}
                          </button>
                        </div>
                      </div>

                      {customError ? <p role="alert" className="mb-2 shrink-0 text-xs text-danger">{customError}</p> : null}
                      {modelNotice ? <p className="mb-2 shrink-0 text-2xs text-ink-tertiary">{modelNotice}</p> : null}

                      <search className="mb-2 flex shrink-0 items-center gap-2">
                        <div className="flex h-7 min-w-0 flex-1 items-center rounded-md border border-line bg-surface px-2 transition-colors focus-within:border-accent focus-within:ring-1 focus-within:ring-accent/20">
                          <Search
                            className="size-3.5 shrink-0 text-ink-quaternary"
                            aria-hidden="true"
                          />
                          <input
                            type="search"
                            data-testid="llm-model-filter"
                            aria-label={t('settings.llm.filterModels')}
                            value={modelQuery}
                            onChange={(event) => setModelQuery(event.target.value)}
                            placeholder={t('settings.llm.filterModelsPlaceholder')}
                            autoCorrect="off"
                            autoCapitalize="none"
                            spellCheck={false}
                            className="h-full min-w-0 flex-1 bg-transparent px-1.5 text-xs text-ink outline-none placeholder:text-ink-quaternary [&::-webkit-search-cancel-button]:hidden"
                          />
                          {modelQuery ? (
                            <button
                              type="button"
                              aria-label={t('settings.llm.filterClear')}
                              title={t('settings.llm.filterClear')}
                              onClick={() => setModelQuery('')}
                              className="mr-1 flex size-4 shrink-0 items-center justify-center rounded text-ink-quaternary transition-colors hover:bg-ink/5 hover:text-ink"
                            >
                              <X className="size-3" aria-hidden="true" />
                            </button>
                          ) : null}
                          <span className="mx-1 h-3.5 w-px shrink-0 bg-line" aria-hidden="true" />
                          <button
                            type="button"
                            data-testid="llm-filter-enabled-only"
                            aria-pressed={enabledOnly}
                            onClick={() => setEnabledOnly((previous) => !previous)}
                            className={cn(
                              'shrink-0 rounded px-1.5 py-0.5 text-2xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-accent',
                              enabledOnly
                                ? 'bg-accent/12 text-accent-ink'
                                : 'text-ink-tertiary hover:bg-ink/5 hover:text-ink-secondary',
                            )}
                          >
                            {t('settings.llm.filterEnabledOnly')}
                          </button>
                        </div>
                        {isFilteringModels ? (
                          <span
                            data-testid="llm-model-filter-count"
                            className="shrink-0 font-mono text-2xs tabular-nums text-ink-tertiary"
                          >
                            {filteredChatModels.length}/{chatModels.length}
                          </span>
                        ) : null}
                      </search>

                      <div className="min-h-0 flex-1 overflow-hidden rounded-lg border border-line">
                        {/* One table in one scroller: horizontal scrolling keeps the
                            header aligned with the body, and a sticky header survives
                            the vertical scroll. The cache columns are folded away by
                            default so the name column keeps its room. */}
                        <div
                          ref={tableScrollRef}
                          data-testid="llm-model-table"
                          tabIndex={0}
                          role="region"
                          aria-labelledby="llm-models-table-title"
                          className="h-full overflow-auto overscroll-contain [scrollbar-gutter:stable] focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-accent/40"
                        >
                          <table
                            className="w-full table-fixed border-collapse text-sm"
                            style={{ minWidth: showAdvancedColumns ? '57rem' : '47.5rem' }}
                          >
                            <colgroup>
                              <col />
                              <col style={{ width: '9.5rem' }} />
                              <col style={{ width: '4.5rem' }} />
                              <col style={{ width: '5.25rem' }} />
                              <col style={{ width: '4.75rem' }} />
                              <col style={{ width: '4.75rem' }} />
                              {showAdvancedColumns ? (
                                <>
                                  <col style={{ width: '4.75rem' }} />
                                  <col style={{ width: '4.75rem' }} />
                                </>
                              ) : null}
                              <col style={{ width: '3.25rem' }} />
                            </colgroup>
                            <thead>
                              <tr className="text-2xs text-ink-tertiary">
                                <th
                                  scope="col"
                                  className="sticky top-0 z-10 border-b border-line bg-surface-muted px-3 py-1.5 text-left font-medium"
                                >
                                  {t('settings.llm.col.name')}
                                </th>
                                <th
                                  scope="col"
                                  className="sticky top-0 z-10 border-b border-line bg-surface-muted px-1.5 py-1.5 text-left font-medium"
                                >
                                  {t('settings.llm.col.protocol')}
                                </th>
                                <th
                                  scope="col"
                                  className="sticky top-0 z-10 border-b border-line bg-surface-muted px-1 py-1.5 text-center font-medium"
                                >
                                  {t('settings.llm.col.capability')}
                                </th>
                                <th
                                  scope="col"
                                  className="sticky top-0 z-10 border-b border-line bg-surface-muted px-1 py-1.5 text-right font-medium"
                                >
                                  {t('settings.llm.col.context')}
                                </th>
                                <th
                                  scope="col"
                                  className="sticky top-0 z-10 border-b border-line bg-surface-muted px-1 py-1.5 text-right font-medium"
                                >
                                  {t('settings.pricing.input')}
                                </th>
                                <th
                                  scope="col"
                                  className="sticky top-0 z-10 border-b border-line bg-surface-muted px-1 py-1.5 text-right font-medium"
                                >
                                  {t('settings.pricing.output')}
                                </th>
                                {showAdvancedColumns ? (
                                  <>
                                    <th
                                      scope="col"
                                      className="sticky top-0 z-10 border-b border-line bg-surface-muted px-1 py-1.5 text-right font-medium"
                                    >
                                      {t('settings.pricing.cacheRead')}
                                    </th>
                                    <th
                                      scope="col"
                                      className="sticky top-0 z-10 border-b border-line bg-surface-muted px-1 py-1.5 text-right font-medium"
                                    >
                                      {t('settings.pricing.cacheWrite')}
                                    </th>
                                  </>
                                ) : null}
                                <th
                                  scope="col"
                                  className="sticky top-0 z-10 border-b border-line bg-surface-muted px-1 py-1.5 text-center font-medium"
                                >
                                  <span className="sr-only">{t('settings.llm.col.enabled')}</span>
                                </th>
                              </tr>
                            </thead>
                            <tbody className="[&>tr:first-child]:border-t-0">
                              {filteredChatModels.map((model) => {
                                const price = priceOf(model);
                                const priceDirty = Boolean(priceDraft[model.id]);
                                const currentApi = apiOf(model);
                                const savedApi = storedById.get(model.id)?.api ?? model.api ?? selectedProviderApi;
                                const apiDirty = Boolean(apiDraft[model.id]);
                                const isProtocolOverride = currentApi !== selectedProviderApi;
                                const rowProtocolOptions = protocolOptionsFor(currentApi, selected.apis);
                                const enabled = rowToggles.checkedOf(
                                  `${selected.id}:${model.id}`,
                                  isChatModelEnabled(storedById.get(model.id) ?? {}),
                                );
                                return (
                                  <tr
                                    key={model.id}
                                    data-testid="llm-model-row"
                                    className="border-t border-line align-middle"
                                  >
                                    <td className="px-3 py-1.5">
                                      <div
                                        className="truncate text-sm-plus font-medium text-ink"
                                        title={model.name}
                                      >
                                        {model.name}
                                      </div>
                                      <div
                                        className="truncate font-mono text-2xs text-ink-tertiary"
                                        title={model.id}
                                      >
                                        {model.id}
                                      </div>
                                    </td>
                                    <td className="px-1.5 py-1.5">
                                      <Select
                                        testId="llm-model-protocol"
                                        size="compact"
                                        searchable={false}
                                        menuMinWidth={196}
                                        ariaLabel={`${model.id} ${t('settings.llm.col.protocol')}`}
                                        disabled={!enabled}
                                        value={currentApi}
                                        title={
                                          isProtocolOverride
                                            ? t('settings.llm.protocolOverrideHint', {
                                                defaultApi: selectedProviderApi,
                                              })
                                            : currentApi
                                        }
                                        onValueChange={(nextApi) => {
                                          setSavedNotice(false);
                                          setApiDraft((previous) => {
                                            if (nextApi === savedApi) {
                                              const next = { ...previous };
                                              delete next[model.id];
                                              return next;
                                            }
                                            return { ...previous, [model.id]: nextApi };
                                          });
                                        }}
                                        options={rowProtocolOptions.map((protocol) => ({
                                          value: protocol,
                                          label: protocol,
                                        }))}
                                        className={cn(
                                          'font-mono text-2xs',
                                          apiDirty
                                            ? 'border-accent bg-accent/5 text-ink'
                                            : isProtocolOverride
                                              ? 'border-transparent text-accent-ink hover:border-line'
                                              : 'border-transparent text-ink-secondary hover:border-line',
                                        )}
                                      />
                                    </td>
                                    <td className="px-1 py-1.5">
                                      {model.reasoning || model.vision ? (
                                        <div className="flex items-center justify-center gap-1.5">
                                          {model.reasoning ? (
                                            <span title={t('settings.llm.reasoning')}>
                                              <Brain
                                                className="size-3.5 text-[#7A4CE0]"
                                                aria-label={t('settings.llm.reasoning')}
                                              />
                                            </span>
                                          ) : null}
                                          {model.vision ? (
                                            <span title={t('settings.llm.vision')}>
                                              <Eye
                                                className="size-3.5 text-success"
                                                aria-label={t('settings.llm.vision')}
                                              />
                                            </span>
                                          ) : null}
                                        </div>
                                      ) : (
                                        <div className="text-center text-xs text-ink-quaternary">—</div>
                                      )}
                                    </td>
                                    <td className="px-1 py-1.5">
                                      <input
                                        type="text"
                                        inputMode="decimal"
                                        autoCorrect="off"
                                        autoCapitalize="none"
                                        spellCheck={false}
                                        enterKeyHint="done"
                                        data-testid="llm-model-context"
                                        data-model-id={model.id}
                                        aria-label={`${model.id} ${t('settings.llm.col.context')}`}
                                        aria-invalid={contextInvalid[model.id] ? 'true' : undefined}
                                        disabled={!enabled}
                                        title={t('settings.llm.contextEditHint')}
                                        placeholder="128K"
                                        value={contextValueOf(model)}
                                        onChange={(event) => {
                                          const raw = event.target.value;
                                          setSavedNotice(false);
                                          setContextInvalid((previous) => {
                                            if (!previous[model.id]) return previous;
                                            const next = { ...previous };
                                            delete next[model.id];
                                            return next;
                                          });
                                          setContextDraft((previous) => ({
                                            ...previous,
                                            [model.id]: raw,
                                          }));
                                        }}
                                        onBlur={(event) => {
                                          const raw = event.target.value;
                                          if (!(model.id in contextDraft)) return;
                                          const saved = savedContextOf(model);
                                          const parsed = parseContextWindowInput(raw);
                                          if (parsed === null) {
                                            setContextInvalid((previous) => ({
                                              ...previous,
                                              [model.id]: true,
                                            }));
                                            return;
                                          }
                                          if (saved !== undefined && parsed === saved) {
                                            setContextDraft((previous) => {
                                              const next = { ...previous };
                                              delete next[model.id];
                                              return next;
                                            });
                                            return;
                                          }
                                          setContextDraft((previous) => ({
                                            ...previous,
                                            [model.id]: formatContextWindowInput(parsed),
                                          }));
                                        }}
                                        className={cn(
                                          'h-6 w-full rounded border bg-surface px-1 text-right font-mono text-2xs text-ink outline-none focus-visible:border-accent disabled:cursor-not-allowed disabled:opacity-45',
                                          contextInvalid[model.id]
                                            ? 'border-danger text-danger'
                                            : model.id in contextDraft
                                              ? 'border-accent'
                                              : 'border-transparent hover:border-line',
                                        )}
                                      />
                                    </td>
                                    {priceFields.map((field) => (
                                      <td key={field} className="px-1 py-1.5">
                                        <input
                                          type="number"
                                          step="0.001"
                                          min={0}
                                          aria-label={`${model.id} ${field}`}
                                          disabled={!enabled}
                                          value={price[field]}
                                          onChange={(event) =>
                                            setPriceDraft((previous) => ({
                                              ...previous,
                                              [model.id]: { ...price, [field]: Number(event.target.value) },
                                            }))
                                          }
                                          className={cn(
                                            'h-6 w-full rounded border bg-surface px-1 text-right font-mono text-2xs text-ink outline-none focus:border-accent disabled:cursor-not-allowed disabled:opacity-45',
                                            priceDirty
                                              ? 'border-accent'
                                              : 'border-transparent hover:border-line',
                                          )}
                                        />
                                      </td>
                                    ))}
                                    <td className="px-1 py-1.5">
                                      {/* `chatEnabled` is opt-out, so a provider that
                                          was never configured shows its rows on but
                                          locked: there is no key to call them with. */}
                                      <div className="flex items-center justify-center">
                                        <Toggle
                                          label={`${model.name} ${t('settings.llm.col.enabled')}`}
                                          checked={enabled}
                                          disabled={!selectedConfig?.hasKey}
                                          title={
                                            selectedConfig?.hasKey
                                              ? undefined
                                              : t('settings.llm.enableNeedsKey')
                                          }
                                          onChange={(next) => void setModelEnabled(selected, model, next)}
                                        />
                                      </div>
                                    </td>
                                  </tr>
                                );
                              })}
                              {chatModels.length > 0 && filteredChatModels.length === 0 && !customOpen ? (
                                <tr className="border-t border-line">
                                  <td
                                    colSpan={showAdvancedColumns ? 9 : 7}
                                    className="px-3 py-6 text-center text-xs text-ink-tertiary"
                                  >
                                    <span>{t('settings.llm.filterEmpty')}</span>
                                    <button
                                      type="button"
                                      onClick={() => {
                                        setModelQuery('');
                                        setEnabledOnly(false);
                                      }}
                                      className="ml-2 text-accent-ink hover:text-accent"
                                    >
                                      {t('settings.llm.filterClear')}
                                    </button>
                                  </td>
                                </tr>
                              ) : null}
                              {customOpen ? (
                                <tr
                                  ref={customRowRef}
                                  data-testid="custom-model-row"
                                  className="border-t border-accent/40 bg-accent/5 align-middle"
                                >
                                  <td className="px-3 py-1.5">
                                    <div className="flex items-center gap-1.5">
                                      <div className="min-w-0 flex-1">
                                        <input
                                          value={customModel.name}
                                          onChange={(event) =>
                                            setCustomModel((current) => ({
                                              ...current,
                                              name: event.target.value,
                                            }))
                                          }
                                          onKeyDown={(event) => {
                                            if (event.key === 'Escape') cancelCustomModel();
                                          }}
                                          aria-label={t('settings.llm.col.name')}
                                          placeholder={t('settings.llm.nameOptional')}
                                          className="h-6 w-full rounded border border-line bg-surface px-1 text-sm-plus font-medium text-ink outline-none focus:border-accent"
                                        />
                                        <input
                                          data-testid="custom-model-id"
                                          autoFocus
                                          value={customModel.id}
                                          onChange={(event) => {
                                            const nextId = event.target.value;
                                            const suggestedApi =
                                              !customApiTouched &&
                                              (selected.id === WORDLESS_PROVIDER_ID ||
                                                selectedConfig?.isCustom)
                                                ? inferNativeChatProtocol(nextId)
                                                : null;
                                            setCustomModel((current) => ({
                                              ...current,
                                              id: nextId,
                                              ...(suggestedApi &&
                                              (suggestedApi !== 'openai-completions' || !current.api)
                                                ? { api: suggestedApi }
                                                : {}),
                                            }));
                                          }}
                                          onKeyDown={(event) => {
                                            if (event.key === 'Escape') cancelCustomModel();
                                          }}
                                          aria-label={t('settings.llm.modelId')}
                                          placeholder="model-id"
                                          autoCorrect="off"
                                          autoCapitalize="none"
                                          spellCheck={false}
                                          className="mt-1 h-6 w-full rounded border border-line bg-surface px-1 font-mono text-2xs text-ink focus-visible:border-accent focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-accent/30"
                                        />
                                      </div>
                                      <div className="flex shrink-0 flex-col gap-1">
                                        <button
                                          type="button"
                                          onClick={cancelCustomModel}
                                          aria-label={t('common.cancel')}
                                          title={t('common.cancel')}
                                          className="flex size-5 items-center justify-center rounded text-ink-tertiary transition-colors hover:bg-ink/5"
                                        >
                                          <X className="size-3" />
                                        </button>
                                      </div>
                                    </div>
                                  </td>
                                  <td className="px-1.5 py-1.5">
                                    <Select
                                      testId="custom-model-protocol"
                                      size="compact"
                                      searchable={false}
                                      menuMinWidth={196}
                                      ariaLabel={`${t('settings.llm.modelId')} ${t('settings.llm.col.protocol')}`}
                                      value={customModel.api || selectedProviderApi}
                                      onValueChange={(api) => {
                                        setCustomApiTouched(true);
                                        setCustomModel((current) => ({
                                          ...current,
                                          api,
                                        }));
                                      }}
                                      options={protocolOptionsFor(
                                        customModel.api || selectedProviderApi,
                                        selected.apis,
                                      ).map((protocol) => ({
                                        value: protocol,
                                        label: protocol,
                                      }))}
                                      className="font-mono text-2xs text-ink-tertiary"
                                    />
                                  </td>
                                  <td className="px-1 py-1.5" />
                                  <td className="px-1 py-1.5">
                                    <input
                                      type="text"
                                      value={customModel.contextWindow}
                                      onChange={(event) => {
                                        setCustomError(null);
                                        setCustomModel((current) => ({
                                          ...current,
                                          contextWindow: event.target.value,
                                        }));
                                      }}
                                      onKeyDown={(event) => {
                                        if (event.key === 'Escape') cancelCustomModel();
                                      }}
                                      aria-label={t('settings.llm.col.context')}
                                      title={t('settings.llm.contextEditHint')}
                                      placeholder="128K"
                                      inputMode="decimal"
                                      autoCorrect="off"
                                      autoCapitalize="none"
                                      spellCheck={false}
                                      enterKeyHint="done"
                                      className="h-6 w-full rounded border border-line bg-surface px-1 text-right font-mono text-2xs text-ink outline-none focus-visible:border-accent"
                                    />
                                  </td>
                                  {priceFields.map((field) => (
                                    <td key={field} className="px-1 py-1.5">
                                      <input
                                        type="number"
                                        step="0.001"
                                        min={0}
                                        value={customModel[field]}
                                        onChange={(event) =>
                                          setCustomModel((current) => ({
                                            ...current,
                                            [field]: event.target.value,
                                          }))
                                        }
                                        aria-label={`${t('settings.llm.modelId')} ${field}`}
                                        placeholder="0"
                                        className="h-6 w-full rounded border border-line bg-surface px-1 text-right font-mono text-2xs text-ink outline-none focus:border-accent"
                                      />
                                    </td>
                                  ))}
                                  <td className="px-1 py-1.5" />
                                </tr>
                              ) : null}
                            </tbody>
                          </table>
                        </div>
                      </div>
                      <p className="mt-1.5 shrink-0 text-xs text-ink-tertiary">{t('settings.pricing.hint')}</p>
                    </div>

                    {models.error ? <p className="shrink-0 text-xs text-danger">{models.error}</p> : null}
                  </div>
                </>
              )}
            </div>
          </div>
        </Section>
      </div>

      {iconDialogOpen && selected && selectedConfig?.isCustom ? (
        <ProviderIconDialog
          providerId={selected.id}
          name={selected.name}
          choices={iconChoices}
          value={iconDraft}
          onSelect={(icon) => {
            setIconDraft(icon);
            setSavedNotice(false);
          }}
          onClose={() => setIconDialogOpen(false)}
        />
      ) : null}

      {addOpen ? (
        <AddProviderDialog
          apiKinds={[...CHAT_PROTOCOLS]}
          onClose={() => setAddOpen(false)}
          onCreate={(draft: ProviderDraft) => {
            void models.saveProvider({ ...draft, apiKeyScope: 'llm' });
            setSelectedId(draft.id);
          }}
        />
      ) : null}
    </>
  );
}

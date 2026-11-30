import {
  WORDLESS_BASE_URL,
  WORDLESS_PROVIDER_ID,
  WORDLESS_PROVIDER_NAME,
  isChatModelEnabled,
  isLlmProvider,
  type CatalogModel,
  type CatalogProvider,
  type ProviderConfig,
} from '@opc/shared/domain';
import {
  AUTH_MODE_LABEL,
  LLM_PROVIDERS,
  providerMeta,
} from '@/shared/providers/catalog';

/** 8 balanced featured providers (2 rows × 4 columns) shown before "查看全部". */
export const FEATURED_ONBOARDING_PROVIDERS: readonly string[] = [
  WORDLESS_PROVIDER_ID,
  'anthropic',
  'openai',
  'google',
  'deepseek',
  'openrouter',
  'moonshotai',
  'zai',
];

const DESIGN_PROVIDERS = new Map(LLM_PROVIDERS.map((provider) => [provider.id, provider]));

export interface OnboardingDisplayProvider {
  id: string;
  name: string;
  group: string;
  baseUrl: string;
  api: string;
  description?: string;
  auth: string;
  icon?: string;
  models: CatalogModel[];
  modelCount: number;
}

/**
 * Builds the onboarding provider list with built-in Wordless guaranteed first and
 * its preset Base URL populated even before the full catalog arrives.
 */
export function buildOnboardingProviders(
  catalog: readonly CatalogProvider[],
  configuredProviders: readonly ProviderConfig[],
  wordlessAuthLabel: string,
): OnboardingDisplayProvider[] {
  const configured = new Map(configuredProviders.map((provider) => [provider.id, provider]));
  const wordlessMeta = providerMeta(WORDLESS_PROVIDER_ID);

  const fromCatalog = catalog.flatMap<OnboardingDisplayProvider>((entry) => {
    if (entry.counts.chat === 0) return [];
    const saved = configured.get(entry.id);
    const design = DESIGN_PROVIDERS.get(entry.id);
    const meta = design ?? providerMeta(entry.id);
    const isWordless = entry.id === WORDLESS_PROVIDER_ID;
    return [
      {
        id: entry.id,
        name: meta?.name ?? (isWordless ? WORDLESS_PROVIDER_NAME : entry.id),
        group: meta?.group ?? (isWordless ? 'default' : 'other'),
        baseUrl: saved?.baseUrl || entry.baseUrl || (isWordless ? WORDLESS_BASE_URL : ''),
        api: entry.apis[0] ?? 'openai-completions',
        description: meta?.description,
        auth: isWordless
          ? wordlessAuthLabel
          : design
            ? design.auth.map((mode) => AUTH_MODE_LABEL[mode]).join(' / ')
            : (entry.apis[0] ?? ''),
        icon: saved?.icon,
        models: entry.models,
        modelCount: entry.counts.chat,
      },
    ];
  });

  if (!fromCatalog.some((entry) => entry.id === WORDLESS_PROVIDER_ID)) {
    const savedWordless = configured.get(WORDLESS_PROVIDER_ID);
    const savedChatModels: CatalogModel[] = (savedWordless?.models ?? [])
      .filter((model) => model.capability === 'chat' && isChatModelEnabled(model))
      .map((model) => ({
        id: model.id,
        name: model.name,
        type: 'chat',
        api: model.api ?? savedWordless?.api ?? 'openai-completions',
        contextWindow: model.contextWindow,
        vision: model.vision,
        reasoning: model.reasoning,
      }));
    fromCatalog.unshift({
      id: WORDLESS_PROVIDER_ID,
      name: savedWordless?.name || WORDLESS_PROVIDER_NAME,
      group: 'default',
      baseUrl: savedWordless?.baseUrl || WORDLESS_BASE_URL,
      api: savedWordless?.api || 'openai-completions',
      description: wordlessMeta?.description,
      auth: wordlessAuthLabel,
      icon: savedWordless?.icon,
      models: savedChatModels,
      modelCount: savedChatModels.length,
    });
  }

  fromCatalog.sort((a, b) => {
    if (a.id === WORDLESS_PROVIDER_ID && b.id !== WORDLESS_PROVIDER_ID) return -1;
    if (b.id === WORDLESS_PROVIDER_ID && a.id !== WORDLESS_PROVIDER_ID) return 1;
    return 0;
  });

  const custom = configuredProviders
    .filter(
      (provider) =>
        provider.isCustom &&
        isLlmProvider(provider) &&
        !catalog.some((entry) => entry.id === provider.id),
    )
    .map<OnboardingDisplayProvider>((provider) => ({
      id: provider.id,
      name: provider.name,
      group: 'other',
      baseUrl: provider.baseUrl,
      api: provider.api,
      auth: provider.api,
      icon: provider.icon,
      models: [],
      modelCount: provider.models.filter(
        (model) => model.capability === 'chat' && isChatModelEnabled(model),
      ).length,
    }));

  return [...fromCatalog, ...custom];
}

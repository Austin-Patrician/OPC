import type { CatalogModel, CatalogProvider, ProviderConfig } from '@opc/shared/domain';
import { WORDLESS_PROVIDER_ID, isLlmProvider } from '@opc/shared/domain';

export const MIN_CONTEXT_WINDOW_TOKENS = 1_024;
export const MAX_CONTEXT_WINDOW_TOKENS = 10_000_000;

/**
 * Parses user-entered context window values in either raw tokens (`128000`, `262,144`)
 * or shorthand (`128K`, `256k`, `1M`, `1.05M`), returning an integer token count within
 * `[1024, 10_000_000]` or `null` when invalid.
 */
export function parseContextWindowInput(raw: string): number | null {
  const cleaned = raw.trim().replace(/[,\s_]+/g, '');
  if (!cleaned) return null;
  const match = /^(\d+(?:\.\d+)?)([kKmM])?$/.exec(cleaned);
  if (!match) return null;
  const base = Number(match[1]);
  if (!Number.isFinite(base) || base <= 0) return null;
  const suffix = match[2]?.toLowerCase();
  const multiplier = suffix === 'm' ? 1_000_000 : suffix === 'k' ? 1_000 : 1;
  const tokens = Math.round(base * multiplier);
  if (!Number.isFinite(tokens) || tokens < MIN_CONTEXT_WINDOW_TOKENS || tokens > MAX_CONTEXT_WINDOW_TOKENS) {
    return null;
  }
  return tokens;
}

/**
 * Losslessly formats a stored context window token count for the inline table input:
 * round decimal multiples use compact `K`/`M` suffixes (`128K`, `1M`, `1.05M`), while
 * exact power-of-two values (`131072`, `262144`, `1048576`) stay exact so blur + save
 * never silently truncates tokens.
 */
export function formatContextWindowInput(tokens: number | undefined): string {
  if (!tokens || !Number.isFinite(tokens) || tokens <= 0) return '';
  const rounded = Math.round(tokens);
  if (rounded >= 1_000_000 && rounded % 10_000 === 0) {
    return `${(rounded / 1_000_000).toFixed(rounded % 1_000_000 === 0 ? 0 : 2).replace(/\.?0+$/, '')}M`;
  }
  if (rounded >= 1_000 && rounded % 1_000 === 0) {
    return `${rounded / 1_000}K`;
  }
  return String(rounded);
}

/** Fallback group for providers pi ships but the design catalogue has no entry for. */
export const OTHER_GROUP = { id: 'other', label: '其他' };

/** One row in the LLM page's provider list. */
export interface DisplayProvider {
  id: string;
  name: string;
  group: string;
  baseUrl: string;
  apis: string[];
  /** Whether this provider supports OAuth sign-in (known synchronously from the catalog). */
  supportsOauth?: boolean;
  /** Reused icon from the provider catalogue (custom providers only). */
  icon?: string;
  counts: { chat: number; image: number; classifier: number };
  models: CatalogModel[];
  description?: string;
}

/** Design-catalogue metadata the page already knows how to render. */
export interface ProviderMetaLookup {
  (providerId: string):
    | { name?: string; group?: string; description?: string }
    | undefined;
}

/**
 * Builds the provider list for Settings → Models → LLM.
 *
 * The LLM page is the **chat** page, so it lists a provider only when that
 * provider can actually serve a chat request:
 *
 * - catalog providers must ship at least one chat model. TypeSafe, for example,
 *   ships classifiers only — it belongs to Settings → Decision, and offering a
 *   key field for it here promised a model that can never answer a prompt.
 * - custom providers must not be owned by the Decision page (`scope`), and must
 *   not consist solely of classifier rows (rows written before `scope` existed).
 *
 * Everything the user typed — prices, context windows, hand-added ids — survives,
 * because stored rows the catalogue does not know are appended, not replaced.
 */
export function buildLlmProviders(
  catalog: readonly CatalogProvider[],
  providers: readonly ProviderConfig[],
  meta: ProviderMetaLookup,
): DisplayProvider[] {
  const configured = new Map(providers.map((provider) => [provider.id, provider]));

  const fromCatalog = catalog.flatMap<DisplayProvider>((entry) => {
    const design = meta(entry.id);
    // Stored models the pi catalogue does not know about (typically ids returned by
    // "拉取模型") still belong in the table, otherwise a refresh looks like a no-op.
    const stored = configured.get(entry.id);
    const storedById = new Map((stored?.models ?? []).map((model) => [model.id, model]));
    const catalogIds = new Set(entry.models.map((model) => model.id));
    const catalogModels = entry.models.map<CatalogModel>((model) => {
      const storedModel = storedById.get(model.id);
      if (!storedModel) return model;
      const overrideApi =
        storedModel.api && storedModel.api !== model.api ? storedModel.api : undefined;
      const overrideContext =
        typeof storedModel.contextWindow === 'number' &&
        storedModel.contextWindow > 0 &&
        storedModel.contextWindow !== model.contextWindow
          ? storedModel.contextWindow
          : undefined;
      if (!overrideApi && !overrideContext) return model;
      return {
        ...model,
        ...(overrideApi ? { api: overrideApi } : {}),
        ...(overrideContext ? { contextWindow: overrideContext } : {}),
      };
    });
    const extra = (stored?.models ?? [])
      .filter((model) => !catalogIds.has(model.id))
      .map<CatalogModel>((model) => ({
        id: model.id,
        name: model.name || model.id,
        type: model.capability,
        api: model.api ?? entry.apis[0] ?? 'openai-completions',
        contextWindow: model.contextWindow,
        vision: model.vision,
        reasoning: model.reasoning,
        price: {
          input: model.inputUsdPerM ?? 0,
          output: model.outputUsdPerM ?? 0,
          cacheRead: model.cacheReadUsdPerM ?? 0,
          cacheWrite: model.cacheWriteUsdPerM ?? 0,
          tiers: model.tiers?.map((tier) => ({
            inputTokensAbove: tier.inputTokensAbove,
            input: tier.inputUsdPerM,
            output: tier.outputUsdPerM,
            cacheRead: tier.cacheReadUsdPerM,
            cacheWrite: tier.cacheWriteUsdPerM,
          })),
        },
      }));
    const chatCount = entry.counts.chat + extra.filter((model) => model.type === 'chat').length;
    if (chatCount === 0) return [];
    const mergedModels = [...catalogModels, ...extra];
    const apis = Array.from(
      new Set([
        ...entry.apis,
        ...mergedModels
          .filter((model) => model.type === 'chat' && model.api)
          .map((model) => model.api),
      ]),
    );

    return [
      {
        id: entry.id,
        name: design?.name ?? entry.id,
        group: design?.group ?? OTHER_GROUP.id,
        baseUrl: stored?.baseUrl || entry.baseUrl,
        apis,
        supportsOauth: entry.supportsOauth,
        icon: stored?.icon,
        counts: {
          chat: chatCount,
          image: entry.counts.image + extra.filter((model) => model.type === 'image').length,
          classifier:
            entry.counts.classifier + extra.filter((model) => model.type === 'classifier').length,
        },
        models: mergedModels,
        description: design?.description,
      },
    ];
  });

  fromCatalog.sort((a, b) => {
    if (a.id === WORDLESS_PROVIDER_ID && b.id !== WORDLESS_PROVIDER_ID) return -1;
    if (b.id === WORDLESS_PROVIDER_ID && a.id !== WORDLESS_PROVIDER_ID) return 1;
    return 0;
  });

  // Custom providers exist only in our DB.
  const custom = providers
    .filter(
      (provider) =>
        provider.isCustom && isLlmProvider(provider) && !catalog.some((entry) => entry.id === provider.id),
    )
    .map<DisplayProvider>((provider) => {
      const models = provider.models.map((model) => ({
        id: model.id,
        name: model.name,
        type: model.capability,
        api: model.api ?? provider.api,
        contextWindow: model.contextWindow,
        vision: model.vision,
        reasoning: model.reasoning,
        price: {
          input: model.inputUsdPerM ?? 0,
          output: model.outputUsdPerM ?? 0,
          cacheRead: model.cacheReadUsdPerM ?? 0,
          cacheWrite: model.cacheWriteUsdPerM ?? 0,
          tiers: model.tiers?.map((tier) => ({
            inputTokensAbove: tier.inputTokensAbove,
            input: tier.inputUsdPerM,
            output: tier.outputUsdPerM,
            cacheRead: tier.cacheReadUsdPerM,
            cacheWrite: tier.cacheWriteUsdPerM,
          })),
        },
      }));
      const apis = Array.from(
        new Set([
          provider.api,
          ...models
            .filter((model) => model.type === 'chat' && model.api)
            .map((model) => model.api),
        ]),
      );
      return {
        id: provider.id,
        name: provider.name,
        group: OTHER_GROUP.id,
        baseUrl: provider.baseUrl,
        apis,
        supportsOauth: false,
        icon: provider.icon,
        counts: {
          chat: provider.models.filter((model) => model.capability === 'chat').length,
          image: provider.models.filter((model) => model.capability === 'image').length,
          classifier: 0,
        },
        models,
      };
    });

  return [...fromCatalog, ...custom];
}

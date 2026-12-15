import { useCallback, useEffect, useState } from 'react';
import {
  DEFAULT_COMPACTION_SETTINGS,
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

interface ModelsState {
  providers: ProviderConfig[];
  defaults: ModelDefaults;
  compaction: CompactionSettings;
  thinking: string;
  /** Router 的思考档位；主进程会在没单独配时返回全局那一档。 */
  routerThinking: string;
  loading: boolean;
  error: string | null;
}

/**
 * Settings-scoped data access. Unlike chat/work there is no global snapshot to
 * subscribe to: only this page cares about providers, so it fetches on mount and
 * after every mutation.
 */
export function useModels() {
  const [state, setState] = useState<ModelsState>({
    providers: [],
    defaults: { llm: null, router: null, translation: null, image: null, video: null, asr: null, tts: null, decision: null },
    compaction: { ...DEFAULT_COMPACTION_SETTINGS },
    thinking: 'medium',
    routerThinking: 'medium',
    loading: true,
    error: null,
  });

  const bridge = window.opc?.models;

  const load = useCallback(async () => {
    if (!bridge) return;
    try {
      const [providers, defaults, compaction, thinking, routerThinking] = await Promise.all([
        bridge.list(),
        bridge.getDefaults(),
        bridge.getCompaction(),
        bridge.getThinking(),
        bridge.getRouterThinking(),
      ]);
      setState({ providers, defaults, compaction, thinking, routerThinking, loading: false, error: null });
    } catch (error) {
      setState((previous) => ({
        ...previous,
        loading: false,
        error: error instanceof Error ? error.message : String(error),
      }));
    }
  }, [bridge]);

  useEffect(() => {
    void load();
  }, [load]);

  const run = useCallback(
    async (action: () => Promise<unknown> | undefined) => {
      try {
        await action();
        setState((previous) => ({ ...previous, error: null }));
      } catch (error) {
        setState((previous) => ({
          ...previous,
          error: error instanceof Error ? error.message : String(error),
        }));
      } finally {
        await load();
      }
    },
    [load],
  );

  const actions = {
    saveProvider: (draft: ProviderDraft) => run(() => bridge?.saveProvider(draft)),
    removeProvider: (providerId: string) => run(() => bridge?.removeProvider(providerId)),
    setKey: (providerId: string, apiKey: string, scope?: ModelKeyScope) =>
      run(() => bridge?.setKey(providerId, apiKey, scope)),
    getKey: (providerId: string, scope?: ModelKeyScope) =>
      bridge?.getKey(providerId, scope) ?? Promise.resolve(''),
    // Returns the outcome (ok/message/added) instead of void, so the page can report it.
    // The imported list is applied straight from the result: without that the table kept
    // showing the pre-refresh models until the page was remounted.
    refreshModels: async (providerId: string, scope?: 'llm' | 'video') => {
      try {
        const result = await bridge?.refreshModels(providerId, scope);
        setState((previous) => ({
          ...previous,
          providers: result?.providers ?? previous.providers,
          error: null,
        }));
        return result;
      } catch (error) {
        setState((previous) => ({
          ...previous,
          error: error instanceof Error ? error.message : String(error),
        }));
        return undefined;
      }
    },
    addModel: (
      providerId: string,
      input: {
        id: string;
        name?: string;
        contextWindow?: number;
        api?: string;
        /** Defaults to `chat` in the main process. */
        capability?: 'chat' | 'image' | 'video' | 'classifier' | 'asr' | 'tts';
        inputUsdPerM?: number;
        outputUsdPerM?: number;
        cacheReadUsdPerM?: number;
        cacheWriteUsdPerM?: number;
        usdPerSecond?: number;
      },
    ) => run(() => bridge?.addModel(providerId, input)),
    supportsOauth: (providerId: string) => bridge?.supportsOauth(providerId) ?? Promise.resolve(false),
    setDefault: (role: ModelRole, ref: ModelRef | null) =>
      run(() => bridge?.setDefault(role, ref)),
    importFromPi: () => run(() => bridge?.importFromPi()),
    setModelContext: (providerId: string, modelId: string, contextWindow: number) =>
      run(() => bridge?.setModelContext(providerId, modelId, contextWindow)),
    setCompaction: (next: CompactionSettings) => run(() => bridge?.setCompaction(next)),
    setThinking: (level: string | null) => run(() => bridge?.setThinking(level)),
    setRouterThinking: (level: string | null) => run(() => bridge?.setRouterThinking(level)),
    setModels: (providerId: string, models: ModelOption[]) =>
      run(() => bridge?.setModels(providerId, models)),
    setModelApi: (providerId: string, modelId: string, api: string) =>
      run(() => bridge?.setModelApi(providerId, modelId, api)),
    applyBuiltinPricing: async (providerId: string) => {
      try {
        const result = await bridge?.applyBuiltinPricing(providerId);
        setState((previous) => ({
          ...previous,
          providers: result?.providers ?? previous.providers,
          error: null,
        }));
        return result;
      } catch (error) {
        setState((previous) => ({
          ...previous,
          error: error instanceof Error ? error.message : String(error),
        }));
        return undefined;
      }
    },
    setModelPricing: (
      providerId: string,
      modelId: string,
      price: { input: number; output: number; cacheRead: number; cacheWrite: number },
    ) => run(() => bridge?.setModelPricing(providerId, modelId, price)),
  };

  const test = useCallback(
    async (providerId: string, scope?: ModelKeyScope): Promise<ProviderTestResult> => {
      if (!bridge) return { ok: false, message: '未连接主进程' };
      const result = await bridge.test(providerId, scope);
      await load();
      return result;
    },
    [bridge, load],
  );

  const modelsOf = (provider: ProviderConfig, capability: ModelOption['capability']) =>
    provider.models.filter((model) => model.capability === capability);

  return { ...state, ...actions, reload: load, test, modelsOf };
}

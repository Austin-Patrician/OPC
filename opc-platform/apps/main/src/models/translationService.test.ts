import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  TRANSLATE_MAX_CHARS,
  type ModelDefaults,
  type ModelOption,
  type ProviderConfig,
  type TranslateStreamEvent,
} from '@opc/shared/domain';
import { openCompanyDatabase, type CompanyDatabase } from '../data/companyDatabase';
import { UsageRepository } from '../data/usageRepository';
import type { ModelConfigService } from './modelConfigService';
import { TranslationService } from './translationService';

function provider(
  id: string,
  models: ModelOption[],
  options: { hasKey?: boolean } = {},
): ProviderConfig {
  const hasKey = options.hasKey ?? true;
  return {
    id,
    name: id,
    baseUrl: `https://${id}.example.com/v1`,
    api: 'openai-completions',
    isCustom: false,
    hasKey,
    keyScopes: { llm: hasKey },
    models,
    updatedAt: 0,
  };
}

const defaults = (over: Partial<ModelDefaults> = {}): ModelDefaults => ({
  llm: null,
  router: null,
  translation: null,
  image: null,
  video: null,
  asr: null,
  tts: null,
  decision: null,
  ...over,
});

function createStreamingRuntime(chunks: readonly { type: string; delta?: string }[], answer: Record<string, unknown>) {
  const streamSimple = vi.fn((_model: unknown, _context: unknown, options?: { signal?: AbortSignal }) => {
    async function* iterate() {
      for (const chunk of chunks) {
        if (options?.signal?.aborted) break;
        yield chunk;
      }
    }
    return {
      [Symbol.asyncIterator]: iterate,
      result: async () => answer,
    };
  });

  return {
    streamSimple,
    liveModels: {
      getModel: (providerId: string, modelId: string) => ({
        id: modelId,
        provider: providerId,
        name: modelId,
        api: 'openai-completions',
      }),
      streamSimple,
    },
  };
}

function createModelsStub(
  providers: ProviderConfig[],
  values: ModelDefaults,
  liveModels: unknown,
): ModelConfigService {
  return {
    listProviders: () => providers,
    getDefaults: () => values,
    ensureLiveModels: async () => liveModels,
  } as unknown as ModelConfigService;
}

const openDbs: CompanyDatabase[] = [];

afterEach(() => {
  while (openDbs.length > 0) {
    openDbs.pop()?.close();
  }
});

describe('TranslationService model resolution and limits', () => {
  it('prefers dedicated translation model over router and llm defaults', async () => {
    const providers = [
      provider('openai', [{ id: 'gpt-4.1', name: 'GPT-4.1', capability: 'chat', chatEnabled: true }]),
      provider('deepseek', [{ id: 'deepseek-chat', name: 'DeepSeek Chat', capability: 'chat', chatEnabled: true }]),
      provider('google', [{ id: 'gemini-2.5-flash', name: 'Gemini Flash', capability: 'chat', chatEnabled: true }]),
    ];
    const runtime = createStreamingRuntime(
      [
        { type: 'thinking_delta', delta: 'internal reasoning' },
        { type: 'text_delta', delta: '你好，' },
        { type: 'text_delta', delta: '世界' },
      ],
      {
        stopReason: 'stop',
        content: [{ type: 'text', text: '你好，世界' }],
        usage: { input: 24, output: 8, cost: { total: 0.00012, totalFromProvider: true } },
      },
    );

    const models = createModelsStub(
      providers,
      defaults({
        llm: { providerId: 'openai', modelId: 'gpt-4.1' },
        router: { providerId: 'deepseek', modelId: 'deepseek-chat' },
        translation: { providerId: 'google', modelId: 'gemini-2.5-flash' },
      }),
      runtime.liveModels,
    );

    const events: TranslateStreamEvent[] = [];
    const service = new TranslationService(models);
    const result = await service.translate(
      {
        requestId: 'req-1',
        text: 'Hello, world',
        targetLanguage: 'zh-CN',
        sourceLanguage: 'English',
      },
      (event) => events.push(event),
    );

    expect(result).toMatchObject({
      ok: true,
      requestId: 'req-1',
      translatedText: '你好，世界',
      targetLanguage: 'zh-CN',
      model: 'google/gemini-2.5-flash',
    });
    expect(events.map((e) => `${e.kind}:${e.text}`)).toEqual([
      'delta:你好，',
      'delta:你好，世界',
      'done:你好，世界',
    ]);
    expect(runtime.streamSimple).toHaveBeenCalledTimes(1);
  });

  it('auto-follows router then llm when dedicated translation model is unset', async () => {
    const providers = [
      provider('openai', [{ id: 'gpt-4.1', name: 'GPT-4.1', capability: 'chat', chatEnabled: true }]),
      provider('deepseek', [{ id: 'deepseek-chat', name: 'DeepSeek Chat', capability: 'chat', chatEnabled: true }]),
    ];
    const runtime = createStreamingRuntime(
      [{ type: 'text_delta', delta: 'OK' }],
      { stopReason: 'stop', content: [{ type: 'text', text: 'OK' }] },
    );

    const withRouter = new TranslationService(
      createModelsStub(
        providers,
        defaults({
          llm: { providerId: 'openai', modelId: 'gpt-4.1' },
          router: { providerId: 'deepseek', modelId: 'deepseek-chat' },
        }),
        runtime.liveModels,
      ),
    );
    const res1 = await withRouter.translate({
      requestId: 'req-router',
      text: '确定',
      targetLanguage: 'en',
    });
    expect(res1.model).toBe('deepseek/deepseek-chat');

    const llmOnly = new TranslationService(
      createModelsStub(
        providers,
        defaults({ llm: { providerId: 'openai', modelId: 'gpt-4.1' } }),
        runtime.liveModels,
      ),
    );
    const res2 = await llmOnly.translate({
      requestId: 'req-llm',
      text: '确定',
      targetLanguage: 'en',
    });
    expect(res2.model).toBe('openai/gpt-4.1');
  });

  it('fails explicitly when pinned translation model is disabled instead of silently switching', async () => {
    const providers = [
      provider('openai', [{ id: 'gpt-4.1', name: 'GPT-4.1', capability: 'chat', chatEnabled: true }]),
      provider('deepseek', [{ id: 'deepseek-chat', name: 'DeepSeek Chat', capability: 'chat', chatEnabled: false }]),
    ];
    const runtime = createStreamingRuntime([], { stopReason: 'stop', content: [] });
    const service = new TranslationService(
      createModelsStub(
        providers,
        defaults({
          llm: { providerId: 'openai', modelId: 'gpt-4.1' },
          translation: { providerId: 'deepseek', modelId: 'deepseek-chat' },
        }),
        runtime.liveModels,
      ),
    );

    const res = await service.translate({
      requestId: 'req-disabled',
      text: 'Hello',
      targetLanguage: 'zh-CN',
    });
    expect(res.ok).toBe(false);
    expect(res.error).toContain('deepseek/deepseek-chat');
    expect(runtime.streamSimple).not.toHaveBeenCalled();
  });

  it('rejects empty text and payloads exceeding TRANSLATE_MAX_CHARS', async () => {
    const providers = [
      provider('openai', [{ id: 'gpt-4.1', name: 'GPT-4.1', capability: 'chat', chatEnabled: true }]),
    ];
    const runtime = createStreamingRuntime([], { stopReason: 'stop', content: [] });
    const service = new TranslationService(
      createModelsStub(
        providers,
        defaults({ llm: { providerId: 'openai', modelId: 'gpt-4.1' } }),
        runtime.liveModels,
      ),
    );

    const empty = await service.translate({
      requestId: 'req-empty',
      text: '   \n ',
      targetLanguage: 'en',
    });
    expect(empty.ok).toBe(false);

    const tooLong = await service.translate({
      requestId: 'req-long',
      text: '字'.repeat(TRANSLATE_MAX_CHARS + 1),
      targetLanguage: 'en',
    });
    expect(tooLong.ok).toBe(false);
    expect(tooLong.error).toContain(String(TRANSLATE_MAX_CHARS));
    expect(runtime.streamSimple).not.toHaveBeenCalled();
  });

  it('aborts in-flight request via cancel and records usage on completion', async () => {
    const db = openCompanyDatabase(':memory:');
    openDbs.push(db);
    const usage = new UsageRepository(db);

    const providers = [
      provider('openai', [
        {
          id: 'gpt-4o-mini',
          name: 'GPT-4o mini',
          capability: 'chat',
          chatEnabled: true,
          inputUsdPerM: 0.15,
          outputUsdPerM: 0.6,
        },
      ]),
    ];

    let capturedSignal: AbortSignal | undefined;
    const liveModels = {
      getModel: (providerId: string, modelId: string) => ({
        id: modelId,
        provider: providerId,
        name: modelId,
        api: 'openai-completions',
      }),
      streamSimple: (_model: unknown, _context: unknown, options?: { signal?: AbortSignal }) => {
        capturedSignal = options?.signal;
        return {
          [Symbol.asyncIterator]: () => ({
            async next() {
              await new Promise<void>((resolve) => {
                options?.signal?.addEventListener('abort', () => resolve(), { once: true });
              });
              return { value: undefined, done: true as const };
            },
          }),
          result: async () => ({
            stopReason: options?.signal?.aborted ? 'aborted' : 'stop',
            content: [],
          }),
        };
      },
    };

    const service = new TranslationService(
      createModelsStub(
        providers,
        defaults({ translation: { providerId: 'openai', modelId: 'gpt-4o-mini' } }),
        liveModels,
      ),
      usage,
    );

    const pending = service.translate({
      requestId: 'req-cancel',
      text: 'Cancel me',
      targetLanguage: 'zh-CN',
    });
    await vi.waitFor(() => expect(capturedSignal).toBeDefined());
    service.cancel('req-cancel');
    const cancelled = await pending;
    expect(cancelled.ok).toBe(false);
    expect(cancelled.aborted).toBe(true);

    const completedRuntime = createStreamingRuntime(
      [{ type: 'text_delta', delta: '完成' }],
      {
        stopReason: 'stop',
        content: [{ type: 'text', text: '完成' }],
        usage: { input: 100, output: 50 },
      },
    );
    const completedService = new TranslationService(
      createModelsStub(
        providers,
        defaults({ translation: { providerId: 'openai', modelId: 'gpt-4o-mini' } }),
        completedRuntime.liveModels,
      ),
      usage,
    );
    const okRes = await completedService.translate({
      requestId: 'req-ok-usage',
      text: 'Done',
      targetLanguage: 'zh-CN',
    });
    expect(okRes.ok).toBe(true);
    const report = usage.report({
      startAt: Date.now() - 60_000,
      endAt: Date.now() + 60_000,
      timezone: 'UTC',
    });
    expect(report.calls.some((call) => call.operation === 'selection translation' && call.status === 'ok')).toBe(true);
  });
});

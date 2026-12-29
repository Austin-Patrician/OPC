import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import type { ProviderConfig } from '@opc/shared/domain';
import type { ModelConfigRepository } from '../data/modelConfigRepository';
import { createNetworkClient } from '../network/networkClient';
import { FileCredentialStore } from './credentialStore';
import { ModelRuntime } from './runtime';

/** Capability metadata: read it from `/models` when declared, else from pi. */

const baseConfig: ProviderConfig = {
  id: 'custom-relay',
  name: 'Relay',
  baseUrl: 'https://relay.test/v1',
  api: 'openai-completions',
  isCustom: true,
  hasKey: true,
  models: [],
  updatedAt: 0,
};

function runtimeWith(payload: unknown): ModelRuntime {
  const repository = { listProviders: () => [] } as unknown as ModelConfigRepository;
  const network = createNetworkClient({
    fetch: (async () =>
      new Response(JSON.stringify(payload), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      })) as typeof fetch,
  });
  return new ModelRuntime(repository, () => 'test-key', undefined, network);
}

describe('ModelRuntime.testProvider', () => {
  it('reads explicit vision declarations from a model listing', async () => {
    const result = await runtimeWith({
      data: [
        { id: 'openrouter-style', architecture: { input_modalities: ['text', 'image'] } },
        { id: 'capability-flag', capabilities: { vision: true } },
        { id: 'flat-flag', supports_vision: true },
        { id: 'text-only' },
      ],
    }).testProvider(baseConfig);

    expect(result.ok).toBe(true);
    expect(result.models?.map((model) => [model.id, model.vision])).toEqual([
      ['capability-flag', true],
      ['flat-flag', true],
      ['openrouter-style', true],
      ['text-only', undefined],
    ]);
  });
});

describe('ModelRuntime.createModels', () => {
  it('falls back to the built-in definition so existing rows gain vision', async () => {
    const config: ProviderConfig = {
      id: 'openai',
      name: 'OpenAI',
      baseUrl: 'https://api.openai.com/v1',
      api: 'openai-completions',
      isCustom: false,
      hasKey: true,
      // Stored before `vision` existed: no flag, but the id is a known model.
      models: [{ id: 'gpt-4o', name: 'GPT-4o', capability: 'chat', api: 'openai-completions' }],
      updatedAt: 0,
    };
    const repository = {
      listProviders: () => [config],
    } as unknown as ModelConfigRepository;

    const model = await new ModelRuntime(repository, () => 'test-key').resolveModel('openai', 'gpt-4o');

    expect(model?.input).toContain('image');
  });

  it('recognises a known model id behind a custom relay', async () => {
    const config: ProviderConfig = {
      ...baseConfig,
      models: [{ id: 'openai/gpt-4o', name: 'GPT-4o', capability: 'chat', api: 'openai-completions' }],
    };
    const repository = {
      listProviders: () => [config],
    } as unknown as ModelConfigRepository;

    const model = await new ModelRuntime(repository, () => 'test-key').resolveModel(
      'custom-relay',
      'openai/gpt-4o',
    );

    expect(model?.input).toContain('image');
  });

  it('does not register a chat model that was switched off', async () => {
    const config: ProviderConfig = {
      ...baseConfig,
      models: [
        { id: 'kept', name: 'Kept', capability: 'chat', api: 'openai-completions' },
        {
          id: 'switched-off',
          name: 'Switched off',
          capability: 'chat',
          api: 'openai-completions',
          chatEnabled: false,
        },
      ],
    };
    const repository = {
      listProviders: () => [config],
    } as unknown as ModelConfigRepository;
    const runtime = new ModelRuntime(repository, () => 'test-key');

    expect(await runtime.resolveModel('custom-relay', 'kept')).toBeTruthy();
    expect(await runtime.resolveModel('custom-relay', 'switched-off')).toBeUndefined();
  });

  it('treats a row stored before the switch existed as enabled', async () => {
    const config: ProviderConfig = {
      ...baseConfig,
      // No `chatEnabled`: every provider configured before the toggle shipped.
      models: [{ id: 'legacy', name: 'Legacy', capability: 'chat', api: 'openai-completions' }],
    };
    const repository = {
      listProviders: () => [config],
    } as unknown as ModelConfigRepository;

    expect(
      await new ModelRuntime(repository, () => 'test-key').resolveModel('custom-relay', 'legacy'),
    ).toBeTruthy();
  });

  it('registers a classifier only when the Decision switch is on', async () => {
    const config: ProviderConfig = {
      id: 'typesafe',
      name: 'TypeSafe',
      baseUrl: 'https://api.typesafe.ai/v1',
      api: 'typesafe-system-one',
      isCustom: false,
      hasKey: true,
      models: [
        {
          id: 'jev-latest',
          name: 'Jev',
          capability: 'classifier',
          api: 'typesafe-system-one',
          decisionEnabled: true,
        },
        {
          id: 'not-enabled',
          name: 'Not enabled',
          capability: 'classifier',
          api: 'typesafe-system-one',
        },
      ],
      updatedAt: 0,
    };
    const repository = {
      listProviders: () => [config],
    } as unknown as ModelConfigRepository;
    const models = await new ModelRuntime(repository, () => 'test-key').createModels();

    expect(models.getModelOfType('classifier', 'typesafe', 'jev-latest')).toBeTruthy();
    expect(models.getModelOfType('classifier', 'typesafe', 'not-enabled')).toBeUndefined();
  });

  it('falls back to built-in catalog pricing when user rates are unconfigured, while keeping explicit rates', async () => {
    const config: ProviderConfig = {
      id: 'openai',
      name: 'OpenAI',
      baseUrl: 'https://api.openai.com/v1',
      api: 'openai-completions',
      isCustom: false,
      hasKey: true,
      models: [
        { id: 'gpt-4o', name: 'GPT-4o', capability: 'chat', api: 'openai-completions' },
        {
          id: 'gpt-4o-mini',
          name: 'GPT-4o Mini',
          capability: 'chat',
          api: 'openai-completions',
          inputUsdPerM: 9.9,
          outputUsdPerM: 19.8,
        },
      ],
      updatedAt: 0,
    };
    const repository = {
      listProviders: () => [config],
    } as unknown as ModelConfigRepository;
    const runtime = new ModelRuntime(repository, () => 'test-key');

    const unpricedRow = await runtime.resolveModel('openai', 'gpt-4o');
    const customPricedRow = await runtime.resolveModel('openai', 'gpt-4o-mini');

    expect(unpricedRow?.cost.input).toBeGreaterThan(0);
    expect(unpricedRow?.cost.output).toBeGreaterThan(0);
    expect(customPricedRow?.cost.input).toBe(9.9);
    expect(customPricedRow?.cost.output).toBe(19.8);
  });

  it('adapts Wordless baseUrl per protocol across chat and decision models', async () => {
    const config: ProviderConfig = {
      id: 'wordless',
      name: 'Wordless',
      baseUrl: 'https://newapi.20250230.xyz/v1',
      api: 'openai-completions',
      isCustom: false,
      hasKey: true,
      models: [
        { id: 'gpt-4o', name: 'GPT-4o', capability: 'chat', api: 'openai-completions' },
        { id: 'claude-sonnet', name: 'Claude Sonnet', capability: 'chat', api: 'anthropic-messages' },
        { id: 'gemini-pro', name: 'Gemini Pro', capability: 'chat', api: 'google-generative-ai' },
        {
          id: 'gpt-6-luna',
          name: 'GPT-6 Luna',
          capability: 'classifier',
          api: 'openai-decisions',
          decisionEnabled: true,
        },
        {
          id: 'jev-latest',
          name: 'Jev Latest',
          capability: 'classifier',
          api: 'typesafe-system-one',
          decisionEnabled: true,
        },
      ],
      updatedAt: 0,
    };
    const repository = {
      listProviders: () => [config],
    } as unknown as ModelConfigRepository;
    const runtime = new ModelRuntime(repository, () => 'wl-key');
    const models = await runtime.createModels();

    expect(models.getModel('wordless', 'gpt-4o')?.baseUrl).toBe('https://newapi.20250230.xyz/v1');
    expect(models.getModel('wordless', 'claude-sonnet')?.baseUrl).toBe('https://newapi.20250230.xyz');
    expect(models.getModel('wordless', 'gemini-pro')?.baseUrl).toBe('https://newapi.20250230.xyz/v1beta');
    expect(models.getModelOfType('classifier', 'wordless', 'gpt-6-luna')?.baseUrl).toBe(
      'https://newapi.20250230.xyz/v1',
    );
    expect(models.getModelOfType('classifier', 'wordless', 'jev-latest')?.baseUrl).toBe(
      'https://newapi.20250230.xyz/v1',
    );
  });

  it('isolates chat and classifier registration by capability keyScopes', async () => {
    const config: ProviderConfig = {
      id: 'wordless',
      name: 'Wordless',
      baseUrl: 'https://newapi.20250230.xyz/v1',
      api: 'openai-completions',
      isCustom: false,
      hasKey: true,
      keyScopes: {
        llm: true,
        decision: false,
        image: false,
        video: false,
        voice: false,
      },
      models: [
        { id: 'gpt-4o', name: 'GPT-4o', capability: 'chat', api: 'openai-completions' },
        {
          id: 'gpt-6-luna',
          name: 'GPT-6 Luna',
          capability: 'classifier',
          api: 'openai-decisions',
          decisionEnabled: true,
        },
      ],
      updatedAt: 0,
    };
    const repository = {
      listProviders: () => [config],
    } as unknown as ModelConfigRepository;
    const runtime = new ModelRuntime(repository, (_providerId, scope = 'llm') =>
      scope === 'llm' ? 'llm-key' : '',
    );
    const models = await runtime.createModels();

    expect(models.getModel('wordless', 'gpt-4o')?.id).toBe('gpt-4o');
    expect(models.getModelOfType('classifier', 'wordless', 'gpt-6-luna')).toBeUndefined();
    await expect(
      runtime.classify('wordless', 'gpt-6-luna', { state: { text: 'hi' }, questions: {} }),
    ).rejects.toThrow(
      /Decision 页配置 wordless 的凭证/,
    );
  });

  it('routes OpenAI OAuth models onto openai-responses and resolves OAuth auth in createModels and testProvider', async () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'opc-runtime-oauth-'));
    try {
      const credentials = new FileCredentialStore(path.join(dir, 'credentials.json'));
      await credentials.modify('openai', async () => ({
        type: 'oauth',
        access: 'chatgpt-oauth-access-token',
        refresh: 'chatgpt-oauth-refresh-token',
        expires: Date.now() + 3_600_000,
        clientId: 'client-xyz',
      }));

      const config: ProviderConfig = {
        id: 'openai',
        name: 'OpenAI',
        baseUrl: 'https://api.openai.com/v1',
        api: 'openai-completions',
        isCustom: false,
        hasKey: true,
        models: [{ id: 'gpt-4o', name: 'GPT-4o', capability: 'chat', api: 'openai-completions' }],
        updatedAt: 0,
      };
      const repository = { listProviders: () => [config] } as unknown as ModelConfigRepository;
      let seenAuthHeader = '';
      const network = createNetworkClient({
        fetch: (async (_input, init) => {
          const headers = new Headers(init?.headers);
          seenAuthHeader = headers.get('authorization') ?? '';
          return new Response(JSON.stringify({ data: [{ id: 'gpt-4o' }] }), {
            status: 200,
            headers: { 'content-type': 'application/json' },
          });
        }) as typeof fetch,
      });

      const runtime = new ModelRuntime(repository, () => undefined, credentials, network);
      const models = await runtime.createModels();
      const resolvedModel = models.getModel('openai', 'gpt-4o');
      expect(resolvedModel?.api).toBe('openai-responses');

      const auth = await models.getAuth('openai');
      expect(auth?.auth.apiKey).toBe('chatgpt-oauth-access-token');

      const testResult = await runtime.testProvider(config, 'llm');
      expect(testResult.ok).toBe(true);
      expect(seenAuthHeader).toBe('Bearer chatgpt-oauth-access-token');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('enables anthropic cache_control compat for Claude models behind OpenAI-compatible relays', async () => {
    const config: ProviderConfig = {
      id: 'wordless',
      name: 'Wordless',
      baseUrl: 'https://newapi.20250230.xyz/v1',
      api: 'openai-completions',
      isCustom: false,
      hasKey: true,
      models: [
        { id: 'claude-sonnet-4-6', name: 'Claude Sonnet 4.6', capability: 'chat', api: 'openai-completions' },
        { id: 'gpt-4o', name: 'GPT-4o', capability: 'chat', api: 'openai-completions' },
      ],
      updatedAt: 0,
    };
    const repository = { listProviders: () => [config] } as unknown as ModelConfigRepository;
    const runtime = new ModelRuntime(repository, () => 'wl-key');
    const models = await runtime.createModels();

    const claude = models.getModel('wordless', 'claude-sonnet-4-6') as
      | { compat?: { cacheControlFormat?: string } }
      | undefined;
    const gpt = models.getModel('wordless', 'gpt-4o') as
      | { compat?: { cacheControlFormat?: string } }
      | undefined;

    expect(claude?.compat?.cacheControlFormat).toBe('anthropic');
    expect(gpt?.compat?.cacheControlFormat).toBeUndefined();
  });

  it('applies universal relay session affinity, prompt_cache_key, and DeepSeek compat across any custom relay without provider hardcoding', async () => {
    const configs: ProviderConfig[] = [
      {
        id: 'my-oneapi-relay',
        name: 'My OneAPI Relay',
        baseUrl: 'https://relay.example.com/v1',
        api: 'openai-completions',
        isCustom: true,
        hasKey: true,
        models: [
          { id: 'deepseek-v4.1-flash', name: 'DeepSeek V4.1 Flash', capability: 'chat', api: 'openai-completions' },
          { id: 'gpt-5.4', name: 'GPT-5.4', capability: 'chat', api: 'openai-completions' },
          { id: 'claude-sonnet-4-6', name: 'Claude Sonnet 4.6', capability: 'chat', api: 'openai-completions' },
        ],
        updatedAt: 0,
      },
      {
        id: 'wordless',
        name: 'Wordless',
        baseUrl: 'https://newapi.20250230.xyz/v1',
        api: 'openai-completions',
        isCustom: false,
        hasKey: true,
        models: [
          { id: 'deepseek-v4.1-flash', name: 'DeepSeek V4.1 Flash', capability: 'chat', api: 'openai-completions' },
        ],
        updatedAt: 0,
      },
      {
        id: 'manual-deepseek-direct',
        name: 'Manual DeepSeek Direct',
        baseUrl: 'https://api.deepseek.com/v1',
        api: 'openai-completions',
        isCustom: true,
        hasKey: true,
        models: [
          { id: 'deepseek-chat', name: 'DeepSeek Chat', capability: 'chat', api: 'openai-completions' },
        ],
        updatedAt: 0,
      },
    ];
    const repository = { listProviders: () => configs } as unknown as ModelConfigRepository;
    const runtime = new ModelRuntime(repository, () => 'test-key');
    const models = await runtime.createModels();

    type CompatShape = {
      compat?: {
        sendSessionAffinityHeaders?: boolean;
        promptCacheKeyMode?: string;
        requiresReasoningContentOnAssistantMessages?: boolean;
        cacheControlFormat?: string;
      };
    };

    const customDs = models.getModel('my-oneapi-relay', 'deepseek-v4.1-flash') as CompatShape | undefined;
    const customGpt = models.getModel('my-oneapi-relay', 'gpt-5.4') as CompatShape | undefined;
    const customClaude = models.getModel('my-oneapi-relay', 'claude-sonnet-4-6') as CompatShape | undefined;
    const wordlessDs = models.getModel('wordless', 'deepseek-v4.1-flash') as CompatShape | undefined;
    const directDs = models.getModel('manual-deepseek-direct', 'deepseek-chat') as CompatShape | undefined;

    // Arbitrary custom relay and Wordless receive identical compat defaults.
    expect(customDs?.compat).toEqual({
      sendSessionAffinityHeaders: true,
      promptCacheKeyMode: 'enabled',
      requiresReasoningContentOnAssistantMessages: true,
      supportsLongCacheRetention: false,
      supportsReasoningEffort: false,
    });
    expect(wordlessDs?.compat).toEqual(customDs?.compat);
    expect(customGpt?.compat).toEqual({
      sendSessionAffinityHeaders: true,
      promptCacheKeyMode: 'enabled',
      supportsLongCacheRetention: false,
    });
    expect(customClaude?.compat).toEqual({
      sendSessionAffinityHeaders: true,
      promptCacheKeyMode: 'enabled',
      cacheControlFormat: 'anthropic',
      supportsLongCacheRetention: false,
    });

    // Known strict direct non-OpenAI hosts do not get injected with prompt_cache_key.
    expect(directDs?.compat?.promptCacheKeyMode).toBeUndefined();
    expect(directDs?.compat?.sendSessionAffinityHeaders).toBeUndefined();
    expect(directDs?.compat?.requiresReasoningContentOnAssistantMessages).toBe(true);
  });

  it('registers classifier cost fallback, explicit zero overrides, dual input/output rates, and tiers', async () => {
    const configs: ProviderConfig[] = [
      {
        id: 'typesafe',
        name: 'TypeSafe',
        baseUrl: 'https://api.typesafe.ai/v1',
        api: 'typesafe-system-one',
        isCustom: false,
        hasKey: true,
        models: [
          // Unconfigured prices -> inherits normalized TypeSafe Jev $0.042/M input rate.
          {
            id: 'jev-latest',
            name: 'Jev Latest',
            capability: 'classifier',
            api: 'typesafe-system-one',
            decisionEnabled: true,
          },
        ],
        updatedAt: 0,
      },
      {
        id: 'openai',
        name: 'OpenAI',
        baseUrl: 'https://api.openai.com/v1',
        api: 'openai-decisions',
        isCustom: false,
        hasKey: true,
        models: [
          {
            id: 'gpt-6-luna',
            name: 'GPT-6 Luna',
            capability: 'classifier',
            api: 'openai-decisions',
            decisionEnabled: true,
          },
          {
            id: 'custom-dual-decision',
            name: 'Custom Dual',
            capability: 'classifier',
            api: 'openai-decisions',
            inputUsdPerM: 0.25,
            outputUsdPerM: 0.75,
            cacheReadUsdPerM: 0.05,
            cacheWriteUsdPerM: 0.1,
            decisionEnabled: true,
          },
          {
            id: 'free-local-mock',
            name: 'Free Explicit Zero',
            capability: 'classifier',
            api: 'typesafe-system-one',
            inputUsdPerM: 0,
            outputUsdPerM: 0,
            cacheReadUsdPerM: 0,
            cacheWriteUsdPerM: 0,
            decisionEnabled: true,
          },
        ],
        updatedAt: 0,
      },
    ];
    const repository = { listProviders: () => configs } as unknown as ModelConfigRepository;
    const runtime = new ModelRuntime(repository, () => 'test-key');
    const models = await runtime.createModels();

    expect(models.getModelOfType('classifier', 'typesafe', 'jev-latest')?.cost).toEqual({
      input: 0.042,
      output: 0,
      cacheRead: 0,
      cacheWrite: 0,
    });
    expect(models.getModelOfType('classifier', 'openai', 'gpt-6-luna')?.cost).toEqual({
      input: 0.1,
      output: 0,
      cacheRead: 0.1,
      cacheWrite: 0.1,
      tiers: [
        {
          inputTokensAbove: 272_000,
          input: 0.2,
          output: 0,
          cacheRead: 0.2,
          cacheWrite: 0.2,
        },
      ],
    });
    expect(models.getModelOfType('classifier', 'openai', 'custom-dual-decision')?.cost).toEqual({
      input: 0.25,
      output: 0.75,
      cacheRead: 0.05,
      cacheWrite: 0.1,
    });
    expect(models.getModelOfType('classifier', 'openai', 'free-local-mock')?.cost).toEqual({
      input: 0,
      output: 0,
      cacheRead: 0,
      cacheWrite: 0,
    });
  });

  it('registers multiple chat protocols under one custom relay and adapts baseUrl per overridden model protocol', async () => {
    const configs: ProviderConfig[] = [
      {
        id: 'custom-newapi',
        name: 'My NewAPI',
        baseUrl: 'https://my-newapi.example/v1',
        api: 'openai-completions',
        isCustom: true,
        hasKey: true,
        models: [
          { id: 'deepseek-v4.1-flash', name: 'DeepSeek V4.1 Flash', capability: 'chat', api: 'openai-completions' },
          { id: 'gpt-6.2-sol', name: 'GPT-6.2 Sol', capability: 'chat', api: 'openai-responses' },
          { id: 'claude-sonnet-4-6', name: 'Claude Sonnet 4.6', capability: 'chat', api: 'anthropic-messages' },
          { id: 'gemini-3.8-flash', name: 'Gemini 3.8 Flash', capability: 'chat', api: 'google-generative-ai' },
        ],
        updatedAt: 0,
      },
      {
        id: 'custom-root-relay',
        name: 'Root Relay',
        baseUrl: 'https://root-relay.example',
        api: 'anthropic-messages',
        isCustom: true,
        hasKey: true,
        models: [
          { id: 'claude-opus-4-6', name: 'Claude Opus 4.6', capability: 'chat', api: 'anthropic-messages' },
          { id: 'deepseek-v4-pro', name: 'DeepSeek V4 Pro', capability: 'chat', api: 'openai-completions' },
        ],
        updatedAt: 0,
      },
    ];
    const repository = { listProviders: () => configs } as unknown as ModelConfigRepository;
    const runtime = new ModelRuntime(repository, () => 'relay-key');
    const models = await runtime.createModels();

    const ds = models.getModel('custom-newapi', 'deepseek-v4.1-flash');
    const gpt = models.getModel('custom-newapi', 'gpt-6.2-sol');
    const claude = models.getModel('custom-newapi', 'claude-sonnet-4-6');
    const gemini = models.getModel('custom-newapi', 'gemini-3.8-flash');

    expect(ds).toMatchObject({ api: 'openai-completions', baseUrl: 'https://my-newapi.example/v1' });
    expect(gpt).toMatchObject({ api: 'openai-responses', baseUrl: 'https://my-newapi.example/v1' });
    expect(claude).toMatchObject({ api: 'anthropic-messages', baseUrl: 'https://my-newapi.example' });
    expect(gemini).toMatchObject({ api: 'google-generative-ai', baseUrl: 'https://my-newapi.example/v1beta' });

    expect(models.getModel('custom-root-relay', 'claude-opus-4-6')).toMatchObject({
      api: 'anthropic-messages',
      baseUrl: 'https://root-relay.example',
    });
    expect(models.getModel('custom-root-relay', 'deepseek-v4-pro')).toMatchObject({
      api: 'openai-completions',
      baseUrl: 'https://root-relay.example/v1',
    });
  });

  it('propagates thinkingLevelMap and safe protocol compat to built-in and custom third-party relays across completions, responses, and anthropic APIs', async () => {
    const configs: ProviderConfig[] = [
      {
        id: 'custom-oneapi',
        name: 'Custom OneAPI',
        baseUrl: 'https://relay.custom-oneapi.test/v1',
        api: 'openai-completions',
        isCustom: true,
        hasKey: true,
        models: [
          { id: 'claude-sonnet-4-6', name: 'Claude Sonnet 4.6', capability: 'chat', api: 'openai-completions' },
          { id: 'deepseek-reasoner', name: 'DeepSeek Reasoner', capability: 'chat', api: 'openai-completions' },
          { id: 'gpt-5.4', name: 'GPT-5.4', capability: 'chat', api: 'openai-responses' },
          { id: 'claude-opus-4-6', name: 'Claude Opus 4.6', capability: 'chat', api: 'anthropic-messages' },
        ],
        updatedAt: 0,
      },
      {
        id: 'anthropic',
        name: 'Anthropic Official',
        baseUrl: 'https://api.anthropic.com',
        api: 'anthropic-messages',
        isCustom: false,
        hasKey: true,
        models: [
          { id: 'claude-sonnet-4-6', name: 'Claude Sonnet 4.6', capability: 'chat', api: 'anthropic-messages' },
        ],
        updatedAt: 0,
      },
    ];
    const repository = { listProviders: () => configs } as unknown as ModelConfigRepository;
    const runtime = new ModelRuntime(repository, () => 'relay-key');
    const models = await runtime.createModels();

    const relayClaude = models.getModel('custom-oneapi', 'claude-sonnet-4-6') as unknown as {
      compat?: Record<string, unknown>;
      thinkingLevelMap?: Record<string, string | null>;
    };
    expect(relayClaude.compat).toMatchObject({
      cacheControlFormat: 'anthropic',
      sendSessionAffinityHeaders: true,
      promptCacheKeyMode: 'enabled',
      supportsLongCacheRetention: false,
    });

    const relayDeepSeek = models.getModel('custom-oneapi', 'deepseek-reasoner') as unknown as {
      compat?: Record<string, unknown>;
    };
    expect(relayDeepSeek.compat).toMatchObject({
      requiresReasoningContentOnAssistantMessages: true,
      sendSessionAffinityHeaders: true,
      promptCacheKeyMode: 'enabled',
      supportsLongCacheRetention: false,
    });

    const relayResponses = models.getModel('custom-oneapi', 'gpt-5.4') as unknown as {
      compat?: Record<string, unknown>;
      thinkingLevelMap?: Record<string, string | null>;
    };
    expect(relayResponses.compat).toMatchObject({
      promptCacheKeyMode: 'enabled',
      supportsLongCacheRetention: false,
    });

    const relayAnthropic = models.getModel('custom-oneapi', 'claude-opus-4-6') as unknown as {
      compat?: Record<string, unknown>;
    };
    expect(relayAnthropic.compat?.supportsLongCacheRetention).toBe(false);

    // Built-in provider preserves pi-ai's thinkingLevelMap without forcing long-retention off.
    const officialClaude = models.getModel('anthropic', 'claude-sonnet-4-6') as unknown as {
      compat?: Record<string, unknown>;
      thinkingLevelMap?: Record<string, string | null>;
    };
    expect(officialClaude.compat?.supportsLongCacheRetention).not.toBe(false);
    // At least one of the known reasoning models in pi-ai carries a thinkingLevelMap; verify propagation when present.
    const { getBuiltinModels } = await import('@earendil-works/pi-ai/providers/all');
    const builtinOfficial = (getBuiltinModels('anthropic' as never) as unknown as Array<{
      id: string;
      thinkingLevelMap?: Record<string, string | null>;
    }>).find((m) => m.id === 'claude-sonnet-4-6');
    if (builtinOfficial?.thinkingLevelMap) {
      expect(officialClaude.thinkingLevelMap).toEqual(builtinOfficial.thinkingLevelMap);
    }
  });

  it('infers reasoning=true for Wordless catalog and newly released point-version reasoning models without overriding explicit false', async () => {
    const configs: ProviderConfig[] = [
      {
        id: 'wordless',
        name: 'Wordless',
        baseUrl: 'https://newapi.example/v1',
        api: 'openai-completions',
        isCustom: false,
        hasKey: true,
        models: [
          { id: 'kimi-k3.2-flash', name: 'kimi-k3.2-flash', capability: 'chat', contextWindow: 1_048_576 },
          { id: 'deepseek-v4.2-flash', name: 'deepseek-v4.2-flash', capability: 'chat', contextWindow: 1_000_000 },
          { id: 'custom-non-reasoning-v1', name: 'NonReasoning', capability: 'chat', contextWindow: 128_000 },
          { id: 'kimi-k3.9-explicit-off', name: 'ExplicitOff', capability: 'chat', reasoning: false, contextWindow: 128_000 },
        ],
        updatedAt: 0,
      },
    ];
    const repository = { listProviders: () => configs } as unknown as ModelConfigRepository;
    const runtime = new ModelRuntime(repository, () => 'wordless-key');
    const models = await runtime.createModels();

    expect(models.getModel('wordless', 'kimi-k3.2-flash')?.reasoning).toBe(true);
    expect(models.getModel('wordless', 'deepseek-v4.2-flash')?.reasoning).toBe(true);
    expect(models.getModel('wordless', 'custom-non-reasoning-v1')?.reasoning).toBe(false);
    expect(models.getModel('wordless', 'kimi-k3.9-explicit-off')?.reasoning).toBe(false);
  });
});

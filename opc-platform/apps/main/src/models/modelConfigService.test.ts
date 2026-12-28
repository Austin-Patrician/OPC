import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { openCompanyDatabase, type CompanyDatabase } from '../data/companyDatabase';
import { FileCredentialStore } from './credentialStore';
import { ModelConfigService } from './modelConfigService';

/**
 * A refresh only knows the ids the endpoint returns. Everything the user typed
 * (prices, context windows, capability, hand-added models) must survive it, and
 * the merged list has to come back in the result so the settings table repaints
 * without a remount.
 */
let dir: string;
let db: CompanyDatabase;
let service: ModelConfigService;

beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), 'opc-models-'));
  db = openCompanyDatabase(path.join(dir, 'company.db'));
  service = new ModelConfigService(db);
});

afterEach(() => {
  db.close();
  rmSync(dir, { recursive: true, force: true });
});

describe('ModelConfigService.refreshModels', () => {  it('merges the fetched ids with the stored pricing and manual models', async () => {
    service.saveProvider({
      id: 'custom-relay',
      name: 'Custom relay',
      baseUrl: 'https://relay.test/v1',
      api: 'openai-completions',
      isCustom: true,
    });
    service.setModels('custom-relay', [
      {
        id: 'relay-a',
        name: 'Relay A',
        capability: 'chat',
        contextWindow: 128_000,
        inputUsdPerM: 1.5,
        outputUsdPerM: 3,
      },
      { id: 'manual-only', name: 'Manual only', capability: 'chat' },
    ]);

    service.runtime.testProvider = async () => ({
      ok: true,
      message: 'ok',
      models: [
        { id: 'relay-a', name: 'relay-a', capability: 'chat' },
        { id: 'relay-b', name: 'relay-b', capability: 'chat' },
      ],
    });

    const result = await service.refreshModels('custom-relay');

    expect(result.ok).toBe(true);
    expect(result.added).toEqual(['relay-b']);

    const provider = result.providers.find((entry) => entry.id === 'custom-relay');
    expect(provider?.models.map((model) => model.id).sort()).toEqual([
      'manual-only',
      'relay-a',
      'relay-b',
    ]);

    const relayA = provider?.models.find((model) => model.id === 'relay-a');
    expect(relayA).toMatchObject({
      name: 'Relay A',
      contextWindow: 128_000,
      inputUsdPerM: 1.5,
      outputUsdPerM: 3,
    });
  });

  it('fills vision from the built-in catalogue when the endpoint only lists ids', async () => {
    service.saveProvider({
      id: 'openai',
      name: 'OpenAI',
      baseUrl: 'https://api.openai.com/v1',
      api: 'openai-completions',
      isCustom: false,
    });
    service.setModels('openai', [{ id: 'gpt-4o', name: 'GPT-4o', capability: 'chat' }]);

    service.runtime.testProvider = async () => ({
      ok: true,
      message: 'ok',
      models: [{ id: 'gpt-4o', name: 'gpt-4o', capability: 'chat' }],
    });

    const result = await service.refreshModels('openai');
    const model = result.providers
      .find((entry) => entry.id === 'openai')
      ?.models.find((entry) => entry.id === 'gpt-4o');

    expect(model?.vision).toBe(true);
  });
});

describe('ModelConfigService.setModels', () => {
  it('keeps capability flags, api and cache prices', () => {
    service.saveProvider({
      id: 'custom-relay',
      name: 'Custom relay',
      baseUrl: 'https://relay.test/v1',
      api: 'openai-completions',
      isCustom: true,
    });
    service.setModels('custom-relay', [
      {
        id: 'vision-model',
        name: 'Vision model',
        capability: 'chat',
        api: 'openai-completions',
        contextWindow: 64_000,
        vision: true,
        reasoning: true,
        cacheReadUsdPerM: 0.1,
        cacheWriteUsdPerM: 0.2,
      },
    ]);

    expect(service.listProviders().find((entry) => entry.id === 'custom-relay')?.models).toEqual([
      expect.objectContaining({
        id: 'vision-model',
        api: 'openai-completions',
        vision: true,
        reasoning: true,
        cacheReadUsdPerM: 0.1,
        cacheWriteUsdPerM: 0.2,
      }),
    ]);
  });

  it('keeps the image/voice switches across a later save', () => {
    service.saveProvider({
      id: 'custom-relay',
      name: 'Custom relay',
      baseUrl: 'https://relay.test/v1',
      api: 'openai-completions',
      isCustom: true,
    });
    service.setModels('custom-relay', [
      {
        id: 'image-1',
        name: 'Image 1',
        capability: 'image',
        api: 'openai-images',
        imageEnabled: true,
      },
      {
        id: 'asr-1',
        name: 'ASR 1',
        capability: 'asr',
        api: 'openai-audio',
        voiceEnabled: true,
      },
    ]);
    // A price/name edit from the settings table re-sends the rows without the
    // switches; they must survive.
    service.setModels('custom-relay', [
      { id: 'image-1', name: 'Image 1 renamed', capability: 'image', api: 'openai-images' },
      { id: 'asr-1', name: 'ASR 1', capability: 'asr', api: 'openai-audio' },
    ]);

    const models = service.listProviders().find((entry) => entry.id === 'custom-relay')?.models ?? [];
    expect(models.find((model) => model.id === 'image-1')).toMatchObject({
      name: 'Image 1 renamed',
      imageEnabled: true,
    });
    expect(models.find((model) => model.id === 'asr-1')).toMatchObject({ voiceEnabled: true });
  });

  it('keeps the videoEnabled switch across a later save', () => {
    service.saveProvider({
      id: 'kling',
      name: 'Kling',
      baseUrl: 'https://api.klingai.com',
      api: 'kling-video',
      isCustom: true,
      scope: 'video',
    });
    service.addModel('kling', {
      id: 'kling-3.0',
      name: 'Kling 3.0',
      capability: 'video',
      api: 'kling-video',
      usdPerSecond: 0.112,
    });
    service.setModels('kling', [
      { id: 'kling-3.0', name: 'Kling 3.0 Pro', capability: 'video', api: 'kling-video' },
    ]);

    expect(
      service.listProviders().find((entry) => entry.id === 'kling')?.models[0],
    ).toMatchObject({ name: 'Kling 3.0 Pro', videoEnabled: true, usdPerSecond: 0.112 });

    service.setDefault('video', { providerId: 'kling', modelId: 'kling-3.0' });
    expect(service.getDefaults().video).toEqual({ providerId: 'kling', modelId: 'kling-3.0' });
    service.removeProvider('kling');
    expect(service.getDefaults().video).toBeNull();
  });

  it('keeps a chat model switched off across a price save', () => {
    service.saveProvider({
      id: 'custom-relay',
      name: 'Custom relay',
      baseUrl: 'https://relay.test/v1',
      api: 'openai-completions',
      isCustom: true,
    });
    service.setModels('custom-relay', [
      { id: 'chat-1', name: 'Chat 1', capability: 'chat', chatEnabled: false },
    ]);
    // The price editor re-sends the row without the flag.
    service.setModels('custom-relay', [
      { id: 'chat-1', name: 'Chat 1', capability: 'chat', inputUsdPerM: 1.5 },
    ]);

    expect(service.listProviders().find((entry) => entry.id === 'custom-relay')?.models[0]).toMatchObject({
      chatEnabled: false,
      inputUsdPerM: 1.5,
    });
  });

  it('does not erase flags when a later save omits them', () => {
    service.saveProvider({
      id: 'custom-relay',
      name: 'Custom relay',
      baseUrl: 'https://relay.test/v1',
      api: 'openai-completions',
      isCustom: true,
    });
    service.setModels('custom-relay', [
      { id: 'vision-model', name: 'Vision', capability: 'chat', vision: true },
    ]);
    service.setModels('custom-relay', [
      { id: 'vision-model', name: 'Vision renamed', capability: 'chat' },
    ]);

    expect(
      service.listProviders().find((entry) => entry.id === 'custom-relay')?.models[0],
    ).toMatchObject({ name: 'Vision renamed', vision: true });
  });
});

describe('ModelConfigService.addModel', () => {
  it('stores the price columns typed in the table row', () => {
    service.saveProvider({
      id: 'custom-relay',
      name: 'Custom relay',
      baseUrl: 'https://relay.test/v1',
      api: 'openai-completions',
      isCustom: true,
    });

    service.addModel('custom-relay', {
      id: 'relay-hand-made',
      name: 'Hand made',
      contextWindow: 64_000,
      inputUsdPerM: 0.25,
      outputUsdPerM: 1.75,
      cacheReadUsdPerM: 0.05,
      cacheWriteUsdPerM: 0.5,
    });

    expect(service.listProviders().find((entry) => entry.id === 'custom-relay')?.models).toEqual([
      {
        id: 'relay-hand-made',
        name: 'Hand made',
        api: 'openai-completions',
        capability: 'chat',
        contextWindow: 64_000,
        inputUsdPerM: 0.25,
        outputUsdPerM: 1.75,
        cacheReadUsdPerM: 0.05,
        cacheWriteUsdPerM: 0.5,
      },
    ]);
  });

  it('enables a hand-added voice model for its feature', () => {
    service.saveProvider({
      id: 'custom-relay',
      name: 'Custom relay',
      baseUrl: 'https://relay.test/v1',
      api: 'openai-completions',
      isCustom: true,
    });

    service.addModel('custom-relay', {
      id: 'asr-1',
      name: 'ASR 1',
      api: 'openai-audio',
      capability: 'asr',
    });

    expect(service.listProviders().find((entry) => entry.id === 'custom-relay')?.models[0]).toMatchObject({
      id: 'asr-1',
      capability: 'asr',
      voiceEnabled: true,
    });
  });

  it('stores an explicit image capability (Image page import)', () => {
    service.saveProvider({
      id: 'custom-relay',
      name: 'Custom relay',
      baseUrl: 'https://relay.test/v1',
      api: 'openai-completions',
      isCustom: true,
    });

    service.addModel('custom-relay', {
      id: 'relay/image-1',
      name: 'Image 1',
      api: 'openai-images',
      capability: 'image',
    });

    expect(service.listProviders().find((entry) => entry.id === 'custom-relay')?.models[0]).toMatchObject({
      id: 'relay/image-1',
      capability: 'image',
      api: 'openai-images',
    });
  });
});

describe('ModelConfigService provider icon', () => {
  const base = {
    id: 'custom-relay',
    name: 'Custom relay',
    baseUrl: 'https://relay.test/v1',
    api: 'openai-completions',
    isCustom: true,
  };

  it('keeps a chosen icon when a later save does not mention it', () => {
    service.saveProvider({ ...base, icon: 'openai' });
    // Base-URL edits and other internal saves omit `icon`; they must not clear it.
    service.saveProvider({ ...base, baseUrl: 'https://relay.test/v2' });

    const provider = service.listProviders().find((entry) => entry.id === 'custom-relay');
    expect(provider?.icon).toBe('openai');
    expect(provider?.baseUrl).toBe('https://relay.test/v2');
  });

  it('clears the icon when an empty value is sent on purpose', () => {
    service.saveProvider({ ...base, icon: 'openai' });
    service.saveProvider({ ...base, icon: '' });

    expect(service.listProviders().find((entry) => entry.id === 'custom-relay')?.icon).toBeUndefined();
  });
});

describe('ModelConfigService provider scope', () => {
  const decisionRelay = {
    id: 'decision-relay',
    name: 'Decision relay',
    baseUrl: 'https://jev.test/v1',
    api: 'typesafe-system-one',
    isCustom: true,
    scope: 'decision' as const,
  };

  it('stores the owning page and keeps it across ordinary saves', () => {
    service.saveProvider(decisionRelay);
    // Saving a Base URL from the page omits `scope`; the row must stay Decision-owned.
    service.saveProvider({ ...decisionRelay, scope: undefined, baseUrl: 'https://jev.test/v2' });

    const provider = service.listProviders().find((entry) => entry.id === 'decision-relay');
    expect(provider?.scope).toBe('decision');
    expect(provider?.baseUrl).toBe('https://jev.test/v2');
  });

  it('defaults to the LLM page', () => {
    service.saveProvider({
      id: 'chat-relay',
      name: 'Chat relay',
      baseUrl: 'https://relay.test/v1',
      api: 'openai-completions',
      isCustom: true,
    });

    expect(service.listProviders().find((entry) => entry.id === 'chat-relay')?.scope).toBe('llm');
  });
});

describe('ModelConfigService.setDefault', () => {
  it('keeps the Router model separate from the execution default', () => {
    service.setDefault('llm', { providerId: 'openai', modelId: 'gpt-5.5' });
    service.setDefault('router', { providerId: 'deepseek', modelId: 'chat' });

    const defaults = service.getDefaults();
    expect(defaults.llm).toEqual({ providerId: 'openai', modelId: 'gpt-5.5' });
    expect(defaults.router).toEqual({ providerId: 'deepseek', modelId: 'chat' });

    // 清空 Router 那一档只影响它自己：执行体仍然用主模型。
    service.setDefault('router', null);
    expect(service.getDefaults().router).toBeNull();
    expect(service.getDefaults().llm).toEqual({ providerId: 'openai', modelId: 'gpt-5.5' });
  });

  it('deletes the Router default together with the provider it pointed at', () => {
    service.saveProvider({
      id: 'router-relay',
      name: 'Router relay',
      baseUrl: 'https://router.test/v1',
      api: 'openai-completions',
      isCustom: true,
    });
    service.setDefault('router', { providerId: 'router-relay', modelId: 'small-1' });

    service.removeProvider('router-relay');

    // 留着一个指向已删 provider 的默认值，下一轮调度会解析失败而不是回退。
    expect(service.getDefaults().router).toBeNull();
  });

  it('stores dedicated translation model separately and clears it when its provider is removed', () => {
    service.saveProvider({
      id: 'trans-relay',
      name: 'Translate relay',
      baseUrl: 'https://trans.test/v1',
      api: 'openai-completions',
      isCustom: true,
    });
    service.setDefault('llm', { providerId: 'openai', modelId: 'gpt-5.5' });
    service.setDefault('translation', { providerId: 'trans-relay', modelId: 'fast-mini' });

    expect(service.getDefaults().translation).toEqual({
      providerId: 'trans-relay',
      modelId: 'fast-mini',
    });

    service.removeProvider('trans-relay');
    expect(service.getDefaults().translation).toBeNull();
    expect(service.getDefaults().llm).toEqual({ providerId: 'openai', modelId: 'gpt-5.5' });
  });
});

describe('ModelConfigService router thinking', () => {
  it('没单独配时默认使用 low（全局为 off/minimal 时跟随全局）', () => {
    service.setThinking('high');
    expect(service.getRouterThinking()).toBe('low');

    service.setThinking('minimal');
    expect(service.getRouterThinking()).toBe('minimal');

    service.setThinking('off');
    expect(service.getRouterThinking()).toBe('off');
  });

  it('单独配了之后只影响 Router，不改全局', () => {
    service.setThinking('high');
    service.setRouterThinking('medium');

    expect(service.getRouterThinking()).toBe('medium');
    expect(service.getThinking()).toBe('high');
  });

  it('非法值不会写进库：退回默认 Router 档位', () => {
    service.setThinking('medium');
    expect(service.setRouterThinking('turbo')).toBe('low');
    expect(service.getRouterThinking()).toBe('low');
  });

  it('null = 清掉覆盖：Router 回到极速默认，全局回到系统默认', () => {
    service.setThinking('high');
    service.setRouterThinking('high');
    expect(service.setRouterThinking(null)).toBe('low');

    service.setThinking(null);
    expect(service.getThinking()).toBe('medium');
    expect(service.getRouterThinking()).toBe('low');
  });
});

describe('ModelConfigService.removeProvider', () => {
  const relay = {
    id: 'decision-relay',
    name: 'Decision relay',
    baseUrl: 'https://jev.test/v1',
    api: 'typesafe-system-one',
    isCustom: true,
    scope: 'decision' as const,
  };

  it('deletes a custom provider and clears a default that pointed at it', () => {
    service.saveProvider(relay);
    service.setDefault('decision', { providerId: 'decision-relay', modelId: 'jev-latest' });

    service.removeProvider('decision-relay');

    expect(service.listProviders().some((entry) => entry.id === 'decision-relay')).toBe(false);
    // A dangling default would make every classify fail instead of falling back.
    expect(service.getDefaults().decision).toBeNull();
  });

  it('leaves other roles untouched when they point elsewhere', () => {
    service.saveProvider(relay);
    service.setDefault('llm', { providerId: 'openai', modelId: 'gpt-5.5' });
    service.setDefault('decision', { providerId: 'decision-relay', modelId: 'jev-latest' });

    service.removeProvider('decision-relay');

    expect(service.getDefaults().llm).toEqual({ providerId: 'openai', modelId: 'gpt-5.5' });
    expect(service.getDefaults().decision).toBeNull();
  });

  it('still refuses to delete a built-in provider', () => {
    expect(() => service.removeProvider('openai')).toThrow(/内置/);
    expect(() => service.removeProvider('wordless')).toThrow(/内置提供商不可删除/);
  });

  it('seeds Wordless first as undeletable, locks it against custom saves, and backfills upgraded DBs', () => {
    const wordless = service.listProviders()[0];
    expect(wordless).toMatchObject({
      id: 'wordless',
      name: 'Wordless',
      baseUrl: 'https://newapi.20250230.xyz/v1',
      api: 'openai-completions',
      isCustom: false,
      scope: 'llm',
    });
    expect(wordless?.models.some((model) => model.capability === 'chat')).toBe(true);

    // Even if a caller submits isCustom: true or scope: 'decision', Wordless stays locked.
    service.saveProvider({
      id: 'wordless',
      name: 'Wordless',
      baseUrl: 'https://newapi.20250230.xyz',
      api: 'openai-completions',
      isCustom: true,
      scope: 'decision',
    });
    expect(service.listProviders()[0]).toMatchObject({ isCustom: false, scope: 'llm' });

    // Simulate an existing DB created before Wordless existed.
    const upgradeDir = mkdtempSync(path.join(tmpdir(), 'opc-wordless-upgrade-'));
    const upgradeDb = openCompanyDatabase(path.join(upgradeDir, 'company.db'));
    try {
      upgradeDb
        .prepare(
          `INSERT INTO model_provider (id, name, base_url, api, is_custom, scope, models, created_at, updated_at)
           VALUES ('legacy-openai', 'OpenAI', 'https://api.openai.com/v1', 'openai-completions', 0, 'llm', '[]', 1, 1)`,
        )
        .run();
      const upgraded = new ModelConfigService(upgradeDb);
      const providers = upgraded.listProviders();
      expect(providers[0]).toMatchObject({
        id: 'wordless',
        name: 'Wordless',
        baseUrl: 'https://newapi.20250230.xyz/v1',
        isCustom: false,
      });
      expect(providers.some((entry) => entry.id === 'legacy-openai')).toBe(true);
    } finally {
      upgradeDb.close();
      rmSync(upgradeDir, { recursive: true, force: true });
    }

    // Simulate an existing Wordless row created with an older minimal active subset:
    // newly shipped models are appended while user toggles and pricing remain intact.
    service.setModels('wordless', [
      {
        id: 'gpt-6.2-sol',
        name: 'GPT-6.2 Sol Custom',
        capability: 'chat',
        api: 'openai-completions',
        chatEnabled: false,
      },
    ]);
    service.setModelPricing('wordless', 'gpt-6.2-sol', {
      input: 9.9,
      output: 19.8,
      cacheRead: 0,
      cacheWrite: 0,
    });
    const restarted = new ModelConfigService(db);
    const synced = restarted.listProviders().find((entry) => entry.id === 'wordless');
    expect(synced?.models.find((model) => model.id === 'gpt-6.2-sol')).toMatchObject({
      name: 'GPT-6.2 Sol Custom',
      chatEnabled: false,
      inputUsdPerM: 9.9,
    });
    expect(synced?.models.map((model) => model.id)).toEqual(
      expect.arrayContaining([
        'deepseek-v4-pro',
        'kimi-k3.1-pro',
        'grok-4.7',
        'grok-4.6',
        'claude-opus-5-5',
        'gpt-6.2-sol',
        'gpt-5.6-sol',
        'gemini-3.8-flash',
      ]),
    );

    // Simulate upgrading an older DB that already seeded retired starter rows (including revision 2):
    // retired starter IDs and any dangling default pointers are pruned once, while custom entries stay intact.
    const pruneDir = mkdtempSync(path.join(tmpdir(), 'opc-wordless-prune-'));
    const pruneDb = openCompanyDatabase(path.join(pruneDir, 'company.db'));
    try {
      const legacyModels = JSON.stringify([
        {
          id: 'gpt-6.2-sol',
          name: 'User Custom Sol',
          capability: 'chat',
          api: 'openai-completions',
          chatEnabled: false,
        },
        { id: 'custom-org-model', name: 'Org Internal', capability: 'chat', api: 'openai-completions', chatEnabled: true },
        { id: 'gpt-4o', name: 'GPT-4o', capability: 'chat', api: 'openai-completions', chatEnabled: true },
        { id: 'gpt-5.5', name: 'GPT-5.5', capability: 'chat', api: 'openai-completions', chatEnabled: true },
        { id: 'gpt-6-cyber', name: 'GPT-6 Cyber', capability: 'chat', api: 'openai-completions', chatEnabled: true },
        {
          id: 'gpt-daybreak-red-latest',
          name: 'Daybreak Red',
          capability: 'chat',
          api: 'openai-completions',
          chatEnabled: true,
        },
        { id: 'gpt-5.6-cyber', name: 'GPT-5.6 Cyber', capability: 'chat', api: 'openai-completions', chatEnabled: true },
        {
          id: 'gemini-pro-latest',
          name: 'Gemini Pro Latest',
          capability: 'chat',
          api: 'openai-completions',
          chatEnabled: true,
        },
        {
          id: 'gemini-flash-latest',
          name: 'Gemini Flash Latest',
          capability: 'chat',
          api: 'openai-completions',
          chatEnabled: true,
        },
        {
          id: 'gemini-2.5-flash',
          name: 'Gemini 2.5 Flash',
          capability: 'chat',
          api: 'openai-completions',
          chatEnabled: true,
        },
        { id: 'grok-4.5', name: 'Grok 4.5', capability: 'chat', api: 'openai-completions', chatEnabled: true },
        { id: 'mimo-v2.6-pro', name: 'MiMo-V2.6-Pro', capability: 'chat', api: 'openai-completions', chatEnabled: true },
        { id: 'mimo-v2.6-flash', name: 'MiMo-V2.6-Flash', capability: 'chat', api: 'openai-completions', chatEnabled: true },
        { id: 'deepseek-chat', name: 'DeepSeek Chat', capability: 'chat', api: 'openai-completions', chatEnabled: true },
        {
          id: 'deepseek-flash',
          name: 'DeepSeek V4.1 Flash (Official)',
          capability: 'chat',
          api: 'openai-completions',
          chatEnabled: true,
        },
        {
          id: 'deepseek-v4-pro-0813',
          name: 'DeepSeek V4 Pro 0813',
          capability: 'chat',
          api: 'openai-completions',
          chatEnabled: true,
        },
        {
          id: 'deepseek-reasoner',
          name: 'DeepSeek Reasoner',
          capability: 'chat',
          api: 'openai-completions',
          chatEnabled: true,
        },
        { id: 'kimi-k2.6', name: 'Kimi K2.6', capability: 'chat', api: 'openai-completions', chatEnabled: true },
        {
          id: 'kimi-k2.7-code',
          name: 'Kimi K2.7 Code',
          capability: 'chat',
          api: 'openai-completions',
          chatEnabled: true,
        },
        { id: 'qwen4-max', name: 'Qwen4 Max', capability: 'chat', api: 'openai-completions', chatEnabled: true },
        { id: 'qwen3.8-max', name: 'Qwen3.8 Max', capability: 'chat', api: 'openai-completions', chatEnabled: true },
        { id: 'qwen3.8-flash', name: 'Qwen3.8 Flash', capability: 'chat', api: 'openai-completions', chatEnabled: true },
        { id: 'qwen3.7-max', name: 'Qwen3.7 Max', capability: 'chat', api: 'openai-completions', chatEnabled: true },
        { id: 'qwen3.6-plus', name: 'Qwen3.6 Plus', capability: 'chat', api: 'openai-completions', chatEnabled: true },
        { id: 'glm-5.2', name: 'GLM-5.2', capability: 'chat', api: 'openai-completions', chatEnabled: true },
        { id: 'gpt-6-luna', name: 'GPT-6 Luna', capability: 'chat', api: 'openai-completions', chatEnabled: true },
        { id: 'gpt-image-1', name: 'GPT Image 1', capability: 'image', api: 'openai-images', imageEnabled: true },
        {
          id: 'gemini-2.5-flash-image',
          name: 'Nano Banana',
          capability: 'image',
          api: 'google-images',
          imageEnabled: true,
        },
        {
          id: 'gemini-3-pro-image',
          name: 'Nano Banana Pro',
          capability: 'image',
          api: 'google-images',
          imageEnabled: true,
        },
        {
          id: 'gemini-3.1-flash-image',
          name: 'Nano Banana 2',
          capability: 'image',
          api: 'google-images',
          imageEnabled: true,
        },
        {
          id: 'gemini-nano-banana-2.1',
          name: 'Nano Banana 2.1',
          capability: 'image',
          api: 'google-images',
          imageEnabled: true,
        },
      ]);
      pruneDb
        .prepare(
          `INSERT INTO model_provider (id, name, base_url, api, is_custom, scope, models, created_at, updated_at)
           VALUES ('wordless', 'Wordless', 'https://newapi.20250230.xyz/v1', 'openai-completions', 0, 'llm', ?, 1, 1)`,
        )
        .run(legacyModels);
      const insertSetting = pruneDb.prepare(
        `INSERT INTO app_setting (key, value, updated_at) VALUES (?, ?, 1)`,
      );
      insertSetting.run('wordless.starterRevision', '2');
      insertSetting.run('default.llm', 'wordless::gpt-6-cyber');
      insertSetting.run('default.image', 'wordless::gpt-image-1');
      insertSetting.run('default.decision', 'wordless::gpt-6-luna');

      const upgraded = new ModelConfigService(pruneDb);
      const upgradedWordless = upgraded.listProviders().find((entry) => entry.id === 'wordless');
      const upgradedIds = upgradedWordless?.models.map((model) => model.id) ?? [];
      expect(upgradedWordless?.models.find((model) => model.id === 'gpt-6.2-sol')).toMatchObject({
        name: 'User Custom Sol',
        chatEnabled: false,
      });
      expect(upgradedIds).toEqual(
        expect.arrayContaining(['custom-org-model', 'gpt-5.6-sol', 'gemini-3.8-flash', 'grok-4.6', 'grok-4.7']),
      );
      for (const retiredId of [
        'gpt-4o',
        'gpt-5.5',
        'gpt-6-cyber',
        'gpt-daybreak-red-latest',
        'gpt-5.6-cyber',
        'gemini-pro-latest',
        'gemini-flash-latest',
        'gemini-2.5-flash',
        'grok-4.5',
        'mimo-v2.6-pro',
        'mimo-v2.6-flash',
        'deepseek-chat',
        'deepseek-flash',
        'deepseek-v4-pro-0813',
        'deepseek-reasoner',
        'kimi-k2.6',
        'kimi-k2.7-code',
        'qwen4-max',
        'qwen3.8-max',
        'qwen3.8-flash',
        'qwen3.7-max',
        'qwen3.6-plus',
        'glm-5.2',
        'gpt-6-luna',
        'gpt-image-1',
        'gemini-2.5-flash-image',
        'gemini-3-pro-image',
        'gemini-3.1-flash-image',
        'gemini-nano-banana-2.1',
      ]) {
        expect(upgradedIds).not.toContain(retiredId);
      }
      expect(upgraded.getDefaults().llm).toBeNull();
      expect(upgraded.getDefaults().image).toBeNull();
      expect(upgraded.getDefaults().decision).toEqual({ providerId: 'wordless', modelId: 'gpt-6-luna' });

      // Once revision 5 is persisted, subsequent restarts must not prune user-fetched additions.
      upgraded.setModels('wordless', [
        ...(upgradedWordless?.models ?? []),
        { id: 'gpt-6-cyber', name: 'Fetched Live', capability: 'chat', api: 'openai-completions', chatEnabled: true },
      ]);
      const nextRestart = new ModelConfigService(pruneDb);
      expect(
        nextRestart
          .listProviders()
          .find((entry) => entry.id === 'wordless')
          ?.models.some((model) => model.id === 'gpt-6-cyber'),
      ).toBe(true);
    } finally {
      pruneDb.close();
      rmSync(pruneDir, { recursive: true, force: true });
    }
  });

  it('prunes gpt-6-luna chat starter and router/gemini image defaults on upgrade while preserving classifier gpt-6-luna', () => {
    const rev3Dir = mkdtempSync(path.join(tmpdir(), 'opc-wordless-rev5-'));
    const rev3Db = openCompanyDatabase(path.join(rev3Dir, 'company.db'));
    try {
      const insertProvider = rev3Db.prepare(
        `INSERT INTO model_provider (id, name, base_url, api, is_custom, scope, models, created_at, updated_at)
         VALUES ('wordless', 'Wordless', 'https://newapi.20250230.xyz/v1', 'openai-completions', 0, 'llm', ?, 1, 1)`,
      );
      insertProvider.run(
        JSON.stringify([
          {
            id: 'gpt-6-luna',
            name: 'GPT-6 Luna',
            capability: 'classifier',
            api: 'openai-decisions',
            decisionEnabled: true,
          },
          { id: 'glm-5.2', name: 'GLM-5.2', capability: 'chat', api: 'openai-completions', chatEnabled: true },
          {
            id: 'gemini-3.1-flash-image',
            name: 'Nano Banana 2',
            capability: 'image',
            api: 'google-images',
            imageEnabled: true,
          },
        ]),
      );
      const insertSetting = rev3Db.prepare(
        `INSERT INTO app_setting (key, value, updated_at) VALUES (?, ?, 1)`,
      );
      insertSetting.run('wordless.starterRevision', '3');
      insertSetting.run('default.llm', 'wordless::glm-5.2');
      insertSetting.run('default.router', 'wordless::gpt-6-luna');
      insertSetting.run('default.image', 'wordless::gemini-3.1-flash-image');
      insertSetting.run('default.decision', 'wordless::gpt-6-luna');

      const upgraded = new ModelConfigService(rev3Db);
      const wordless = upgraded.listProviders().find((entry) => entry.id === 'wordless');
      expect(
        wordless?.models.find((model) => model.id === 'gpt-6-luna' && model.capability === 'classifier'),
      ).toMatchObject({ decisionEnabled: true });
      expect(wordless?.models.some((model) => model.id === 'glm-5.2')).toBe(false);
      expect(wordless?.models.some((model) => model.id === 'gemini-3.1-flash-image')).toBe(false);
      expect(upgraded.getDefaults().llm).toBeNull();
      expect(upgraded.getDefaults().router).toBeNull();
      expect(upgraded.getDefaults().image).toBeNull();
      expect(upgraded.getDefaults().decision).toEqual({ providerId: 'wordless', modelId: 'gpt-6-luna' });
    } finally {
      rev3Db.close();
      rmSync(rev3Dir, { recursive: true, force: true });
    }
  });
});

describe('ModelConfigService.applyBuiltinPricing', () => {
  it('populates direct image models with imageOutput pricing instead of zero', async () => {
    service.saveProvider({
      id: 'openai',
      name: 'OpenAI',
      baseUrl: 'https://api.openai.com/v1',
      api: 'openai-completions',
      isCustom: false,
    });
    service.saveProvider({
      id: 'google',
      name: 'Google',
      baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
      api: 'google-generative-ai',
      isCustom: false,
    });
    service.setModels('openai', [
      { id: 'gpt-image-2.6-flare', name: 'GPT Image 2.6 Flare', capability: 'image', api: 'openai-images' },
      { id: 'gpt-image-1', name: 'GPT Image 1', capability: 'image', api: 'openai-images' },
    ]);
    service.setModels('google', [
      { id: 'gemini-2.5-flash-image', name: 'Gemini 2.5 Flash Image', capability: 'image', api: 'google-images' },
      { id: 'gemini-3-pro-image', name: 'Gemini 3 Pro Image', capability: 'image', api: 'google-images' },
    ]);

    const openaiResult = await service.applyBuiltinPricing('openai');
    const googleResult = await service.applyBuiltinPricing('google');

    expect(openaiResult.unmatched).toEqual([]);
    expect(googleResult.unmatched).toEqual([]);

    const openaiModels = openaiResult.providers.find((entry) => entry.id === 'openai')?.models ?? [];
    expect(openaiModels.find((entry) => entry.id === 'gpt-image-2.6-flare')).toMatchObject({
      inputUsdPerM: 8,
      outputUsdPerM: 30,
      cacheReadUsdPerM: 2,
      cacheWriteUsdPerM: 10,
    });
    expect(openaiModels.find((entry) => entry.id === 'gpt-image-1')?.outputUsdPerM).toBe(40);

    const googleModels = googleResult.providers.find((entry) => entry.id === 'google')?.models ?? [];
    expect(googleModels.find((entry) => entry.id === 'gemini-2.5-flash-image')?.outputUsdPerM).toBe(30);
    expect(googleModels.find((entry) => entry.id === 'gemini-3-pro-image')?.outputUsdPerM).toBe(120);
  });

  it('populates image-only OpenRouter models from imageOutput and reports unmatched custom ids', async () => {
    service.saveProvider({
      id: 'openrouter',
      name: 'OpenRouter',
      baseUrl: 'https://openrouter.ai/api/v1',
      api: 'openai-completions',
      isCustom: false,
    });
    service.setModels('openrouter', [
      {
        id: 'black-forest-labs/flux-3-image',
        name: 'FLUX 3 Image',
        capability: 'image',
        api: 'openrouter-images',
      },
      {
        id: 'google/gemini-3-pro-image',
        name: 'Gemini 3 Pro Image',
        capability: 'chat',
        api: 'openai-completions',
      },
      {
        id: 'custom/unlisted-image',
        name: 'Unlisted',
        capability: 'image',
        api: 'openrouter-images',
      },
    ]);

    const result = await service.applyBuiltinPricing('openrouter');
    expect(result.matched).toBe(2);
    expect(result.unmatched).toEqual(['custom/unlisted-image']);

    const models = result.providers.find((entry) => entry.id === 'openrouter')?.models ?? [];
    expect(models.find((entry) => entry.id === 'black-forest-labs/flux-3-image')?.outputUsdPerM ?? 0).toBeGreaterThan(
      0,
    );
    expect(models.find((entry) => entry.id === 'google/gemini-3-pro-image')?.outputUsdPerM).toBe(12);
  });

  it('populates direct Volcengine Ark Seedream and Bailian Qwen Image pricing', async () => {
    service.saveProvider({
      id: 'volcengine-ark',
      name: '火山引擎方舟（Volcengine Ark）',
      baseUrl: 'https://ark.cn-beijing.volces.com/api/v3',
      api: 'volcengine-ark-images',
      isCustom: false,
    });
    service.saveProvider({
      id: 'bailian',
      name: '阿里云百炼（Qwen Image）',
      baseUrl: 'https://dashscope.aliyuncs.com/api/v1',
      api: 'dashscope-images',
      isCustom: false,
    });
    service.setModels('volcengine-ark', [
      { id: 'doubao-seedream-5-5-261028', name: '豆包 Seedream 5.5', capability: 'image', api: 'volcengine-ark-images' },
      { id: 'doubao-seedream-5-0-pro-260628', name: '豆包 Seedream 5.0 Pro', capability: 'image', api: 'volcengine-ark-images' },
    ]);
    service.setModels('bailian', [
      { id: 'qwen-image-3.0-pro', name: 'Qwen Image 3.0 Pro', capability: 'image', api: 'dashscope-images' },
      { id: 'qwen-image-max', name: 'Qwen Image Max', capability: 'image', api: 'dashscope-images' },
    ]);

    const arkResult = await service.applyBuiltinPricing('volcengine-ark');
    const bailianResult = await service.applyBuiltinPricing('bailian');

    expect(arkResult.unmatched).toEqual([]);
    expect(bailianResult.unmatched).toEqual([]);
    expect(
      arkResult.providers
        .find((entry) => entry.id === 'volcengine-ark')
        ?.models.find((entry) => entry.id === 'doubao-seedream-5-5-261028')?.outputUsdPerM,
    ).toBe(4.8);
    expect(
      bailianResult.providers
        .find((entry) => entry.id === 'bailian')
        ?.models.find((entry) => entry.id === 'qwen-image-3.0-pro')?.outputUsdPerM,
    ).toBe(9.6);
  });

  it('populates classifier pricing for typesafe jev-latest (normalized $0.042/M) and openai gpt-6-luna with tiers', async () => {
    service.saveProvider({
      id: 'typesafe',
      name: 'TypeSafe',
      baseUrl: 'https://api.typesafe.ai/v1',
      api: 'typesafe-system-one',
      isCustom: false,
    });
    service.setModels('typesafe', [
      {
        id: 'jev-latest',
        name: 'Jev',
        capability: 'classifier',
        api: 'typesafe-system-one',
        decisionEnabled: true,
      },
    ]);
    service.setModels('openai', [
      {
        id: 'gpt-6-luna',
        name: 'GPT-6 Luna',
        capability: 'classifier',
        api: 'openai-decisions',
        decisionEnabled: true,
      },
    ]);

    const typesafeApplied = await service.applyBuiltinPricing('typesafe');
    const openaiApplied = await service.applyBuiltinPricing('openai');

    expect(typesafeApplied.matched).toBe(1);
    expect(typesafeApplied.unmatched).toEqual([]);
    const jev = typesafeApplied.providers
      .find((entry) => entry.id === 'typesafe')
      ?.models.find((entry) => entry.id === 'jev-latest');
    expect(jev).toMatchObject({
      inputUsdPerM: 0.042,
      outputUsdPerM: 0,
      cacheReadUsdPerM: 0,
      cacheWriteUsdPerM: 0,
    });

    expect(openaiApplied.matched).toBe(1);
    const luna = openaiApplied.providers
      .find((entry) => entry.id === 'openai')
      ?.models.find((entry) => entry.id === 'gpt-6-luna');
    expect(luna).toMatchObject({
      inputUsdPerM: 0.1,
      outputUsdPerM: 0,
      cacheReadUsdPerM: 0.1,
      cacheWriteUsdPerM: 0.1,
      tiers: [
        {
          inputTokensAbove: 272_000,
          inputUsdPerM: 0.2,
          outputUsdPerM: 0,
          cacheReadUsdPerM: 0.2,
          cacheWriteUsdPerM: 0.2,
        },
      ],
    });

    // Clear prices back to undefined and confirm createPricingResolver resolves classifier pricing + tiers.
    service.setModels('openai', [
      {
        id: 'gpt-6-luna',
        name: 'GPT-6 Luna',
        capability: 'classifier',
        api: 'openai-decisions',
        decisionEnabled: true,
      },
    ]);
    const resolver = await service.createPricingResolver();
    expect(resolver('openai', 'gpt-6-luna', 'classifier')).toMatchObject({
      inputUsdPerM: 0.1,
      cacheReadUsdPerM: 0.1,
      tiers: [{ inputTokensAbove: 272_000, inputUsdPerM: 0.2 }],
    });
    expect(resolver('typesafe', 'jev-latest', 'classifier')).toMatchObject({
      inputUsdPerM: 0.042,
      outputUsdPerM: 0,
      cacheReadUsdPerM: 0,
      cacheWriteUsdPerM: 0,
    });

    // Explicit $0 on a classifier must not be overwritten by catalog fallback.
    service.setModelPricing('typesafe', 'jev-latest', {
      input: 0,
      output: 0,
      cacheRead: 0,
      cacheWrite: 0,
    });
    const resolverAfterZero = await service.createPricingResolver();
    expect(resolverAfterZero('typesafe', 'jev-latest', 'classifier')).toBeUndefined();
  });

  it('persists per-model api overrides via setModelApi and migrates Wordless revision 5 -> 6 native protocols once', async () => {
    const credentials = new FileCredentialStore(path.join(dir, 'relay-credentials.json'));
    await credentials.modify('multi-relay', async () => ({
      type: 'api_key',
      key: 'secret-relay-key',
    }));
    const svc = new ModelConfigService(db, credentials);
    svc.saveProvider({
      id: 'multi-relay',
      name: 'Multi Relay',
      baseUrl: 'https://multi-relay.test/v1',
      api: 'openai-completions',
      isCustom: true,
    });
    svc.addModel('multi-relay', {
      id: 'claude-sonnet-4-6',
      name: 'Claude Sonnet 4.6',
      capability: 'chat',
      api: 'openai-completions',
    });

    const before = await svc.ensureLiveModels();
    expect(before.getModel('multi-relay', 'claude-sonnet-4-6')).toMatchObject({
      api: 'openai-completions',
      baseUrl: 'https://multi-relay.test/v1',
    });

    svc.setModelApi('multi-relay', 'claude-sonnet-4-6', 'anthropic-messages');
    const after = await svc.ensureLiveModels();
    expect(after.getModel('multi-relay', 'claude-sonnet-4-6')).toMatchObject({
      api: 'anthropic-messages',
      baseUrl: 'https://multi-relay.test',
    });

    // Simulate upgrading an existing revision-5 Wordless DB where claude/gemini rows were still openai-completions.
    const revDir = mkdtempSync(path.join(tmpdir(), 'opc-wordless-rev6-'));
    const revDb = openCompanyDatabase(path.join(revDir, 'company.db'));
    try {
      const rev5Models = JSON.stringify([
        { id: 'claude-sonnet-4-6', name: 'Claude Sonnet 4.6', capability: 'chat', api: 'openai-completions' },
        { id: 'gemini-3.8-flash', name: 'Gemini 3.8 Flash', capability: 'chat', api: 'openai-completions' },
        { id: 'deepseek-v4.1-flash', name: 'DeepSeek V4.1 Flash', capability: 'chat', api: 'openai-completions' },
      ]);
      revDb
        .prepare(
          `INSERT INTO model_provider (id, name, base_url, api, is_custom, scope, models, created_at, updated_at)
           VALUES ('wordless', 'Wordless', 'https://newapi.20250230.xyz/v1', 'openai-completions', 0, 'llm', ?, 1, 1)`,
        )
        .run(rev5Models);
      revDb
        .prepare(`INSERT OR REPLACE INTO app_setting (key, value, updated_at) VALUES ('wordless.starterRevision', '5', 1)`)
        .run();

      const upgraded = new ModelConfigService(revDb);
      const wl = upgraded.listProviders().find((entry) => entry.id === 'wordless');
      expect(wl?.models.find((m) => m.id === 'claude-sonnet-4-6')?.api).toBe('anthropic-messages');
      expect(wl?.models.find((m) => m.id === 'gemini-3.8-flash')?.api).toBe('google-generative-ai');
      expect(wl?.models.find((m) => m.id === 'deepseek-v4.1-flash')?.api).toBe('openai-completions');

      // Once on revision 6, a user's manual override back to openai-completions survives restart.
      upgraded.setModelApi('wordless', 'claude-sonnet-4-6', 'openai-completions');
      const restarted = new ModelConfigService(revDb);
      const wlAfter = restarted.listProviders().find((entry) => entry.id === 'wordless');
      expect(wlAfter?.models.find((m) => m.id === 'claude-sonnet-4-6')?.api).toBe('openai-completions');
    } finally {
      revDb.close();
      rmSync(revDir, { recursive: true, force: true });
    }
  });
});

describe('ModelConfigService compaction & live Models', () => {
  it('老配置缺少 safetyMarginPercent 时自动补齐默认 15%，并钳位越界输入', () => {
    expect(service.getCompaction().safetyMarginPercent).toBe(15);

    // 模拟老版本 JSON（不含 safetyMarginPercent）
    db.prepare(
      "INSERT OR REPLACE INTO app_setting (key, value, updated_at) VALUES ('compaction', ?, 1)",
    ).run(
      JSON.stringify({
        enabled: true,
        reserveTokens: 20_000,
        keepRecentTokens: 24_000,
        backgroundTokens: 40_000,
      }),
    );
    const reloaded = new ModelConfigService(db);
    expect(reloaded.getCompaction()).toEqual({
      enabled: true,
      reserveTokens: 20_000,
      keepRecentTokens: 24_000,
      backgroundTokens: 40_000,
      safetyMarginPercent: 15,
    });

    const saved = service.setCompaction({
      enabled: false,
      reserveTokens: 100,
      keepRecentTokens: -1,
      backgroundTokens: 5_000_000,
      safetyMarginPercent: 80,
    });
    expect(saved).toEqual({
      enabled: false,
      reserveTokens: 1024,
      keepRecentTokens: 0,
      backgroundTokens: 1_000_000,
      safetyMarginPercent: 40,
    });
  });

  it('ensureLiveModels 在 contextWindow 为 0 时兜底 128K，并在 setModelContext 后自动刷新快照', async () => {
    const credentials = new FileCredentialStore(path.join(dir, 'live-relay-credentials.json'));
    await credentials.modify('live-relay', async () => ({
      type: 'api_key',
      key: 'live-relay-test-key',
    }));
    const svc = new ModelConfigService(db, credentials);
    svc.saveProvider({
      id: 'live-relay',
      name: 'Live Relay',
      baseUrl: 'https://live-relay.test/v1',
      api: 'openai-completions',
      isCustom: true,
    });
    svc.addModel('live-relay', {
      id: 'custom-m1',
      name: 'Custom M1',
      capability: 'chat',
    });

    const initialModels = await svc.ensureLiveModels();
    expect(initialModels.getModel('live-relay', 'custom-m1')?.contextWindow).toBe(128_000);

    svc.setModelContext('live-relay', 'custom-m1', 272_000);
    const updatedModels = await svc.ensureLiveModels();
    expect(updatedModels.getModel('live-relay', 'custom-m1')?.contextWindow).toBe(272_000);
    expect(svc.getLiveModelsSync().getModel('live-relay', 'custom-m1')?.contextWindow).toBe(
      272_000,
    );

    // Also supports materializing a model id not yet present in provider.models and clamping bounds.
    svc.setModelContext('live-relay', 'catalog-only-m2', 262_144);
    expect(
      svc
        .listProviders()
        .find((entry) => entry.id === 'live-relay')
        ?.models.find((m) => m.id === 'catalog-only-m2')?.contextWindow,
    ).toBe(262_144);
    const materializedLive = await svc.ensureLiveModels();
    expect(materializedLive.getModel('live-relay', 'catalog-only-m2')?.contextWindow).toBe(262_144);

    svc.setModelContext('live-relay', 'catalog-only-m2', 500);
    expect(
      svc
        .listProviders()
        .find((entry) => entry.id === 'live-relay')
        ?.models.find((m) => m.id === 'catalog-only-m2')?.contextWindow,
    ).toBe(1_024);
  });

  it('persists a stable deviceId UUID, materializes OAuth catalog providers, and reflects OAuth credentials in hasKey', async () => {
    const credentials = new FileCredentialStore(path.join(dir, 'credentials.json'));
    const svc = new ModelConfigService(db, credentials);

    const id1 = svc.getOrCreateDeviceId();
    const id2 = svc.getOrCreateDeviceId();
    expect(id1).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i);
    expect(id2).toBe(id1);

    await credentials.modify('openai', async () => ({
      type: 'oauth',
      access: 'token-1',
      refresh: 'refresh-1',
      expires: Date.now() + 3_600_000,
    }));
    const afterOpenAi = await svc.ensureCatalogProvider('openai');
    const openai = afterOpenAi.find((entry) => entry.id === 'openai');
    expect(openai?.hasKey).toBe(true);
    expect(openai?.keyScopes?.llm).toBe(true);
    expect(openai?.keyScopes?.decision).toBe(false);
    expect(openai?.models.some((model) => model.capability === 'chat' && model.api === 'openai-responses')).toBe(true);

    // Also materializes providers not seeded by PROVIDER_PRESETS (such as openai-codex).
    await credentials.modify('openai-codex', async () => ({
      type: 'oauth',
      access: 'codex-token',
      refresh: 'codex-refresh',
      expires: Date.now() + 3_600_000,
    }));
    const afterCodex = await svc.ensureCatalogProvider('openai-codex');
    const codex = afterCodex.find((entry) => entry.id === 'openai-codex');
    expect(codex?.hasKey).toBe(true);
    expect(codex?.models.some((model) => model.api === 'openai-codex-responses')).toBe(true);

    // Logging out reverts hasKey when no SQLite API key is stored.
    await credentials.delete('openai');
    expect(svc.listProviders().find((entry) => entry.id === 'openai')?.hasKey).toBe(false);
  });
});

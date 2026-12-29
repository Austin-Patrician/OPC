import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { WORDLESS_BASE_URL, WORDLESS_PROVIDER_ID } from '@opc/shared/domain';
import { openCompanyDatabase, type CompanyDatabase } from '../data/companyDatabase';
import { createNetworkClient } from '../network/networkClient';
import { ImageService } from './imageService';
import { DecisionService } from './decisionService';
import { ModelConfigService } from './modelConfigService';
import {
  adaptMultiProtocolBaseUrl,
  adaptWordlessBaseUrl,
  buildWordlessCatalogProvider,
  resolveProviderBaseUrl,
} from './wordless';

vi.mock('electron', () => ({
  safeStorage: {
    isEncryptionAvailable: () => true,
    encryptString: (plain: string) => Buffer.from(plain, 'utf8'),
    decryptString: (cipher: Buffer) => cipher.toString('utf8'),
  },
}));

const PNG_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';

describe('wordless baseUrl protocol adaptation', () => {
  it('adapts both root URL and /v1 URL cleanly for each wire protocol', () => {
    for (const input of ['https://newapi.20250230.xyz', 'https://newapi.20250230.xyz/', WORDLESS_BASE_URL]) {
      expect(adaptWordlessBaseUrl(input, 'openai-completions')).toBe('https://newapi.20250230.xyz/v1');
      expect(adaptWordlessBaseUrl(input, 'openai-responses')).toBe('https://newapi.20250230.xyz/v1');
      expect(adaptWordlessBaseUrl(input, 'openai-images')).toBe('https://newapi.20250230.xyz/v1');
      expect(adaptWordlessBaseUrl(input, 'openrouter-images')).toBe('https://newapi.20250230.xyz/v1');
      expect(adaptWordlessBaseUrl(input, 'openai-decisions')).toBe('https://newapi.20250230.xyz/v1');
      expect(adaptWordlessBaseUrl(input, 'typesafe-system-one')).toBe('https://newapi.20250230.xyz/v1');
      expect(adaptWordlessBaseUrl(input, 'anthropic-messages')).toBe('https://newapi.20250230.xyz');
      expect(adaptWordlessBaseUrl(input, 'google-generative-ai')).toBe('https://newapi.20250230.xyz/v1beta');
      expect(adaptWordlessBaseUrl(input, 'google-images')).toBe('https://newapi.20250230.xyz/v1beta');
    }
  });

  it('leaves non-wordless provider baseUrls unchanged when protocol matches provider default or providerApi is omitted', () => {
    expect(resolveProviderBaseUrl('openai', 'http://127.0.0.1:9000/v1/', 'google-images')).toBe(
      'http://127.0.0.1:9000/v1',
    );
    expect(
      resolveProviderBaseUrl('anthropic', 'https://api.anthropic.com/', 'anthropic-messages', 'anthropic-messages'),
    ).toBe('https://api.anthropic.com');
    expect(
      resolveProviderBaseUrl('groq', 'https://api.groq.com/openai/v1/', 'openai-completions', 'openai-completions'),
    ).toBe('https://api.groq.com/openai/v1');
  });

  it('adapts custom multi-protocol relay baseUrls whenever a model overrides the provider default protocol', () => {
    expect(
      resolveProviderBaseUrl('custom-relay', 'https://my-newapi.example/v1', 'anthropic-messages', 'openai-completions'),
    ).toBe('https://my-newapi.example');
    expect(
      resolveProviderBaseUrl('custom-relay', 'https://my-newapi.example/v1', 'google-generative-ai', 'openai-completions'),
    ).toBe('https://my-newapi.example/v1beta');
    expect(
      resolveProviderBaseUrl('custom-relay', 'https://my-newapi.example/v1', 'openai-responses', 'openai-completions'),
    ).toBe('https://my-newapi.example/v1');
    expect(
      resolveProviderBaseUrl('custom-relay', 'https://my-newapi.example', 'openai-completions', 'anthropic-messages'),
    ).toBe('https://my-newapi.example/v1');
    expect(
      resolveProviderBaseUrl('custom-relay', 'https://my-newapi.example', 'google-generative-ai', 'anthropic-messages'),
    ).toBe('https://my-newapi.example/v1beta');
    expect(adaptMultiProtocolBaseUrl('https://openrouter.ai/api/v1', 'anthropic-messages')).toBe(
      'https://openrouter.ai/api',
    );
  });

  it('assigns native chat protocols by model family on Wordless catalog models', () => {
    const provider = buildWordlessCatalogProvider();
    const apiOf = (id: string) => provider.models.find((model) => model.id === id)?.api;
    expect(apiOf('claude-opus-5-6')).toBe('anthropic-messages');
    expect(apiOf('claude-sonnet-5-6')).toBe('anthropic-messages');
    expect(apiOf('claude-opus-5-5')).toBe('anthropic-messages');
    expect(apiOf('claude-sonnet-4-6')).toBe('anthropic-messages');
    expect(apiOf('gemini-helium')).toBe('google-generative-ai');
    expect(apiOf('gemini-4-carbon')).toBe('google-generative-ai');
    expect(apiOf('gemini-4-argon')).toBe('google-generative-ai');
    expect(apiOf('gemini-3.8-flash')).toBe('google-generative-ai');
    expect(apiOf('deepseek-v4.1-flash')).toBe('openai-completions');
    expect(apiOf('deepseek-v4.1-flash-1214')).toBe('openai-completions');
    expect(apiOf('gpt-6.3-astra')).toBe('openai-completions');
    expect(apiOf('gpt-6.2-sol')).toBe('openai-completions');
    expect(apiOf('MiniMax-M4')).toBe('openai-completions');
    expect(apiOf('MiniMax-M4-Highspeed')).toBe('openai-completions');
    expect(apiOf('kimi-k3.2-flash')).toBe('openai-completions');
    expect(apiOf('kimi-k3.1-pro')).toBe('openai-completions');
    expect(apiOf('grok-4.7')).toBe('openai-completions');
  });

  it('advertises openai-completions first alongside LLM, Image, and Decision capabilities', () => {
    const provider = buildWordlessCatalogProvider();
    expect(provider.id).toBe(WORDLESS_PROVIDER_ID);
    expect(provider.baseUrl).toBe(WORDLESS_BASE_URL);
    expect(provider.apis[0]).toBe('openai-completions');
    expect(provider.counts.chat).toBeGreaterThan(30);
    expect(provider.counts.image).toBe(5);
    expect(provider.counts.classifier).toBeGreaterThan(0);

    const imageIds = provider.models.filter((model) => model.type === 'image').map((model) => model.id);
    expect(imageIds).toEqual(
      expect.arrayContaining([
        'gpt-image-2',
        'gpt-image-2.5-flare',
        'gpt-image-2.5-sunburst',
        'gpt-image-2.6-flare',
        'gpt-image-2.6-sunburst',
      ]),
    );
    for (const retiredImageId of [
      'gpt-image-1',
      'gpt-image-1-mini',
      'gpt-5-image',
      'gpt-5-image-mini',
      'gpt-5.4-image-2',
      'dall-e-3',
      'gemini-2.5-flash-image',
      'gemini-3-pro-image',
      'gemini-3-pro-image-preview',
      'gemini-3.1-flash-image',
      'gemini-3.1-flash-image-preview',
      'gemini-3.1-flash-lite-image',
      'gemini-nano-banana-2.1',
    ]) {
      expect(imageIds).not.toContain(retiredImageId);
    }
    expect(imageIds.some((id) => id.startsWith('gemini-'))).toBe(false);
    expect(
      provider.models.find((model) => model.id === 'gpt-image-2.6-flare')?.imageParameters?.parameters
        .output_format?.values,
    ).toEqual(expect.arrayContaining(['gif', 'svg']));

    const chatIds = provider.models.filter((model) => model.type === 'chat').map((model) => model.id);
    expect(chatIds).toEqual(
      expect.arrayContaining([
        'deepseek-v4-pro',
        'deepseek-v4.1-flash',
        'deepseek-v4-flash',
        'kimi-k3',
        'kimi-k3.1-pro',
        'kimi-k3.1-pro-highspeed',
        'grok-4.6',
        'grok-4.7',
        'claude-opus-5-5',
        'claude-sonnet-5-5',
        'claude-haiku-5-5',
        'claude-opus-4-7',
        'claude-opus-4-6',
        'claude-sonnet-4-6',
        'gpt-6.2-astra',
        'gpt-6.2-sol',
        'gpt-6.1-sol',
        'gpt-5.6-sol',
        'gemini-3.8-flash',
        'gemini-3.1-pro-preview',
      ]),
    );
    for (const retiredChatId of [
      'gpt-6-cyber',
      'gpt-daybreak-red-latest',
      'gpt-5.6-cyber',
      'gemini-pro-latest',
      'gemini-flash-latest',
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
      'gpt-5.5',
      'gpt-5.5-pro',
      'gpt-5.4',
      'gpt-5.3-codex',
      'gpt-5.2',
      'gpt-5.1',
      'gpt-5',
      'gpt-4.1',
      'gpt-4o',
      'o3',
      'chat-latest',
      'gemini-2.5-pro',
      'gemini-2.5-flash',
      'grok-4.5',
      'grok-4.3',
    ]) {
      expect(chatIds).not.toContain(retiredChatId);
    }
    expect(chatIds.some((id) => id.toLowerCase().includes('qwen'))).toBe(false);

    const classifierIds = provider.models
      .filter((model) => model.type === 'classifier')
      .map((model) => model.id);
    expect(classifierIds).toEqual(
      expect.arrayContaining(['gpt-6-luna', 'jev-latest', 'typesafe/jev-1.14']),
    );
  });
});

describe('wordless ImageService gateway routing', () => {
  let server: http.Server;
  let gatewayUrl = '';
  let lastPath = '';
  let lastHeaders: http.IncomingHttpHeaders = {};
  let dir = '';
  let db: CompanyDatabase;

  beforeAll(async () => {
    server = http.createServer((request, response) => {
      lastPath = request.url ?? '';
      lastHeaders = request.headers;
      response.on('error', () => undefined);
      if (request.method === 'GET' && request.url === '/v1/models') {
        response.writeHead(200, { 'content-type': 'application/json' }).end(
          JSON.stringify({
            data: [{ id: 'gpt-5.6-sol' }, { id: 'custom-wordless-chat' }, { id: 'gpt-image-2.6-flare' }],
          }),
        );
        return;
      }
      if (
        request.url === '/v1/images/generations' ||
        request.url?.startsWith('/v1beta/models/')
      ) {
        const body = request.url.startsWith('/v1beta/')
          ? {
              candidates: [
                { content: { parts: [{ inlineData: { mimeType: 'image/png', data: PNG_BASE64 } }] } },
              ],
            }
          : { data: [{ b64_json: PNG_BASE64 }] };
        response.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(body));
        return;
      }
      if (request.url === '/v1/decisions') {
        response.writeHead(200, { 'content-type': 'application/json' }).end(
          JSON.stringify({
            answers: [{ name: 'urgent', type: 'predicate', probability: 0.9 }],
            usage: { input_tokens: 10, output_tokens: 0 },
          }),
        );
        return;
      }
      if (request.url === '/v1/systemone') {
        response.writeHead(200, { 'content-type': 'application/json' }).end(
          JSON.stringify({
            answers: { urgent: { type: 'noul', noul: 0.75 } },
            usage: { input_tokens: 10, output_tokens: 0 },
          }),
        );
        return;
      }
      response.writeHead(404).end();
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const { port } = server.address() as AddressInfo;
    gatewayUrl = `http://127.0.0.1:${port}/v1`;
  });

  afterAll(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  beforeEach(() => {
    dir = mkdtempSync(path.join(tmpdir(), 'opc-wordless-img-'));
    db = openCompanyDatabase(path.join(dir, 'company.db'));
  });

  afterEach(() => {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  });

  it('routes openai-images to /v1 and google-images to /v1beta using the Wordless image key', async () => {
    const models = new ModelConfigService(db, undefined, createNetworkClient());
    models.saveProvider({
      id: WORDLESS_PROVIDER_ID,
      name: 'Wordless',
      baseUrl: gatewayUrl,
      api: 'openai-completions',
      isCustom: false,
    });
    models.setKey(WORDLESS_PROVIDER_ID, 'wl-llm-secret', 'llm');
    models.setKey(WORDLESS_PROVIDER_ID, 'wl-image-secret', 'image');
    models.setModels(WORDLESS_PROVIDER_ID, [
      {
        id: 'gpt-image-2.6-flare',
        name: 'GPT Image 2.6 Flare',
        capability: 'image',
        api: 'openai-images',
        imageEnabled: true,
      },
      {
        id: 'gemini-3.1-flash-image',
        name: 'Nano Banana 2',
        capability: 'image',
        api: 'google-images',
        imageEnabled: true,
      },
    ]);

    const imageService = new ImageService(models);
    const openaiResult = await imageService.generateBytes({
      prompt: 'a cube',
      modelId: 'gpt-image-2.6-flare',
    });
    expect(openaiResult.ok).toBe(true);
    expect(lastPath).toBe('/v1/images/generations');
    expect(lastHeaders.authorization).toBe('Bearer wl-image-secret');

    const geminiResult = await imageService.generateBytes({
      prompt: 'a star',
      modelId: 'gemini-3.1-flash-image',
    });
    expect(geminiResult.ok).toBe(true);
    expect(lastPath).toBe('/v1beta/models/gemini-3.1-flash-image:generateContent');
    expect(lastHeaders['x-goog-api-key']).toBe('wl-image-secret');
  });

  it('fetches LLM models via /v1/models and routes Decision with an independent API key', async () => {
    const models = new ModelConfigService(db, undefined, createNetworkClient());
    // Store root URL without /v1 to prove protocol adaptation appends /v1 cleanly.
    models.saveProvider({
      id: WORDLESS_PROVIDER_ID,
      name: 'Wordless',
      baseUrl: gatewayUrl.replace(/\/v1$/, ''),
      api: 'openai-completions',
      isCustom: false,
    });
    models.setKey(WORDLESS_PROVIDER_ID, 'wl-llm-secret', 'llm');

    const refreshed = await models.refreshModels(WORDLESS_PROVIDER_ID);
    expect(refreshed.ok).toBe(true);
    expect(lastPath).toBe('/v1/models');
    expect(lastHeaders.authorization).toBe('Bearer wl-llm-secret');
    const fetchedImageRow = refreshed.providers
      .find((entry) => entry.id === WORDLESS_PROVIDER_ID)
      ?.models.find((model) => model.id === 'gpt-image-2.6-flare');
    expect(fetchedImageRow?.capability).toBe('image');

    models.setModels(WORDLESS_PROVIDER_ID, [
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
    ]);

    const decisions = new DecisionService(models);
    expect(decisions.isAvailable()).toBe(false);

    models.setKey(WORDLESS_PROVIDER_ID, 'wl-decision-secret', 'decision');
    expect(decisions.isAvailable()).toBe(true);

    const question = {
      urgent: {
        type: 'bool' as const,
        instructions: 'Is this urgent?',
        criteria: { true: 'Yes', false: 'No' },
      },
    };

    const openaiDecision = await decisions.classify({
      state: 'Production is down.',
      questions: question,
      modelId: 'gpt-6-luna',
    });
    expect(openaiDecision).toMatchObject({
      ok: true,
      model: 'gpt-6-luna',
      answers: { urgent: { type: 'bool', probability: 0.9 } },
    });
    expect(lastPath).toBe('/v1/decisions');
    expect(lastHeaders.authorization).toBe('Bearer wl-decision-secret');

    const jevDecision = await decisions.classify({
      state: 'Production is down.',
      questions: question,
      modelId: 'jev-latest',
    });
    expect(jevDecision).toMatchObject({
      ok: true,
      model: 'jev-latest',
      answers: { urgent: { type: 'bool', probability: 0.75 } },
    });
    expect(lastPath).toBe('/v1/systemone');
    expect(lastHeaders.authorization).toBe('Bearer wl-decision-secret');
  });
});

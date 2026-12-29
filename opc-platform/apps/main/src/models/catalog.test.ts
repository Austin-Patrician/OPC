import { describe, expect, it } from 'vitest';
import { getCatalog } from './catalog';

/**
 * pi only registers `openrouter-images`. The settings page still has to offer
 * OpenAI and Gemini out of the box, with a protocol the generator understands.
 */
describe('getCatalog thinking levels', () => {
  it('passes pi’s own supported levels through instead of guessing', async () => {
    const catalog = await getCatalog();
    const reasoning = catalog
      .flatMap((provider) => provider.models)
      .filter((model) => model.type === 'chat' && model.reasoning);

    expect(reasoning.length).toBeGreaterThan(0);
    const known = new Set(['off', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max']);
    for (const model of reasoning.slice(0, 20)) {
      // 支持思考的模型一定至少有一档（`xhigh` / `max` 只有映射允许才出现）。
      expect(model.thinkingLevels?.length ?? 0).toBeGreaterThan(0);
      expect((model.thinkingLevels ?? []).every((level) => known.has(level))).toBe(true);
    }
  });

  it('does not attach thinking levels to non-chat models', async () => {
    const catalog = await getCatalog();
    const image = catalog
      .flatMap((provider) => provider.models)
      .find((model) => model.type === 'image');

    expect(image).toBeTruthy();
    expect(image?.thinkingLevels).toBeUndefined();
  });
});

describe('getCatalog image entries', () => {
  it('adds first-party OpenAI image models including GPT Image 2.6', async () => {
    const catalog = await getCatalog();
    const openai = catalog.find((provider) => provider.id === 'openai');
    const images = openai?.models.filter((model) => model.type === 'image') ?? [];

    expect(images.map((model) => model.id)).toEqual(
      expect.arrayContaining([
        'gpt-image-1',
        'gpt-image-1-mini',
        'gpt-image-2',
        'gpt-image-2.6-flare',
        'gpt-image-2.6-sunburst',
      ]),
    );
    expect(images.every((model) => model.api === 'openai-images')).toBe(true);
    expect(openai?.apis).toContain('openai-images');
    expect(openai?.counts.image).toBe(images.length);

    for (const id of ['gpt-image-2.6-flare', 'gpt-image-2.6-sunburst']) {
      const model = images.find((entry) => entry.id === id);
      expect(model?.imageParameters?.parameters.output_format?.values).toEqual(
        expect.arrayContaining(['png', 'jpeg', 'webp', 'gif', 'svg']),
      );
      expect(model?.imageParameters?.parameters.frame_count).toMatchObject({
        type: 'integer',
        minimum: 2,
        maximum: 16,
      });
    }
  });

  it('adds Gemini image models on the Google provider', async () => {
    const catalog = await getCatalog();
    const google = catalog.find((provider) => provider.id === 'google');
    const images = google?.models.filter((model) => model.type === 'image') ?? [];

    expect(images.map((model) => model.id)).toEqual(
      expect.arrayContaining(['gemini-2.5-flash-image', 'gemini-3-pro-image']),
    );
    expect(images.every((model) => model.api === 'google-images')).toBe(true);
    expect(google?.apis).toContain('google-images');
    expect(google?.baseUrl).toBe('https://generativelanguage.googleapis.com/v1beta');
  });

  it("keeps the direct ids in sync with pi's OpenRouter image catalog", async () => {
    const catalog = await getCatalog();
    const openrouter = catalog.find((provider) => provider.id === 'openrouter');
    const relayIds = openrouter?.models.filter((model) => model.type === 'image').map((model) => model.id) ?? [];

    // The direct catalog mirrors the relay, minus the `vendor/` prefix, so a
    // name that works through OpenRouter also works against the vendor API.
    for (const [providerId, api] of [
      ['openai', 'openai-images'],
      ['google', 'google-images'],
    ] as const) {
      const direct = (catalog.find((provider) => provider.id === providerId)?.models ?? [])
        .filter((model) => model.type === 'image')
        .map((model) => model.id)
        .sort();
      const fromRelay = relayIds
        .filter((id) => id.startsWith(`${providerId}/`) && !id.endsWith(':batch'))
        .map((id) => id.slice(providerId.length + 1))
        .sort();

      expect(direct).toEqual(expect.arrayContaining(fromRelay));
      expect(
        catalog
          .find((provider) => provider.id === providerId)
          ?.models.filter((model) => model.type === 'image')
          .every((model) => model.api === api),
      ).toBe(true);
    }
  });

  it("keeps pi's OpenRouter image catalog untouched", async () => {
    const catalog = await getCatalog();
    const openrouter = catalog.find((provider) => provider.id === 'openrouter');

    expect(openrouter?.counts.image).toBe(81);
    expect(openrouter?.apis).toContain('openrouter-images');
  });

  it('exposes latest pi-ai 1.12.0 flagship chat and image models across built-in providers', async () => {
    const catalog = await getCatalog();
    const hasModel = (providerId: string, modelId: string) =>
      catalog.find((p) => p.id === providerId)?.models.some((m) => m.id === modelId) ?? false;

    expect(hasModel('anthropic', 'claude-opus-5-6')).toBe(true);
    expect(hasModel('anthropic', 'claude-sonnet-5-6')).toBe(true);
    expect(hasModel('google', 'gemini-helium')).toBe(true);
    expect(hasModel('mistral', 'mistral-5-flash')).toBe(true);
    expect(hasModel('minimax', 'MiniMax-M4-Highspeed')).toBe(true);
    expect(hasModel('openrouter', 'meta/muse-image-2')).toBe(true);
    expect(hasModel('openrouter', 'sourceful/riverflow-v2.7-pro')).toBe(true);
  });

  it('populates non-zero official prices for direct OpenAI/Google and OpenRouter image models', async () => {
    const catalog = await getCatalog();
    const openaiImages =
      catalog.find((provider) => provider.id === 'openai')?.models.filter((m) => m.type === 'image') ?? [];
    const googleImages =
      catalog.find((provider) => provider.id === 'google')?.models.filter((m) => m.type === 'image') ?? [];
    const openrouterImages =
      catalog.find((provider) => provider.id === 'openrouter')?.models.filter((m) => m.type === 'image') ?? [];

    expect(openaiImages.every((model) => (model.price?.output ?? 0) > 0)).toBe(true);
    expect(googleImages.every((model) => (model.price?.output ?? 0) > 0)).toBe(true);
    expect(openaiImages.find((model) => model.id === 'gpt-image-2.6-flare')?.price).toMatchObject({
      input: 8,
      output: 30,
      cacheRead: 2,
      cacheWrite: 10,
    });
    // Pure image models without text output surface `imageOutput` instead of 0.
    expect(
      openrouterImages.find((model) => model.id === 'black-forest-labs/flux-3-image')?.price?.output ?? 0,
    ).toBeGreaterThan(0);
  });

  it('adds Volcengine Ark Seedream and Alibaba Bailian Qwen Image models with direct protocols', async () => {
    const catalog = await getCatalog();

    const ark = catalog.find((provider) => provider.id === 'volcengine-ark');
    const arkImages = ark?.models.filter((model) => model.type === 'image') ?? [];
    const arkVideos = ark?.models.filter((model) => model.type === 'video') ?? [];
    expect(ark?.baseUrl).toBe('https://ark.cn-beijing.volces.com/api/v3');
    expect(arkImages.map((model) => model.id)).toEqual(
      expect.arrayContaining([
        'doubao-seedream-5-5-261028',
        'doubao-seedream-5-0-pro-260628',
        'doubao-seedream-5-0-flash-260915',
        'doubao-seedream-5-0-260128',
        'doubao-seedream-4-5-251128',
        'doubao-seedream-4-0-250828',
      ]),
    );
    expect(arkImages.every((model) => model.api === 'volcengine-ark-images')).toBe(true);
    expect(arkImages.every((model) => (model.price?.output ?? 0) > 0)).toBe(true);
    expect(
      arkImages.every(
        (model) => Math.round((model.price?.output ?? 0) * 100) / 100 === model.price?.output,
      ),
    ).toBe(true);
    expect(arkVideos.length).toBeGreaterThan(0);
    expect(ark?.apis).toEqual(expect.arrayContaining(['volcengine-ark-images', 'volcengine-ark-video']));

    const bailian = catalog.find((provider) => provider.id === 'bailian');
    const qwenImages = bailian?.models.filter((model) => model.type === 'image') ?? [];
    expect(bailian?.baseUrl).toBe('https://dashscope.aliyuncs.com/api/v1');
    expect(qwenImages.map((model) => model.id)).toEqual(
      expect.arrayContaining([
        'qwen-image-3.0-pro',
        'qwen-image-3.0',
        'qwen-image-2.1-pro',
        'qwen-image-2.1-turbo',
        'qwen-image-2.0-pro',
        'qwen-image-2.0',
        'qwen-image-max',
        'qwen-image-plus',
      ]),
    );
    expect(qwenImages.every((model) => model.api === 'dashscope-images')).toBe(true);
    expect(qwenImages.every((model) => (model.price?.output ?? 0) > 0)).toBe(true);
    expect(
      qwenImages.every(
        (model) => Math.round((model.price?.output ?? 0) * 100) / 100 === model.price?.output,
      ),
    ).toBe(true);
    expect(bailian?.apis).toContain('dashscope-images');
  });
});

describe('getCatalog classifier entries', () => {
  it('lists TypeSafe as a classifier-only provider', async () => {
    const catalog = await getCatalog();
    const typesafe = catalog.find((provider) => provider.id === 'typesafe');

    // The LLM page filters providers by chat models, so this is what keeps the
    // Decision-only provider out of the chat table.
    expect(typesafe?.counts.chat).toBe(0);
    expect(typesafe?.counts.classifier).toBeGreaterThan(0);
    expect(typesafe?.models.every((model) => model.type === 'classifier')).toBe(true);
  });

  it('keeps OpenRouter, which serves chat and decisions from one row', async () => {
    const catalog = await getCatalog();
    const openrouter = catalog.find((provider) => provider.id === 'openrouter');

    expect(openrouter?.counts.chat).toBeGreaterThan(0);
    expect(openrouter?.counts.classifier).toBeGreaterThan(0);
  });
});

describe('getCatalog speech entries', () => {  it('adds Xiaomi ASR/TTS models to the existing xiaomi provider', async () => {
    const catalog = await getCatalog();
    const xiaomi = catalog.find((provider) => provider.id === 'xiaomi');
    const voice = xiaomi?.models.filter((model) => model.type === 'asr' || model.type === 'tts') ?? [];

    expect(voice.map((model) => model.id)).toEqual([
      'mimo-v2.5-asr',
      'mimo-v2.5-tts',
      'mimo-v2.5-tts-voiceclone',
      'mimo-v2.5-tts-voicedesign',
    ]);
    expect(voice.every((model) => model.api === 'xiaomi-audio')).toBe(true);
    expect(xiaomi?.counts.asr).toBe(1);
    expect(xiaomi?.counts.tts).toBe(3);
    expect(xiaomi?.apis).toContain('xiaomi-audio');
    // The chat provider row is reused, so the base URL must stay the MiMo API.
    expect(xiaomi?.baseUrl).toBe('https://api.xiaomimimo.com/v1');
  });

  it('exposes real-time WebSocket and chunked ASR models for Doubao, Bailian, OpenAI, and Groq', async () => {
    const catalog = await getCatalog();

    const volcSpeech = catalog.find((provider) => provider.id === 'volcengine-speech');
    expect(volcSpeech?.baseUrl).toBe('https://openspeech.bytedance.com');
    expect(volcSpeech?.models.map((model) => [model.id, model.api])).toEqual([
      ['seed-asr-2.0-streaming', 'volcengine-sauc-asr'],
      ['bigasr-streaming', 'volcengine-sauc-asr'],
    ]);

    const bailian = catalog.find((provider) => provider.id === 'bailian');
    const bailianAsr = bailian?.models.filter((model) => model.type === 'asr') ?? [];
    expect(bailianAsr.map((model) => [model.id, model.api])).toEqual([
      ['qwen3-asr-flash-realtime', 'dashscope-realtime-asr'],
      ['fun-asr-realtime', 'dashscope-funasr-realtime'],
    ]);

    const openai = catalog.find((provider) => provider.id === 'openai');
    const openaiAsr = openai?.models.filter((model) => model.type === 'asr') ?? [];
    expect(openaiAsr.map((model) => [model.id, model.api])).toEqual([
      ['gpt-4o-transcribe', 'openai-realtime-asr'],
      ['gpt-4o-mini-transcribe', 'openai-realtime-asr'],
      ['whisper-1', 'openai-audio'],
    ]);

    const groq = catalog.find((provider) => provider.id === 'groq');
    const groqAsr = groq?.models.filter((model) => model.type === 'asr') ?? [];
    expect(groqAsr.map((model) => [model.id, model.api])).toEqual([
      ['whisper-large-v3-turbo', 'openai-audio'],
      ['whisper-large-v3', 'openai-audio'],
    ]);
  });
});

describe('getCatalog default Wordless gateway', () => {
  it('pins Wordless first with LLM, Image, and Decision models configured', async () => {
    const catalog = await getCatalog();
    const first = catalog[0];

    expect(first?.id).toBe('wordless');
    expect(first?.baseUrl).toBe('https://newapi.20250230.xyz/v1');
    expect(first?.apis[0]).toBe('openai-completions');
    expect(first?.counts.chat).toBeGreaterThan(30);
    expect(first?.counts.image).toBe(5);
    expect(first?.counts.classifier).toBeGreaterThan(0);
    expect(first?.models.map((model) => model.id)).toEqual(
      expect.arrayContaining([
        'gpt-image-2',
        'gpt-image-2.5-flare',
        'gpt-image-2.5-sunburst',
        'gpt-image-2.6-flare',
        'gpt-image-2.6-sunburst',
        'deepseek-v4-pro',
        'deepseek-v4.1-flash',
        'kimi-k3',
        'kimi-k3.1-pro',
        'grok-4.6',
        'grok-4.7',
        'claude-opus-5-5',
        'claude-sonnet-5-5',
        'gpt-6.2-sol',
        'gpt-5.6-sol',
        'gemini-3.8-flash',
      ]),
    );
    const wordlessIds = new Set(first?.models.map((model) => model.id) ?? []);
    for (const retiredId of [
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
      'gpt-5.5',
      'gpt-5.4',
      'gpt-5',
      'gpt-4.1',
      'gpt-4o',
      'o3',
      'gpt-image-1',
      'gpt-5-image',
      'gpt-5.4-image-2',
      'dall-e-3',
      'gemini-2.5-pro',
      'gemini-2.5-flash',
      'gemini-2.5-flash-image',
      'gemini-3-pro-image',
      'gemini-3-pro-image-preview',
      'gemini-3.1-flash-image',
      'gemini-3.1-flash-image-preview',
      'gemini-3.1-flash-lite-image',
      'gemini-nano-banana-2.1',
      'grok-4.5',
      'grok-4.3',
    ]) {
      expect(wordlessIds.has(retiredId)).toBe(false);
    }
    expect(first?.models.some((model) => model.id === 'gpt-6-luna' && model.type === 'chat')).toBe(false);
    expect(first?.models.some((model) => model.id === 'gpt-6-luna' && model.type === 'classifier')).toBe(true);
    expect(first?.models.some((model) => model.api === 'openai-decisions')).toBe(true);
    expect(first?.models.some((model) => model.api === 'typesafe-system-one')).toBe(true);
    expect(first?.supportsOauth).toBe(false);
  });

  it('exposes synchronous supportsOauth flags from pi-ai metadata on catalog providers', async () => {
    const catalog = await getCatalog();
    const byId = new Map(catalog.map((provider) => [provider.id, provider]));

    expect(byId.get('openai-codex')?.supportsOauth).toBe(true);
    expect(byId.get('github-copilot')?.supportsOauth).toBe(true);
    expect(byId.get('deepseek')?.supportsOauth).toBe(false);
    expect(byId.get('wordless')?.supportsOauth).toBe(false);
  });
});

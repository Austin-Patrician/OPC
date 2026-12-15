import type { ImageModelCapabilities } from '@opc/shared/domain';
import {
  QWEN_IMAGE_FIXED_CAPABILITIES,
  QWEN_IMAGE_FLEX_CAPABILITIES,
  QWEN_IMAGE_TURBO_CAPABILITIES,
  SEEDREAM_4_CAPABILITIES,
  SEEDREAM_5_CAPABILITIES,
  SEEDREAM_5_5_CAPABILITIES,
  imageCapabilitiesForProtocol,
} from './imageCapabilities';
import { DIRECT_VIDEO_BASE_URLS, DIRECT_VIDEO_MODELS } from './videoCatalog';
import {
  GOOGLE_DIRECT_IMAGE_MODELS,
  OPENAI_DIRECT_IMAGE_MODELS,
  buildWordlessCatalogProvider,
} from './wordless';

export interface CatalogPrice {
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
  tiers?: {
    inputTokensAbove: number;
    input: number;
    output: number;
    cacheRead: number;
    cacheWrite: number;
  }[];
}

export interface CatalogModel {
  id: string;
  name: string;
  type: 'chat' | 'image' | 'video' | 'classifier' | 'asr' | 'tts';
  api: string;
  contextWindow?: number;
  reasoning?: boolean;
  /** pi 的 `getSupportedThinkingLevels()` 结果，见 shared/domain 的同名字段。 */
  thinkingLevels?: string[];
  vision?: boolean;
  imageParameters?: ImageModelCapabilities;
  usdPerSecond?: number;
  price?: CatalogPrice;
}

export interface CatalogProvider {
  id: string;
  baseUrl: string;
  /** Every API kind this provider's models use. */
  apis: string[];
  /** Whether this built-in provider supports OAuth sign-in. */
  supportsOauth?: boolean;
  counts: { chat: number; image: number; video: number; classifier: number; asr: number; tts: number };
  models: CatalogModel[];
}

interface BuiltinModelLike {
  id: string;
  name?: string;
  api: string;
  baseUrl?: string;
  contextWindow?: number;
  reasoning?: boolean;
  thinkingLevelMap?: Record<string, string | null | undefined>;
  input?: string[];
  cost?: CatalogPrice & { imageOutput?: number };
}

/**
 * Rounds catalog image rates to clean display precision (<= 2 decimals for >= $1,
 * <= 3 decimals below $1) so OpenRouter's 6-decimal virtual-token conversions
 * like `9.580838` don't show up as raw floating-point artifacts.
 */
export function roundCatalogPrice(value: number): number {
  if (!Number.isFinite(value) || value <= 0) return 0;
  if (value >= 1) return Math.round(value * 100) / 100;
  return Math.round(value * 1000) / 1000;
}

interface ClassifierCostLike {
  input?: number;
  output?: number;
  cacheRead?: number;
  cacheWrite?: number;
  imageOutput?: number;
  tiers?: {
    inputTokensAbove: number;
    input?: number;
    output?: number;
    cacheRead?: number;
    cacheWrite?: number;
  }[];
}

/**
 * Normalizes built-in classifier catalog rates where upstream pi-ai ships
 * all-zero placeholder costs for non-free hosted models (currently `typesafe/jev-latest`,
 * which bills $0.042/M input tokens and $0 output tokens across gateways).
 */
export function normalizeBuiltinClassifierCost<T extends ClassifierCostLike>(
  providerId: string,
  modelId: string,
  cost: T | undefined,
): T | undefined {
  if (!cost) return undefined;
  const isAllZero =
    (cost.input ?? 0) === 0 &&
    (cost.output ?? 0) === 0 &&
    (cost.cacheRead ?? 0) === 0 &&
    (cost.cacheWrite ?? 0) === 0 &&
    (!cost.tiers || cost.tiers.length === 0);
  if (providerId === 'typesafe' && modelId === 'jev-latest' && isAllZero) {
    return { ...cost, input: 0.042, output: 0, cacheRead: 0, cacheWrite: 0 };
  }
  return cost;
}

/**
 * Image models expose `imageOutput` separately from text `output` in pi's
 * pricing data (for pure image generators `output` is 0). Surface `imageOutput`
 * as the output rate for image models so the Image pricing table reflects the
 * actual generation rate rather than displaying 0.
 */
function resolveCatalogPrice(
  cost: BuiltinModelLike['cost'],
  type: CatalogModel['type'],
): CatalogPrice | undefined {
  if (!cost) return undefined;
  const rawOutput = type === 'image' ? (cost.imageOutput ?? cost.output) : cost.output;
  if (type === 'image') {
    return {
      input: roundCatalogPrice(cost.input),
      output: roundCatalogPrice(rawOutput),
      cacheRead: roundCatalogPrice(cost.cacheRead),
      cacheWrite: roundCatalogPrice(cost.cacheWrite),
      ...(cost.tiers ? { tiers: cost.tiers } : {}),
    };
  }
  return {
    input: cost.input,
    output: rawOutput,
    cacheRead: cost.cacheRead,
    cacheWrite: cost.cacheWrite,
    ...(cost.tiers ? { tiers: cost.tiers } : {}),
  };
}

let cache: CatalogProvider[] | null = null;

/**
 * Image models served by first-party APIs that pi does not ship in its image
 * registry (pi only registers `openrouter-images`).
 *
 * OpenAI and Google ids mirror pi's own OpenRouter image catalog with the
 * vendor prefix stripped, while Volcengine Ark (Seedream) and Alibaba Bailian
 * (Qwen Image) use their official first-party model ids and wire protocols.
 * The base URL still lives on the provider row, so a relay or gateway can be
 * substituted from the UI without touching code.
 */
const DIRECT_IMAGE_MODELS: Record<string, CatalogModel[]> = {
  openai: [...OPENAI_DIRECT_IMAGE_MODELS],
  google: [...GOOGLE_DIRECT_IMAGE_MODELS],
  'volcengine-ark': [
    {
      id: 'doubao-seedream-5-5-261028',
      name: '豆包 Seedream 5.5',
      type: 'image',
      api: 'volcengine-ark-images',
      imageParameters: SEEDREAM_5_5_CAPABILITIES,
      price: { input: 0, output: 4.8, cacheRead: 0, cacheWrite: 0 },
    },
    {
      id: 'doubao-seedream-5-0-pro-260628',
      name: '豆包 Seedream 5.0 Pro',
      type: 'image',
      api: 'volcengine-ark-images',
      imageParameters: SEEDREAM_5_CAPABILITIES,
      price: { input: 0, output: 10.8, cacheRead: 0, cacheWrite: 0 },
    },
    {
      id: 'doubao-seedream-5-0-flash-260915',
      name: '豆包 Seedream 5.0 Flash',
      type: 'image',
      api: 'volcengine-ark-images',
      imageParameters: SEEDREAM_5_CAPABILITIES,
      price: { input: 0, output: 4.3, cacheRead: 0, cacheWrite: 0 },
    },
    {
      id: 'doubao-seedream-5-0-260128',
      name: '豆包 Seedream 5.0 Lite',
      type: 'image',
      api: 'volcengine-ark-images',
      imageParameters: SEEDREAM_5_CAPABILITIES,
      price: { input: 0, output: 8.4, cacheRead: 0, cacheWrite: 0 },
    },
    {
      id: 'doubao-seedream-4-5-251128',
      name: '豆包 Seedream 4.5',
      type: 'image',
      api: 'volcengine-ark-images',
      imageParameters: SEEDREAM_4_CAPABILITIES,
      price: { input: 0, output: 9.6, cacheRead: 0, cacheWrite: 0 },
    },
    {
      id: 'doubao-seedream-4-0-250828',
      name: '豆包 Seedream 4.0',
      type: 'image',
      api: 'volcengine-ark-images',
      imageParameters: SEEDREAM_4_CAPABILITIES,
      price: { input: 0, output: 7.2, cacheRead: 0, cacheWrite: 0 },
    },
  ],
  bailian: [
    {
      id: 'qwen-image-3.0-pro',
      name: 'Qwen Image 3.0 Pro',
      type: 'image',
      api: 'dashscope-images',
      imageParameters: QWEN_IMAGE_FLEX_CAPABILITIES,
      price: { input: 0, output: 9.6, cacheRead: 0, cacheWrite: 0 },
    },
    {
      id: 'qwen-image-3.0',
      name: 'Qwen Image 3.0',
      type: 'image',
      api: 'dashscope-images',
      imageParameters: QWEN_IMAGE_FLEX_CAPABILITIES,
      price: { input: 0, output: 7.2, cacheRead: 0, cacheWrite: 0 },
    },
    {
      id: 'qwen-image-2.1-pro',
      name: 'Qwen Image 2.1 Pro',
      type: 'image',
      api: 'dashscope-images',
      imageParameters: QWEN_IMAGE_FLEX_CAPABILITIES,
      price: { input: 0, output: 11, cacheRead: 0, cacheWrite: 0 },
    },
    {
      id: 'qwen-image-2.1-turbo',
      name: 'Qwen Image 2.1 Turbo',
      type: 'image',
      api: 'dashscope-images',
      imageParameters: QWEN_IMAGE_TURBO_CAPABILITIES,
      price: { input: 0, output: 4.4, cacheRead: 0, cacheWrite: 0 },
    },
    {
      id: 'qwen-image-2.0-pro',
      name: 'Qwen Image 2.0 Pro',
      type: 'image',
      api: 'dashscope-images',
      imageParameters: QWEN_IMAGE_FLEX_CAPABILITIES,
      price: { input: 0, output: 16.8, cacheRead: 0, cacheWrite: 0 },
    },
    {
      id: 'qwen-image-2.0',
      name: 'Qwen Image 2.0',
      type: 'image',
      api: 'dashscope-images',
      imageParameters: QWEN_IMAGE_FLEX_CAPABILITIES,
      price: { input: 0, output: 6.7, cacheRead: 0, cacheWrite: 0 },
    },
    {
      id: 'qwen-image-max',
      name: 'Qwen Image Max',
      type: 'image',
      api: 'dashscope-images',
      imageParameters: QWEN_IMAGE_FIXED_CAPABILITIES,
      price: { input: 0, output: 16.8, cacheRead: 0, cacheWrite: 0 },
    },
    {
      id: 'qwen-image-plus',
      name: 'Qwen Image Plus',
      type: 'image',
      api: 'dashscope-images',
      imageParameters: QWEN_IMAGE_FIXED_CAPABILITIES,
      price: { input: 0, output: 6.7, cacheRead: 0, cacheWrite: 0 },
    },
  ],
};

/** Fallback when a direct-image provider is missing from pi's provider list. */
const DIRECT_IMAGE_BASE_URLS: Record<string, string> = {
  openai: 'https://api.openai.com/v1',
  google: 'https://generativelanguage.googleapis.com/v1beta',
  'volcengine-ark': 'https://ark.cn-beijing.volces.com/api/v3',
  bailian: 'https://dashscope.aliyuncs.com/api/v1',
};

/**
 * Speech models pi does not ship in its registry.
 *
 * Includes real-time WebSocket streaming ASR providers (Volcengine/Doubao OpenSpeech,
 * Alibaba Bailian Qwen3-ASR/Fun-ASR, OpenAI Realtime) alongside HTTP/VAD chunked
 * models (Xiaomi MiMo, OpenAI Whisper, Groq Whisper). Base URL lives on the
 * provider row so official regional endpoints or relays can override cleanly.
 */
const DIRECT_VOICE_MODELS: Record<string, CatalogModel[]> = {
  xiaomi: [
    {
      id: 'mimo-v2.5-asr',
      name: 'MiMo-V2.5-ASR',
      type: 'asr',
      api: 'xiaomi-audio',
    },
    {
      id: 'mimo-v2.5-tts',
      name: 'MiMo-V2.5-TTS',
      type: 'tts',
      api: 'xiaomi-audio',
    },
    {
      id: 'mimo-v2.5-tts-voiceclone',
      name: 'MiMo-V2.5-TTS Voice Clone',
      type: 'tts',
      api: 'xiaomi-audio',
    },
    {
      id: 'mimo-v2.5-tts-voicedesign',
      name: 'MiMo-V2.5-TTS Voice Design',
      type: 'tts',
      api: 'xiaomi-audio',
    },
  ],
  'volcengine-speech': [
    {
      id: 'seed-asr-2.0-streaming',
      name: '豆包 Seed-ASR 2.0 实时流式',
      type: 'asr',
      api: 'volcengine-sauc-asr',
    },
    {
      id: 'bigasr-streaming',
      name: '豆包 流式大模型 ASR 1.0',
      type: 'asr',
      api: 'volcengine-sauc-asr',
    },
  ],
  bailian: [
    {
      id: 'qwen3-asr-flash-realtime',
      name: 'Qwen3 ASR Flash Realtime',
      type: 'asr',
      api: 'dashscope-realtime-asr',
    },
    {
      id: 'fun-asr-realtime',
      name: 'Fun-ASR Realtime',
      type: 'asr',
      api: 'dashscope-funasr-realtime',
    },
  ],
  openai: [
    {
      id: 'gpt-4o-transcribe',
      name: 'GPT-4o Transcribe (Realtime)',
      type: 'asr',
      api: 'openai-realtime-asr',
    },
    {
      id: 'gpt-4o-mini-transcribe',
      name: 'GPT-4o Mini Transcribe (Realtime)',
      type: 'asr',
      api: 'openai-realtime-asr',
    },
    {
      id: 'whisper-1',
      name: 'Whisper-1',
      type: 'asr',
      api: 'openai-audio',
    },
  ],
  groq: [
    {
      id: 'whisper-large-v3-turbo',
      name: 'Whisper Large V3 Turbo',
      type: 'asr',
      api: 'openai-audio',
    },
    {
      id: 'whisper-large-v3',
      name: 'Whisper Large V3',
      type: 'asr',
      api: 'openai-audio',
    },
  ],
};

/** Fallback when a voice-only provider is missing from pi's provider list. */
const DIRECT_VOICE_BASE_URLS: Record<string, string> = {
  xiaomi: 'https://api.xiaomimimo.com/v1',
  'volcengine-speech': 'https://openspeech.bytedance.com',
  bailian: 'https://dashscope.aliyuncs.com/api/v1',
  openai: 'https://api.openai.com/v1',
  groq: 'https://api.groq.com/openai/v1',
};

/**
 * pi's entire built-in catalog, flattened for the settings UI.
 *
 * 42 providers, ~1600 chat models, 63 pi image models + 15 first-party image
 * models (OpenAI / Gemini), 51 classifiers, 4 Xiaomi speech models, 14 API kinds. Everything the UI
 * shows (names, context windows, prices incl. tiers) comes from here, so
 * "pi 内置的 provider" are all reachable instead of a curated subset.
 */
export async function getCatalog(): Promise<CatalogProvider[]> {
  if (cache) return cache;

  const {
    builtinProviders,
    getBuiltinProviders,
    getBuiltinModels,
    getBuiltinImageModels,
    getBuiltinClassifierModels,
  } = await import('@earendil-works/pi-ai/providers/all');
  const oauthProviders = new Set<string>(
    builtinProviders()
      .filter((provider) => Boolean(provider.auth && (provider.auth as { oauth?: unknown }).oauth))
      .map((provider) => provider.id),
  );
  // 动态导入，和上面同一份理由：这个包只有 `import` 条件，主进程是 CJS，
  // 静态 `import` 会被编译成 `require('@earendil-works/pi-ai/models')` 并报
  // ERR_PACKAGE_PATH_NOT_EXPORTED。
  const { getSupportedThinkingLevels } = await import('@earendil-works/pi-ai/models');

  /**
   * pi 的可用思考档位。
   *
   * `getSupportedThinkingLevels()` 看的是模型的 `reasoning` 与 `thinkingLevelMap`：
   * 不支持思考给 `['off']`；支持的话 `off/minimal/low/medium/high` 默认可用，
   * `xhigh` / `max` 只有在映射里明确写过才出现。这与真正发请求时的规则是同一份，
   * 所以界面上能选的档位不会和运行时夹取的结果打架。
   */
  const supportedLevels = (model: BuiltinModelLike): string[] => {
    try {
      return getSupportedThinkingLevels(model as never);
    } catch {
      return [];
    }
  };

  const safe = <T>(load: () => readonly T[]): readonly T[] => {
    try {
      return load();
    } catch {
      return [];
    }
  };

  // pi only ships image pricing on OpenRouter (`vendor/model-id`); reuse it so
  // first-party `openai` / `google` entries track official SDK updates too.
  const openrouterImageCost = new Map<string, BuiltinModelLike['cost']>();
  for (const model of safe(() => getBuiltinImageModels('openrouter')) as unknown as BuiltinModelLike[]) {
    if (model.cost) openrouterImageCost.set(model.id, model.cost);
  }
  const directImageWithPrice = (model: CatalogModel, vendorId: string): CatalogModel => {
    const cost = openrouterImageCost.get(`${vendorId}/${model.id}`);
    const price = resolveCatalogPrice(cost, 'image') ?? model.price;
    return price ? { ...model, price } : { ...model };
  };

  const providers: CatalogProvider[] = [];

  for (const providerId of getBuiltinProviders()) {
    const toModel = (model: BuiltinModelLike, type: CatalogModel['type']): CatalogModel => ({
      id: model.id,
      name: model.name ?? model.id,
      type,
      api: model.api,
      contextWindow: model.contextWindow,
      reasoning: model.reasoning,
      // pi 自己知道每个模型能跑哪些思考档位——不要在这里另起一张表。
      // 只有对话模型才有思考档位；图片 / 分类 / 语音模型不挂这个字段。
      ...(type === 'chat' ? { thinkingLevels: supportedLevels(model) } : {}),
      vision: model.input?.includes('image') ?? false,
      ...(type === 'image' ? { imageParameters: imageCapabilitiesForProtocol(model.api) } : {}),
      price: resolveCatalogPrice(
        type === 'classifier'
          ? normalizeBuiltinClassifierCost(providerId, model.id, model.cost)
          : model.cost,
        type,
      ),
    });

    const chat = safe(() => getBuiltinModels(providerId)) as unknown as BuiltinModelLike[];
    const builtinImage = safe(() => getBuiltinImageModels(providerId)) as unknown as BuiltinModelLike[];
    const classifier = safe(() => getBuiltinClassifierModels(providerId)) as unknown as BuiltinModelLike[];

    const image = builtinImage.map((model) => toModel(model, 'image'));
    const known = new Set(image.map((model) => model.id));
    for (const model of DIRECT_IMAGE_MODELS[providerId] ?? []) {
      if (!known.has(model.id)) image.push(directImageWithPrice(model, providerId));
    }

    const voice = (DIRECT_VOICE_MODELS[providerId] ?? []).map((model) => ({ ...model }));
    const video = (DIRECT_VIDEO_MODELS[providerId] ?? []).map((model) => ({ ...model }));

    if (
      chat.length === 0 &&
      image.length === 0 &&
      video.length === 0 &&
      classifier.length === 0 &&
      voice.length === 0
    ) {
      continue;
    }

    const models = [
      ...chat.map((model) => toModel(model, 'chat')),
      ...image,
      ...video,
      ...classifier.map((model) => toModel(model, 'classifier')),
      ...voice,
    ];

    providers.push({
      id: providerId,
      baseUrl:
        chat[0]?.baseUrl ??
        builtinImage[0]?.baseUrl ??
        DIRECT_IMAGE_BASE_URLS[providerId] ??
        DIRECT_VIDEO_BASE_URLS[providerId] ??
        DIRECT_VOICE_BASE_URLS[providerId] ??
        '',
      apis: Array.from(new Set(models.map((model) => model.api))).sort(),
      supportsOauth: oauthProviders.has(providerId),
      counts: {
        chat: chat.length,
        image: image.length,
        video: video.length,
        classifier: classifier.length,
        asr: voice.filter((model) => model.type === 'asr').length,
        tts: voice.filter((model) => model.type === 'tts').length,
      },
      models,
    });
  }

  // Defensive: keep direct image/video/voice providers reachable even if pi
  // does not ship a built-in entry for them (e.g. Bailian, Volcengine, Kling).
  const covered = new Set(providers.map((provider) => provider.id));
  const directProviderIds = new Set([
    ...Object.keys(DIRECT_IMAGE_MODELS),
    ...Object.keys(DIRECT_VIDEO_MODELS),
    ...Object.keys(DIRECT_VOICE_MODELS),
  ]);
  for (const providerId of directProviderIds) {
    if (covered.has(providerId)) continue;
    const imageModels = (DIRECT_IMAGE_MODELS[providerId] ?? []).map((model) =>
      directImageWithPrice(model, providerId),
    );
    const videoModels = (DIRECT_VIDEO_MODELS[providerId] ?? []).map((model) => ({ ...model }));
    const voiceModels = (DIRECT_VOICE_MODELS[providerId] ?? []).map((model) => ({ ...model }));
    const models = [...imageModels, ...videoModels, ...voiceModels];
    providers.push({
      id: providerId,
      baseUrl:
        DIRECT_IMAGE_BASE_URLS[providerId] ??
        DIRECT_VIDEO_BASE_URLS[providerId] ??
        DIRECT_VOICE_BASE_URLS[providerId] ??
        '',
      apis: Array.from(new Set(models.map((model) => model.api))).sort(),
      supportsOauth: false,
      counts: {
        chat: 0,
        image: imageModels.length,
        video: videoModels.length,
        classifier: 0,
        asr: voiceModels.filter((model) => model.type === 'asr').length,
        tts: voiceModels.filter((model) => model.type === 'tts').length,
      },
      models,
    });
    covered.add(providerId);
  }

  // Built-in default AI aggregation gateway (Wordless) serving LLM, Image, and Decision.
  const wordless = { ...buildWordlessCatalogProvider(), supportsOauth: false };
  if (!covered.has(wordless.id)) {
    providers.push(wordless);
    covered.add(wordless.id);
  }

  cache = providers.sort((a, b) => {
    if (a.id === wordless.id && b.id !== wordless.id) return -1;
    if (b.id === wordless.id && a.id !== wordless.id) return 1;
    return a.id.localeCompare(b.id);
  });
  return cache;
}

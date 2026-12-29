import {
  WORDLESS_BASE_URL,
  WORDLESS_PROVIDER_ID,
  WORDLESS_PROVIDER_NAME,
  inferNativeChatProtocol,
  type CatalogModel,
  type CatalogProvider,
  type ChatProtocol,
  type ModelOption,
  type ProviderDraft,
} from '@opc/shared/domain';
import {
  GPT_IMAGE_2_6_CAPABILITIES,
  imageCapabilitiesForProtocol,
} from './imageCapabilities';

/**
 * First-party OpenAI image models (including GPT Image 1 / 2 / 2.5 / 2.6 and GPT-5 Image).
 * Shared between `catalog.ts` (`openai`) and Wordless so capabilities and pricing stay in sync.
 */
export const OPENAI_DIRECT_IMAGE_MODELS: readonly CatalogModel[] = [
  {
    id: 'gpt-5-image',
    name: 'GPT-5 Image',
    type: 'image',
    api: 'openai-images',
    price: { input: 10, output: 40, cacheRead: 1.25, cacheWrite: 0 },
  },
  {
    id: 'gpt-5-image-mini',
    name: 'GPT-5 Image Mini',
    type: 'image',
    api: 'openai-images',
    price: { input: 2.5, output: 8, cacheRead: 0.25, cacheWrite: 0 },
  },
  {
    id: 'gpt-5.4-image-2',
    name: 'GPT-5.4 Image 2',
    type: 'image',
    api: 'openai-images',
    price: { input: 8, output: 30, cacheRead: 2, cacheWrite: 0 },
  },
  {
    id: 'gpt-image-1',
    name: 'GPT Image 1',
    type: 'image',
    api: 'openai-images',
    price: { input: 10, output: 40, cacheRead: 1.25, cacheWrite: 0 },
  },
  {
    id: 'gpt-image-1-mini',
    name: 'GPT Image 1 Mini',
    type: 'image',
    api: 'openai-images',
    price: { input: 2.5, output: 8, cacheRead: 0.25, cacheWrite: 0 },
  },
  {
    id: 'gpt-image-2',
    name: 'GPT Image 2',
    type: 'image',
    api: 'openai-images',
    price: { input: 8, output: 30, cacheRead: 2, cacheWrite: 0 },
  },
  {
    id: 'gpt-image-2.5-flare',
    name: 'GPT Image 2.5 Flare',
    type: 'image',
    api: 'openai-images',
    price: { input: 8, output: 30, cacheRead: 2, cacheWrite: 0 },
  },
  {
    id: 'gpt-image-2.5-sunburst',
    name: 'GPT Image 2.5 Sunburst',
    type: 'image',
    api: 'openai-images',
    price: { input: 8, output: 30, cacheRead: 2, cacheWrite: 0 },
  },
  {
    id: 'gpt-image-2.6-flare',
    name: 'GPT Image 2.6 Flare',
    type: 'image',
    api: 'openai-images',
    imageParameters: GPT_IMAGE_2_6_CAPABILITIES,
    price: { input: 8, output: 30, cacheRead: 2, cacheWrite: 10 },
  },
  {
    id: 'gpt-image-2.6-sunburst',
    name: 'GPT Image 2.6 Sunburst',
    type: 'image',
    api: 'openai-images',
    imageParameters: GPT_IMAGE_2_6_CAPABILITIES,
    price: { input: 8, output: 30, cacheRead: 2, cacheWrite: 10 },
  },
];

/** First-party Google Gemini image models shared between `catalog.ts` (`google`) and Wordless. */
export const GOOGLE_DIRECT_IMAGE_MODELS: readonly CatalogModel[] = [
  {
    id: 'gemini-2.5-flash-image',
    name: 'Nano Banana (Gemini 2.5 Flash Image)',
    type: 'image',
    api: 'google-images',
    price: { input: 0.3, output: 30, cacheRead: 0.03, cacheWrite: 0.083 },
  },
  {
    id: 'gemini-3-pro-image',
    name: 'Nano Banana Pro (Gemini 3 Pro Image)',
    type: 'image',
    api: 'google-images',
    price: { input: 2, output: 120, cacheRead: 0.2, cacheWrite: 0.375 },
  },
  {
    id: 'gemini-3-pro-image-preview',
    name: 'Nano Banana Pro (Preview)',
    type: 'image',
    api: 'google-images',
    price: { input: 2, output: 120, cacheRead: 0.2, cacheWrite: 0.375 },
  },
  {
    id: 'gemini-3.1-flash-image',
    name: 'Nano Banana 2 (Gemini 3.1 Flash Image)',
    type: 'image',
    api: 'google-images',
    price: { input: 0.5, output: 60, cacheRead: 0, cacheWrite: 0 },
  },
  {
    id: 'gemini-3.1-flash-image-preview',
    name: 'Nano Banana 2 (Preview)',
    type: 'image',
    api: 'google-images',
    price: { input: 0.5, output: 60, cacheRead: 0, cacheWrite: 0 },
  },
  {
    id: 'gemini-3.1-flash-lite-image',
    name: 'Nano Banana 2 Lite',
    type: 'image',
    api: 'google-images',
    price: { input: 0.25, output: 30, cacheRead: 0, cacheWrite: 0 },
  },
  {
    id: 'gemini-nano-banana-2.1',
    name: 'Nano Banana 2.1',
    type: 'image',
    api: 'google-images',
    price: { input: 1.5, output: 30, cacheRead: 0, cacheWrite: 0 },
  },
  {
    id: 'gemini-nano-banana-3',
    name: 'Nano Banana 3',
    type: 'image',
    api: 'google-images',
    price: { input: 1.5, output: 30, cacheRead: 0, cacheWrite: 0 },
  },
];

interface ChatSpec {
  id: string;
  name: string;
  contextWindow: number;
  api?: ChatProtocol;
  reasoning?: boolean;
  thinkingLevels?: string[];
  vision?: boolean;
  price?: [input: number, output: number, cacheRead?: number, cacheWrite?: number];
}

const chat = (spec: ChatSpec): CatalogModel => {
  const reasoning = spec.reasoning ?? true;
  const thinkingLevels = spec.thinkingLevels ?? (reasoning ? ['off', 'minimal', 'low', 'medium', 'high'] : ['off']);
  const [input = 0, output = 0, cacheRead = 0, cacheWrite = 0] = spec.price ?? [];
  return {
    id: spec.id,
    name: spec.name,
    type: 'chat',
    api: spec.api ?? inferNativeChatProtocol(spec.id),
    contextWindow: spec.contextWindow,
    reasoning,
    thinkingLevels,
    vision: spec.vision ?? true,
    price: { input, output, cacheRead, cacheWrite },
  };
};

const WORDLESS_CHAT_SPECS: readonly ChatSpec[] = [
  // ── 国模：DeepSeek V4 系列 (+ 兼容 alias) ───────────────────────────────
  {
    id: 'deepseek-v4-pro',
    name: 'DeepSeek V4 Pro',
    contextWindow: 1_000_000,
    thinkingLevels: ['off', 'high', 'max'],
    vision: false,
    price: [1.32, 3.96, 0.044, 0],
  },
  {
    id: 'deepseek-v4.1-flash',
    name: 'DeepSeek V4.1 Flash',
    contextWindow: 1_000_000,
    thinkingLevels: ['low', 'high', 'max'],
    price: [0.3, 1.2, 0.006, 0],
  },
  {
    id: 'deepseek-v4-flash',
    name: 'DeepSeek V4 Flash',
    contextWindow: 1_000_000,
    thinkingLevels: ['high', 'max'],
    vision: false,
    price: [0.13, 0.26, 0.028, 0],
  },
  {
    id: 'deepseek-v4.1-flash-1214',
    name: 'DeepSeek V4.1 Flash 1214',
    contextWindow: 1_048_576,
    thinkingLevels: ['low', 'high', 'max'],
    price: [0.3, 1.2, 0.007, 0],
  },
  {
    id: 'deepseek-v4.1-flash-1017',
    name: 'DeepSeek V4.1 Flash 1017',
    contextWindow: 1_000_000,
    thinkingLevels: ['low', 'high', 'max'],
    price: [0.3, 1.2, 0.006, 0],
  },

  // ── 国模：Kimi K3 系列 ──────────────────────────────────────────────────
  {
    id: 'kimi-k3.2-flash',
    name: 'Kimi K3.2 Flash',
    contextWindow: 1_048_576,
    thinkingLevels: ['low', 'medium', 'high', 'xhigh', 'max'],
    price: [0.3, 1.2, 0.006, 0],
  },
  {
    id: 'kimi-k3.1-pro',
    name: 'Kimi K3.1 Pro',
    contextWindow: 1_048_576,
    thinkingLevels: ['low', 'high', 'max'],
    price: [2, 10, 0.2, 0],
  },
  {
    id: 'kimi-k3.1-pro-highspeed',
    name: 'Kimi K3.1 Pro Highspeed',
    contextWindow: 1_048_576,
    thinkingLevels: ['low', 'high', 'max'],
    price: [4, 20, 0.2, 0],
  },
  {
    id: 'kimi-k3',
    name: 'Kimi K3',
    contextWindow: 1_048_576,
    thinkingLevels: ['low', 'high', 'max'],
    price: [3, 15, 0.3, 0],
  },

  // ── 国模：GLM / MiniMax 最新系列 ────────────────────────────────────────
  {
    id: 'glm-5.4',
    name: 'GLM-5.4',
    contextWindow: 1_000_000,
    thinkingLevels: ['low', 'high', 'max'],
    price: [1.4, 4.4, 0.26, 0],
  },
  {
    id: 'glm-5.3',
    name: 'GLM-5.3',
    contextWindow: 1_000_000,
    thinkingLevels: ['low', 'high', 'max'],
    vision: false,
    price: [1.4, 4.4, 0.26, 0],
  },
  {
    id: 'glm-5.3-flash',
    name: 'GLM-5.3-Flash',
    contextWindow: 1_000_000,
    thinkingLevels: ['low', 'high', 'max'],
    price: [0.15, 0.5, 0.03, 0],
  },
  {
    id: 'MiniMax-M4',
    name: 'MiniMax M4',
    contextWindow: 1_000_000,
    thinkingLevels: ['low', 'medium', 'high', 'xhigh', 'max'],
    price: [0.8, 3.1, 0.05, 0],
  },
  {
    id: 'MiniMax-M4-Highspeed',
    name: 'MiniMax M4 Highspeed',
    contextWindow: 1_000_000,
    thinkingLevels: ['low', 'medium', 'high', 'xhigh', 'max'],
    price: [1.6, 6.2, 0.1, 0],
  },
  {
    id: 'MiniMax-M3.1-Flash',
    name: 'MiniMax M3.1 Flash',
    contextWindow: 1_000_000,
    thinkingLevels: ['low', 'medium', 'high', 'xhigh', 'max'],
    price: [0.15, 0.6, 0.015, 0],
  },
  {
    id: 'MiniMax-M3',
    name: 'MiniMax M3',
    contextWindow: 1_000_000,
    price: [0.3, 1.2, 0.06, 0],
  },

  // ── xAI Grok 系列 (仅保留 4.6 / 4.7) ───────────────────────────────────────
  {
    id: 'grok-4.7',
    name: 'Grok 4.7',
    contextWindow: 500_000,
    thinkingLevels: ['low', 'medium', 'high', 'xhigh'],
    price: [2, 6, 0.5, 0],
  },
  {
    id: 'grok-4.6',
    name: 'Grok 4.6',
    contextWindow: 500_000,
    thinkingLevels: ['low', 'medium', 'high', 'xhigh'],
    price: [2, 6, 0.5, 0],
  },

  // ── Anthropic Claude 最新全系列 ─────────────────────────────────────────
  {
    id: 'claude-opus-5-6',
    name: 'Claude Opus 5.6',
    contextWindow: 1_000_000,
    thinkingLevels: ['low', 'medium', 'high', 'xhigh', 'max'],
    price: [4, 20, 0.2, 5],
  },
  {
    id: 'claude-sonnet-5-6',
    name: 'Claude Sonnet 5.6',
    contextWindow: 1_000_000,
    thinkingLevels: ['low', 'medium', 'high', 'xhigh', 'max'],
    price: [2, 10, 0.1, 2.5],
  },
  {
    id: 'claude-opus-5-5',
    name: 'Claude Opus 5.5',
    contextWindow: 1_000_000,
    thinkingLevels: ['low', 'medium', 'high', 'xhigh', 'max'],
    price: [4, 20, 0.2, 5],
  },
  {
    id: 'claude-sonnet-5-5',
    name: 'Claude Sonnet 5.5',
    contextWindow: 1_000_000,
    thinkingLevels: ['low', 'medium', 'high', 'xhigh', 'max'],
    price: [2, 10, 0.1, 2.5],
  },
  {
    id: 'claude-haiku-5-5',
    name: 'Claude Haiku 5.5',
    contextWindow: 1_000_000,
    thinkingLevels: ['off', 'low', 'medium', 'high', 'xhigh', 'max'],
    price: [0.1, 0.5, 0.01, 0.125],
  },
  {
    id: 'claude-fable-5-2',
    name: 'Claude Fable 5.2',
    contextWindow: 1_000_000,
    thinkingLevels: ['minimal', 'low', 'medium', 'high', 'xhigh', 'max'],
    price: [8, 40, 0.2, 10],
  },
  {
    id: 'claude-fable-5-1',
    name: 'Claude Fable 5.1',
    contextWindow: 1_000_000,
    thinkingLevels: ['minimal', 'low', 'medium', 'high', 'xhigh', 'max'],
    price: [10, 50, 0.25, 12.5],
  },
  {
    id: 'claude-fable-5',
    name: 'Claude Fable 5',
    contextWindow: 1_000_000,
    thinkingLevels: ['minimal', 'low', 'medium', 'high', 'xhigh', 'max'],
    price: [10, 50, 1, 12.5],
  },
  {
    id: 'claude-opus-5',
    name: 'Claude Opus 5',
    contextWindow: 1_000_000,
    thinkingLevels: ['off', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'],
    price: [5, 25, 0.5, 6.25],
  },
  {
    id: 'claude-sonnet-5',
    name: 'Claude Sonnet 5',
    contextWindow: 1_000_000,
    thinkingLevels: ['off', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'],
    price: [2, 10, 0.2, 2.5],
  },
  {
    id: 'claude-opus-4-8',
    name: 'Claude Opus 4.8',
    contextWindow: 1_000_000,
    thinkingLevels: ['off', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'],
    price: [5, 25, 0.5, 6.25],
  },
  {
    id: 'claude-opus-4-7',
    name: 'Claude Opus 4.7',
    contextWindow: 1_000_000,
    thinkingLevels: ['off', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'],
    price: [5, 25, 0.5, 6.25],
  },
  {
    id: 'claude-opus-4-6',
    name: 'Claude Opus 4.6',
    contextWindow: 1_000_000,
    thinkingLevels: ['off', 'minimal', 'low', 'medium', 'high', 'max'],
    price: [5, 25, 0.5, 6.25],
  },
  {
    id: 'claude-sonnet-4-6',
    name: 'Claude Sonnet 4.6',
    contextWindow: 1_000_000,
    thinkingLevels: ['off', 'minimal', 'low', 'medium', 'high', 'max'],
    price: [3, 15, 0.3, 3.75],
  },
  {
    id: 'claude-opus-4-5',
    name: 'Claude Opus 4.5',
    contextWindow: 200_000,
    price: [5, 25, 0.5, 6.25],
  },
  {
    id: 'claude-sonnet-4-5',
    name: 'Claude Sonnet 4.5',
    contextWindow: 200_000,
    price: [3, 15, 0.3, 3.75],
  },
  {
    id: 'claude-haiku-4-5',
    name: 'Claude Haiku 4.5',
    contextWindow: 200_000,
    price: [1, 5, 0.1, 1.25],
  },

  // ── OpenAI GPT 全系列 ───────────────────────────────────────────────────
  {
    id: 'gpt-6.3-astra',
    name: 'GPT-6.3 Astra',
    contextWindow: 272_000,
    thinkingLevels: ['low', 'medium', 'high', 'xhigh', 'max'],
    price: [8, 40, 0.4, 10],
  },
  {
    id: 'gpt-6.2-astra',
    name: 'GPT-6.2 Astra',
    contextWindow: 272_000,
    thinkingLevels: ['low', 'medium', 'high', 'xhigh', 'max'],
    price: [8, 40, 0.4, 10],
  },
  {
    id: 'gpt-6.2-sol',
    name: 'GPT-6.2 Sol',
    contextWindow: 272_000,
    thinkingLevels: ['low', 'medium', 'high', 'xhigh', 'max'],
    price: [2, 10, 0.1, 2.5],
  },
  {
    id: 'gpt-6.1-sol',
    name: 'GPT-6.1 Sol',
    contextWindow: 272_000,
    thinkingLevels: ['low', 'medium', 'high', 'xhigh', 'max'],
    price: [2, 10, 0.1, 2.5],
  },
  {
    id: 'gpt-6.1-terra',
    name: 'GPT-6.1 Terra',
    contextWindow: 272_000,
    thinkingLevels: ['off', 'low', 'medium', 'high', 'xhigh', 'max'],
    price: [1, 5, 0.05, 1.25],
  },
  {
    id: 'gpt-6-astra',
    name: 'GPT-6 Astra',
    contextWindow: 272_000,
    thinkingLevels: ['low', 'medium', 'high', 'xhigh', 'max'],
    price: [10, 50, 1, 12.5],
  },
  {
    id: 'gpt-6-sol',
    name: 'GPT-6 Sol',
    contextWindow: 272_000,
    thinkingLevels: ['off', 'low', 'medium', 'high', 'xhigh', 'max'],
    price: [2, 10, 0.2, 2.5],
  },
  {
    id: 'gpt-daybreak-blue-latest',
    name: 'Daybreak Blue',
    contextWindow: 1_050_000,
    thinkingLevels: ['off', 'low', 'medium', 'high', 'xhigh', 'max'],
    price: [5, 30, 0.5, 6.25],
  },
  {
    id: 'gpt-5.6-sol',
    name: 'GPT-5.6 Sol',
    contextWindow: 272_000,
    thinkingLevels: ['off', 'low', 'medium', 'high', 'xhigh', 'max'],
    price: [4, 20, 0.4, 5],
  },
  {
    id: 'gpt-5.6-terra',
    name: 'GPT-5.6 Terra',
    contextWindow: 272_000,
    thinkingLevels: ['off', 'low', 'medium', 'high', 'xhigh', 'max'],
    price: [2, 12, 0.2, 2.5],
  },
  {
    id: 'gpt-5.6-luna',
    name: 'GPT-5.6 Luna',
    contextWindow: 272_000,
    thinkingLevels: ['off', 'low', 'medium', 'high', 'xhigh', 'max'],
    price: [0.2, 1.2, 0.02, 0.25],
  },
  // ── Google Gemini 系列 (仅保留 Gemini 3 及以后) ─────────────────────────────
  {
    id: 'gemini-helium',
    name: 'Gemini Helium',
    contextWindow: 1_048_576,
    thinkingLevels: ['minimal', 'low', 'medium', 'high', 'xhigh'],
    price: [1.5, 7.5, 0.075, 0],
  },
  {
    id: 'gemini-4-carbon',
    name: 'Gemini 4 Carbon',
    contextWindow: 1_048_576,
    thinkingLevels: ['low', 'medium', 'high'],
    price: [4, 20, 0.2, 0],
  },
  {
    id: 'gemini-4-argon',
    name: 'Gemini 4 Argon',
    contextWindow: 1_048_576,
    thinkingLevels: ['low', 'medium', 'high'],
    price: [4, 20, 0.2, 0],
  },
  {
    id: 'gemini-4-neon',
    name: 'Gemini 4 Neon',
    contextWindow: 1_048_576,
    thinkingLevels: ['low', 'medium', 'high', 'xhigh'],
    price: [3, 15, 0.15, 0],
  },
  {
    id: 'gemini-4-hydrogen',
    name: 'Gemini 4 Hydrogen',
    contextWindow: 1_048_576,
    thinkingLevels: ['low', 'medium', 'high', 'xhigh'],
    price: [1.5, 7.5, 0.075, 0],
  },
  {
    id: 'gemini-3.8-flash',
    name: 'Gemini 3.8 Flash',
    contextWindow: 1_048_576,
    thinkingLevels: ['low', 'medium', 'high'],
    price: [0.75, 3.75, 0.075, 0],
  },
  {
    id: 'gemini-3.1-pro-preview',
    name: 'Gemini 3.1 Pro Preview',
    contextWindow: 1_048_576,
    thinkingLevels: ['low', 'medium', 'high'],
    price: [2, 12, 0.2, 0],
  },
];

const withProtocolCapabilities = (model: CatalogModel): CatalogModel => ({
  ...model,
  imageParameters: model.imageParameters ?? imageCapabilitiesForProtocol(model.api),
});

const WORDLESS_IMAGE_MODELS: readonly CatalogModel[] = OPENAI_DIRECT_IMAGE_MODELS.filter((model) =>
  model.id.startsWith('gpt-image-2'),
).map(withProtocolCapabilities);

const WORDLESS_DECISION_MODELS: readonly CatalogModel[] = [
  {
    id: 'gpt-6-luna',
    name: 'GPT-6 Luna',
    type: 'classifier',
    api: 'openai-decisions',
    contextWindow: 128_000,
    price: { input: 0.15, output: 0, cacheRead: 0, cacheWrite: 0 },
  },
  {
    id: 'jev-latest',
    name: 'TypeSafe Jev Latest',
    type: 'classifier',
    api: 'typesafe-system-one',
    contextWindow: 64_000,
    price: { input: 0.042, output: 0, cacheRead: 0, cacheWrite: 0 },
  },
  {
    id: 'typesafe/jev-1.14',
    name: 'TypeSafe Jev 1.14',
    type: 'classifier',
    api: 'typesafe-system-one',
    contextWindow: 64_000,
    price: { input: 0.042, output: 0, cacheRead: 0, cacheWrite: 0 },
  },
];

const WORDLESS_ASR_MODELS: readonly CatalogModel[] = [
  {
    id: 'whisper-1',
    name: 'Whisper-1',
    type: 'asr',
    api: 'openai-audio',
  },
  {
    id: 'gpt-4o-mini-transcribe',
    name: 'GPT-4o Mini Transcribe (Realtime)',
    type: 'asr',
    api: 'openai-realtime-asr',
  },
  {
    id: 'gpt-4o-transcribe',
    name: 'GPT-4o Transcribe (Realtime)',
    type: 'asr',
    api: 'openai-realtime-asr',
  },
];

/**
 * Starter catalog models exposed by the built-in Wordless aggregation gateway
 * across LLM (chat), Image, Voice (ASR), and Decision pages.
 *
 * Chat models speak `openai-completions` by default (matching New API's
 * `/v1/chat/completions` & `/v1/models` conventions) and can also be refreshed live
 * via "拉取模型" once the user configures an API key.
 */
export const WORDLESS_CATALOG_MODELS: readonly CatalogModel[] = [
  ...WORDLESS_CHAT_SPECS.map(chat),
  ...WORDLESS_IMAGE_MODELS,
  ...WORDLESS_DECISION_MODELS,
  ...WORDLESS_ASR_MODELS,
];

/** Ordered protocols advertised by Wordless; `openai-completions` stays first so `/models` & chat default to OpenAI compat. */
export const WORDLESS_APIS: readonly string[] = [
  'openai-completions',
  'openai-responses',
  'anthropic-messages',
  'google-generative-ai',
  'openai-images',
  'openrouter-images',
  'google-images',
  'openai-decisions',
  'typesafe-system-one',
  'openai-audio',
  'openai-realtime-asr',
];

export const WORDLESS_PROVIDER_PRESET: Omit<ProviderDraft, 'apiKey'> = {
  id: WORDLESS_PROVIDER_ID,
  name: WORDLESS_PROVIDER_NAME,
  baseUrl: WORDLESS_BASE_URL,
  api: 'openai-completions',
  isCustom: false,
  scope: 'llm',
};

export const WORDLESS_STARTER_REVISION = '6';

/**
 * Legacy Wordless starter IDs retired across Wordless catalog trims (including
 * GPT < 5.6 / Cyber / Daybreak Red, Gemini < 3 / Latest aliases, Gemini image models,
 * Grok outside 4.6/4.7, MiMo, DeepSeek Chat / Flash Official / V4 Pro 0813 / Reasoner,
 * Kimi K2.6 / K2.7 Code, Qwen series, and GLM-5.2). Pruned once per revision in ModelConfigService.
 */
export const WORDLESS_RETIRED_STARTER_IDS: ReadonlySet<string> = new Set([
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
  'kimi-k2.7-code',
  'kimi-k2.6',
  'qwen4-max',
  'qwen3.8-max',
  'qwen3.8-flash',
  'qwen3.7-max',
  'qwen3.6-plus',
  'glm-5.2',
  'gpt-5.5',
  'gpt-5.5-pro',
  'gpt-5.4',
  'gpt-5.4-mini',
  'gpt-5.4-nano',
  'gpt-5.4-pro',
  'gpt-5.3-codex',
  'gpt-5.2',
  'gpt-5.2-pro',
  'gpt-5.1',
  'gpt-5',
  'gpt-5-mini',
  'gpt-5-nano',
  'gpt-5-pro',
  'gpt-4.1',
  'gpt-4.1-mini',
  'gpt-4o',
  'gpt-4o-mini',
  'o3',
  'o3-pro',
  'chat-latest',
  'gemini-2.5-pro',
  'gemini-2.5-flash',
  'grok-4.5',
  'grok-4.3',
  'gpt-5-image',
  'gpt-5-image-mini',
  'gpt-5.4-image-2',
  'gpt-image-1',
  'gpt-image-1-mini',
  'dall-e-3',
  'gemini-2.5-flash-image',
  'gemini-3-pro-image',
  'gemini-3-pro-image-preview',
  'gemini-3.1-flash-image',
  'gemini-3.1-flash-image-preview',
  'gemini-3.1-flash-lite-image',
  'gemini-nano-banana-2.1',
]);

/**
 * Starter IDs retired specifically from Wordless LLM (chat) while remaining
 * supported under another capability (e.g. `gpt-6-luna` as a Decision classifier).
 */
export const WORDLESS_RETIRED_CHAT_STARTER_IDS: ReadonlySet<string> = new Set([
  'gpt-6-luna',
]);

/** Returns true if a stored Wordless starter row should be pruned for the current revision. */
export function isRetiredWordlessStarterModel(
  model: Pick<ModelOption, 'id' | 'capability'>,
): boolean {
  return (
    WORDLESS_RETIRED_STARTER_IDS.has(model.id) ||
    (model.capability === 'chat' && WORDLESS_RETIRED_CHAT_STARTER_IDS.has(model.id))
  );
}

/** Builds the catalog representation of the built-in Wordless provider. */
export function buildWordlessCatalogProvider(): CatalogProvider {
  const models = WORDLESS_CATALOG_MODELS.map((model) => ({ ...model }));
  const countOf = (type: CatalogModel['type']) => models.filter((model) => model.type === type).length;
  return {
    id: WORDLESS_PROVIDER_ID,
    baseUrl: WORDLESS_BASE_URL,
    apis: [...WORDLESS_APIS],
    counts: {
      chat: countOf('chat'),
      image: countOf('image'),
      video: countOf('video'),
      classifier: countOf('classifier'),
      asr: countOf('asr'),
      tts: countOf('tts'),
    },
    models,
  };
}

/** Starter chat rows persisted when Wordless is seeded or upgraded in SQLite. */
export function buildWordlessStarterChatModels(): ModelOption[] {
  return WORDLESS_CATALOG_MODELS.filter((model) => model.type === 'chat').map((model) => ({
    id: model.id,
    name: model.name,
    capability: 'chat',
    api: model.api,
    contextWindow: model.contextWindow,
    vision: model.vision,
    reasoning: model.reasoning,
    inputUsdPerM: model.price?.input,
    outputUsdPerM: model.price?.output,
    cacheReadUsdPerM: model.price?.cacheRead,
    cacheWriteUsdPerM: model.price?.cacheWrite,
  }));
}

const ORIGIN_ONLY_URL = /^https?:\/\/[^/]+$/i;
const V1_PATH_PROTOCOLS = new Set([
  'openai-completions',
  'openai-responses',
  'openai-images',
  'openrouter-images',
  'openrouter-chat-images',
  'openai-decisions',
  'typesafe-system-one',
  'openai-audio',
  'openai-realtime-asr',
]);

/**
 * Adapts a multi-protocol aggregator/relay base URL (e.g. New API / One API /
 * OpenRouter-style gateways) when a model uses a protocol with a different
 * version-path convention than the provider's base URL:
 * - `anthropic-messages` (`@anthropic-ai/sdk` appends `/v1/messages`) -> strip trailing `/v1` or `/v1beta`
 * - `google-generative-ai` / `google-images` -> swap `/v1` to `/v1beta` (or append `/v1beta` on origin-only URLs)
 * - OpenAI-compatible `/v1` protocols -> swap `/v1beta` to `/v1` (or append `/v1` on origin-only URLs)
 */
export function adaptMultiProtocolBaseUrl(rawBaseUrl: string, api?: string): string {
  const trimmed = rawBaseUrl.trim().replace(/\/+$/, '');
  if (!trimmed) return '';
  if (api === 'anthropic-messages') {
    return trimmed.replace(/\/(?:v1beta|v1)$/i, '');
  }
  if (api === 'google-generative-ai' || api === 'google-images') {
    if (/\/v1beta$/i.test(trimmed)) return trimmed;
    if (/\/v1$/i.test(trimmed)) return trimmed.replace(/\/v1$/i, '/v1beta');
    return ORIGIN_ONLY_URL.test(trimmed) ? `${trimmed}/v1beta` : trimmed;
  }
  if (!api || V1_PATH_PROTOCOLS.has(api)) {
    if (/\/v1beta$/i.test(trimmed)) return trimmed.replace(/\/v1beta$/i, '/v1');
    return ORIGIN_ONLY_URL.test(trimmed) ? `${trimmed}/v1` : trimmed;
  }
  return trimmed;
}

/**
 * Adapts Wordless's New API gateway base URL (`https://newapi.20250230.xyz/v1` or root)
 * to the path convention required by each upstream protocol:
 * - `anthropic-messages` (`@anthropic-ai/sdk` appends `/v1/messages`) -> root without `/v1`
 * - `google-generative-ai` / `google-images` -> `<root>/v1beta`
 * - OpenAI-compatible (`/chat/completions`, `/responses`, `/models`, `/images/generations`,
 *   `/decisions`, `/systemone`) -> `<root>/v1`
 */
export function adaptWordlessBaseUrl(rawBaseUrl: string, api?: string): string {
  const trimmed = (rawBaseUrl.trim() || WORDLESS_BASE_URL).replace(/\/+$/, '');
  const root = trimmed.replace(/\/(?:v1beta|v1)$/i, '');
  switch (api) {
    case 'anthropic-messages':
      return root;
    case 'google-generative-ai':
    case 'google-images':
      return `${root}/v1beta`;
    default:
      return `${root}/v1`;
  }
}

/**
 * Resolves a provider's wire base URL for a specific protocol.
 *
 * - Wordless always adapts across `/v1`, root, and `/v1beta`.
 * - Any other provider adapts automatically when a model explicitly overrides
 *   the provider's default protocol (`providerApi && api && api !== providerApi`),
 *   keeping single-protocol direct providers and custom paths untouched.
 */
export function resolveProviderBaseUrl(
  providerId: string,
  rawBaseUrl: string,
  api?: string,
  providerApi?: string,
): string {
  if (providerId === WORDLESS_PROVIDER_ID) {
    return adaptWordlessBaseUrl(rawBaseUrl, api);
  }
  if (providerApi && api && api !== providerApi) {
    return adaptMultiProtocolBaseUrl(rawBaseUrl, api);
  }
  return rawBaseUrl.replace(/\/+$/, '');
}

import { defaultNetworkClient, type NetworkClient } from '../network/networkClient';
import type { ImageParameterName } from '@opc/shared/domain';
import { isGptImage26Model, isSeedream3Model } from './imageCapabilities';

export type GenerateImageOptions = Partial<Record<ImageParameterName, string | number | boolean>>;

const DEFAULT_IMAGE_TIMEOUT_MS = 120_000;
const GIF_IMAGE_TIMEOUT_MS = 180_000;

/** Wire protocols an image model can speak. Mirrors `ModelOption.api`. */
export const IMAGE_PROTOCOLS = [
  'openai-images',
  'openrouter-images',
  'google-images',
  'volcengine-ark-images',
  'dashscope-images',
] as const;

export interface GenerateImageInput {
  baseUrl: string;
  apiKey: string;
  model: string;
  prompt: string;
  options?: GenerateImageOptions;
  /** `ModelOption.api`; unknown values fall back to `openai-images`. */
  protocol?: string;
  /** OpenAI-compatible size string, e.g. `1024x1024`. */
  size?: string;
  signal?: AbortSignal;
  /** Provider id, for request attribution when logging failures. */
  providerId?: string;
  /** Network seam; defaults to the plain global fetch (tests). */
  network?: NetworkClient;
}

export interface GeneratedImage {
  bytes: Buffer;
  mimeType: string;
  model: string;
  /** Raw provider payload size, for diagnostics. */
  responseBytes: number;
}

interface ImageRequest {
  url: string;
  headers: Record<string, string>;
  body: Record<string, unknown>;
}

/**
 * Image generation for the five protocols the settings page exposes:
 *
 * - `openai-images`         → OpenAI-compatible `POST /images/generations`
 * - `openrouter-images`     → OpenRouter chat completions with `modalities: ['image']`
 *   (this is what pi's own image API does; OpenRouter has no /images endpoint)
 * - `google-images`         → Gemini `POST /models/{model}:generateContent`
 * - `volcengine-ark-images` → Volcengine Ark / BytePlus `POST /images/generations` (Seedream)
 * - `dashscope-images`      → Alibaba Cloud Bailian / DashScope `POST /services/aigc/multimodal-generation/generation` (Qwen Image)
 *
 * Provider/base URL/API key all come from the stored provider row, so the same
 * built-in models can be pointed at a relay by editing the base URL.
 */
export async function generateImage(input: GenerateImageInput): Promise<GeneratedImage> {
  const protocol = normalizeProtocol(input.protocol);
  switch (protocol) {
    case 'openrouter-images':
      return generateOpenRouter(input);
    case 'google-images':
      return generateGemini(input);
    case 'volcengine-ark-images':
      return generateVolcengineArkImage(input);
    case 'dashscope-images':
      return generateDashscopeImage(input);
    default:
      return generateOpenAiCompat(input);
  }
}

function normalizeProtocol(value: string | undefined): (typeof IMAGE_PROTOCOLS)[number] {
  if (value === 'openrouter-chat-images') return 'openrouter-images';
  return IMAGE_PROTOCOLS.find((protocol) => protocol === value) ?? 'openai-images';
}

interface OpenAiImagesPayload {
  output_format?: unknown;
  data?: { b64_json?: string; url?: string }[];
}

async function resolveOpenAiImagePayload(
  input: GenerateImageInput,
  raw: unknown,
  responseBytes: number,
  requestedOutputFormat?: string,
): Promise<GeneratedImage> {
  const responseObj = raw as OpenAiImagesPayload;
  const first = responseObj.data?.[0];
  if (!first) throw new Error('图像接口没有返回 data[0]');

  if (first.b64_json) {
    const decoded = decodeImagePayload(first.b64_json);
    const mimeType =
      decoded.mimeType ??
      detectImageMimeType(
        decoded.bytes,
        typeof responseObj.output_format === 'string' ? responseObj.output_format : undefined,
        requestedOutputFormat,
      );
    return finish(input, decoded.bytes, mimeType, responseBytes);
  }
  if (first.url) return download(input, first.url, responseBytes);
  throw new Error('图像接口既没有 b64_json 也没有 url');
}

async function resolveImageUrlOrDataUrl(
  input: GenerateImageInput,
  url: string,
  responseBytes: number,
): Promise<GeneratedImage> {
  const decoded = decodeDataUrl(url);
  if (decoded) return finish(input, decoded.bytes, decoded.mimeType, responseBytes);
  return download(input, url, responseBytes);
}

async function generateOpenAiCompat(input: GenerateImageInput): Promise<GeneratedImage> {
  const outputFormat = stringOption(input.options, 'output_format');
  const requestedSize =
    stringOption(input.options, 'size') ??
    input.size ??
    (outputFormat === 'gif' || isGptImage26Model(input.model) ? 'auto' : '1024x1024');
  const frameCount = outputFormat === 'gif' ? integerOption(input.options, 'frame_count') : undefined;
  const rawFrameDuration =
    outputFormat === 'gif' ? integerOption(input.options, 'frame_duration_ms') : undefined;
  // OpenAI rounds GIF frame delays to the nearest 10 ms and caps encoded delay at 655,350 ms.
  const frameDurationMs =
    rawFrameDuration !== undefined
      ? Math.min(655_350, Math.max(20, Math.round(rawFrameDuration / 10) * 10))
      : undefined;

  const { payload: raw, responseBytes } = await postJson(
    input,
    {
      url: `${trimBase(input.baseUrl)}/images/generations`,
      headers: { authorization: `Bearer ${input.apiKey}` },
      body: {
        model: input.model,
        prompt: input.prompt,
        n: 1,
        size: requestedSize,
        ...(stringOption(input.options, 'quality') ? { quality: stringOption(input.options, 'quality') } : {}),
        ...(stringOption(input.options, 'complexity') ? { complexity: stringOption(input.options, 'complexity') } : {}),
        ...(stringOption(input.options, 'style') ? { style: stringOption(input.options, 'style') } : {}),
        ...(stringOption(input.options, 'background') ? { background: stringOption(input.options, 'background') } : {}),
        ...(outputFormat ? { output_format: outputFormat } : {}),
        ...(frameCount !== undefined ? { frame_count: frameCount } : {}),
        ...(frameDurationMs !== undefined ? { frame_duration_ms: frameDurationMs } : {}),
        // No `response_format`: gpt-image-* always returns b64 and rejects the
        // parameter, while DALL·E-style relays can return a URL (handled below).
      },
    },
    outputFormat === 'gif' ? GIF_IMAGE_TIMEOUT_MS : DEFAULT_IMAGE_TIMEOUT_MS,
  );

  return resolveOpenAiImagePayload(input, raw, responseBytes, outputFormat);
}

async function generateVolcengineArkImage(input: GenerateImageInput): Promise<GeneratedImage> {
  const trimmedBase = trimBase(input.baseUrl);
  const url = trimmedBase.endsWith('/images/generations')
    ? trimmedBase
    : `${trimmedBase}/images/generations`;
  const outputFormat = stringOption(input.options, 'output_format');
  const background = stringOption(input.options, 'background');
  const seed = integerOption(input.options, 'seed');
  // Seedream 4.5+ rejects 1024x1024 (requires >= 3,686,400 pixels); default to 2K.
  const requestedSize =
    stringOption(input.options, 'size') ??
    input.size ??
    (isSeedream3Model(input.model) ? '1024x1024' : '2K');
  const effectiveFormat = outputFormat ?? (background === 'transparent' ? 'png' : undefined);

  const { payload: raw, responseBytes } = await postJson(input, {
    url,
    headers: { authorization: `Bearer ${input.apiKey}` },
    body: {
      model: input.model,
      prompt: input.prompt,
      size: requestedSize,
      watermark: false,
      ...(effectiveFormat ? { output_format: effectiveFormat } : {}),
      ...(background ? { background } : {}),
      ...(seed !== undefined ? { seed } : {}),
    },
  });

  return resolveOpenAiImagePayload(input, raw, responseBytes, effectiveFormat);
}

interface DashscopeImageResponse {
  code?: string;
  message?: string;
  output?: {
    choices?: {
      message?: {
        content?: {
          image?: string;
          image_url?: string | { url?: string };
          text?: string;
        }[];
      };
    }[];
    results?: { url?: string; b64_image?: string }[];
  };
  data?: { b64_json?: string; url?: string }[];
}

function resolveDashscopeImageUrl(baseUrl: string): string {
  const trimmed = trimBase(baseUrl);
  if (
    trimmed.endsWith('/services/aigc/multimodal-generation/generation') ||
    trimmed.endsWith('/images/generations')
  ) {
    return trimmed;
  }
  if (trimmed.endsWith('/compatible-mode/v1')) {
    return `${trimmed.slice(0, -'/compatible-mode/v1'.length)}/api/v1/services/aigc/multimodal-generation/generation`;
  }
  if (/\/(?:api\/)?v1$/i.test(trimmed)) {
    return `${trimmed}/services/aigc/multimodal-generation/generation`;
  }
  return `${trimmed}/api/v1/services/aigc/multimodal-generation/generation`;
}

function normalizeDashscopeSize(value: string | undefined): string | undefined {
  if (!value) return undefined;
  const trimmed = value.trim();
  if (!trimmed || trimmed.toLowerCase() === 'auto') return undefined;
  const match = /^(\d+)\s*[*xX×]\s*(\d+)$/.exec(trimmed);
  return match?.[1] && match[2] ? `${match[1]}*${match[2]}` : trimmed;
}

async function generateDashscopeImage(input: GenerateImageInput): Promise<GeneratedImage> {
  const size = normalizeDashscopeSize(stringOption(input.options, 'size') ?? input.size);
  const negativePrompt = stringOption(input.options, 'negative_prompt');
  const seed = integerOption(input.options, 'seed');

  const { payload: raw, responseBytes } = await postJson(input, {
    url: resolveDashscopeImageUrl(input.baseUrl),
    headers: { authorization: `Bearer ${input.apiKey}` },
    body: {
      model: input.model,
      input: {
        messages: [{ role: 'user', content: [{ text: input.prompt }] }],
      },
      parameters: {
        n: 1,
        watermark: false,
        ...(size ? { size } : {}),
        ...(negativePrompt ? { negative_prompt: negativePrompt } : {}),
        ...(seed !== undefined ? { seed } : {}),
      },
    },
  });

  const payload = raw as DashscopeImageResponse;
  const textParts: string[] = [];
  for (const choice of payload.output?.choices ?? []) {
    for (const part of choice.message?.content ?? []) {
      const ref =
        part.image ??
        (typeof part.image_url === 'string' ? part.image_url : part.image_url?.url);
      if (ref) return resolveImageUrlOrDataUrl(input, ref, responseBytes);
      if (part.text) textParts.push(part.text);
    }
  }

  for (const result of payload.output?.results ?? []) {
    if (result.b64_image) {
      const decoded = decodeImagePayload(result.b64_image);
      return finish(input, decoded.bytes, decoded.mimeType ?? detectImageMimeType(decoded.bytes), responseBytes);
    }
    if (result.url) return resolveImageUrlOrDataUrl(input, result.url, responseBytes);
  }

  if (payload.data?.[0]) {
    return resolveOpenAiImagePayload(input, payload, responseBytes);
  }

  const reason = payload.message
    ? `${payload.code ? `${payload.code}: ` : ''}${payload.message}`
    : textParts.join('\n').slice(0, 300);
  throw new Error(`图像接口没有返回图片${reason ? `：${reason}` : ''}`);
}

interface ChatImageResponse {
  choices?: {
    message?: {
      content?: string | { type?: string; text?: string; image_url?: { url?: string } | string }[];
      images?: { image_url?: string | { url?: string } }[];
    };
  }[];
}

async function generateOpenRouter(input: GenerateImageInput): Promise<GeneratedImage> {
  const { payload: raw, responseBytes } = await postJson(input, {
    url: `${trimBase(input.baseUrl)}/chat/completions`,
    headers: { authorization: `Bearer ${input.apiKey}` },
    body: {
      model: input.model,
      messages: [{ role: 'user', content: [{ type: 'text', text: input.prompt }] }],
      modalities: ['image', 'text'],
      stream: false,
    },
  });

  const message = (raw as ChatImageResponse).choices?.[0]?.message;
  const urls: string[] = [];
  for (const image of message?.images ?? []) {
    const url = typeof image.image_url === 'string' ? image.image_url : image.image_url?.url;
    if (url) urls.push(url);
  }
  if (Array.isArray(message?.content)) {
    for (const part of message.content) {
      if (part.type !== 'image_url') continue;
      const url = typeof part.image_url === 'string' ? part.image_url : part.image_url?.url;
      if (url) urls.push(url);
    }
  }

  for (const url of urls) {
    return resolveImageUrlOrDataUrl(input, url, responseBytes);
  }

  const text = typeof message?.content === 'string' ? message.content : '';
  throw new Error(`图像接口没有返回图片${text ? `：${text.slice(0, 300)}` : ''}`);
}

interface GeminiResponse {
  candidates?: {
    content?: {
      parts?: {
        text?: string;
        inlineData?: { mimeType?: string; data?: string };
        inline_data?: { mime_type?: string; data?: string };
      }[];
    };
  }[];
  promptFeedback?: { blockReason?: string };
}

async function generateGemini(input: GenerateImageInput): Promise<GeneratedImage> {
  const { payload, responseBytes } = await postJson(input, {
    url: `${trimBase(input.baseUrl)}/models/${encodeURIComponent(input.model)}:generateContent`,
    headers: { 'x-goog-api-key': input.apiKey },
    body: {
      contents: [{ role: 'user', parts: [{ text: input.prompt }] }],
      // Gemini image models need the response modality declared explicitly.
      generationConfig: {
        responseModalities: ['TEXT', 'IMAGE'],
        ...(stringOption(input.options, 'aspect_ratio') || stringOption(input.options, 'size')
          ? {
              imageConfig: {
                ...(stringOption(input.options, 'aspect_ratio')
                  ? { aspectRatio: stringOption(input.options, 'aspect_ratio') }
                  : {}),
                ...(stringOption(input.options, 'size') ? { imageSize: stringOption(input.options, 'size') } : {}),
              },
            }
          : {}),
      },
    },
  });

  const parts = (payload as GeminiResponse).candidates?.flatMap((candidate) => candidate.content?.parts ?? []) ?? [];
  for (const part of parts) {
    const inline = part.inlineData ?? part.inline_data;
    if (!inline?.data) continue;
    const mimeType = part.inlineData?.mimeType ?? part.inline_data?.mime_type ?? 'image/png';
    return finish(input, Buffer.from(inline.data, 'base64'), mimeType, responseBytes);
  }

  const blocked = (payload as GeminiResponse).promptFeedback?.blockReason;
  const text = parts
    .map((part) => part.text)
    .filter((value): value is string => Boolean(value))
    .join('\n');
  const reason = blocked ? `（${blocked}）` : text ? `：${text.slice(0, 300)}` : '';
  throw new Error(`图像接口没有返回图片${reason}`);
}

/** POSTs JSON and turns non-2xx / non-JSON responses into actionable errors. */
async function postJson(
  input: GenerateImageInput,
  request: ImageRequest,
  timeoutMs = DEFAULT_IMAGE_TIMEOUT_MS,
): Promise<{ payload: unknown; responseBytes: number }> {
  const network = input.network ?? defaultNetworkClient;
  const response = await network.fetch(
    request.url,
    {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...request.headers },
      body: JSON.stringify(request.body),
      signal: input.signal ?? AbortSignal.timeout(timeoutMs),
    },
    { purpose: 'image', providerId: input.providerId },
  );

  const text = await response.text();
  if (!response.ok) {
    throw new Error(`图像接口 HTTP ${response.status}: ${text.slice(0, 300)}`);
  }
  try {
    return { payload: JSON.parse(text) as unknown, responseBytes: text.length };
  } catch {
    throw new Error(`图像接口返回的不是 JSON: ${text.slice(0, 200)}`);
  }
}

async function download(
  input: GenerateImageInput,
  url: string,
  responseBytes: number,
): Promise<GeneratedImage> {
  const network = input.network ?? defaultNetworkClient;
  const response = await network.fetch(
    url,
    { signal: input.signal ?? AbortSignal.timeout(DEFAULT_IMAGE_TIMEOUT_MS) },
    { purpose: 'image', providerId: input.providerId },
  );
  if (!response.ok) throw new Error(`下载生成图失败: HTTP ${response.status}`);
  const bytes = Buffer.from(await response.arrayBuffer());
  const headerMime = response.headers.get('content-type')?.split(';')[0]?.trim().toLowerCase();
  return finish(input, bytes, headerMime || detectImageMimeType(bytes), responseBytes);
}

function decodeDataUrl(url: string): { bytes: Buffer; mimeType: string } | null {
  const match = /^data:([^;]+);base64,(.+)$/.exec(url);
  if (!match?.[1] || !match[2]) return null;
  return { bytes: Buffer.from(match[2], 'base64'), mimeType: match[1] };
}

function decodeImagePayload(rawPayload: string): { bytes: Buffer; mimeType?: string } {
  const dataUrl = decodeDataUrl(rawPayload);
  if (dataUrl) return dataUrl;
  const trimmed = rawPayload.trimStart();
  if (trimmed.startsWith('<svg') || trimmed.startsWith('<?xml')) {
    return { bytes: Buffer.from(rawPayload, 'utf8'), mimeType: 'image/svg+xml' };
  }
  return { bytes: Buffer.from(rawPayload, 'base64') };
}

function detectImageMimeType(
  bytes: Buffer,
  payloadOutputFormat?: string,
  requestedOutputFormat?: string,
): string {
  if (bytes.length >= 6) {
    const gifHeader = bytes.subarray(0, 6).toString('ascii');
    if (gifHeader === 'GIF87a' || gifHeader === 'GIF89a') return 'image/gif';
  }
  if (
    bytes.length >= 8 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47 &&
    bytes[4] === 0x0d &&
    bytes[5] === 0x0a &&
    bytes[6] === 0x1a &&
    bytes[7] === 0x0a
  ) {
    return 'image/png';
  }
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return 'image/jpeg';
  }
  if (
    bytes.length >= 12 &&
    bytes.subarray(0, 4).toString('ascii') === 'RIFF' &&
    bytes.subarray(8, 12).toString('ascii') === 'WEBP'
  ) {
    return 'image/webp';
  }
  if (bytes.length >= 4) {
    const prefix = bytes.subarray(0, Math.min(bytes.length, 256)).toString('utf8').replace(/^\uFEFF/, '').trimStart();
    if (prefix.startsWith('<svg') || (prefix.startsWith('<?xml') && prefix.includes('<svg'))) {
      return 'image/svg+xml';
    }
  }
  return formatToMime(payloadOutputFormat) ?? formatToMime(requestedOutputFormat) ?? 'image/png';
}

function formatToMime(format: string | undefined): string | undefined {
  switch (format?.trim().toLowerCase()) {
    case 'png':
      return 'image/png';
    case 'jpeg':
    case 'jpg':
      return 'image/jpeg';
    case 'webp':
      return 'image/webp';
    case 'gif':
      return 'image/gif';
    case 'svg':
      return 'image/svg+xml';
    default:
      return undefined;
  }
}

function finish(
  input: GenerateImageInput,
  bytes: Buffer,
  mimeType: string,
  responseBytes: number,
): GeneratedImage {
  return { bytes, mimeType, model: input.model, responseBytes };
}

function trimBase(baseUrl: string): string {
  return baseUrl.replace(/\/$/, '');
}

function stringOption(options: GenerateImageOptions | undefined, key: ImageParameterName): string | undefined {
  const value = options?.[key];
  return typeof value === 'string' ? value : undefined;
}

function integerOption(options: GenerateImageOptions | undefined, key: ImageParameterName): number | undefined {
  const value = options?.[key];
  return typeof value === 'number' && Number.isInteger(value) ? value : undefined;
}

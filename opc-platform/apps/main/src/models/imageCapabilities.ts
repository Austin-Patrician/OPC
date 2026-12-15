import type { ImageModelCapabilities, ImageParameterName, ImageParameterSpec, ModelOption } from '@opc/shared/domain';

const enumParameter = (values: string[], description: string): ImageParameterSpec => ({
  type: 'enum',
  values,
  description,
});

/** Conservative protocol profiles used when a catalog entry has no model override. */
const PROTOCOL_CAPABILITIES: Record<string, ImageModelCapabilities> = {
  'openai-images': {
    parameters: {
      size: enumParameter(['1024x1024', '1536x1024', '1024x1536'], 'Output dimensions.'),
      quality: enumParameter(['auto', 'low', 'medium', 'high'], 'Image quality / compute level.'),
      style: enumParameter(['vivid', 'natural'], 'Visual style, when supported by the model.'),
      background: enumParameter(['auto', 'opaque', 'transparent'], 'Background treatment.'),
      output_format: enumParameter(['png', 'jpeg', 'webp'], 'Output image format.'),
    },
  },
  'google-images': {
    parameters: {
      aspect_ratio: enumParameter(
        ['1:1', '2:3', '3:2', '3:4', '4:3', '4:5', '5:4', '9:16', '16:9', '21:9'],
        'Output aspect ratio.',
      ),
      size: enumParameter(['1K', '2K', '4K'], 'Output resolution tier.'),
    },
  },
  'volcengine-ark-images': {
    parameters: {
      size: enumParameter(
        [
          '2K',
          '4K',
          '2048x2048',
          '2560x1440',
          '1440x2560',
          '2304x1728',
          '1728x2304',
          '2496x1664',
          '1664x2496',
          '3024x1296',
        ],
        'Output resolution tier ("2K" default, "4K") or 2K preset dimensions (minimum 3,686,400 pixels for Seedream 4.5+).',
      ),
    },
  },
  'dashscope-images': {
    parameters: {
      size: enumParameter(
        ['1328*1328', '1664*928', '928*1664', '1472*1104', '1104*1472'],
        'Output dimensions (WIDTH*HEIGHT): "1328*1328" (1:1), "1664*928" (16:9), "928*1664" (9:16), "1472*1104" (4:3), "1104*1472" (3:4).',
      ),
      negative_prompt: {
        type: 'string',
        description: 'Elements or artifacts to avoid in the generated image (max 500 characters).',
      },
      seed: {
        type: 'integer',
        minimum: 0,
        maximum: 2_147_483_647,
        description: 'Random seed (0-2147483647) for reproducible generation.',
      },
    },
  },
  // OpenRouter relays several vendors with incompatible option shapes. Until a
  // catalog entry declares a model-specific mapping, expose prompt only.
  'openrouter-images': { parameters: {} },
  'openrouter-chat-images': { parameters: {} },
};

const SEEDREAM_4_SIZE_PRESETS = [
  '2K',
  '4K',
  '2048x2048',
  '2560x1440',
  '1440x2560',
  '2304x1728',
  '1728x2304',
  '2496x1664',
  '1664x2496',
  '3024x1296',
];

const SEEDREAM_5_SIZE_PRESETS = ['2K', '3K', '4K', ...SEEDREAM_4_SIZE_PRESETS.slice(2)];

const buildSeedreamCapabilities = (
  sizeValues: string[],
  extras: Partial<Record<ImageParameterName, ImageParameterSpec>> = {},
): ImageModelCapabilities => ({
  parameters: {
    size: enumParameter(
      sizeValues,
      'Output resolution tier ("2K" default, "4K") or 2K preset dimensions: "2048x2048" (1:1), "2560x1440" (16:9), "1440x2560" (9:16), "2304x1728" (4:3), "1728x2304" (3:4), "2496x1664" (3:2), "1664x2496" (2:3), "3024x1296" (21:9).',
    ),
    ...extras,
  },
});

export const SEEDREAM_3_CAPABILITIES: ImageModelCapabilities = {
  parameters: {
    size: enumParameter(
      ['1024x1024', '1152x896', '896x1152', '1280x720', '720x1280', '1152x864', '864x1152'],
      'Output dimensions in WIDTHxHEIGHT.',
    ),
    seed: {
      type: 'integer',
      minimum: -1,
      maximum: 2_147_483_647,
      description: 'Random seed for reproducible generation.',
    },
  },
};

export const SEEDREAM_4_CAPABILITIES = buildSeedreamCapabilities(SEEDREAM_4_SIZE_PRESETS);

export const SEEDREAM_5_CAPABILITIES = buildSeedreamCapabilities(SEEDREAM_5_SIZE_PRESETS, {
  output_format: enumParameter(['png', 'jpeg'], 'Output image format.'),
});

export const SEEDREAM_5_5_CAPABILITIES = buildSeedreamCapabilities(SEEDREAM_5_SIZE_PRESETS, {
  output_format: enumParameter(
    ['png', 'jpeg'],
    'Output image format. Use "png" when background is "transparent".',
  ),
  background: enumParameter(
    ['auto', 'opaque', 'transparent'],
    'Background treatment. Seedream 5.5 supports native transparent RGBA PNG output.',
  ),
});

export const QWEN_IMAGE_FIXED_CAPABILITIES: ImageModelCapabilities = {
  parameters: {
    size: enumParameter(
      ['1328*1328', '1664*928', '928*1664', '1472*1104', '1104*1472'],
      'Output dimensions (WIDTH*HEIGHT): "1328*1328" (1:1), "1664*928" (16:9), "928*1664" (9:16), "1472*1104" (4:3), "1104*1472" (3:4).',
    ),
    negative_prompt: {
      type: 'string',
      description: 'Elements or artifacts to avoid in the generated image (max 500 characters).',
    },
    seed: {
      type: 'integer',
      minimum: 0,
      maximum: 2_147_483_647,
      description: 'Random seed (0-2147483647) for reproducible generation.',
    },
  },
};

const QWEN_FLEX_SIZE_PRESETS = [
  'auto',
  '1328*1328',
  '1664*928',
  '928*1664',
  '1472*1104',
  '1104*1472',
  '1584*1056',
  '1056*1584',
  '1024*1024',
  '2048*2048',
];

const buildQwenFlexCapabilities = (includeNegativePrompt: boolean): ImageModelCapabilities => ({
  parameters: {
    size: {
      type: 'string',
      values: [...QWEN_FLEX_SIZE_PRESETS],
      format: 'dashscope-image-size',
      description:
        'Output dimensions: "auto" (model-selected), presets like "1328*1328" (1:1), "1664*928" (16:9), "928*1664" (9:16), "1472*1104" (4:3), "1104*1472" (3:4), "2048*2048", or custom WIDTH*HEIGHT (total pixels 512*512 to 2048*2048, aspect ratio 1:8 to 8:1).',
    },
    ...(includeNegativePrompt
      ? {
          negative_prompt: {
            type: 'string',
            description: 'Elements or artifacts to avoid in the generated image (max 500 characters).',
          },
        }
      : {}),
    seed: {
      type: 'integer',
      minimum: 0,
      maximum: 2_147_483_647,
      description: 'Random seed (0-2147483647) for reproducible generation.',
    },
  },
});

export const QWEN_IMAGE_FLEX_CAPABILITIES = buildQwenFlexCapabilities(true);
export const QWEN_IMAGE_TURBO_CAPABILITIES = buildQwenFlexCapabilities(false);

const OPENAI_IMAGE_CAPABILITIES: ImageModelCapabilities = {
  parameters: {
    size: enumParameter(['1024x1024', '1536x1024', '1024x1536'], 'Output dimensions.'),
    quality: enumParameter(['auto', 'low', 'medium', 'high'], 'Image quality / compute level.'),
    background: enumParameter(['auto', 'opaque', 'transparent'], 'Background treatment.'),
    output_format: enumParameter(['png', 'jpeg', 'webp'], 'Output image format.'),
  },
};

const GOOGLE_IMAGE_CAPABILITIES: ImageModelCapabilities = {
  parameters: {
    aspect_ratio: enumParameter(
      ['1:1', '2:3', '3:2', '3:4', '4:3', '4:5', '5:4', '9:16', '16:9', '21:9'],
      'Output aspect ratio.',
    ),
    size: enumParameter(['1K', '2K', '4K'], 'Output resolution tier.'),
  },
};

export const GPT_IMAGE_2_6_SIZE_PRESETS = [
  'auto',
  '512x512',
  '1024x1024',
  '1536x1024',
  '1024x1536',
] as const;

const GPT_IMAGE_2_6_STANDARD_SIZES = new Set([
  'auto',
  '256x256',
  '512x512',
  '1024x1024',
  '1536x1024',
  '1024x1536',
  '1792x1024',
  '1024x1792',
]);

export const GPT_IMAGE_2_6_CAPABILITIES: ImageModelCapabilities = {
  parameters: {
    size: {
      type: 'string',
      values: [...GPT_IMAGE_2_6_SIZE_PRESETS],
      format: 'gpt-image-size',
      description:
        'Output dimensions: "auto" (recommended default for GIF/auto sizing), "512x512", "1024x1024", "1536x1024", "1024x1536", or custom WIDTHxHEIGHT (divisible by 16, aspect ratio 1:3 to 3:1, max 3840x2160).',
    },
    quality: enumParameter(
      ['auto', 'low', 'medium', 'high', 'xhigh', 'max'],
      'Image quality / compute level (auto, low, medium, high, xhigh, max).',
    ),
    complexity: enumParameter(
      ['low', 'medium', 'high'],
      'Planning complexity independent of quality (low, medium, high). For SVG, controls reference layout complexity.',
    ),
    background: enumParameter(
      ['auto', 'opaque', 'transparent'],
      'Background treatment. When "transparent", use "png", "webp", or "svg" output_format.',
    ),
    output_format: enumParameter(
      ['png', 'jpeg', 'webp', 'gif', 'svg'],
      'Output image format (png, jpeg, webp, animated gif, or vector svg).',
    ),
    frame_count: {
      type: 'integer',
      minimum: 2,
      maximum: 16,
      default: 9,
      description: 'Number of animation frames (2-16, default 9). Only valid when output_format is "gif".',
    },
    frame_duration_ms: {
      type: 'integer',
      minimum: 20,
      maximum: 655350,
      default: 200,
      description:
        'Delay per GIF frame in milliseconds (20-655350, typically 20-2000; default 200, rounded to nearest 10ms). Only valid when output_format is "gif".',
    },
  },
};

export function normalizeKnownImageModelId(modelId?: string): string {
  const normalized = (modelId ?? '').trim().toLowerCase();
  if (!normalized) return '';
  const slash = normalized.lastIndexOf('/');
  return slash >= 0 ? normalized.slice(slash + 1) : normalized;
}

export function isGptImage26Model(modelId?: string): boolean {
  const id = normalizeKnownImageModelId(modelId);
  return id === 'gpt-image-2.6-flare' || id === 'gpt-image-2.6-sunburst' || id.startsWith('gpt-image-2.6-');
}

export function isSeedream3Model(modelId?: string): boolean {
  const id = normalizeKnownImageModelId(modelId);
  return id.includes('seedream-3');
}

/** Validates DashScope Qwen-Image size strings ("auto" or WIDTH*HEIGHT / WIDTHxHEIGHT within 512*512..2048*2048 area and 1:8..8:1 ratio). */
export function validateDashscopeImageSize(value: string): string | null {
  const trimmed = value.trim();
  if (!trimmed) return '参数 size 不能为空';
  if (trimmed.toLowerCase() === 'auto') return null;
  const match = /^(\d+)\s*[*xX×]\s*(\d+)$/.exec(trimmed);
  if (!match?.[1] || !match[2]) {
    return `参数 size 格式非法：${value}。请传 "auto" 或 WIDTH*HEIGHT（如 "1328*1328"、"1664*928"）`;
  }
  const width = Number(match[1]);
  const height = Number(match[2]);
  if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width <= 0 || height <= 0) {
    return `参数 size 尺寸必须为正整数：${value}`;
  }
  const area = width * height;
  if (area < 512 * 512 || area > 2048 * 2048) {
    return `参数 size 总像素必须在 512*512 到 2048*2048 之间：${value}`;
  }
  if (width > 8 * height || height > 8 * width) {
    return `参数 size 的宽高比必须在 1:8 到 8:1 之间：${value}`;
  }
  return null;
}

/** Validates official GPT Image size strings ("auto", presets, or WIDTHxHEIGHT divisible by 16 within 1:3..3:1 and 3840x2160). */
export function validateGptImageSize(value: string): string | null {
  const trimmed = value.trim();
  if (!trimmed) return '参数 size 不能为空';
  if (GPT_IMAGE_2_6_STANDARD_SIZES.has(trimmed)) return null;
  const match = /^(\d+)x(\d+)$/.exec(trimmed);
  if (!match?.[1] || !match[2]) {
    return `参数 size 格式非法：${value}。请传 "auto"、"512x512"、"1024x1024"、"1536x1024"、"1024x1536" 或 WIDTHxHEIGHT`;
  }
  const width = Number(match[1]);
  const height = Number(match[2]);
  if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width <= 0 || height <= 0) {
    return `参数 size 尺寸必须为正整数：${value}`;
  }
  if (width % 16 !== 0 || height % 16 !== 0) {
    return `参数 size 的宽高必须均为 16 的倍数：${value}`;
  }
  if (width > 3 * height || height > 3 * width) {
    return `参数 size 的宽高比必须在 1:3 到 3:1 之间：${value}`;
  }
  if (Math.max(width, height) > 3840 || Math.min(width, height) > 2160) {
    return `参数 size 超出官方最大分辨率限制（3840x2160）：${value}`;
  }
  return null;
}

const clone = (capabilities: ImageModelCapabilities): ImageModelCapabilities => ({
  parameters: Object.fromEntries(
    Object.entries(capabilities.parameters).map(([name, spec]) => [name, { ...spec, values: spec.values?.slice() }]),
  ) as Partial<Record<ImageParameterName, ImageParameterSpec>>,
});

function matchKnownImageCapabilities(modelId?: string, api?: string): ImageModelCapabilities | null {
  const id = normalizeKnownImageModelId(modelId);
  if (!id) return null;
  if (isGptImage26Model(id)) return GPT_IMAGE_2_6_CAPABILITIES;

  if ((api === 'volcengine-ark-images' || !api) && id.includes('seedream')) {
    if (id.includes('seedream-5-5') || id.includes('seedream-5.5')) return SEEDREAM_5_5_CAPABILITIES;
    if (id.includes('seedream-5-0') || id.includes('seedream-5.0') || id.includes('seedream-5-')) {
      return SEEDREAM_5_CAPABILITIES;
    }
    if (isSeedream3Model(id)) return SEEDREAM_3_CAPABILITIES;
    return SEEDREAM_4_CAPABILITIES;
  }

  if ((api === 'dashscope-images' || !api) && id.startsWith('qwen-image')) {
    if (id.includes('turbo')) return QWEN_IMAGE_TURBO_CAPABILITIES;
    if (id.includes('2.0') || id.includes('2.1') || id.includes('3.0') || id.includes('3-')) {
      return QWEN_IMAGE_FLEX_CAPABILITIES;
    }
    return QWEN_IMAGE_FIXED_CAPABILITIES;
  }

  return null;
}

/** Returns the model override, ID-matched capabilities, or a conservative protocol profile. */
export function imageCapabilitiesForModel(
  model: Pick<ModelOption, 'api' | 'imageParameters'> & { id?: string },
): ImageModelCapabilities {
  const isOpenRouterImageApi =
    model.api === 'openrouter-images' || model.api === 'openrouter-chat-images';
  if (
    model.imageParameters &&
    (isOpenRouterImageApi ||
      !isGptImage26Model(model.id) ||
      Boolean(model.imageParameters.parameters.frame_count))
  ) {
    return clone(model.imageParameters);
  }
  if (!isOpenRouterImageApi) {
    const matched = matchKnownImageCapabilities(model.id, model.api);
    if (matched) return clone(matched);
  }
  return clone(PROTOCOL_CAPABILITIES[model.api ?? 'openai-images'] ?? PROTOCOL_CAPABILITIES['openai-images']!);
}

export function imageCapabilitiesForProtocol(protocol: string): ImageModelCapabilities {
  return clone(PROTOCOL_CAPABILITIES[protocol] ?? PROTOCOL_CAPABILITIES['openai-images']!);
}

export const KNOWN_IMAGE_MODEL_CAPABILITIES: Record<string, ImageModelCapabilities> = {
  'openai-images': clone(OPENAI_IMAGE_CAPABILITIES),
  'google-images': clone(GOOGLE_IMAGE_CAPABILITIES),
  'gpt-image-2.6': clone(GPT_IMAGE_2_6_CAPABILITIES),
  'volcengine-ark-images': clone(SEEDREAM_4_CAPABILITIES),
  'seedream-4': clone(SEEDREAM_4_CAPABILITIES),
  'seedream-5.0': clone(SEEDREAM_5_CAPABILITIES),
  'seedream-5.5': clone(SEEDREAM_5_5_CAPABILITIES),
  'dashscope-images': clone(QWEN_IMAGE_FIXED_CAPABILITIES),
  'qwen-image-flex': clone(QWEN_IMAGE_FLEX_CAPABILITIES),
  'qwen-image-turbo': clone(QWEN_IMAGE_TURBO_CAPABILITIES),
};

export function isImageParameterSupported(
  capabilities: ImageModelCapabilities,
  name: ImageParameterName,
): boolean {
  return Boolean(capabilities.parameters[name]);
}


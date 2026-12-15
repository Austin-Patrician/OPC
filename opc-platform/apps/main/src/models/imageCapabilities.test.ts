import { describe, expect, it } from 'vitest';
import {
  GPT_IMAGE_2_6_CAPABILITIES,
  QWEN_IMAGE_FIXED_CAPABILITIES,
  QWEN_IMAGE_FLEX_CAPABILITIES,
  QWEN_IMAGE_TURBO_CAPABILITIES,
  SEEDREAM_4_CAPABILITIES,
  SEEDREAM_5_CAPABILITIES,
  SEEDREAM_5_5_CAPABILITIES,
  imageCapabilitiesForModel,
  isGptImage26Model,
  validateDashscopeImageSize,
  validateGptImageSize,
} from './imageCapabilities';

describe('isGptImage26Model', () => {
  it('matches official 2.6 direct and vendor-prefixed ids while excluding older versions', () => {
    expect(isGptImage26Model('gpt-image-2.6-flare')).toBe(true);
    expect(isGptImage26Model('gpt-image-2.6-sunburst')).toBe(true);
    expect(isGptImage26Model('openai/gpt-image-2.6-flare')).toBe(true);
    expect(isGptImage26Model('gpt-image-2.5-flare')).toBe(false);
    expect(isGptImage26Model('gpt-image-1')).toBe(false);
  });
});

describe('imageCapabilitiesForModel', () => {
  it('returns GPT Image 2.6 capabilities for 2.6 direct models even without stored imageParameters', () => {
    const caps = imageCapabilitiesForModel({ id: 'gpt-image-2.6-sunburst', api: 'openai-images' });
    expect(caps.parameters.output_format?.values).toEqual(['png', 'jpeg', 'webp', 'gif', 'svg']);
    expect(caps.parameters.frame_count).toMatchObject({ type: 'integer', minimum: 2, maximum: 16, default: 9 });
    expect(caps.parameters.frame_duration_ms).toMatchObject({
      type: 'integer',
      minimum: 20,
      maximum: 655350,
      default: 200,
    });
    expect(caps.parameters.complexity?.values).toEqual(['low', 'medium', 'high']);
    expect(caps.parameters.quality?.values).toEqual(['auto', 'low', 'medium', 'high', 'xhigh', 'max']);
    expect(caps.parameters.style).toBeUndefined();
  });

  it('upgrades stale stored imageParameters for 2.6 models when gif params are missing', () => {
    const caps = imageCapabilitiesForModel({
      id: 'gpt-image-2.6-flare',
      api: 'openai-images',
      imageParameters: {
        parameters: {
          output_format: { type: 'enum', values: ['png', 'jpeg', 'webp'] },
        },
      },
    });
    expect(caps).toEqual(GPT_IMAGE_2_6_CAPABILITIES);
  });

  it('keeps openrouter-images and openrouter-chat-images conservative unless explicitly overridden', () => {
    expect(
      imageCapabilitiesForModel({
        id: 'openai/gpt-image-2.6-flare',
        api: 'openrouter-images',
      }).parameters,
    ).toEqual({});
    expect(
      imageCapabilitiesForModel({
        id: 'google/gemini-nano-banana-3',
        api: 'openrouter-chat-images',
      }).parameters,
    ).toEqual({});
  });

  it('does not leak 2.6 parameters onto legacy gpt-image-1 or gpt-image-2.5 models', () => {
    const caps = imageCapabilitiesForModel({ id: 'gpt-image-2.5-flare', api: 'openai-images' });
    expect(caps.parameters.output_format?.values).toEqual(['png', 'jpeg', 'webp']);
    expect(caps.parameters.frame_count).toBeUndefined();
    expect(caps.parameters.frame_duration_ms).toBeUndefined();
    expect(caps.parameters.complexity).toBeUndefined();
  });
});

describe('validateGptImageSize', () => {
  it('accepts auto, presets, and valid multiples-of-16 custom dimensions', () => {
    for (const valid of ['auto', '512x512', '1024x1024', '1536x1024', '1024x1536', '1536x864', '3840x2160']) {
      expect(validateGptImageSize(valid)).toBeNull();
    }
  });

  it('rejects non-multiples of 16, extreme aspect ratios, and oversized resolutions', () => {
    expect(validateGptImageSize('1000x1000')).toContain('16');
    expect(validateGptImageSize('1600x320')).toContain('1:3');
    expect(validateGptImageSize('4096x2160')).toContain('3840x2160');
    expect(validateGptImageSize('wide')).toContain('格式非法');
  });
});

describe('Seedream & Qwen Image capabilities', () => {
  it('resolves Seedream 4.x / 5.0 / 5.5 capabilities by version and protocol', () => {
    expect(
      imageCapabilitiesForModel({ id: 'doubao-seedream-4-5-251128', api: 'volcengine-ark-images' }),
    ).toEqual(SEEDREAM_4_CAPABILITIES);
    expect(
      imageCapabilitiesForModel({ id: 'doubao-seedream-5-0-pro-260628', api: 'volcengine-ark-images' }),
    ).toEqual(SEEDREAM_5_CAPABILITIES);
    expect(
      imageCapabilitiesForModel({ id: 'doubao-seedream-5-5-261028', api: 'volcengine-ark-images' }),
    ).toEqual(SEEDREAM_5_5_CAPABILITIES);

    expect(SEEDREAM_4_CAPABILITIES.parameters.size?.values).toContain('2K');
    expect(SEEDREAM_4_CAPABILITIES.parameters.output_format).toBeUndefined();
    expect(SEEDREAM_5_CAPABILITIES.parameters.output_format?.values).toEqual(['png', 'jpeg']);
    expect(SEEDREAM_5_5_CAPABILITIES.parameters.background?.values).toEqual([
      'auto',
      'opaque',
      'transparent',
    ]);
  });

  it('resolves Qwen Image 3.0 / 2.1 / 2.0 / Max / Plus capabilities', () => {
    expect(
      imageCapabilitiesForModel({ id: 'qwen-image-3.0-pro', api: 'dashscope-images' }),
    ).toEqual(QWEN_IMAGE_FLEX_CAPABILITIES);
    expect(
      imageCapabilitiesForModel({ id: 'qwen-image-2.1-turbo', api: 'dashscope-images' }),
    ).toEqual(QWEN_IMAGE_TURBO_CAPABILITIES);
    expect(
      imageCapabilitiesForModel({ id: 'qwen-image-max', api: 'dashscope-images' }),
    ).toEqual(QWEN_IMAGE_FIXED_CAPABILITIES);

    expect(QWEN_IMAGE_FLEX_CAPABILITIES.parameters.negative_prompt).toBeDefined();
    expect(QWEN_IMAGE_TURBO_CAPABILITIES.parameters.negative_prompt).toBeUndefined();
    expect(QWEN_IMAGE_FIXED_CAPABILITIES.parameters.size?.values).toEqual([
      '1328*1328',
      '1664*928',
      '928*1664',
      '1472*1104',
      '1104*1472',
    ]);
  });

  it('keeps openrouter-images conservative for Seedream and Qwen models', () => {
    expect(
      imageCapabilitiesForModel({ id: 'bytedance-seed/seedream-5-5', api: 'openrouter-images' })
        .parameters,
    ).toEqual({});
    expect(
      imageCapabilitiesForModel({ id: 'qwen/qwen-image-3-pro', api: 'openrouter-images' })
        .parameters,
    ).toEqual({});
  });
});

describe('validateDashscopeImageSize', () => {
  it('accepts auto and valid WIDTH*HEIGHT or WIDTHxHEIGHT within 512*512..2048*2048', () => {
    for (const valid of ['auto', '1328*1328', '1664*928', '1024*1024', '1024x1024', '2048*2048']) {
      expect(validateDashscopeImageSize(valid)).toBeNull();
    }
  });

  it('rejects out-of-range areas, extreme ratios, and invalid formats', () => {
    expect(validateDashscopeImageSize('256*256')).toContain('512*512');
    expect(validateDashscopeImageSize('4096*4096')).toContain('2048*2048');
    expect(validateDashscopeImageSize('2000*200')).toContain('1:8');
    expect(validateDashscopeImageSize('2K')).toContain('格式非法');
  });
});

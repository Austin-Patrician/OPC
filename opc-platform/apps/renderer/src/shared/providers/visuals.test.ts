import { describe, expect, it } from 'vitest';
import {
  PROVIDER_VISUALS,
  modelVendorProviderId,
  providerIconUrl,
  providerVisual,
} from './visuals';

/**
 * Icons are referenced by file name, so a wrong name degrades to tinted initials
 * with no error — it just looks like "the icon I added never showed up". This
 * test compares the mapping against the files that actually ship.
 *
 * `import.meta.glob` is used instead of `node:fs`: the renderer may not import
 * Node modules (it talks to the main process through `window.opc`), and glob is
 * resolved at build time, so the file list here is the one the app bundles.
 */
const iconFiles = new Set(
  Object.keys(import.meta.glob('../../../public/provider-icons/*')).map(
    (key) => key.split('/').pop() ?? '',
  ),
);

describe('provider icons on disk', () => {
  it('finds the icon directory', () => {
    expect(iconFiles.size).toBeGreaterThan(20);
  });

  it('resolves every mapped icon to an existing file', () => {
    const missing = Object.entries(PROVIDER_VISUALS)
      .filter(([, visual]) => visual.icon && !iconFiles.has(visual.icon))
      .map(([id, visual]) => `${id} → ${visual.icon}`);

    expect(missing).toEqual([]);
  });

  it('ships the TypeSafe, Meta, Baseten, Wordless and web search marks', () => {
    expect(iconFiles.has('typesafeai.svg')).toBe(true);
    expect(iconFiles.has('meta-color.svg')).toBe(true);
    expect(iconFiles.has('baseten.svg')).toBe(true);
    expect(iconFiles.has('wordless-brand.svg')).toBe(true);
    expect(iconFiles.has('exa-color.svg')).toBe(true);
    expect(iconFiles.has('tavily-color.svg')).toBe(true);
    expect(iconFiles.has('firecrawl-color.svg')).toBe(true);
    expect(iconFiles.has('fal.svg')).toBe(true);
    expect(iconFiles.has('radius.svg')).toBe(true);
  });
});

describe('providerVisual', () => {
  it('maps the classifier and inference providers added later', () => {
    expect(providerIconUrl('typesafe')).toBe('./provider-icons/typesafeai.svg');
    expect(providerIconUrl('meta')).toBe('./provider-icons/meta-color.svg');
    expect(providerIconUrl('baseten')).toBe('./provider-icons/baseten.svg');
    expect(providerIconUrl('exa')).toBe('./provider-icons/exa-color.svg');
    expect(providerIconUrl('tavily')).toBe('./provider-icons/tavily-color.svg');
    expect(providerIconUrl('firecrawl')).toBe('./provider-icons/firecrawl-color.svg');
    expect(providerIconUrl('volcengine-ark')).toBe('./provider-icons/volcengine-color.svg');
    expect(providerIconUrl('bailian')).toBe('./provider-icons/bailian-color.svg');
    expect(providerIconUrl('dashscope')).toBe('./provider-icons/bailian-color.svg');
    expect(providerIconUrl('fal')).toBe('./provider-icons/fal.svg');
    expect(providerIconUrl('radius')).toBe('./provider-icons/radius.svg');
  });

  it('carries a brand colour and initials for the fallback', () => {
    expect(providerVisual('meta')).toMatchObject({ color: '#0082FB', initials: 'ME' });
    expect(providerVisual('baseten').initials).toBe('BT');
    expect(providerVisual('typesafe').initials).toBe('TS');
    expect(providerVisual('fal')).toMatchObject({ color: '#111827', initials: 'FA' });
    expect(providerVisual('radius')).toMatchObject({ color: '#5B5BD6', initials: 'R' });
  });

  it('accepts the spellings a provider row may use', () => {
    for (const id of ['typesafe-ai', 'typesafeai', 'TypeSafe']) {
      expect(providerIconUrl(id)).toBe('./provider-icons/typesafeai.svg');
    }
    expect(providerIconUrl('baseten-ai')).toBe('./provider-icons/baseten.svg');
    expect(providerIconUrl('meta-llama')).toBe('./provider-icons/meta-color.svg');
  });

  it('falls back to initials when nothing matches', () => {
    const visual = providerVisual('acme-inference');
    expect(visual.icon).toBeUndefined();
    expect(visual.initials).toBe('AC');
    expect(providerIconUrl('acme-inference')).toBeUndefined();
  });

  it('prefers the longest matching prefix', () => {
    // `typesafe` is a key; a more specific id must resolve through the alias, not
    // through whichever prefix happened to be declared first.
    expect(providerVisual('typesafe-ai')).toEqual(providerVisual('typesafe'));
  });

  it('gives Wordless its brand icon, color and initials', () => {
    expect(providerVisual('wordless')).toMatchObject({
      icon: 'wordless-brand.svg',
      color: '#18181B',
      initials: 'WL',
      fullBleed: true,
    });
    expect(providerIconUrl('wordless')).toBe('./provider-icons/wordless-brand.svg');
  });
});

describe('modelVendorProviderId', () => {
  it('resolves unprefixed Wordless and gateway image/decision models to their real vendors', () => {
    expect(modelVendorProviderId('gpt-image-2.6-flare', 'wordless')).toBe('openai');
    expect(modelVendorProviderId('gpt-6-luna', 'wordless')).toBe('openai');
    expect(modelVendorProviderId('dall-e-3', 'wordless')).toBe('openai');
    expect(modelVendorProviderId('gemini-3-pro-image', 'wordless')).toBe('google');
    expect(modelVendorProviderId('qwen-image-3.0-pro', 'bailian')).toBe('qwen');
    expect(modelVendorProviderId('doubao-seedream-5-5-261028', 'volcengine-ark')).toBe('bytedance');
    expect(modelVendorProviderId('jev-latest', 'wordless')).toBe('typesafe');
    expect(modelVendorProviderId('jev', 'wordless')).toBe('typesafe');
  });

  it('resolves prefixed OpenRouter and Cloudflare Workers AI ids to the vendor icon', () => {
    expect(modelVendorProviderId('openai/gpt-image-2', 'openrouter')).toBe('openai');
    expect(modelVendorProviderId('bytedance-seed/seedream-4.5', 'openrouter')).toBe('bytedance');
    expect(modelVendorProviderId('x-ai/grok-imagine-image-2.0', 'openrouter')).toBe('xai');
    expect(modelVendorProviderId('typesafe/jev-1.14', 'wordless')).toBe('typesafe');
    expect(modelVendorProviderId('black-forest-labs/flux.2-pro', 'openrouter')).toBe('black-forest-labs');
    expect(modelVendorProviderId('@cf/huggingface/distilbert-sst-2-int8', 'cloudflare-workers-ai')).toBe(
      'huggingface',
    );
    expect(modelVendorProviderId('custom-relay/gpt-image-2', 'custom-relay')).toBe('openai');
  });

  it('falls back to the provider id when the model id carries no known vendor', () => {
    expect(modelVendorProviderId('my-custom-classifier', 'wordless')).toBe('wordless');
    expect(modelVendorProviderId('studio-v1', 'acme')).toBe('acme');
  });
});

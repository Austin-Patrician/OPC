import { describe, expect, it } from 'vitest';
import {
  WORDLESS_BASE_URL,
  WORDLESS_PROVIDER_ID,
  WORDLESS_PROVIDER_NAME,
  WORDLESS_SITE_URL,
} from '@opc/shared/domain';
import { providerIconUrl } from '@/shared/providers/visuals';
import { buildOnboardingProviders } from './stepModelProviders';

describe('stepModelProviders', () => {
  it('always includes built-in Wordless first with preset Base URL and icon mapping', () => {
    const providers = buildOnboardingProviders([], [], '默认服务 · API Key');
    expect(providers).toHaveLength(1);
    expect(providers[0]).toMatchObject({
      id: WORDLESS_PROVIDER_ID,
      name: WORDLESS_PROVIDER_NAME,
      group: 'default',
      baseUrl: WORDLESS_BASE_URL,
      auth: '默认服务 · API Key',
    });
    expect(providerIconUrl(WORDLESS_PROVIDER_ID)).toBe('./provider-icons/wordless-brand.svg');
    expect(WORDLESS_SITE_URL).toBe('https://newapi.20250230.xyz');
  });

  it('sorts Wordless before other catalog providers and keeps custom provider icons', () => {
    const providers = buildOnboardingProviders(
      [
        {
          id: 'anthropic',
          baseUrl: 'https://api.anthropic.com',
          apis: ['anthropic-messages'],
          counts: { chat: 3, image: 0, video: 0, classifier: 0, asr: 0, tts: 0 },
          models: [],
        },
        {
          id: WORDLESS_PROVIDER_ID,
          baseUrl: '',
          apis: ['openai-completions'],
          counts: { chat: 5, image: 0, video: 0, classifier: 0, asr: 0, tts: 0 },
          models: [],
        },
      ],
      [
        {
          id: 'custom-proxy',
          name: 'My Proxy',
          baseUrl: 'https://proxy.example.com/v1',
          api: 'openai-completions',
          isCustom: true,
          scope: 'llm',
          icon: 'openrouter',
          hasKey: true,
          models: [],
          updatedAt: 1,
        },
      ],
      '默认服务 · API Key',
    );

    expect(providers.map((entry) => entry.id)).toEqual([
      WORDLESS_PROVIDER_ID,
      'anthropic',
      'custom-proxy',
    ]);
    expect(providers[0]?.baseUrl).toBe(WORDLESS_BASE_URL);
    expect(providers[2]?.icon).toBe('openrouter');
  });
});

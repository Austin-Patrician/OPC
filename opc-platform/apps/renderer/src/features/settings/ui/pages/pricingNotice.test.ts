import type { TFunction } from 'i18next';
import { describe, expect, it } from 'vitest';
import type { ProviderConfig } from '@opc/shared/domain';
import { summarizePricingApply } from './pricingNotice';

const fakeT = ((key: string, params?: Record<string, unknown>) =>
  `${key}:${JSON.stringify(params ?? {})}`) as unknown as TFunction;

const providerConfig = (models: ProviderConfig['models']): ProviderConfig[] => [
  {
    id: 'openai',
    name: 'OpenAI',
    baseUrl: 'https://api.openai.com/v1',
    api: 'openai-completions',
    isCustom: false,
    hasKey: true,
    models,
    updatedAt: 0,
  },
];

describe('summarizePricingApply', () => {
  it('scopes matched/unmatched counts to the requested capability', () => {
    const providers = providerConfig([
      { id: 'custom-chat', name: 'Custom Chat', capability: 'chat' },
      { id: 'gpt-image-2.6-flare', name: 'GPT Image 2.6 Flare', capability: 'image' },
      { id: 'gpt-image-2.6-sunburst', name: 'GPT Image 2.6 Sunburst', capability: 'image' },
    ]);

    const summary = summarizePricingApply(
      fakeT,
      { providers, matched: 2, unmatched: ['custom-chat'] },
      'openai',
      'image',
    );

    expect(summary).toEqual({
      message: 'settings.pricing.appliedAll:{"matched":2}',
      tone: 'info',
      applied: 2,
    });
  });

  it('reports partial matches when models in the active capability remain unmatched', () => {
    const providers = providerConfig([
      { id: 'gpt-image-2.6-flare', name: 'GPT Image 2.6 Flare', capability: 'image' },
      { id: 'custom-img', name: 'Custom', capability: 'image' },
    ]);

    const summary = summarizePricingApply(
      fakeT,
      { providers, matched: 1, unmatched: ['custom-img'] },
      'openai',
      'image',
    );

    expect(summary).toEqual({
      message: 'settings.pricing.applied:{"matched":1,"unmatched":1}',
      tone: 'info',
      applied: 1,
    });
  });

  it('reports noneToApply when the provider has no models in the active capability', () => {
    const summary = summarizePricingApply(
      fakeT,
      { providers: providerConfig([]), matched: 0, unmatched: [] },
      'openai',
      'image',
    );

    expect(summary).toEqual({
      message: 'settings.pricing.noneToApply:{}',
      tone: 'warning',
      applied: 0,
    });
  });

  it('scopes matched/unmatched counts cleanly for classifier models', () => {
    const providers = providerConfig([
      { id: 'custom-chat', name: 'Custom Chat', capability: 'chat' },
      { id: 'gpt-6-luna', name: 'GPT-6 Luna', capability: 'classifier' },
    ]);

    const summary = summarizePricingApply(
      fakeT,
      { providers, matched: 1, unmatched: ['custom-chat'] },
      'openai',
      'classifier',
    );

    expect(summary).toEqual({
      message: 'settings.pricing.appliedAll:{"matched":1}',
      tone: 'info',
      applied: 1,
    });
  });
});

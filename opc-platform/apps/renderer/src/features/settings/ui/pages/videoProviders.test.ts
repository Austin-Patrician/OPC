import { describe, expect, it } from 'vitest';
import type { ProviderConfig } from '@opc/shared/domain';
import { buildVideoProviders, VIDEO_PROTOCOLS } from './videoProviders';

describe('videoProviders presets & isolation', () => {
  it('exposes separate presets for openrouter, openai-video (Sora), and new-api-video', () => {
    const list = buildVideoProviders([], [], () => undefined);
    const byId = new Map(list.map((entry) => [entry.id, entry]));

    expect(VIDEO_PROTOCOLS).toContain('openrouter-videos');
    expect(VIDEO_PROTOCOLS).toContain('openai-videos');
    expect(VIDEO_PROTOCOLS).toContain('new-api-videos');

    expect(byId.get('openrouter')).toMatchObject({
      api: 'openrouter-videos',
      baseUrl: 'https://openrouter.ai/api/v1',
    });
    expect(byId.get('openai-video')).toMatchObject({
      api: 'openai-videos',
      baseUrl: 'https://api.openai.com/v1',
    });
    expect(byId.get('new-api-video')).toMatchObject({
      api: 'new-api-videos',
      baseUrl: '',
    });
  });

  it('defaults OpenRouter video api to openrouter-videos even when stored LLM row uses openai-completions', () => {
    const llmOpenRouter: ProviderConfig = {
      id: 'openrouter',
      name: 'OpenRouter',
      baseUrl: 'https://openrouter.ai/api/v1',
      api: 'openai-completions',
      isCustom: false,
      hasKey: true,
      models: [{ id: 'anthropic/claude-sonnet-4', name: 'Claude', capability: 'chat' }],
      updatedAt: 0,
    };

    const list = buildVideoProviders([], [llmOpenRouter], () => 'OpenRouter');
    const openrouter = list.find((entry) => entry.id === 'openrouter');
    expect(openrouter?.api).toBe('openrouter-videos');
    expect(openrouter?.hasKey).toBe(true);
  });
});

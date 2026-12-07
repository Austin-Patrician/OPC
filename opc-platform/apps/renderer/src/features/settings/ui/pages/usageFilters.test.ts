import { describe, expect, it } from 'vitest';
import type { ProviderConfig } from '@opc/shared/domain';
import type { UsageStatus } from '@opc/shared/ipc';
import {
  buildActiveUsageFilterChips,
  buildUsageProviderItems,
  resolveUsageProviderItem,
} from './usageFilters';

const configured: ProviderConfig[] = [
  {
    id: 'custom-relay-1',
    name: '团队中转站',
    api: 'openai-completions',
    baseUrl: 'https://relay.example.com/v1',
    icon: 'openrouter',
    isCustom: true,
    hasKey: true,
    models: [],
    updatedAt: 1,
  },
];

describe('usageFilters helpers', () => {
  it('resolves catalog, extra meta, custom, legacy, and unknown provider names cleanly', () => {
    expect(resolveUsageProviderItem('anthropic', configured, '历史任务汇总')).toEqual({
      id: 'anthropic',
      label: 'Anthropic',
      hint: 'anthropic',
    });
    expect(resolveUsageProviderItem('wordless', configured, '历史任务汇总')).toEqual({
      id: 'wordless',
      label: 'Wordless',
      hint: 'wordless',
    });
    expect(resolveUsageProviderItem('custom-relay-1', configured, '历史任务汇总')).toEqual({
      id: 'custom-relay-1',
      label: '团队中转站',
      icon: 'openrouter',
      hint: 'custom-relay-1',
    });
    expect(resolveUsageProviderItem('legacy-history', configured, '历史任务汇总')).toEqual({
      id: 'legacy-history',
      label: '历史任务汇总',
      hint: 'legacy-history',
    });
    expect(resolveUsageProviderItem('unlisted-provider', configured, '历史任务汇总')).toEqual({
      id: 'unlisted-provider',
      label: 'unlisted-provider',
    });
  });

  it('prefers rangeOptions over filtered options, retains selected providers, and sorts legacy-history last', () => {
    const items = buildUsageProviderItems(
      {
        options: { providers: ['anthropic'], models: [], origins: [], workers: [] },
        rangeOptions: {
          providers: ['legacy-history', 'openai', 'anthropic', 'custom-relay-1'],
          models: [],
          origins: [],
          workers: [],
        },
      },
      ['deleted-historical'],
      configured,
      '历史任务汇总',
    );
    expect(items.at(-1)?.id).toBe('legacy-history');
    expect(new Set(items.map((item) => item.id))).toEqual(
      new Set(['anthropic', 'deleted-historical', 'openai', 'custom-relay-1', 'legacy-history']),
    );
  });

  it('builds active filter chips for providers, statuses, and search query', () => {
    const providerItems = buildUsageProviderItems(
      {
        options: { providers: ['anthropic', 'custom-relay-1'], models: [], origins: [], workers: [] },
      },
      undefined,
      configured,
      '历史任务汇总',
    );
    const statusLabels: Record<UsageStatus, string> = {
      ok: '成功',
      error: '失败',
      aborted: '已取消',
      interrupted: '中断',
      unknown: '未知',
    };
    const chips = buildActiveUsageFilterChips({
      filter: {
        providers: ['anthropic', 'custom-relay-1'],
        statuses: ['error', 'interrupted'],
        query: '  claude-sonnet  ',
      },
      providerItems,
      configuredProviders: configured,
      legacyHistoryLabel: '历史任务汇总',
      statusLabels,
      categoryLabels: {
        provider: 'Provider',
        status: '调用结果',
        query: '关键词',
      },
    });

    expect(chips).toEqual([
      {
        kind: 'provider',
        key: 'provider:anthropic',
        providerId: 'anthropic',
        label: 'Anthropic',
        categoryLabel: 'Provider',
      },
      {
        kind: 'provider',
        key: 'provider:custom-relay-1',
        providerId: 'custom-relay-1',
        icon: 'openrouter',
        label: '团队中转站',
        categoryLabel: 'Provider',
      },
      {
        kind: 'status',
        key: 'status:error',
        status: 'error',
        dotClass: 'bg-danger',
        label: '失败',
        categoryLabel: '调用结果',
      },
      {
        kind: 'status',
        key: 'status:interrupted',
        status: 'interrupted',
        dotClass: 'bg-warning',
        label: '中断',
        categoryLabel: '调用结果',
      },
      {
        kind: 'query',
        key: 'query:claude-sonnet',
        query: 'claude-sonnet',
        label: 'claude-sonnet',
        categoryLabel: '关键词',
      },
    ]);
  });
});

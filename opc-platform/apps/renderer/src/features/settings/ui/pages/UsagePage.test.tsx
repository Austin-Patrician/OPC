import { renderToStaticMarkup } from 'react-dom/server';
import { I18nextProvider } from 'react-i18next';
import { describe, expect, it } from 'vitest';
import i18n from '@/shared/i18n';
import { UsageActiveFiltersBar, UsageAdvancedFilters } from './UsageFilterBar';
import { buildActiveUsageFilterChips, type UsageProviderItem } from './usageFilters';

const noop = () => {};

const providerItems: UsageProviderItem[] = [
  { id: 'anthropic', label: 'Anthropic', hint: 'anthropic' },
  { id: 'openai', label: 'OpenAI', hint: 'openai' },
  { id: 'legacy-history', label: '历史任务汇总', hint: 'legacy-history' },
];

describe('UsageFilterBar components', () => {
  it.each([
    ['zh-CN', '全部结果', 'Anthropic 等 2 项', '清除全部'],
    ['en-US', 'All results', 'Anthropic (2)', 'Clear all'],
  ] as const)(
    'renders compact multi-select triggers, semantic search form, and active filter chips in %s',
    (locale, allStatusesText, multiProviderSummary, clearAllText) => {
      const i18nInstance = i18n.cloneInstance({ lng: locale });
      const html = renderToStaticMarkup(
        <I18nextProvider i18n={i18nInstance}>
          <UsageAdvancedFilters
            providerItems={providerItems}
            selectedProviders={['anthropic', 'openai']}
            onProvidersChange={noop}
            selectedStatuses={[]}
            onStatusesChange={noop}
            query="gpt-5"
            onQueryChange={noop}
            onSubmitQuery={noop}
            onClearQuery={noop}
          />
        </I18nextProvider>,
      );

      expect(html).toContain('<search>');
      expect(html).toContain('<form');
      expect(html).not.toContain('type="checkbox"');
      expect(html).toContain('aria-haspopup="listbox"');
      expect(html).toContain(multiProviderSummary);
      expect(html).toContain(allStatusesText);
      expect(html).toContain('value="gpt-5"');
      expect(html).not.toMatch(/settings\.usage\.[a-z]+/i);

      const chips = buildActiveUsageFilterChips({
        filter: {
          providers: ['anthropic', 'openai'],
          statuses: ['error'],
          query: 'gpt-5',
        },
        providerItems,
        configuredProviders: [],
        legacyHistoryLabel: i18nInstance.t('settings.usage.legacyHistoryProvider'),
        statusLabels: {
          ok: i18nInstance.t('settings.usage.ok'),
          error: i18nInstance.t('settings.usage.error'),
          aborted: i18nInstance.t('settings.usage.aborted'),
          interrupted: i18nInstance.t('settings.usage.interrupted'),
          unknown: i18nInstance.t('settings.usage.unknown'),
        },
        categoryLabels: {
          provider: i18nInstance.t('settings.usage.providers'),
          status: i18nInstance.t('settings.usage.statuses'),
          query: i18nInstance.t('settings.usage.query'),
        },
      });

      const barHtml = renderToStaticMarkup(
        <I18nextProvider i18n={i18nInstance}>
          <UsageActiveFiltersBar chips={chips} onRemoveChip={noop} onClearAll={noop} />
        </I18nextProvider>,
      );

      expect(barHtml).toContain('data-testid="usage-active-filters"');
      expect(barHtml).toContain('Anthropic');
      expect(barHtml).toContain('OpenAI');
      expect(barHtml).toContain('bg-danger');
      expect(barHtml).toContain('gpt-5');
      expect(barHtml).toContain(clearAllText);
      expect(barHtml).not.toMatch(/settings\.usage\.[a-z]+/i);
    },
  );
});

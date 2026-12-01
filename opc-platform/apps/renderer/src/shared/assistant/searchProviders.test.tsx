import { renderToStaticMarkup } from 'react-dom/server';
import { I18nextProvider } from 'react-i18next';
import { describe, expect, it } from 'vitest';
import i18n from '@/shared/i18n';
import { SEARCH_PROVIDERS, SEARCH_PROVIDER_ORDER } from './searchProviders';
import { SearchProviderGuide } from './SearchProviderGuide';

describe('search provider metadata & tutorials', () => {
  it('defines exa, tavily, and firecrawl in failover order with valid dashboard URLs', () => {
    expect(SEARCH_PROVIDER_ORDER).toEqual(['exa', 'tavily', 'firecrawl']);
    expect(SEARCH_PROVIDERS.exa.dashboardUrl).toBe('https://dashboard.exa.ai');
    expect(SEARCH_PROVIDERS.tavily.dashboardUrl).toBe('https://app.tavily.com');
    expect(SEARCH_PROVIDERS.firecrawl.dashboardUrl).toBe('https://www.firecrawl.dev/app');
    expect(SEARCH_PROVIDERS.exa.supportsCrawl).toBe(false);
    expect(SEARCH_PROVIDERS.tavily.supportsCrawl).toBe(false);
    expect(SEARCH_PROVIDERS.firecrawl.supportsCrawl).toBe(true);
  });

  it.each([
    ['exa', 'zh-CN', '每月 $10 免费额度', 'dashboard.exa.ai'],
    ['tavily', 'zh-CN', '每月 1,000 次免费', 'app.tavily.com'],
    ['firecrawl', 'zh-CN', '每月 1,000 Credits', 'firecrawl.dev/app'],
    ['exa', 'en-US', '$10 free credits / month', 'dashboard.exa.ai'],
    ['tavily', 'en-US', '1,000 free credits / month', 'app.tavily.com'],
    ['firecrawl', 'en-US', '1,000 credits / month', 'firecrawl.dev/app'],
  ] as const)(
    'renders %s tutorial with monthly free quota and console URL in %s',
    (providerId, locale, freeQuotaLabel, urlFragment) => {
      const html = renderToStaticMarkup(
        <I18nextProvider i18n={i18n.cloneInstance({ lng: locale })}>
          <SearchProviderGuide providerId={providerId} />
        </I18nextProvider>,
      );

      expect(html).toContain(freeQuotaLabel);
      expect(html).toContain(urlFragment);
      expect(html).not.toContain('{{provider}}');
      expect(html).not.toContain('assistantSearch.');
    },
  );
});

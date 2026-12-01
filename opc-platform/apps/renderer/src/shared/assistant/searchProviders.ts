import type { MouseEvent } from 'react';
import { ASSISTANT_SEARCH_PROVIDERS, type AssistantSearchProvider } from '@opc/shared/ipc';

export interface SearchProviderMeta {
  id: AssistantSearchProvider;
  name: string;
  dashboardUrl: string;
  supportsCrawl: boolean;
  freeQuotaKey: string;
  taglineKey: string;
  capabilityTagKey: string;
  summaryKey: string;
  keyPlaceholderKey: string;
  resetNoteKey: string;
  stepsKeys: readonly [string, string, string];
}

export const SEARCH_PROVIDER_ORDER: readonly AssistantSearchProvider[] = ASSISTANT_SEARCH_PROVIDERS;

export const SEARCH_PROVIDERS: Record<AssistantSearchProvider, SearchProviderMeta> = {
  exa: {
    id: 'exa',
    name: 'Exa',
    dashboardUrl: 'https://dashboard.exa.ai',
    supportsCrawl: false,
    freeQuotaKey: 'assistantSearch.providers.exa.freeQuota',
    taglineKey: 'assistantSearch.providers.exa.tagline',
    capabilityTagKey: 'assistantSearch.capabilitySearchRead',
    summaryKey: 'assistantSearch.providers.exa.summary',
    keyPlaceholderKey: 'assistantSearch.providers.exa.keyPlaceholder',
    resetNoteKey: 'assistantSearch.providers.exa.resetNote',
    stepsKeys: [
      'assistantSearch.providers.exa.step1',
      'assistantSearch.providers.exa.step2',
      'assistantSearch.providers.exa.step3',
    ],
  },
  tavily: {
    id: 'tavily',
    name: 'Tavily',
    dashboardUrl: 'https://app.tavily.com',
    supportsCrawl: false,
    freeQuotaKey: 'assistantSearch.providers.tavily.freeQuota',
    taglineKey: 'assistantSearch.providers.tavily.tagline',
    capabilityTagKey: 'assistantSearch.capabilitySearchRead',
    summaryKey: 'assistantSearch.providers.tavily.summary',
    keyPlaceholderKey: 'assistantSearch.providers.tavily.keyPlaceholder',
    resetNoteKey: 'assistantSearch.providers.tavily.resetNote',
    stepsKeys: [
      'assistantSearch.providers.tavily.step1',
      'assistantSearch.providers.tavily.step2',
      'assistantSearch.providers.tavily.step3',
    ],
  },
  firecrawl: {
    id: 'firecrawl',
    name: 'Firecrawl',
    dashboardUrl: 'https://www.firecrawl.dev/app',
    supportsCrawl: true,
    freeQuotaKey: 'assistantSearch.providers.firecrawl.freeQuota',
    taglineKey: 'assistantSearch.providers.firecrawl.tagline',
    capabilityTagKey: 'assistantSearch.capabilityFullCrawl',
    summaryKey: 'assistantSearch.providers.firecrawl.summary',
    keyPlaceholderKey: 'assistantSearch.providers.firecrawl.keyPlaceholder',
    resetNoteKey: 'assistantSearch.providers.firecrawl.resetNote',
    stepsKeys: [
      'assistantSearch.providers.firecrawl.step1',
      'assistantSearch.providers.firecrawl.step2',
      'assistantSearch.providers.firecrawl.step3',
    ],
  },
};

export function openSearchExternalUrl(event: MouseEvent<HTMLAnchorElement>, href: string): void {
  const openExternal = window.opc?.app?.openExternal;
  if (!openExternal) return;
  event.preventDefault();
  void openExternal(href);
}

import { renderToStaticMarkup } from 'react-dom/server';
import { I18nextProvider } from 'react-i18next';
import { describe, expect, it, vi } from 'vitest';
import type { AssistantToolsSettings } from '@opc/shared/ipc';
import type { ModelDefaults } from '@opc/shared/domain';
import i18n from '@/shared/i18n';

vi.mock('@/shared/prefs/useUiPrefs', () => ({
  useUiPrefs: () => ({
    themeMode: 'system',
    fontFamilyId: 'system',
    buddyCompanion: { enabled: true },
  }),
}));

vi.mock('@/entities/company/model/useCompany', () => ({
  useCompanyProfile: () => ({
    userName: 'Austin',
    assistantName: 'Buddy',
    replyTone: 'friendly',
    replyDetail: 'balanced',
  }),
}));

import { StepDone } from './StepDone';
import { StepSearch } from './StepSearch';

const EMPTY_DEFAULTS: ModelDefaults = {
  llm: null,
  router: null,
  translation: null,
  image: null,
  video: null,
  asr: null,
  tts: null,
  decision: null,
};

describe('onboarding web search & completion views', () => {
  it.each([
    ['zh-CN', '第三步 · 联网搜索', '保存并启用', '测试连通'],
    ['en-US', 'Step 3 · Web search', 'Save &amp; enable', 'Test connection'],
  ] as const)('renders StepSearch with all 3 providers in %s', (locale, eyebrow, saveText, testText) => {
    const html = renderToStaticMarkup(
      <I18nextProvider i18n={i18n.cloneInstance({ lng: locale })}>
        <StepSearch />
      </I18nextProvider>,
    );

    expect(html).toContain(eyebrow);
    expect(html).toContain('Exa');
    expect(html).toContain('Tavily');
    expect(html).toContain('Firecrawl');
    expect(html).toContain('./provider-icons/exa-color.svg');
    expect(html).toContain('./provider-icons/tavily-color.svg');
    expect(html).toContain('./provider-icons/firecrawl-color.svg');
    expect(html).toContain(saveText);
    expect(html).toContain(testText);
    expect(html).not.toContain('onboarding.search.');
    expect(html).not.toContain('assistantSearch.');
    expect(html).not.toContain('{{provider}}');
  });

  it('renders StepDone web search card for both unconfigured and configured states', () => {
    const emptyHtml = renderToStaticMarkup(
      <I18nextProvider i18n={i18n.cloneInstance({ lng: 'zh-CN' })}>
        <StepDone
          providers={[]}
          defaults={EMPTY_DEFAULTS}
          thinking="medium"
          searchSettings={null}
          onAction={() => {}}
        />
      </I18nextProvider>,
    );
    expect(emptyHtml).toContain('联网搜索');
    expect(emptyHtml).toContain('暂未配置');

    const configuredSettings: AssistantToolsSettings = {
      timezone: null,
      weatherCity: '',
      defaultSearch: 'tavily',
      enabled: { exa: true, tavily: true, firecrawl: false },
      configured: { exa: true, tavily: true, firecrawl: false },
      keys: {},
    };
    const configuredHtml = renderToStaticMarkup(
      <I18nextProvider i18n={i18n.cloneInstance({ lng: 'zh-CN' })}>
        <StepDone
          providers={[]}
          defaults={EMPTY_DEFAULTS}
          thinking="medium"
          searchSettings={configuredSettings}
          onAction={() => {}}
        />
      </I18nextProvider>,
    );
    expect(configuredHtml).toContain('Tavily');
    expect(configuredHtml).toContain('已启用 2 / 3 个搜索源');
  });
});

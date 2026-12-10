import { renderToStaticMarkup } from 'react-dom/server';
import { I18nextProvider } from 'react-i18next';
import { describe, expect, it, vi } from 'vitest';
import { DEFAULT_BILLING_SETTINGS, DEFAULT_COMPACTION_SETTINGS } from '@opc/shared/domain';
import i18n from '@/shared/i18n';

vi.mock('@/entities/billing/model/useBilling', () => ({
  useBillingSettings: () => DEFAULT_BILLING_SETTINGS,
}));

vi.mock('@/features/models/model/useCatalog', () => ({
  useCatalog: () => ({
    loading: false,
    catalog: [
      {
        id: 'typesafe',
        baseUrl: 'https://api.typesafe.ai/v1',
        apis: ['typesafe-system-one'],
        counts: { chat: 0, image: 0, video: 0, classifier: 1, asr: 0, tts: 0 },
        models: [
          {
            id: 'jev-latest',
            name: 'Jev',
            type: 'classifier',
            api: 'typesafe-system-one',
            contextWindow: 64_000,
            price: { input: 0.042, output: 0, cacheRead: 0, cacheWrite: 0 },
          },
          {
            id: 'gpt-6-luna',
            name: 'GPT-6 Luna',
            type: 'classifier',
            api: 'openai-decisions',
            contextWindow: 922_000,
            price: {
              input: 0.1,
              output: 0,
              cacheRead: 0.1,
              cacheWrite: 0.1,
              tiers: [
                {
                  inputTokensAbove: 272_000,
                  input: 0.2,
                  output: 0,
                  cacheRead: 0.2,
                  cacheWrite: 0.2,
                },
              ],
            },
          },
        ],
      },
    ],
  }),
}));

vi.mock('@/features/models/model/useModels', () => ({
  useModels: () => ({
    providers: [],
    defaults: {
      llm: null,
      router: null,
      translation: null,
      image: null,
      video: null,
      asr: null,
      tts: null,
      decision: null,
    },
    compaction: { ...DEFAULT_COMPACTION_SETTINGS },
    thinking: 'medium',
    routerThinking: 'medium',
    loading: false,
    error: null,
    saveProvider: vi.fn(),
    removeProvider: vi.fn(),
    setKey: vi.fn(),
    addModel: vi.fn(),
    refreshModels: vi.fn(),
    setDefault: vi.fn(),
    setCompaction: vi.fn(),
    setThinking: vi.fn(),
    setRouterThinking: vi.fn(),
    setModels: vi.fn(),
    applyBuiltinPricing: vi.fn(),
    setModelPricing: vi.fn(),
    reload: vi.fn(),
    test: vi.fn(),
    modelsOf: () => [],
  }),
}));

import { DecisionPage } from './DecisionPage';

describe('DecisionPage pricing table', () => {
  it.each([
    [
      'zh-CN',
      '输入',
      '输出',
      '用官方价格',
      '更多列',
      '&gt;272k 分档',
      '我们的 API 集成大约 20 分钟前开始每个请求都返回 500，订单处理全部中断。',
      '这条故障反馈是否需要今天立即处理？',
    ],
    [
      'en-US',
      'input',
      'output',
      'Use official prices',
      'More columns',
      '&gt;272k tier',
      'Our API integration started returning 500s about 20 minutes ago and order processing is down.',
      'Does this incident report require immediate action today?',
    ],
  ] as const)(
    'renders editable Input/Output pricing columns with default 0.042/0, tier badge, and prefilled Try-it defaults in %s',
    (
      locale,
      inputHeader,
      outputHeader,
      officialLabel,
      cacheToggleLabel,
      tierBadge,
      sampleState,
      sampleBoolInstructions,
    ) => {
      const i18nInstance = i18n.cloneInstance({ lng: locale });
      const html = renderToStaticMarkup(
        <I18nextProvider i18n={i18nInstance}>
          <DecisionPage />
        </I18nextProvider>,
      );

      expect(html).toContain(inputHeader);
      expect(html).toContain(outputHeader);
      expect(html).toContain(officialLabel);
      expect(html).toContain(cacheToggleLabel);
      expect(html).toContain(tierBadge);
      // Catalog defaults are shown directly in numeric inputs even before saving.
      expect(html).toContain('value="0.042"');
      expect(html).toContain('value="0.1"');
      expect(html).toContain('value="0"');
      // Try-it console comes prefilled with clean sample state and bool prompt.
      expect(html).toContain(sampleState);
      expect(html).toContain(`value="${sampleBoolInstructions}"`);
      expect(html).toContain('data-testid="decision-model-table"');
      expect(html).toContain('role="region"');
      expect(html).toContain('scope="col"');
      expect(html).not.toMatch(/settings\.(decision|pricing)\.[a-z]+/i);
    },
  );
});

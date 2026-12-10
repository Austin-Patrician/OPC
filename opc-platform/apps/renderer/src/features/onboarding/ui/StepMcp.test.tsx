import { renderToStaticMarkup } from 'react-dom/server';
import { I18nextProvider } from 'react-i18next';
import { describe, expect, it, vi } from 'vitest';
import type { McpServerView } from '@opc/shared/ipc';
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
import { StepMcp } from './StepMcp';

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

describe('onboarding lifestyle MCP & completion summary views', () => {
  it('renders StepMcp in zh-CN with zero-key & OAuth recommendations plus collapsible key section', () => {
    const html = renderToStaticMarkup(
      <I18nextProvider i18n={i18n.cloneInstance({ lng: 'zh-CN' })}>
        <StepMcp />
      </I18nextProvider>,
    );

    expect(html).toContain('第四步 · 生活扩展');
    expect(html).toContain('Trends Hub 全网热榜');
    expect(html).toContain('HowToCook 食谱');
    expect(html).toContain('12306 火车票');
    expect(html).toContain('飞常准 VariFlight');
    expect(html).toContain('滴答清单（中国版）');
    expect(html).toContain('Notion');
    expect(html).toContain('更多热门生活服务');
    expect(html).not.toContain('RollingGo');
    expect(html).not.toContain('onboarding.mcp.');
    expect(html).not.toContain('settings.mcp.');
  });

  it('renders StepMcp in en-US with global recommendations and no missing i18n keys', () => {
    const html = renderToStaticMarkup(
      <I18nextProvider i18n={i18n.cloneInstance({ lng: 'en-US' })}>
        <StepMcp />
      </I18nextProvider>,
    );

    expect(html).toContain('Step 4 · Lifestyle MCPs');
    expect(html).toContain('Todoist');
    expect(html).toContain('TickTick (Global)');
    expect(html).toContain('Notion');
    expect(html).toContain('Readwise / Reader');
    expect(html).toContain('Trends Hub');
    expect(html).toContain('VariFlight Aviation');
    expect(html).not.toContain('onboarding.mcp.');
    expect(html).not.toContain('settings.mcp.');
  });

  it('renders StepDone MCP summary card for empty and active servers', () => {
    const emptyHtml = renderToStaticMarkup(
      <I18nextProvider i18n={i18n.cloneInstance({ lng: 'zh-CN' })}>
        <StepDone
          providers={[]}
          defaults={EMPTY_DEFAULTS}
          thinking="medium"
          searchSettings={null}
          mcpServers={[]}
          onAction={() => {}}
        />
      </I18nextProvider>,
    );
    expect(emptyHtml).toContain('生活与扩展服务（MCP）');
    expect(emptyHtml).toContain('暂未接入');

    const mcpServers: McpServerView[] = [
      {
        name: 'trends_hub',
        connectorId: 'trends-hub',
        transport: 'stdio',
        target: 'npx -y mcp-trends-hub',
        enabled: true,
        autoApprove: false,
        exposure: 'deferred',
        authStatus: 'none',
      },
      {
        name: 'variflight',
        connectorId: 'variflight',
        transport: 'http',
        target: 'https://ai.variflight.com/servers/aviation/mcp',
        enabled: true,
        autoApprove: false,
        exposure: 'deferred',
        authStatus: 'signed-in',
      },
      {
        name: 'amap',
        connectorId: 'amap',
        transport: 'http',
        target: 'https://mcp.amap.com/mcp?key=***',
        enabled: false,
        autoApprove: false,
        exposure: 'deferred',
        authStatus: 'secret-configured',
      },
    ];

    const activeHtml = renderToStaticMarkup(
      <I18nextProvider i18n={i18n.cloneInstance({ lng: 'zh-CN' })}>
        <StepDone
          providers={[]}
          defaults={EMPTY_DEFAULTS}
          thinking="medium"
          searchSettings={null}
          mcpServers={mcpServers}
          onAction={() => {}}
        />
      </I18nextProvider>,
    );
    expect(activeHtml).toContain('Trends Hub 全网热榜');
    expect(activeHtml).toContain('飞常准 VariFlight');
    expect(activeHtml).not.toContain('高德地图');
    expect(activeHtml).toContain('已就绪 2 项服务');
  });
});

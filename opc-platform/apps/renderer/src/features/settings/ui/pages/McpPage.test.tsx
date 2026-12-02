import { renderToStaticMarkup } from 'react-dom/server';
import { I18nextProvider } from 'react-i18next';
import { describe, expect, it } from 'vitest';
import type { McpServerView } from '@opc/shared/ipc';
import { findMcpConnectorById } from '@opc/shared/mcpCatalog';
import i18n from '@/shared/i18n';
import { McpPage } from './McpPage';
import { McpServiceCard, type UnifiedMcpService } from './McpServiceCard';

const noopAsync = async () => {};
const noop = () => {};

describe('McpPage unified connector directory', () => {
  it.each([
    [
      'zh-CN',
      '外部服务（MCP）',
      '已接入',
      '滴答清单（中国版）',
      '飞常准 VariFlight',
      '高德地图',
      '麦当劳中国',
      '官方合规连接器目录',
      '已接入服务',
    ],
    [
      'en-US',
      'External Services (MCP)',
      'Connected',
      'Dida365 (China)',
      'VariFlight Aviation',
      'Amap (Gaode Maps)',
      'McDonald&#x27;s China',
      'Official Compliant Connectors',
      'Auto-allow',
    ],
  ] as const)(
    'renders unified service catalog with official brand icons and no top stat cards in %s',
    (locale, title, connectedTab, dida, variflight, amap, mcd, oldDirTitle, oldStatCard) => {
      const html = renderToStaticMarkup(
        <I18nextProvider i18n={i18n.cloneInstance({ lng: locale })}>
          <McpPage />
        </I18nextProvider>,
      );

      expect(html).toContain(title);
      expect(html).toContain(connectedTab);
      expect(html).toContain(dida);
      expect(html).toContain(variflight);
      expect(html).toContain(amap);
      expect(html).toContain(mcd);

      // Official brand icon assets are rendered directly in the cards.
      expect(html).toContain('./mcp-icons/notion.svg');
      expect(html).toContain('./mcp-icons/amap.png');
      expect(html).toContain('./mcp-icons/mcdonalds.svg');
      expect(html).toContain('./mcp-icons/didi.png');
      expect(html).toContain('./mcp-icons/context7.svg');
      expect(html).toContain('./mcp-icons/deepwiki.svg');
      expect(html).toContain('./mcp-icons/trends-hub.svg');

      // Legacy split directory header and top dashboard StatStrip are gone.
      expect(html).not.toContain(oldDirTitle);
      expect(html).not.toContain(oldStatCard);
      expect(html).not.toMatch(/settings\.mcp\.[a-z]/i);
    },
  );

  it('renders connected official and custom MCP cards cleanly in the unified card format', () => {
    const notionPreset = findMcpConnectorById('notion')!;
    const notionServer: McpServerView = {
      name: 'notion',
      transport: 'http',
      target: 'https://mcp.notion.com/mcp',
      enabled: true,
      autoApprove: false,
      exposure: 'deferred',
      connectorId: 'notion',
      authStatus: 'signed-in',
      tools: 12,
      resources: 2,
    };
    const customServer: McpServerView = {
      name: 'github',
      transport: 'http',
      target: 'https://api.githubcopilot.com/mcp/',
      enabled: true,
      autoApprove: false,
      exposure: 'deferred',
      description: 'Read repositories, pull requests, and issues.',
      authStatus: 'signed-in',
      tools: 18,
    };

    const items: UnifiedMcpService[] = [
      {
        key: 'preset:notion',
        preset: notionPreset,
        server: notionServer,
        title: notionPreset.nameZh,
        summary: notionPreset.summaryZh,
        category: notionPreset.category,
        authKind: 'oauth',
        installed: true,
        healthy: true,
        needsAttention: false,
      },
      {
        key: 'custom:github',
        server: customServer,
        title: customServer.name,
        summary: customServer.description!,
        category: 'custom',
        authKind: 'oauth',
        installed: true,
        healthy: true,
        needsAttention: false,
      },
    ];

    const html = renderToStaticMarkup(
      <I18nextProvider i18n={i18n.cloneInstance({ lng: 'zh-CN' })}>
        <div>
          {items.map((item) => (
            <McpServiceCard
              key={item.key}
              item={item}
              busy={null}
              busyPresetId={null}
              activeLoginServer={null}
              onToggleEnabled={noopAsync}
              onConnectOAuth={noopAsync}
              onConnectDirect={noopAsync}
              onCancelLogin={noopAsync}
              onSignIn={noopAsync}
              onOpenSecretSetup={noop}
              onOpenManage={noop}
            />
          ))}
        </div>
      </I18nextProvider>,
    );

    expect(html).toContain('./mcp-icons/notion.svg');
    expect(html).toContain('已连接');
    expect(html).toContain('12 个工具');
    expect(html).toContain('管理');
    expect(html).toContain('自定义');
    expect(html).toContain('role="switch"');
    expect(html).not.toMatch(/settings\.mcp\.[a-z]/i);
  });

  it('renders zero-key community stdio connectors with community badge and one-click enable button', () => {
    const howtocook = findMcpConnectorById('howtocook')!;
    const item: UnifiedMcpService = {
      key: `preset:${howtocook.id}`,
      preset: howtocook,
      title: howtocook.nameZh,
      summary: howtocook.summaryZh,
      category: howtocook.category,
      authKind: 'none',
      installed: false,
      healthy: false,
      needsAttention: false,
    };

    const html = renderToStaticMarkup(
      <I18nextProvider i18n={i18n.cloneInstance({ lng: 'zh-CN' })}>
        <McpServiceCard
          item={item}
          busy={null}
          busyPresetId={null}
          activeLoginServer={null}
          onToggleEnabled={noopAsync}
          onConnectOAuth={noopAsync}
          onConnectDirect={noopAsync}
          onCancelLogin={noopAsync}
          onSignIn={noopAsync}
          onOpenSecretSetup={noop}
          onOpenManage={noop}
        />
      </I18nextProvider>,
    );

    expect(html).toContain('./mcp-icons/howtocook.svg');
    expect(html).toContain('开源社区');
    expect(html).toContain('免配置 · 本地运行');
    expect(html).toContain('开源仓库');
    expect(html).toContain('一键启用');
    expect(html).not.toMatch(/settings\.mcp\.[a-z]/i);
  });

  it('renders zero-key official HTTP connectors with cloud-direct status and connecting label when busy', () => {
    const context7 = findMcpConnectorById('context7')!;
    const item: UnifiedMcpService = {
      key: `preset:${context7.id}`,
      preset: context7,
      title: context7.nameZh,
      summary: context7.summaryZh,
      category: context7.category,
      authKind: 'none',
      installed: false,
      healthy: false,
      needsAttention: false,
    };

    const idleHtml = renderToStaticMarkup(
      <I18nextProvider i18n={i18n.cloneInstance({ lng: 'zh-CN' })}>
        <McpServiceCard
          item={item}
          busy={null}
          busyPresetId={null}
          activeLoginServer={null}
          onToggleEnabled={noopAsync}
          onConnectOAuth={noopAsync}
          onConnectDirect={noopAsync}
          onCancelLogin={noopAsync}
          onSignIn={noopAsync}
          onOpenSecretSetup={noop}
          onOpenManage={noop}
        />
      </I18nextProvider>,
    );

    expect(idleHtml).toContain('./mcp-icons/context7.svg');
    expect(idleHtml).toContain('免配置 · 云端直连');
    expect(idleHtml).toContain('官方文档');
    expect(idleHtml).toContain('一键启用');
    expect(idleHtml).not.toContain('开源社区');
    expect(idleHtml).not.toMatch(/settings\.mcp\.[a-z]/i);

    const busyHtml = renderToStaticMarkup(
      <I18nextProvider i18n={i18n.cloneInstance({ lng: 'zh-CN' })}>
        <McpServiceCard
          item={item}
          busy={null}
          busyPresetId={context7.id}
          activeLoginServer={null}
          onToggleEnabled={noopAsync}
          onConnectOAuth={noopAsync}
          onConnectDirect={noopAsync}
          onCancelLogin={noopAsync}
          onSignIn={noopAsync}
          onOpenSecretSetup={noop}
          onOpenManage={noop}
        />
      </I18nextProvider>,
    );

    expect(busyHtml).toContain('连接中…');
    expect(busyHtml).not.toContain('启动中…');
  });
});

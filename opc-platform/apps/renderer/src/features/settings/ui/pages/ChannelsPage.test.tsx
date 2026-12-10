import { renderToStaticMarkup } from 'react-dom/server';
import { I18nextProvider } from 'react-i18next';
import { describe, expect, it } from 'vitest';
import type { ChannelView } from '@opc/shared/domain';
import i18n from '@/shared/i18n';
import { ChannelsPage } from './ChannelsPage';

describe('ChannelsPage QQ Bot settings UI', () => {
  it.each([
    ['zh-CN', 'QQ 官方机器人', '沙箱环境', '使用 Markdown 格式发送回复'],
    ['en-US', 'QQ Official Bot', 'Sandbox Environment', 'Send replies as Markdown'],
  ] as const)('renders QQ channel settings cleanly without missing i18n keys in %s', (locale, title, sandboxLabel, mdLabel) => {
    const qqView: ChannelView = {
      id: 'qq',
      name: 'QQ 机器人',
      transport: 'socket',
      configured: true,
      status: {
        channelId: 'qq',
        transport: 'socket',
        state: 'connected',
        botName: 'BuddyQQ',
      },
      settings: {
        enabled: true,
        appId: '102030',
        hasAppSecret: true,
        sandbox: false,
        markdownEnabled: true,
        mirrorToDesktop: true,
        access: {
          dmPolicy: 'pairing',
          dmAllowlist: [],
          groupPolicy: 'mention',
          groupAllowlist: [],
        },
      },
      pendingPairings: [],
      knownTargets: [],
    };

    const html = renderToStaticMarkup(
      <I18nextProvider i18n={i18n.cloneInstance({ lng: locale })}>
        <ChannelsPage channelId="qq" channels={[qqView]} loading={false} />
      </I18nextProvider>,
    );

    expect(html).toContain(title);
    expect(html).toContain(sandboxLabel);
    expect(html).toContain(mdLabel);
    expect(html).toContain('BuddyQQ');
    expect(html).not.toMatch(/settings\.channels\.qq\./);
  });
});

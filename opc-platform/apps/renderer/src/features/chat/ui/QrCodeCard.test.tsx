import { renderToStaticMarkup } from 'react-dom/server';
import { I18nextProvider } from 'react-i18next';
import { describe, expect, it } from 'vitest';
import i18n from '@/shared/i18n';
import { AssistantContent } from './AssistantContent';
import { QrCodeCard } from './QrCodeCard';

describe('QrCodeCard', () => {
  it('renders a typed QrCodeChatBlock directly via AssistantContent with white-backed SVG and verified domain', () => {
    const html = renderToStaticMarkup(
      <I18nextProvider i18n={i18n.cloneInstance({ lng: 'zh-CN' })}>
        <AssistantContent
          blocks={[
            { type: 'markdown', text: '苹果 C 美式已下单，请扫码支付。' },
            {
              type: 'qrcode',
              url: 'weixin://wxpay/bizpayurl?pr=5QQN9xQZoyCK9tzj',
              openUrl: 'https://open.lkcoffee.com/transfer/qrcode?token=abc',
              title: '瑞幸咖啡 · 待支付订单',
              amount: '¥16.60',
              orderNo: '7714622582804381705',
              note: '请用微信扫一扫直接完成支付',
            },
          ]}
        />
      </I18nextProvider>,
    );

    expect(html).toContain('苹果 C 美式已下单');
    expect(html).toContain('data-testid="chat-qrcode-card"');
    expect(html).toContain('<svg');
    expect(html).toContain('fill="#FFFFFF"');
    expect(html).toContain('瑞幸咖啡 · 待支付订单');
    expect(html).toContain('¥16.60');
    expect(html).toContain('7714622582804381705');
    expect(html).toContain('open.lkcoffee.com');
    expect(html).toContain('打开链接');
    expect(html).toContain('复制链接');
    expect(html).not.toMatch(/chat\.qr\.[a-z]/i);
  });

  it('refuses to render disallowed URI schemes', () => {
    const html = renderToStaticMarkup(
      <I18nextProvider i18n={i18n.cloneInstance({ lng: 'zh-CN' })}>
        <QrCodeCard block={{ type: 'qrcode', url: 'javascript:alert(1)' }} />
      </I18nextProvider>,
    );

    expect(html).toBe('');
  });
});

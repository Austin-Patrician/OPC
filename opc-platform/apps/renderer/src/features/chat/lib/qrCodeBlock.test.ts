import { describe, expect, it } from 'vitest';
import { buildQrSvgModel, validateQrCodeBlock } from './qrCodeBlock';

describe('validateQrCodeBlock', () => {
  it('validates HTTPS payment blocks and extracts verified host metadata', () => {
    expect(
      validateQrCodeBlock({
        type: 'qrcode',
        url: 'https://m.lkcoffee.com/order/pay?tradeNo=LK20261202',
        title: '瑞幸咖啡 · 待支付订单',
        amount: '¥13.90',
        orderNo: 'LK20261202001',
      }),
    ).toEqual({
      value: 'https://m.lkcoffee.com/order/pay?tradeNo=LK20261202',
      title: '瑞幸咖啡 · 待支付订单',
      amount: '¥13.90',
      orderNo: 'LK20261202001',
      host: 'm.lkcoffee.com',
      scheme: 'https',
      isOpenableHttpUrl: true,
    });
  });

  it('supports WeChat Native Pay deep-links paired with a verified HTTPS openUrl', () => {
    expect(
      validateQrCodeBlock({
        type: 'qrcode',
        url: 'weixin://wxpay/bizpayurl?pr=5QQN9xQZoyCK9tzj',
        openUrl: 'https://open.lkcoffee.com/transfer/qrcode?token=abc',
        title: '瑞幸咖啡 · 待支付订单',
        amount: '¥16.60',
      }),
    ).toEqual({
      value: 'weixin://wxpay/bizpayurl?pr=5QQN9xQZoyCK9tzj',
      openUrl: 'https://open.lkcoffee.com/transfer/qrcode?token=abc',
      title: '瑞幸咖啡 · 待支付订单',
      amount: '¥16.60',
      host: 'open.lkcoffee.com',
      scheme: 'weixin',
      isOpenableHttpUrl: true,
    });
  });

  it('allows plain pickup codes while rejecting dangerous or unknown URI schemes', () => {
    expect(validateQrCodeBlock({ type: 'qrcode', url: 'A048' })).toEqual({
      value: 'A048',
      isOpenableHttpUrl: false,
    });
    expect(validateQrCodeBlock({ type: 'qrcode', url: 'javascript:alert(1)' })).toBeNull();
    expect(validateQrCodeBlock({ type: 'qrcode', url: 'data:text/html,<script>alert(1)</script>' })).toBeNull();
    expect(validateQrCodeBlock({ type: 'qrcode', url: 'file:///etc/passwd' })).toBeNull();
    expect(validateQrCodeBlock({ type: 'qrcode', url: 'custom-unknown://foo/bar' })).toBeNull();
  });
});

describe('buildQrSvgModel', () => {
  it('encodes URLs locally into a valid SVG path with 4-module quiet zone', () => {
    const model = buildQrSvgModel('weixin://wxpay/bizpayurl?pr=5QQN9xQZoyCK9tzj');
    expect(model).not.toBeNull();
    expect(model!.size).toBeGreaterThanOrEqual(21);
    expect(model!.margin).toBe(4);
    expect(model!.viewBoxSize).toBe(model!.size + 8);
    expect(model!.path.startsWith('M')).toBe(true);
    expect(model!.path.length).toBeGreaterThan(100);
  });
});

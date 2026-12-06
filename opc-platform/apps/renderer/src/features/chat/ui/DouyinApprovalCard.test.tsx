import { renderToStaticMarkup } from 'react-dom/server';
import { I18nextProvider } from 'react-i18next';
import { afterEach, describe, expect, it, vi } from 'vitest';
import i18n from '@/shared/i18n';
import { mediaUrlCache } from '../lib/renderCache';
import { AssistantContent } from './AssistantContent';

vi.mock('../lib/qrCodeBlock', () => ({
  renderQrCodeSvgDataUrl: async () => 'data:image/svg+xml;utf8,<svg></svg>',
}));

describe('AssistantContent Douyin cards', () => {
  afterEach(() => {
    mediaUrlCache.clear();
  });

  it('renders Douyin QR takeover card with staged QR preview and refresh trigger', () => {
    mediaUrlCache.set('image:artifact:t-1:.buddy/douyin-qr-1.png', 'opc-media://token/qr-1');

    const html = renderToStaticMarkup(
      <I18nextProvider i18n={i18n.cloneInstance({ lng: 'zh-CN' })}>
        <AssistantContent
          blocks={[
            {
              type: 'approval',
              reportId: 'rep-qr-1',
              threadId: 'th-1',
              taskId: 't-1',
              tool: 'douyin_auth_login',
              title: '需要你扫码登录抖音：请使用抖音 App 扫码登录',
              body: '请打开手机抖音 App 扫描二维码',
              state: 'pending',
              douyin: {
                action: 'takeover',
                kind: 'login',
                instructions: '请打开手机抖音 App 扫描二维码并在手机确认授权。',
                qrImage: { taskId: 't-1', relPath: '.buddy/douyin-qr-1.png' },
                verificationUrl: 'https://open.douyin.com/qr/verify',
              },
            },
          ]}
        />
      </I18nextProvider>,
    );

    expect(html).toContain('抖音扫码登录');
    expect(html).toContain('opc-media://token/qr-1');
    expect(html).toContain('https://open.douyin.com/qr/verify');
    expect(html).toContain('刷新二维码');
    expect(html).toContain('我已完成，继续执行');
  });

  it('renders Douyin single-use write confirmation card with dry-run output and media preview', () => {
    mediaUrlCache.set('image:artifact:t-2:cover.png', 'opc-media://token/cover');

    const html = renderToStaticMarkup(
      <I18nextProvider i18n={i18n.cloneInstance({ lng: 'zh-CN' })}>
        <AssistantContent
          blocks={[
            {
              type: 'approval',
              reportId: 'rep-write-1',
              threadId: 'th-2',
              taskId: 't-2',
              tool: 'douyin_write',
              title: '要你点头：发布图文到抖音',
              body: 'dry-run preview',
              state: 'pending',
              douyin: {
                action: 'write',
                kind: 'publish',
                accountLabel: '创作者测试号',
                commandPreview: 'douyin-open-cli video create --output json --yes',
                dryRunOutput: '--dry-run 预检输出：\n{"ok":true,"will_publish":true}',
                mediaPreview: { taskId: 't-2', relPath: 'cover.png', kind: 'image' },
              },
            },
          ]}
        />
      </I18nextProvider>,
    );

    expect(html).toContain('抖音写入确认');
    expect(html).toContain('创作者测试号');
    expect(html).toContain('douyin-open-cli video create --output json --yes');
    expect(html).toContain('will_publish');
    expect(html).toContain('opc-media://token/cover');
    expect(html).toContain('仅本次写入有效（已通过 --dry-run 预检）');
    expect(html).toContain('确认执行（仅本次）');
  });
});

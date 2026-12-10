import { describe, expect, it } from 'vitest';
import {
  buildQQOutboundMessages,
  detectQQMediaType,
  formatQQAddress,
  markdownToQQPlainText,
  normalizeQQAttachmentUrl,
  parseQQAddress,
  QQ_MAX_MEDIA_BYTES,
  stripQQAtMention,
} from './qqFormat';

describe('qqFormat', () => {
  it('formats and parses DM and group addresses', () => {
    expect(formatQQAddress('p2p', 'openid_u1')).toBe('qq:dm:openid_u1');
    expect(formatQQAddress('group', 'openid_g1')).toBe('qq:group:openid_g1');

    expect(parseQQAddress('qq:dm:openid_u1')).toEqual({ chatKind: 'p2p', targetId: 'openid_u1' });
    expect(parseQQAddress('qq:group:openid_g1')).toEqual({
      chatKind: 'group',
      targetId: 'openid_g1',
    });
    expect(parseQQAddress('qq:dm:')).toBeNull();
    expect(parseQQAddress('wecom:dm:123')).toBeNull();
  });

  it('strips QQ mention tags and leading @mentions while preserving newlines', () => {
    expect(stripQQAtMention('<@!123456>  查询天气\n明天也查一下')).toBe('查询天气\n明天也查一下');
    expect(stripQQAtMention('@Buddy 帮我总结一下')).toBe('帮我总结一下');
  });

  it('renders outbound messages in markdown or plain text and chunks safely by UTF-8 bytes', () => {
    const mdChunks = buildQQOutboundMessages(
      [{ type: 'markdown', text: '## 报告\n请查看 **详情** 与 [链接](https://example.com)' }],
      undefined,
      { markdownEnabled: true },
    );
    expect(mdChunks).toEqual(['## 报告\n请查看 **详情** 与 [链接](https://example.com)']);

    const plainChunks = buildQQOutboundMessages(
      [{ type: 'markdown', text: '## 报告\n请查看 **详情** 与 [链接](https://example.com)' }],
      undefined,
      { markdownEnabled: false },
    );
    expect(plainChunks).toEqual(['报告\n请查看 详情 与 链接 (https://example.com)']);

    expect(markdownToQQPlainText('![pic](opc-media://local/1.png)')).toBe(
      '![pic]([媒体仅在桌面可用])',
    );

    const longText = '你好世界'.repeat(400);
    const split = buildQQOutboundMessages(undefined, longText, { markdownEnabled: false });
    expect(split.length).toBeGreaterThan(1);
    for (const chunk of split) {
      expect(Buffer.byteLength(chunk, 'utf8')).toBeLessThanOrEqual(2000);
    }
  });

  it('detects QQ rich media file_type and rejects oversized attachments', () => {
    expect(detectQQMediaType('chart.png', 1024)).toEqual({ kind: 'upload', fileType: 1 });
    expect(detectQQMediaType('demo.mp4', 2048)).toEqual({ kind: 'upload', fileType: 2 });
    expect(detectQQMediaType('voice.silk', 512)).toEqual({ kind: 'upload', fileType: 3 });
    expect(detectQQMediaType('report.pdf', 4096)).toEqual({ kind: 'upload', fileType: 4 });
    expect(detectQQMediaType('huge.zip', QQ_MAX_MEDIA_BYTES + 1)).toEqual({ kind: 'too_large' });
    expect(detectQQMediaType('empty.txt', 0)).toEqual({ kind: 'too_large' });
  });

  it('normalizes protocol-relative and rejects unsafe attachment URLs', () => {
    expect(normalizeQQAttachmentUrl('//cdn.qq.com/a.png')).toBe('https://cdn.qq.com/a.png');
    expect(normalizeQQAttachmentUrl('https://cdn.qq.com/a.png')).toBe('https://cdn.qq.com/a.png');
    expect(normalizeQQAttachmentUrl('ftp://cdn.qq.com/a.png')).toBeNull();
    expect(normalizeQQAttachmentUrl('not a url')).toBeNull();
  });
});

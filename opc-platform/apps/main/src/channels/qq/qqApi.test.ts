import { describe, expect, it, vi } from 'vitest';
import {
  QQApi,
  QQ_PROD_API_BASE,
  QQ_SANDBOX_API_BASE,
  QQ_TOKEN_URL,
} from './qqApi';

describe('QQApi', () => {
  it('caches AppAccessToken, coalesces concurrent refreshes, and refreshes on 401', async () => {
    let nowMs = 1_700_000_000_000;
    let tokenSeq = 0;

    const fetchMock = vi.fn<typeof fetch>(async (input, init) => {
      const url = String(input);
      if (url === QQ_TOKEN_URL) {
        tokenSeq += 1;
        return new Response(
          JSON.stringify({ access_token: `tok_${tokenSeq}`, expires_in: 7200 }),
          { status: 200 },
        );
      }
      if (url === `${QQ_PROD_API_BASE}/gateway`) {
        const auth = new Headers(init?.headers).get('Authorization');
        if (auth === 'QQBot tok_1') {
          return new Response(JSON.stringify({ code: 11242, message: 'token expired' }), {
            status: 401,
          });
        }
        return new Response(JSON.stringify({ url: 'wss://api.sgroup.qq.com/websocket' }), {
          status: 200,
        });
      }
      return new Response('{}', { status: 404 });
    });

    const api = new QQApi({
      appId: '102030',
      appSecret: 'sec_abc',
      fetchImpl: fetchMock,
      now: () => nowMs,
    });

    // Concurrent calls reuse single token fetch.
    const [t1, t2] = await Promise.all([api.getAccessToken(), api.getAccessToken()]);
    expect(t1).toBe('tok_1');
    expect(t2).toBe('tok_1');
    expect(fetchMock).toHaveBeenCalledTimes(1);

    // 401 automatically clears token cache and retries once with refreshed tok_2.
    const gw = await api.getGatewayUrl();
    expect(gw).toBe('wss://api.sgroup.qq.com/websocket');
    expect(tokenSeq).toBe(2);

    // Advancing near expiry forces refresh on next call.
    nowMs += 7200_000;
    const t3 = await api.getAccessToken();
    expect(t3).toBe('tok_3');
  });

  it('routes sandbox gateway, C2C/group messages, media upload, and quota errors', async () => {
    const requests: Array<{ url: string; body?: Record<string, unknown> }> = [];
    const fetchMock = vi.fn<typeof fetch>(async (input, init) => {
      const url = String(input);
      const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : undefined;
      requests.push({ url, ...(body ? { body } : {}) });

      if (url === QQ_TOKEN_URL) {
        return new Response(JSON.stringify({ access_token: 'tok_sb', expires_in: 7200 }), {
          status: 200,
        });
      }
      if (url === `${QQ_SANDBOX_API_BASE}/v2/users/u_1/files`) {
        return new Response(JSON.stringify({ file_info: 'fi_123' }), { status: 200 });
      }
      if (url === `${QQ_SANDBOX_API_BASE}/v2/users/u_1/messages`) {
        return new Response(JSON.stringify({ id: 'msg_out_1' }), { status: 200 });
      }
      if (url === `${QQ_SANDBOX_API_BASE}/v2/groups/g_1/messages`) {
        return new Response(
          JSON.stringify({ code: 22009, message: '主动消息达到上限' }),
          { status: 400 },
        );
      }
      return new Response('{}', { status: 404 });
    });

    const api = new QQApi({
      appId: '102030',
      appSecret: 'sec_sb',
      sandbox: true,
      fetchImpl: fetchMock,
    });

    const sent = await api.sendMessage(
      { chatKind: 'p2p', targetId: 'u_1' },
      { content: '你好', markdown: true, msgId: 'in_1', msgSeq: 2 },
    );
    expect(sent.id).toBe('msg_out_1');
    expect(requests.at(-1)).toEqual({
      url: `${QQ_SANDBOX_API_BASE}/v2/users/u_1/messages`,
      body: {
        msg_type: 2,
        markdown: { content: '你好' },
        msg_id: 'in_1',
        msg_seq: 2,
      },
    });

    await api.uploadAndSendMedia(
      { chatKind: 'p2p', targetId: 'u_1' },
      { fileType: 1, fileDataBase64: 'AQID', msgId: 'in_1', msgSeq: 3 },
    );
    expect(requests.at(-2)?.body).toEqual({
      file_type: 1,
      file_data: 'AQID',
      srv_send_msg: false,
    });
    expect(requests.at(-1)?.body).toEqual({
      msg_type: 7,
      media: { file_info: 'fi_123' },
      msg_id: 'in_1',
      msg_seq: 3,
    });

    await expect(
      api.sendMessage({ chatKind: 'group', targetId: 'g_1' }, { content: 'hi', markdown: false }),
    ).rejects.toThrow(/主动推送配额或频率受限/);
  });

  it('downloads protocol-relative attachments safely', async () => {
    const fetchMock = vi.fn<typeof fetch>(async (input) => {
      expect(String(input)).toBe('https://cdn.qq.com/test.png');
      return new Response(Uint8Array.from([1, 2, 3]), { status: 200 });
    });
    const api = new QQApi({ appId: 'a', appSecret: 'b', fetchImpl: fetchMock });
    const buf = await api.downloadAttachment('//cdn.qq.com/test.png');
    expect([...buf]).toEqual([1, 2, 3]);
  });
});

import { afterEach, describe, expect, it, vi } from 'vitest';
import { httpToWsUrl, relayClientWsUrl, resolveBestEndpoint } from './endpointManager';
import { RemoteOpcBridge } from './remoteOpcBridge';

describe('mobile endpointManager', () => {
  it('converts HTTP/HTTPS endpoints to WS/WSS and builds relay client URLs', () => {
    expect(httpToWsUrl('http://192.168.1.20:18790/')).toBe('ws://192.168.1.20:18790/ws');
    expect(httpToWsUrl('https://buddy.tail1234.ts.net')).toBe('wss://buddy.tail1234.ts.net/ws');
    expect(relayClientWsUrl('https://relay.example.com/', 'host-1')).toBe(
      'wss://relay.example.com/client?hostId=host-1',
    );
  });

  it('falls back cleanly to relay when direct endpoints are unreachable', async () => {
    const resolved = await resolveBestEndpoint(
      [
        { kind: 'lan', url: 'http://127.0.0.1:1' },
        { kind: 'relay', url: 'wss://relay.example.com', roomId: 'host-9' },
      ],
      'host-9',
    );
    expect(resolved?.endpoint.kind).toBe('relay');
    expect(resolved?.httpBaseUrl).toBeNull();
    expect(resolved?.wsUrl).toBe('wss://relay.example.com/client?hostId=host-9');
  });
});

describe('RemoteOpcBridge uploadAttachment resilience', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('refreshes expired HTTP token via auth.refreshHttpToken on 401 and retries upload', async () => {
    const bridge = new RemoteOpcBridge();
    const internal = bridge as unknown as {
      phase: string;
      ws: object;
      keys: object;
      httpToken: string | null;
      activeEndpoint: { httpBaseUrl: string | null };
      call: ReturnType<typeof vi.fn>;
    };
    internal.phase = 'connected';
    internal.ws = {};
    internal.keys = {};
    internal.httpToken = 'stale-token';
    internal.activeEndpoint = { httpBaseUrl: 'http://192.168.1.10:18790' };
    internal.call = vi.fn(async (method: string) => {
      if (method === 'auth.refreshHttpToken') {
        return { httpToken: 'fresh-token', expiresAt: Date.now() + 60_000 };
      }
      throw new Error(`Unexpected RPC ${method}`);
    });

    const expectedAttachment = {
      id: 'att-1',
      name: 'photo.jpg',
      path: '/uploads/photo.jpg',
      size: 4,
      mimeType: 'image/jpeg',
      source: 'file' as const,
    };

    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ ok: false, error: '未授权或会话令牌已过期' }), { status: 401 }),
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ ok: true, attachment: expectedAttachment }), { status: 200 }),
      );
    vi.stubGlobal('fetch', fetchMock);

    const blob = new Blob([new Uint8Array([1, 2, 3, 4])], { type: 'image/jpeg' });
    const uploaded = await bridge.uploadAttachment(blob, 'photo.jpg', 'image/jpeg');

    expect(uploaded).toEqual(expectedAttachment);
    expect(internal.call).toHaveBeenCalledWith('auth.refreshHttpToken');
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect((fetchMock.mock.calls[0]?.[1] as RequestInit)?.headers).toMatchObject({
      Authorization: 'Bearer stale-token',
    });
    expect((fetchMock.mock.calls[1]?.[1] as RequestInit)?.headers).toMatchObject({
      Authorization: 'Bearer fresh-token',
    });
  });

  it('falls back to E2EE WebSocket attachments.upload over Relay when httpBaseUrl is null', async () => {
    const bridge = new RemoteOpcBridge();
    const internal = bridge as unknown as {
      phase: string;
      ws: object;
      keys: object;
      activeEndpoint: { httpBaseUrl: string | null };
      call: ReturnType<typeof vi.fn>;
    };
    internal.phase = 'connected';
    internal.ws = {};
    internal.keys = {};
    internal.activeEndpoint = { httpBaseUrl: null };
    const relayAttachment = {
      id: 'att-relay-1',
      name: 'brief.pdf',
      path: '/uploads/brief.pdf',
      size: 3,
      mimeType: 'application/pdf',
      source: 'file' as const,
    };
    internal.call = vi.fn(async () => ({ ok: true, attachment: relayAttachment }));

    const blob = new Blob([new Uint8Array([65, 66, 67])], { type: 'application/pdf' });
    const uploaded = await bridge.uploadAttachment(blob, 'brief.pdf', 'application/pdf');

    expect(uploaded).toEqual(relayAttachment);
    expect(internal.call).toHaveBeenCalledWith(
      'attachments.upload',
      {
        name: 'brief.pdf',
        mimeType: 'application/pdf',
        dataBase64: Buffer.from([65, 66, 67]).toString('base64'),
      },
      45_000,
    );
  });

  it('auto-syncs newly deployed relay endpoints pushed via host:endpoints without re-pairing', () => {
    const bridge = new RemoteOpcBridge();
    const internal = bridge as unknown as {
      host: {
        hostId: string;
        hostName: string;
        hostSignPub: string;
        tier: 'standard';
        endpoints: Array<{ kind: string; url: string; roomId?: string }>;
        pairedAt: number;
      };
      handleDecryptedFrame: (frame: unknown) => void;
    };
    internal.host = {
      hostId: 'host-sync-1',
      hostName: 'Desktop',
      hostSignPub: 'pub',
      tier: 'standard',
      endpoints: [{ kind: 'lan', url: 'http://192.168.1.5:18790' }],
      pairedAt: Date.now(),
    };

    internal.handleDecryptedFrame({
      type: 'event',
      topic: 'host:endpoints',
      seq: 1,
      payload: {
        endpoints: [
          { kind: 'lan', url: 'http://192.168.1.5:18790' },
          { kind: 'relay', url: 'ws://47.99.1.2:8787', roomId: 'host-sync-1' },
        ],
      },
    });

    expect(internal.host.endpoints).toEqual([
      { kind: 'lan', url: 'http://192.168.1.5:18790' },
      { kind: 'relay', url: 'ws://47.99.1.2:8787', roomId: 'host-sync-1' },
    ]);
  });
});

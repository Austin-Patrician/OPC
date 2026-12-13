import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  buildHostAuthTranscript,
  buildSessionSalt,
  deriveDirectionalSessionKeys,
  encryptRemoteFrame,
  generateEcdhKeyPair,
  generateSigningKeyPair,
  signText,
  type RemoteWireMessage,
} from '@opc/remote-protocol';
import {
  getCachedMediaUrl,
  invalidateHttpMediaUrls,
  mediaUrlCache,
  setCachedMediaUrl,
} from '../shared/mediaUrlCache';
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

  it('skips private LAN probes completely on cellular (0ms straight to relay)', async () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);
    try {
      const resolved = await resolveBestEndpoint(
        [
          { kind: 'lan', url: 'http://192.168.1.50:18790' },
          { kind: 'relay', url: 'ws://47.99.1.2:8787', roomId: 'host-cell-1' },
        ],
        'host-cell-1',
        { networkType: 'cellular' },
      );
      expect(fetchSpy).not.toHaveBeenCalled();
      expect(resolved?.endpoint.kind).toBe('relay');
      expect(resolved?.wsUrl).toBe('ws://47.99.1.2:8787/client?hostId=host-cell-1');
    } finally {
      vi.restoreAllMocks();
    }
  });

  it('uses Happy Eyeballs head-start to fall back to relay quickly when LAN IP is blackholed', async () => {
    const abortedSignals: boolean[] = [];
    const fetchSpy = vi.fn((_url: string, init?: RequestInit) => {
      return new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => {
          abortedSignals.push(true);
          reject(new DOMException('Aborted', 'AbortError'));
        });
      });
    });
    vi.stubGlobal('fetch', fetchSpy);
    try {
      const started = Date.now();
      const resolved = await resolveBestEndpoint(
        [
          { kind: 'lan', url: 'http://192.168.99.99:18790' },
          { kind: 'relay', url: 'ws://47.99.1.2:8787', roomId: 'host-he-1' },
        ],
        'host-he-1',
        { networkType: 'wifi', lanHeadStartMs: 60, directTimeoutMs: 2_000 },
      );
      const elapsed = Date.now() - started;
      expect(resolved?.endpoint.kind).toBe('relay');
      expect(elapsed).toBeLessThan(400);
      expect(abortedSignals.length).toBe(1);
    } finally {
      vi.restoreAllMocks();
    }
  });

  it('evicts cached LAN HTTP media URLs while keeping data URLs intact on relay switch', () => {
    mediaUrlCache.clear();
    setCachedMediaUrl('k-lan', 'http://192.168.1.10:18790/api/media/a?sig=1');
    setCachedMediaUrl('k-data', 'data:image/png;base64,AAAA');
    expect(invalidateHttpMediaUrls()).toBe(1);
    expect(getCachedMediaUrl('k-lan')).toBeNull();
    expect(getCachedMediaUrl('k-data')).toBe('data:image/png;base64,AAAA');
    mediaUrlCache.clear();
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

describe('RemoteOpcBridge roaming, zombie detection, and Make-before-Break', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  function createMockE2eeServerFactory(
    hostId: string,
    hostKeys: Awaited<ReturnType<typeof generateSigningKeyPair>>,
    options: { respondToPing?: boolean } = {},
  ) {
    const createdUrls: string[] = [];
    const sockets: Array<{
      url: string;
      closed: boolean;
      closeCode?: number;
      emitClose: (code?: number) => void;
    }> = [];

    const factory = (url: string) => {
      createdUrls.push(url);
      const listeners = new Map<string, Set<(evt: unknown) => void>>();
      let sessionKeys: Awaited<ReturnType<typeof deriveDirectionalSessionKeys>> | null = null;
      let hostEcdh: Awaited<ReturnType<typeof generateEcdhKeyPair>> | null = null;
      const nonceB64 = `nonce-${createdUrls.length}`;
      let s2cSeq = 1;

      const emit = (type: string, evt: unknown) => {
        for (const fn of listeners.get(type) ?? []) fn(evt);
      };

      const record = {
        url,
        closed: false,
        closeCode: undefined as number | undefined,
        emitClose: (code = 1006) => {
          record.closed = true;
          record.closeCode = code;
          wsObj.readyState = 3;
          emit('close', { code });
        },
      };
      sockets.push(record);

      const wsObj = {
        readyState: 1,
        addEventListener: (type: string, fn: (evt: unknown) => void) => {
          let set = listeners.get(type);
          if (!set) {
            set = new Set();
            listeners.set(type, set);
          }
          set.add(fn);
        },
        send: (raw: string) => {
          const msg = JSON.parse(raw) as RemoteWireMessage;
          if (msg.type === 'auth.response' && hostEcdh) {
            void (async () => {
              const hostSig = await signText(
                hostKeys.privateKeyJwk,
                buildHostAuthTranscript({
                  nonceB64,
                  deviceId: msg.deviceId,
                  clientEcdhPub: msg.clientEcdhPub,
                  hostEcdhPub: hostEcdh!.publicKeyB64,
                }),
              );
              sessionKeys = await deriveDirectionalSessionKeys({
                ownPrivateKey: hostEcdh!.keyPair.privateKey,
                peerPublicKeyB64: msg.clientEcdhPub,
                saltText: buildSessionSalt({
                  nonceB64,
                  hostId,
                  deviceId: msg.deviceId,
                  clientEcdhPub: msg.clientEcdhPub,
                  hostEcdhPub: hostEcdh!.publicKeyB64,
                }),
              });
              emit('message', {
                data: JSON.stringify({
                  type: 'auth.ok',
                  deviceId: msg.deviceId,
                  tier: 'standard',
                  hostSignatureB64: hostSig,
                  httpToken: `tok-${createdUrls.length}`,
                  httpTokenExpiresAt: Date.now() + 60_000,
                  capabilities: { chatDelta: true, snapshotRevision: true, idempotentSend: true },
                  chatRev: 7,
                  sessionGraceMs: 10_000,
                } satisfies RemoteWireMessage),
              });
            })();
            return;
          }
          if (msg.type === 'enc' && sessionKeys && options.respondToPing !== false) {
            void (async () => {
              const env = await encryptRemoteFrame(sessionKeys!, 's2c', s2cSeq++, {
                type: 'pong',
                ts: Date.now(),
              });
              emit('message', { data: JSON.stringify(env) });
            })();
          }
        },
        close: (code = 1000) => {
          if (record.closed) return;
          record.closed = true;
          record.closeCode = code;
          wsObj.readyState = 3;
          emit('close', { code });
        },
      };

      void (async () => {
        hostEcdh = await generateEcdhKeyPair();
        emit('open', {});
        emit('message', {
          data: JSON.stringify({
            type: 'auth.challenge',
            nonceB64,
            hostId,
            hostName: 'Test Mac',
            hostEcdhPub: hostEcdh.publicKeyB64,
            hostSignPub: hostKeys.publicKeyB64,
          } satisfies RemoteWireMessage),
        });
      })();

      return wsObj as unknown as WebSocket;
    };

    return { factory, createdUrls, sockets };
  }

  it('performs Make-before-Break Relay -> LAN upgrade without dropping connected phase', async () => {
    const hostKeys = await generateSigningKeyPair();
    const deviceKeys = await generateSigningKeyPair();
    const hostId = 'host-mbb-1';
    const server = createMockE2eeServerFactory(hostId, hostKeys, { respondToPing: true });

    const bridge = new RemoteOpcBridge({
      createWebSocket: server.factory,
      foregroundHeartbeatMs: 60_000,
      networkDebounceMs: 0,
      resolveEndpoint: async (_endpoints, _hostId, opts) => {
        if (opts?.preferLanOnly) {
          return {
            endpoint: { kind: 'lan', url: 'http://192.168.1.20:18790' },
            httpBaseUrl: 'http://192.168.1.20:18790',
            wsUrl: 'ws://192.168.1.20:18790/ws',
            latencyMs: 8,
          };
        }
        return {
          endpoint: { kind: 'relay', url: 'ws://47.99.1.2:8787', roomId: hostId },
          httpBaseUrl: null,
          wsUrl: `ws://47.99.1.2:8787/client?hostId=${hostId}`,
          latencyMs: 35,
        };
      },
    });

    const phases: string[] = [];
    bridge.subscribeState((snap) => phases.push(snap.phase));

    await bridge.connect(
      {
        hostId,
        hostName: 'Test Mac',
        hostSignPub: hostKeys.publicKeyB64,
        tier: 'standard',
        endpoints: [
          { kind: 'lan', url: 'http://192.168.1.20:18790' },
          { kind: 'relay', url: 'ws://47.99.1.2:8787', roomId: hostId },
        ],
        pairedAt: Date.now(),
      },
      { deviceId: 'android-mbb-1', deviceName: 'Phone', signKeyPair: deviceKeys },
    );

    await vi.waitFor(() => expect(bridge.getState().phase).toBe('connected'));
    expect(bridge.getState().activeEndpoint?.endpoint.kind).toBe('relay');
    expect(bridge.getState().capabilities.chatDelta).toBe(true);
    expect(bridge.getState().initialChatRev).toBe(7);

    phases.length = 0;

    // Trigger Make-before-Break upgrade (returning home onto Wi-Fi)
    const upgraded = await bridge.attemptSeamlessLanUpgrade();
    expect(upgraded).toBe(true);
    expect(bridge.getState().phase).toBe('connected');
    expect(bridge.getState().activeEndpoint?.endpoint.kind).toBe('lan');
    expect(bridge.getState().lastReconnectMode).toBe('seamless');
    // Must NEVER dip into `reconnecting` during seamless upgrade!
    expect(phases.every((p) => p === 'connected')).toBe(true);
    // Old relay socket closed cleanly after LAN socket promoted.
    expect(server.sockets[0]?.closed).toBe(true);
    expect(server.sockets[1]?.closed).toBe(false);

    bridge.disconnect();
  });

  it('detects zombie sockets via probeConnection timeout and gates reconnect timers while offline', async () => {
    const hostKeys = await generateSigningKeyPair();
    const deviceKeys = await generateSigningKeyPair();
    const hostId = 'host-zombie-1';
    // Server never replies to ping -> simulates half-open TCP socket.
    const server = createMockE2eeServerFactory(hostId, hostKeys, { respondToPing: false });

    const bridge = new RemoteOpcBridge({
      createWebSocket: server.factory,
      foregroundHeartbeatMs: 60_000,
      pongTimeoutMs: 60,
      networkDebounceMs: 0,
      resolveEndpoint: async () => ({
        endpoint: { kind: 'relay', url: 'ws://47.99.1.2:8787', roomId: hostId },
        httpBaseUrl: null,
        wsUrl: `ws://47.99.1.2:8787/client?hostId=${hostId}`,
        latencyMs: 25,
      }),
    });

    await bridge.connect(
      {
        hostId,
        hostName: 'Test Mac',
        hostSignPub: hostKeys.publicKeyB64,
        tier: 'standard',
        endpoints: [{ kind: 'relay', url: 'ws://47.99.1.2:8787', roomId: hostId }],
        pairedAt: Date.now(),
      },
      { deviceId: 'android-zombie-1', deviceName: 'Phone', signKeyPair: deviceKeys },
    );
    await vi.waitFor(() => expect(bridge.getState().phase).toBe('connected'));
    expect(server.createdUrls).toHaveLength(1);

    // Probe detects silent half-open connection and opens a fresh socket automatically.
    bridge.probeConnection(50);
    await vi.waitFor(() => expect(server.createdUrls.length).toBeGreaterThanOrEqual(2), { timeout: 1_000 });

    // Going offline pauses reconnects (no new sockets created while offline).
    const countBeforeOffline = server.createdUrls.length;
    bridge.setNetworkStatus({ connected: false, connectionType: 'none' });
    server.sockets.at(-1)?.emitClose(1006);
    await new Promise((r) => setTimeout(r, 120));
    expect(bridge.getState().networkOffline).toBe(true);
    expect(server.createdUrls.length).toBe(countBeforeOffline);

    // Coming back online on cellular triggers immediate reconnect.
    bridge.setNetworkStatus({ connected: true, connectionType: 'cellular' });
    await vi.waitFor(() => expect(server.createdUrls.length).toBeGreaterThan(countBeforeOffline), {
      timeout: 1_000,
    });
    bridge.disconnect();
  });
});

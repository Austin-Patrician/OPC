import { afterEach, describe, expect, it } from 'vitest';
import { generateSigningKeyPair } from '@opc/remote-protocol';
import { RelayTunnelClient, type VirtualRemoteSocket } from '../../../apps/main/src/remote/relayTunnelClient';
import { createRelayServer, type RunningRelayServer } from './server';

describe('services/relay stateless E2EE relay', () => {
  let relay: RunningRelayServer | null = null;
  let tunnel: RelayTunnelClient | null = null;

  afterEach(async () => {
    tunnel?.stop();
    tunnel = null;
    if (relay) {
      await relay.close();
      relay = null;
    }
  });

  it('authenticates host via ECDSA challenge and bridges opaque frames between Android client and host', async () => {
    relay = await createRelayServer({ host: '127.0.0.1', port: 0, heartbeatIntervalMs: 60_000 });
    const hostKey = await generateSigningKeyPair();
    const hostId = 'host-test-relay-001';

    const virtualSockets: VirtualRemoteSocket[] = [];
    const hostReceived: string[] = [];

    let resolveReady!: () => void;
    const readyPromise = new Promise<void>((r) => {
      resolveReady = r;
    });

    tunnel = new RelayTunnelClient({
      relayUrl: `ws://127.0.0.1:${relay.port}`,
      hostId,
      hostSignKeyPair: hostKey,
      onVirtualSocket: (socket) => {
        virtualSockets.push(socket);
        socket.onMessage((data) => {
          hostReceived.push(data);
          socket.send(`echo:${data}`);
        });
      },
      onStateChanged: (state) => {
        if (state === 'connected') resolveReady();
      },
    });
    tunnel.start();
    await readyPromise;

    const healthRes = await fetch(`http://127.0.0.1:${relay.port}/health`);
    const health = (await healthRes.json()) as {
      ok: boolean;
      version: string;
      protocolVersion: number;
      restricted: boolean;
      hosts: number;
      clients: number;
    };
    expect(health.ok).toBe(true);
    expect(health.version).toBeTruthy();
    expect(health.protocolVersion).toBe(1);
    expect(health.restricted).toBe(false);
    expect(health.hosts).toBe(1);
    expect(tunnel.getStatus().version).toBe(health.version);

    const clientWs = new globalThis.WebSocket(
      `ws://127.0.0.1:${relay.port}/client?hostId=${encodeURIComponent(hostId)}`,
    );
    const clientReply = await new Promise<string>((resolve, reject) => {
      clientWs.addEventListener('open', () => {
        clientWs.send('{"type":"enc","dir":"c2s","seq":1,"ctB64":"opaque-ciphertext"}');
      });
      clientWs.addEventListener('message', (evt) => resolve(String(evt.data)));
      clientWs.addEventListener('error', () => reject(new Error('client ws error')));
    });

    expect(hostReceived).toEqual(['{"type":"enc","dir":"c2s","seq":1,"ctB64":"opaque-ciphertext"}']);
    expect(clientReply).toBe('echo:{"type":"enc","dir":"c2s","seq":1,"ctB64":"opaque-ciphertext"}');
    expect(virtualSockets).toHaveLength(1);

    clientWs.close();
  });

  it('rejects clients for offline hosts with close code 4404 and prevents host hijacking', async () => {
    relay = await createRelayServer({ host: '127.0.0.1', port: 0, heartbeatIntervalMs: 60_000 });

    const offlineClose = await new Promise<number>((resolve) => {
      const ws = new globalThis.WebSocket(`ws://127.0.0.1:${relay!.port}/client?hostId=host-offline-999`);
      ws.addEventListener('close', (evt) => resolve(evt.code));
    });
    expect(offlineClose).toBe(4404);

    // Connect legitimate host
    const hostId = 'host-hijack-check-1';
    const legitKey = await generateSigningKeyPair();
    const attackerKey = await generateSigningKeyPair();

    let legitReady!: () => void;
    const legitReadyPromise = new Promise<void>((r) => {
      legitReady = r;
    });
    tunnel = new RelayTunnelClient({
      relayUrl: `ws://127.0.0.1:${relay.port}`,
      hostId,
      hostSignKeyPair: legitKey,
      onVirtualSocket: () => undefined,
      onStateChanged: (state) => {
        if (state === 'connected') legitReady();
      },
    });
    tunnel.start();
    await legitReadyPromise;

    // Attacker tries to claim the same hostId with a different keypair
    const attackerError = await new Promise<string>((resolve) => {
      const attackerTunnel = new RelayTunnelClient({
        relayUrl: `ws://127.0.0.1:${relay!.port}`,
        hostId,
        hostSignKeyPair: attackerKey,
        onVirtualSocket: () => undefined,
        onStateChanged: (state, err) => {
          if (state === 'error' && err) {
            attackerTunnel.stop();
            resolve(err);
          }
        },
      });
      attackerTunnel.start();
    });
    expect(attackerError).toContain('another key');
  });

  it('enforces allowedHostPubs / allowedHostIds and forwards >2MB payloads cleanly', async () => {
    const allowedKey = await generateSigningKeyPair();
    const blockedKey = await generateSigningKeyPair();
    relay = await createRelayServer({
      host: '127.0.0.1',
      port: 0,
      version: '0.9.1',
      heartbeatIntervalMs: 60_000,
      allowedHostPubs: [allowedKey.publicKeyB64],
    });

    const health = (await (await fetch(`http://127.0.0.1:${relay.port}/health`)).json()) as {
      version: string;
      restricted: boolean;
    };
    expect(health.version).toBe('0.9.1');
    expect(health.restricted).toBe(true);

    // Unauthorized desktop key must be rejected.
    const blockedErr = await new Promise<string>((resolve) => {
      const denied = new RelayTunnelClient({
        relayUrl: `ws://127.0.0.1:${relay!.port}`,
        hostId: 'host-denied-001',
        hostSignKeyPair: blockedKey,
        onVirtualSocket: () => undefined,
        onStateChanged: (state, err) => {
          if (state === 'error' && err) {
            denied.stop();
            resolve(err);
          }
        },
      });
      denied.start();
    });
    expect(blockedErr).toContain('not allowed');

    // Authorized host connects and bridges a 3 MB payload (> previous 2 MB ceiling).
    let readyResolve!: () => void;
    const readyPromise = new Promise<void>((r) => {
      readyResolve = r;
    });
    tunnel = new RelayTunnelClient({
      relayUrl: `ws://127.0.0.1:${relay.port}`,
      hostId: 'host-allowed-001',
      hostSignKeyPair: allowedKey,
      onVirtualSocket: (socket) => {
        socket.onMessage((data) => socket.send(`len:${data.length}`));
      },
      onStateChanged: (state) => {
        if (state === 'connected') readyResolve();
      },
    });
    tunnel.start();
    await readyPromise;
    expect(tunnel.getStatus().version).toBe('0.9.1');

    const bigPayload = 'A'.repeat(3 * 1024 * 1024);
    const clientWs = new globalThis.WebSocket(
      `ws://127.0.0.1:${relay.port}/client?hostId=host-allowed-001`,
    );
    const reply = await new Promise<string>((resolve, reject) => {
      clientWs.addEventListener('open', () => clientWs.send(bigPayload));
      clientWs.addEventListener('message', (evt) => resolve(String(evt.data)));
      clientWs.addEventListener('error', () => reject(new Error('big payload ws error')));
    });
    expect(reply).toBe(`len:${bigPayload.length}`);
    clientWs.close();
  });
});

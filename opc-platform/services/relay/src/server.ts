import { randomBytes, randomUUID } from 'node:crypto';
import http, { type IncomingMessage, type ServerResponse } from 'node:http';
import { pathToFileURL } from 'node:url';
import { WebSocketServer, type RawData, type WebSocket } from 'ws';

/**
 * Stateless zero-knowledge WebSocket relay for Buddy Desktop ↔ Android.
 *
 * Security invariants:
 * - Zero database, zero disk persistence, zero plaintext inspection.
 * - Desktop hosts prove control of their ECDSA P-256 identity key via challenge-response.
 * - All application messages forwarded between `/client` and `/host` are opaque E2EE envelopes
 *   (ECDH P-256 + HKDF-SHA256 + AES-256-GCM) that the relay cannot decrypt or forge.
 */

export interface RelayServerOptions {
  host?: string;
  port?: number;
  maxPayloadBytes?: number;
  maxClientsPerHost?: number;
  maxHosts?: number;
  heartbeatIntervalMs?: number;
}

export interface RunningRelayServer {
  readonly port: number;
  readonly host: string;
  getStats(): { hosts: number; clients: number; uptimeSec: number };
  close(): Promise<void>;
}

interface HostSession {
  hostId: string;
  hostSignPub: string;
  ws: WebSocket;
  clients: Map<string, WebSocket>;
  alive: boolean;
}

interface HostAuthPayload {
  type?: string;
  hostId?: string;
  hostSignPub?: string;
  signatureB64?: string;
}

interface HostOutboundControl {
  type?: string;
  clientConnId?: string;
  payload?: string;
  code?: number;
  reason?: string;
}

function base64UrlToUint8Array(value: string): Uint8Array {
  const padded = value.replace(/-/g, '+').replace(/_/g, '/');
  const padLen = (4 - (padded.length % 4)) % 4;
  return new Uint8Array(Buffer.from(padded + '='.repeat(padLen), 'base64'));
}

function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
}

async function verifyHostChallengeSignature(
  hostSignPubB64: string,
  message: string,
  signatureB64: string,
): Promise<boolean> {
  try {
    const pubKey = await globalThis.crypto.subtle.importKey(
      'spki',
      toArrayBuffer(base64UrlToUint8Array(hostSignPubB64)),
      { name: 'ECDSA', namedCurve: 'P-256' },
      false,
      ['verify'],
    );
    return await globalThis.crypto.subtle.verify(
      { name: 'ECDSA', hash: 'SHA-256' },
      pubKey,
      toArrayBuffer(base64UrlToUint8Array(signatureB64)),
      toArrayBuffer(new TextEncoder().encode(message)),
    );
  } catch {
    return false;
  }
}

function rawDataToString(data: RawData): string {
  if (typeof data === 'string') return data;
  if (Buffer.isBuffer(data)) return data.toString('utf8');
  if (Array.isArray(data)) return Buffer.concat(data).toString('utf8');
  return Buffer.from(data).toString('utf8');
}

function extractClientIp(req: IncomingMessage): string {
  const xff = req.headers['x-forwarded-for'];
  if (typeof xff === 'string' && xff.trim()) {
    return xff.split(',')[0]?.trim() || 'relay';
  }
  return req.socket.remoteAddress || 'relay';
}

function isValidHostId(value: string | null): value is string {
  return Boolean(value && /^[a-zA-Z0-9._:-]{6,128}$/.test(value));
}

export async function createRelayServer(options: RelayServerOptions = {}): Promise<RunningRelayServer> {
  const bindHost = options.host ?? process.env.RELAY_HOST ?? '0.0.0.0';
  const bindPort = options.port ?? Number(process.env.RELAY_PORT ?? 8787);
  const maxPayloadBytes = options.maxPayloadBytes ?? 2 * 1024 * 1024;
  const maxClientsPerHost = options.maxClientsPerHost ?? 16;
  const maxHosts = options.maxHosts ?? 1_000;
  const heartbeatIntervalMs = options.heartbeatIntervalMs ?? 30_000;
  const startedAt = Date.now();

  const hosts = new Map<string, HostSession>();

  const getStats = () => {
    let clients = 0;
    for (const h of hosts.values()) clients += h.clients.size;
    return {
      hosts: hosts.size,
      clients,
      uptimeSec: Math.floor((Date.now() - startedAt) / 1000),
    };
  };

  const server = http.createServer((req: IncomingMessage, res: ServerResponse) => {
    const reqUrl = new URL(req.url ?? '/', 'http://localhost');
    if (req.method === 'GET' && reqUrl.pathname === '/health') {
      res.writeHead(200, {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'no-store',
      });
      res.end(JSON.stringify({ ok: true, ...getStats() }));
      return;
    }
    res.writeHead(404, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({ ok: false, error: 'not_found' }));
  });

  const wss = new WebSocketServer({
    noServer: true,
    maxPayload: maxPayloadBytes,
  });

  const closeHostSession = (session: HostSession) => {
    if (hosts.get(session.hostId) === session) {
      hosts.delete(session.hostId);
    }
    for (const [, clientWs] of session.clients) {
      try {
        clientWs.close(1001, 'Host disconnected');
      } catch {
        // Ignore close errors.
      }
    }
    session.clients.clear();
  };

  const handleHostConnection = (ws: WebSocket, hostId: string) => {
    const nonce = randomBytes(24).toString('base64url');
    let authenticatedSession: HostSession | null = null;

    const authTimer = setTimeout(() => {
      if (!authenticatedSession) {
        try {
          ws.send(JSON.stringify({ type: 'relay.error', message: 'Host auth timeout' }));
          ws.close(4408, 'Auth timeout');
        } catch {
          // Ignore.
        }
      }
    }, 10_000);
    authTimer.unref?.();

    ws.send(JSON.stringify({ type: 'relay.challenge', nonce }));

    ws.on('pong', () => {
      if (authenticatedSession) authenticatedSession.alive = true;
    });

    ws.on('message', (raw) => {
      const text = rawDataToString(raw);
      let parsed: HostAuthPayload & HostOutboundControl;
      try {
        parsed = JSON.parse(text) as HostAuthPayload & HostOutboundControl;
      } catch {
        return;
      }

      if (!authenticatedSession) {
        if (
          parsed.type !== 'relay.host_auth' ||
          parsed.hostId !== hostId ||
          typeof parsed.hostSignPub !== 'string' ||
          typeof parsed.signatureB64 !== 'string'
        ) {
          ws.send(JSON.stringify({ type: 'relay.error', message: 'Invalid host auth frame' }));
          ws.close(4400, 'Invalid host auth');
          return;
        }
        const expectedMsg = `buddy-relay-host-v1:${hostId}:${nonce}`;
        void verifyHostChallengeSignature(parsed.hostSignPub, expectedMsg, parsed.signatureB64).then((ok) => {
          clearTimeout(authTimer);
          if (ws.readyState !== ws.OPEN) return;
          if (!ok) {
            ws.send(JSON.stringify({ type: 'relay.error', message: 'Signature verification failed' }));
            ws.close(4401, 'Invalid signature');
            return;
          }
          const existing = hosts.get(hostId);
          if (existing && existing.hostSignPub !== parsed.hostSignPub) {
            ws.send(JSON.stringify({ type: 'relay.error', message: 'Host ID already active with another key' }));
            ws.close(4409, 'Host conflict');
            return;
          }
          if (!existing && hosts.size >= maxHosts) {
            ws.send(JSON.stringify({ type: 'relay.error', message: 'Relay host capacity reached' }));
            ws.close(4503, 'Relay full');
            return;
          }
          if (existing) {
            closeHostSession(existing);
            try {
              existing.ws.close(4000, 'Replaced by newer host connection');
            } catch {
              // Ignore.
            }
          }
          const session: HostSession = {
            hostId,
            hostSignPub: parsed.hostSignPub!,
            ws,
            clients: new Map(),
            alive: true,
          };
          authenticatedSession = session;
          hosts.set(hostId, session);
          ws.send(JSON.stringify({ type: 'relay.ready' }));
        });
        return;
      }

      if (parsed.type === 'relay.data' && typeof parsed.clientConnId === 'string' && typeof parsed.payload === 'string') {
        const clientWs = authenticatedSession.clients.get(parsed.clientConnId);
        if (clientWs && clientWs.readyState === clientWs.OPEN) {
          clientWs.send(parsed.payload);
        }
        return;
      }

      if (parsed.type === 'relay.client_close' && typeof parsed.clientConnId === 'string') {
        const clientWs = authenticatedSession.clients.get(parsed.clientConnId);
        authenticatedSession.clients.delete(parsed.clientConnId);
        if (clientWs) {
          try {
            const safeCode =
              typeof parsed.code === 'number' && parsed.code >= 1000 && parsed.code <= 4999 ? parsed.code : 1000;
            clientWs.close(safeCode, typeof parsed.reason === 'string' ? parsed.reason.slice(0, 100) : '');
          } catch {
            // Ignore.
          }
        }
      }
    });

    ws.on('close', () => {
      clearTimeout(authTimer);
      if (authenticatedSession) {
        closeHostSession(authenticatedSession);
        authenticatedSession = null;
      }
    });

    ws.on('error', () => {
      clearTimeout(authTimer);
    });
  };

  const handleClientConnection = (ws: WebSocket, hostId: string, remoteIp: string) => {
    const hostSession = hosts.get(hostId);
    if (!hostSession || hostSession.ws.readyState !== hostSession.ws.OPEN) {
      ws.close(4404, 'Host offline');
      return;
    }
    if (hostSession.clients.size >= maxClientsPerHost) {
      ws.close(4429, 'Too many clients for host');
      return;
    }

    const clientConnId = randomUUID();
    hostSession.clients.set(clientConnId, ws);
    hostSession.ws.send(JSON.stringify({ type: 'relay.client_open', clientConnId, remoteIp }));

    ws.on('message', (raw) => {
      const payload = rawDataToString(raw);
      if (hostSession.ws.readyState === hostSession.ws.OPEN) {
        hostSession.ws.send(JSON.stringify({ type: 'relay.data', clientConnId, payload }));
      }
    });

    ws.on('close', () => {
      if (hostSession.clients.delete(clientConnId)) {
        if (hostSession.ws.readyState === hostSession.ws.OPEN) {
          hostSession.ws.send(JSON.stringify({ type: 'relay.client_close', clientConnId }));
        }
      }
    });

    ws.on('error', () => {
      // Close event handles cleanup.
    });
  };

  server.on('upgrade', (req, socket, head) => {
    const reqUrl = new URL(req.url ?? '/', 'http://localhost');
    const hostId = reqUrl.searchParams.get('hostId');
    if ((reqUrl.pathname !== '/host' && reqUrl.pathname !== '/client') || !isValidHostId(hostId)) {
      socket.write('HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n');
      socket.destroy();
      return;
    }
    wss.handleUpgrade(req, socket, head, (ws) => {
      if (reqUrl.pathname === '/host') {
        handleHostConnection(ws, hostId);
      } else {
        handleClientConnection(ws, hostId, extractClientIp(req));
      }
    });
  });

  const heartbeat = setInterval(() => {
    for (const session of hosts.values()) {
      if (!session.alive) {
        try {
          session.ws.terminate();
        } catch {
          // Ignore.
        }
        closeHostSession(session);
        continue;
      }
      session.alive = false;
      try {
        session.ws.ping();
      } catch {
        // Ignore.
      }
    }
  }, heartbeatIntervalMs);
  heartbeat.unref?.();

  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(bindPort, bindHost, () => {
      server.off('error', reject);
      resolve();
    });
  });

  const addr = server.address();
  const actualPort = typeof addr === 'object' && addr ? addr.port : bindPort;

  return {
    port: actualPort,
    host: bindHost,
    getStats,
    close: async () => {
      clearInterval(heartbeat);
      for (const session of [...hosts.values()]) {
        closeHostSession(session);
        try {
          session.ws.close(1001, 'Relay shutting down');
        } catch {
          // Ignore.
        }
      }
      await new Promise<void>((resolve) => {
        wss.close(() => {
          server.close(() => resolve());
        });
      });
    },
  };
}

const isDirectEntry =
  typeof process.argv[1] === 'string' && import.meta.url === pathToFileURL(process.argv[1]).href;

if (isDirectEntry) {
  void createRelayServer().then((running) => {
    process.stdout.write(
      `[buddy-relay] listening on ws://${running.host}:${running.port} (health: /health)\n`,
    );
    const shutdown = () => {
      void running.close().then(() => process.exit(0));
    };
    process.on('SIGINT', shutdown);
    process.on('SIGTERM', shutdown);
  });
}

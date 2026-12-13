import { randomBytes, randomUUID } from 'node:crypto';
import { realpathSync } from 'node:fs';
import http, { type IncomingMessage, type ServerResponse } from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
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

declare const __BUDDY_RELAY_VERSION__: string | undefined;

export const RELAY_PROTOCOL_VERSION = 2;
export const DEFAULT_RELAY_MAX_PAYLOAD_BYTES = 24 * 1024 * 1024;
export const DEFAULT_RELAY_HEARTBEAT_MS = 25_000;
export const DEFAULT_CLIENT_DROPPABLE_HIGH_WATER_BYTES = 256 * 1024;
export const DEFAULT_CLIENT_HARD_HIGH_WATER_BYTES = 4 * 1024 * 1024;
export const DEFAULT_HOST_HARD_HIGH_WATER_BYTES = 8 * 1024 * 1024;
export const DEFAULT_HOST_RECONNECT_GRACE_MS = 15_000;
export const RELAY_CLOSE_HOST_RECONNECTING = 4410;

function resolveDefaultRelayVersion(): string {
  if (typeof __BUDDY_RELAY_VERSION__ === 'string' && __BUDDY_RELAY_VERSION__.trim()) {
    return __BUDDY_RELAY_VERSION__.trim();
  }
  const envVersion = process.env.RELAY_VERSION?.trim();
  return envVersion || '0.1.0';
}

function parseAllowListEnv(raw: string | undefined): string[] {
  if (!raw) return [];
  return raw
    .split(/[\s,;]+/)
    .map((item) => item.trim())
    .filter(Boolean);
}

function parsePositiveIntEnv(raw: string | undefined): number | undefined {
  if (!raw) return undefined;
  const parsed = Number(raw.trim());
  return Number.isInteger(parsed) && parsed > 0 ? parsed : undefined;
}

export interface RelayServerOptions {
  host?: string;
  port?: number;
  version?: string;
  maxPayloadBytes?: number;
  maxClientsPerHost?: number;
  maxHosts?: number;
  heartbeatIntervalMs?: number;
  /** High-water mark (bytes) above which `droppable: true` frames to a slow client are dropped. */
  clientDroppableHighWaterBytes?: number;
  /** Hard buffer cap (bytes) above which a stalled mobile client is terminated to prevent VPS OOM. */
  clientHardHighWaterBytes?: number;
  /** Hard buffer cap (bytes) above which a stalled desktop host tunnel is terminated. */
  hostHardHighWaterBytes?: number;
  /** Grace window (ms) during which a recently dropped host reports `4410` instead of `4404`. */
  hostReconnectGraceMs?: number;
  /** Optional allowlist of desktop hostIds permitted to register on `/host`. */
  allowedHostIds?: readonly string[];
  /** Optional allowlist of desktop ECDSA P-256 SPKI base64url public keys permitted on `/host`. */
  allowedHostPubs?: readonly string[];
}

export interface RunningRelayServer {
  readonly port: number;
  readonly host: string;
  readonly version: string;
  readonly restricted: boolean;
  getStats(): { hosts: number; clients: number; droppedFrames: number; uptimeSec: number };
  close(): Promise<void>;
}

interface ClientEntry {
  ws: WebSocket;
  alive: boolean;
}

interface HostSession {
  hostId: string;
  hostSignPub: string;
  ws: WebSocket;
  clients: Map<string, ClientEntry>;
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
  droppable?: boolean;
  ts?: number;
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
  const version = options.version ?? resolveDefaultRelayVersion();
  const maxPayloadBytes =
    options.maxPayloadBytes ??
    parsePositiveIntEnv(process.env.RELAY_MAX_PAYLOAD_BYTES) ??
    DEFAULT_RELAY_MAX_PAYLOAD_BYTES;
  const maxClientsPerHost = options.maxClientsPerHost ?? 16;
  const maxHosts = options.maxHosts ?? 1_000;
  const heartbeatIntervalMs = options.heartbeatIntervalMs ?? DEFAULT_RELAY_HEARTBEAT_MS;
  const clientDroppableHighWaterBytes =
    options.clientDroppableHighWaterBytes ?? DEFAULT_CLIENT_DROPPABLE_HIGH_WATER_BYTES;
  const clientHardHighWaterBytes =
    options.clientHardHighWaterBytes ?? DEFAULT_CLIENT_HARD_HIGH_WATER_BYTES;
  const hostHardHighWaterBytes =
    options.hostHardHighWaterBytes ?? DEFAULT_HOST_HARD_HIGH_WATER_BYTES;
  const hostReconnectGraceMs = options.hostReconnectGraceMs ?? DEFAULT_HOST_RECONNECT_GRACE_MS;
  const allowedHostIds = new Set(
    options.allowedHostIds ?? parseAllowListEnv(process.env.RELAY_ALLOWED_HOST_IDS),
  );
  const allowedHostPubs = new Set(
    options.allowedHostPubs ?? parseAllowListEnv(process.env.RELAY_ALLOWED_HOST_PUBS),
  );
  const restricted = allowedHostIds.size > 0 || allowedHostPubs.size > 0;
  const startedAt = Date.now();

  const hosts = new Map<string, HostSession>();
  const recentlyDisconnectedHosts = new Map<string, number>();
  let droppedFrames = 0;

  const pruneRecentlyDisconnected = (now = Date.now()) => {
    for (const [id, until] of recentlyDisconnectedHosts) {
      if (until <= now) recentlyDisconnectedHosts.delete(id);
    }
  };

  const getStats = () => {
    let clients = 0;
    for (const h of hosts.values()) clients += h.clients.size;
    return {
      hosts: hosts.size,
      clients,
      droppedFrames,
      uptimeSec: Math.floor((Date.now() - startedAt) / 1000),
    };
  };

  const server = http.createServer((req: IncomingMessage, res: ServerResponse) => {
    const reqUrl = new URL(req.url ?? '/', 'http://localhost');
    if (req.method === 'OPTIONS' && reqUrl.pathname === '/health') {
      res.writeHead(204, {
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Methods': 'GET, OPTIONS',
      });
      res.end();
      return;
    }
    if (req.method === 'GET' && reqUrl.pathname === '/health') {
      res.writeHead(200, {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'no-store',
        'Access-Control-Allow-Origin': '*',
      });
      res.end(
        JSON.stringify({
          ok: true,
          version,
          protocolVersion: RELAY_PROTOCOL_VERSION,
          restricted,
          ...getStats(),
        }),
      );
      return;
    }
    res.writeHead(404, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({ ok: false, error: 'not_found' }));
  });

  const wss = new WebSocketServer({
    noServer: true,
    maxPayload: maxPayloadBytes,
    // All relayed application payloads are AES-256-GCM ciphertext (incompressible);
    // disabling perMessageDeflate avoids wasted CPU and Node.js zlib heap fragmentation.
    perMessageDeflate: false,
  });

  const closeHostSession = (session: HostSession, markReconnecting = true) => {
    if (hosts.get(session.hostId) === session) {
      hosts.delete(session.hostId);
      if (markReconnecting && hostReconnectGraceMs > 0) {
        recentlyDisconnectedHosts.set(session.hostId, Date.now() + hostReconnectGraceMs);
        if (recentlyDisconnectedHosts.size > maxHosts * 2) {
          pruneRecentlyDisconnected();
        }
      }
    }
    for (const [, entry] of session.clients) {
      try {
        entry.ws.close(1001, 'Host disconnected');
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
          if (allowedHostIds.size > 0 && !allowedHostIds.has(hostId)) {
            ws.send(JSON.stringify({ type: 'relay.error', message: 'Host ID not allowed on this relay' }));
            ws.close(4403, 'Host not allowed');
            return;
          }
          if (allowedHostPubs.size > 0 && !allowedHostPubs.has(parsed.hostSignPub!)) {
            ws.send(
              JSON.stringify({ type: 'relay.error', message: 'Host identity key not allowed on this relay' }),
            );
            ws.close(4403, 'Host not allowed');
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
            closeHostSession(existing, false);
            try {
              existing.ws.close(4000, 'Replaced by newer host connection');
            } catch {
              // Ignore.
            }
          }
          recentlyDisconnectedHosts.delete(hostId);
          const session: HostSession = {
            hostId,
            hostSignPub: parsed.hostSignPub!,
            ws,
            clients: new Map(),
            alive: true,
          };
          authenticatedSession = session;
          hosts.set(hostId, session);
          ws.send(
            JSON.stringify({
              type: 'relay.ready',
              version,
              protocolVersion: RELAY_PROTOCOL_VERSION,
            }),
          );
        });
        return;
      }

      authenticatedSession.alive = true;

      if (parsed.type === 'relay.ping') {
        if (ws.readyState === ws.OPEN) {
          ws.send(JSON.stringify({ type: 'relay.pong', ts: typeof parsed.ts === 'number' ? parsed.ts : Date.now() }));
        }
        return;
      }

      if (parsed.type === 'relay.data' && typeof parsed.clientConnId === 'string' && typeof parsed.payload === 'string') {
        const entry = authenticatedSession.clients.get(parsed.clientConnId);
        const clientWs = entry?.ws;
        if (clientWs && clientWs.readyState === clientWs.OPEN) {
          const buffered = clientWs.bufferedAmount;
          if (parsed.droppable && buffered > clientDroppableHighWaterBytes) {
            droppedFrames += 1;
            return;
          }
          if (buffered > clientHardHighWaterBytes) {
            authenticatedSession.clients.delete(parsed.clientConnId);
            try {
              clientWs.terminate();
            } catch {
              // Ignore.
            }
            if (ws.readyState === ws.OPEN) {
              ws.send(JSON.stringify({ type: 'relay.client_close', clientConnId: parsed.clientConnId }));
            }
            return;
          }
          clientWs.send(parsed.payload);
        }
        return;
      }

      if (parsed.type === 'relay.client_close' && typeof parsed.clientConnId === 'string') {
        const entry = authenticatedSession.clients.get(parsed.clientConnId);
        authenticatedSession.clients.delete(parsed.clientConnId);
        if (entry) {
          try {
            const safeCode =
              typeof parsed.code === 'number' && parsed.code >= 1000 && parsed.code <= 4999 ? parsed.code : 1000;
            entry.ws.close(safeCode, typeof parsed.reason === 'string' ? parsed.reason.slice(0, 100) : '');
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
      const graceUntil = recentlyDisconnectedHosts.get(hostId);
      if (graceUntil && graceUntil > Date.now()) {
        ws.close(RELAY_CLOSE_HOST_RECONNECTING, 'Host reconnecting');
      } else {
        if (graceUntil) recentlyDisconnectedHosts.delete(hostId);
        ws.close(4404, 'Host offline');
      }
      return;
    }
    if (hostSession.clients.size >= maxClientsPerHost) {
      ws.close(4429, 'Too many clients for host');
      return;
    }

    const clientConnId = randomUUID();
    const clientEntry: ClientEntry = { ws, alive: true };
    hostSession.clients.set(clientConnId, clientEntry);
    hostSession.ws.send(JSON.stringify({ type: 'relay.client_open', clientConnId, remoteIp }));

    ws.on('pong', () => {
      clientEntry.alive = true;
    });

    ws.on('message', (raw) => {
      clientEntry.alive = true;
      const payload = rawDataToString(raw);
      if (hostSession.ws.readyState === hostSession.ws.OPEN) {
        if (hostSession.ws.bufferedAmount > hostHardHighWaterBytes) {
          try {
            hostSession.ws.terminate();
          } catch {
            // Ignore.
          }
          closeHostSession(hostSession);
          return;
        }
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
    pruneRecentlyDisconnected();
    for (const session of [...hosts.values()]) {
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
      for (const [clientConnId, client] of [...session.clients.entries()]) {
        if (!client.alive) {
          session.clients.delete(clientConnId);
          try {
            client.ws.terminate();
          } catch {
            // Ignore.
          }
          if (session.ws.readyState === session.ws.OPEN) {
            session.ws.send(JSON.stringify({ type: 'relay.client_close', clientConnId }));
          }
          continue;
        }
        client.alive = false;
        try {
          client.ws.ping();
        } catch {
          // Ignore.
        }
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
    version,
    restricted,
    getStats,
    close: async () => {
      clearInterval(heartbeat);
      for (const session of [...hosts.values()]) {
        closeHostSession(session, false);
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

function isDirectCliEntry(): boolean {
  if (typeof process.argv[1] !== 'string' || !process.argv[1]) return false;
  try {
    return realpathSync(path.resolve(process.argv[1])) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
}

if (isDirectCliEntry()) {
  void createRelayServer().then((running) => {
    process.stdout.write(
      `[buddy-relay] v${running.version} listening on ws://${running.host}:${running.port} (health: /health, restricted: ${running.restricted})\n`,
    );
    const shutdown = () => {
      void running.close().then(() => process.exit(0));
    };
    process.on('SIGINT', shutdown);
    process.on('SIGTERM', shutdown);
  });
}

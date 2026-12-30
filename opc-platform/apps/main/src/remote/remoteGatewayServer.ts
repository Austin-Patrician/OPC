import crypto from 'node:crypto';
import fs from 'node:fs';
import http, { type IncomingMessage, type ServerResponse } from 'node:http';
import path from 'node:path';
import { Readable } from 'node:stream';
import { WebSocketServer, type WebSocket } from 'ws';
import { MAX_CHAT_ATTACHMENT_BYTES, type ChatAttachmentRef } from '@opc/shared/domain';
import {
  buildClientAuthTranscript,
  buildHostAuthTranscript,
  buildSessionSalt,
  encodePairingQrUri,
  randomBytesBase64Url,
  signText,
  verifyTextSignature,
  type EncryptedEnvelope,
  type PairingQrPayload,
  type RemoteCapabilityTier,
  type RemoteEndpoint,
  type RemoteEventTopic,
  type RemoteFrame,
  type RemoteGatewayStatus,
  type RemoteNegotiatedCapabilities,
  type RemotePairedDevice,
  type RemotePairingRequestView,
  type RemotePairingSessionView,
  type RemoteSettings,
  type RemoteSettingsPatch,
  type RemoteWireMessage,
} from '@opc/remote-protocol';
import {
  decryptNodeRemoteFrame,
  deriveNodeDirectionalSessionKeys,
  encryptNodeRemoteFrame,
  generateNodeEcdhKeyPair,
  type NodeDirectionalSessionKeys,
} from './remoteCryptoNode';
import { handleChatMediaRequest } from '../chat/mediaProtocol';
import { handleDocAssetRequest, type DocProtocolOptions } from '../preview/docProtocol';
import type { DocPreviewService } from '../preview/docPreviewService';
import type { CoreRpcRouter } from './coreRpcRouter';
import type { ChatHubUpdate, RemoteEventHub } from './eventHub';
import {
  RelayTunnelClient,
  type RelayState,
  type VirtualRemoteSocket,
  type VirtualSocketSendOptions,
} from './relayTunnelClient';
import {
  discoverLanIpv4Addresses,
  type HostIdentity,
  type RemoteDeviceRepository,
} from './remoteDeviceRepository';

export interface RemoteGatewayDeps {
  repository: RemoteDeviceRepository;
  rpcRouter: CoreRpcRouter;
  eventHub: RemoteEventHub;
  uploadDir: string;
  docPreview?: DocPreviewService;
  docProtocolOptions?: DocProtocolOptions;
  appVersion: string;
  /** Optional hook to engage/release Electron powerSaveBlocker while phones are connected. */
  setPowerSaveActive?: (active: boolean) => void;
  /** Optional listener for desktop UI updates (status, incoming pairing requests). */
  onStatusChanged?: (status: RemoteGatewayStatus) => void;
  onPairingRequest?: (request: RemotePairingRequestView) => void;
  onPairingCompleted?: (sessionId: string, error?: string) => void;
  /** Optional test hook: auto-approve pairing requests without desktop UI prompt. */
  autoApprovePairingForTest?: boolean;
  /** Optional cleanup hook fired when a device's last encrypted connection closes (after grace window). */
  onDeviceDisconnected?: (deviceId: string) => void;
  /** Grace window (ms) before tearing down device-scoped sessions (e.g. browser takeover) on transient drops. */
  deviceDisconnectGraceMs?: number;
  /** Optional resolver for short-lived LAN Android APK download tokens. */
  resolveApkDownloadToken?: (token: string) => { filePath: string; fileName: string } | null;
}

interface ActivePairingSession {
  sessionId: string;
  pairingToken: string;
  manualCode: string;
  payload: PairingQrPayload;
  expiresAt: number;
  used: boolean;
}

interface PendingPairingRequest {
  view: RemotePairingRequestView;
  signPubB64: string;
  resolve: (result: { approved: boolean; tier?: RemoteCapabilityTier; error?: string }) => void;
  timer: ReturnType<typeof setTimeout>;
}

interface AuthenticatedConnection {
  connId: string;
  deviceId: string;
  deviceName: string;
  tier: RemoteCapabilityTier;
  capabilities: RemoteNegotiatedCapabilities;
  socket: VirtualRemoteSocket;
  keys: NodeDirectionalSessionKeys;
  nextSendSeq: number;
  expectedRecvSeq: number;
  sendChain: Promise<void>;
  httpToken: string;
  httpTokenExpiresAt: number;
}

const PAIRING_TTL_MS = 60_000;
const AUTH_TIMEOUT_MS = 8_000;
const HTTP_TOKEN_TTL_MS = 12 * 60 * 60_000;
const ASSET_SIG_TTL_MS = 15 * 60_000;
const MAX_BACKPRESSURE_BYTES = 256 * 1024;
const MAX_JSON_BODY_BYTES = 2 * 1024 * 1024;
const DEFAULT_DEVICE_DISCONNECT_GRACE_MS = 10_000;

function normalizeIp(raw: string | undefined): string {
  if (!raw) return 'unknown';
  return raw.replace(/^::ffff:/, '');
}

function setCorsHeaders(res: ServerResponse, origin: string | undefined): void {
  res.setHeader('Access-Control-Allow-Origin', origin || '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type, X-File-Name, X-File-Mime, Range');
  res.setHeader('Access-Control-Expose-Headers', 'Content-Length, Content-Range, Accept-Ranges, Content-Type');
}

async function readRequestBody(req: IncomingMessage, maxBytes: number): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let total = 0;
    req.on('data', (chunk: Buffer) => {
      total += chunk.length;
      if (total > maxBytes) {
        req.destroy();
        reject(new Error(`请求体超过上限（${Math.round(maxBytes / (1024 * 1024))} MB）`));
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

async function pipeWebResponseToNode(webRes: Response, res: ServerResponse): Promise<void> {
  if (res.destroyed) return;
  res.statusCode = webRes.status;
  webRes.headers.forEach((value, key) => {
    res.setHeader(key, value);
  });
  if (!webRes.body) {
    res.end();
    return;
  }
  const nodeStream = Readable.fromWeb(webRes.body as never);
  await new Promise<void>((resolve, reject) => {
    const cleanup = () => {
      nodeStream.off('error', onError);
      res.off('error', onResError);
      res.off('finish', resolve);
      res.off('close', onClose);
    };
    const onError = (err: Error & { name?: string }) => {
      cleanup();
      if (err?.name === 'AbortError' || res.destroyed) {
        resolve();
        return;
      }
      reject(err);
    };
    const onResError = (err: Error) => {
      cleanup();
      nodeStream.destroy();
      reject(err);
    };
    const onClose = () => {
      cleanup();
      nodeStream.destroy();
      resolve();
    };
    nodeStream.on('error', onError);
    res.on('error', onResError);
    res.on('finish', resolve);
    res.once('close', onClose);
    nodeStream.pipe(res);
  });
}

function wrapWsAsVirtualSocket(ws: WebSocket, remoteIp: string): VirtualRemoteSocket {
  const id = `ws:${crypto.randomUUID()}`;
  return {
    id,
    remoteIp,
    transport: 'lan',
    get bufferedAmount() {
      return ws.bufferedAmount;
    },
    send: (data: string) => {
      if (ws.readyState === ws.OPEN) ws.send(data);
    },
    close: (code?: number, reason?: string) => {
      try {
        ws.close(code, reason);
      } catch {
        // Already closed.
      }
    },
    onMessage: (handler) => {
      ws.on('message', (raw) => handler(String(raw)));
    },
    onClose: (handler) => {
      ws.on('close', handler);
    },
  };
}

/**
 * Desktop-side secure remote gateway for Buddy Android clients.
 *
 * Provides:
 * - Zero-trust 60s QR pairing with desktop confirmation
 * - Mutual ECDSA authentication + ephemeral ECDH AES-256-GCM encrypted WebSocket RPC/events
 * - Signed HTTP streaming for `opc-media://` & `opc-doc://` assets + authenticated file upload
 * - Optional outbound RelayTunnelClient for NAT traversal
 * - Live Chrome CDP browser takeover lifecycle coordination
 */
function compareLooseSemver(a: string, b: string): number {
  const parse = (raw: string) => {
    const clean = raw.trim().replace(/^v/i, '').split('-')[0] ?? '0.0.0';
    return clean.split('.').map((n) => Number.parseInt(n, 10) || 0);
  };
  const pa = parse(a);
  const pb = parse(b);
  for (let i = 0; i < 3; i += 1) {
    const diff = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (diff !== 0) return diff;
  }
  return 0;
}

export class RemoteGatewayServer {
  private httpServer: http.Server | null = null;
  private wss: WebSocketServer | null = null;
  private relayClient: RelayTunnelClient | null = null;
  private relayState: RelayState = 'disabled';
  private relayError: string | undefined;
  private relayVersion: string | undefined;
  private bundledRelayVersion: string;
  private hostIdentity: HostIdentity | null = null;
  private listenPort: number | null = null;
  private lastError: string | undefined;
  private readonly assetHmacSecret = crypto.randomBytes(32);
  private readonly pairingSessions = new Map<string, ActivePairingSession>();
  private readonly pendingPairings = new Map<string, PendingPairingRequest>();
  private readonly connections = new Map<string, AuthenticatedConnection>();
  private readonly disconnectGraceTimers = new Map<string, ReturnType<typeof setTimeout>>();
  private readonly httpTokens = new Map<string, { deviceId: string; expiresAt: number }>();
  private unsubscribeEvents: (() => void) | null = null;
  private unsubscribeChatUpdates: (() => void) | null = null;
  private readonly deviceDisconnectGraceMs: number;
  private eventSeq = 0;
  private stopped = false;

  constructor(private readonly deps: RemoteGatewayDeps) {
    this.bundledRelayVersion = deps.appVersion;
    this.deviceDisconnectGraceMs = deps.deviceDisconnectGraceMs ?? DEFAULT_DEVICE_DISCONNECT_GRACE_MS;
    this.unsubscribeEvents = this.deps.eventHub.subscribe((topic, payload) => {
      if (topic === 'chat:snapshot') return;
      this.broadcastEvent(topic, payload);
    });
    this.unsubscribeChatUpdates = this.deps.eventHub.subscribeChatUpdates((update) => {
      this.broadcastChatUpdate(update);
    });
    this.syncStreamingInterest();
  }

  /** Sets the bundled relay version read from `resources/relay/manifest.json` (if available). */
  setBundledRelayVersion(version: string): void {
    const clean = version.trim().replace(/^v/i, '');
    if (clean) {
      this.bundledRelayVersion = clean;
      this.emitStatusChanged();
    }
  }

  /** Signs a relative `/api/media/...` or `/api/doc/...` URL so Android `<img/>` / PDF.js can load it securely. */
  signRemoteAssetPath = (pathname: string, deviceId: string): string => {
    const exp = Date.now() + ASSET_SIG_TTL_MS;
    const sig = this.computeAssetSignature(pathname, deviceId, exp);
    const sep = pathname.includes('?') ? '&' : '?';
    return `${pathname}${sep}dev=${encodeURIComponent(deviceId)}&exp=${exp}&sig=${sig}`;
  };

  async initialize(): Promise<void> {
    this.hostIdentity = await this.deps.repository.getOrCreateHostIdentity();
    const settings = this.deps.repository.getSettings();
    if (settings.enabled) {
      await this.start();
    }
  }

  getStatus(): RemoteGatewayStatus {
    const settings = this.deps.repository.getSettings();
    const onlineDeviceIds = [...new Set([...this.connections.values()].map((c) => c.deviceId))];
    const onlineSet = new Set(onlineDeviceIds);
    const devices: RemotePairedDevice[] = this.deps.repository.listDevices(false).map((d) => ({
      ...d,
      online: onlineSet.has(d.id),
    }));
    const lanUrls =
      this.listenPort !== null && settings.allowLan
        ? discoverLanIpv4Addresses().map((ip) => `http://${ip}:${this.listenPort}`)
        : this.listenPort !== null
          ? [`http://127.0.0.1:${this.listenPort}`]
          : [];
    const relayUpdateAvailable = Boolean(
      this.relayState === 'connected' &&
        this.relayVersion &&
        compareLooseSemver(this.bundledRelayVersion, this.relayVersion) > 0,
    );
    return {
      settings,
      running: this.httpServer !== null,
      hostId: this.hostIdentity?.hostId ?? '',
      hostName: this.hostIdentity?.hostName ?? 'Buddy Desktop',
      hostSignPub: this.hostIdentity?.signKeyPair.publicKeyB64 ?? '',
      listenPort: this.listenPort,
      lanUrls,
      relayState: this.relayState,
      ...(this.relayError ? { relayError: this.relayError } : {}),
      ...(this.relayVersion ? { relayVersion: this.relayVersion } : {}),
      bundledRelayVersion: this.bundledRelayVersion,
      relayUpdateAvailable,
      devices,
      onlineDeviceIds,
      pendingPairings: [...this.pendingPairings.values()].map((item) => item.view),
      ...(this.lastError ? { lastError: this.lastError } : {}),
    };
  }

  async updateSettings(patch: RemoteSettingsPatch): Promise<RemoteGatewayStatus> {
    const prev = this.deps.repository.getSettings();
    const next = this.deps.repository.updateSettings(patch);
    const needsRestart =
      prev.enabled !== next.enabled ||
      prev.lanPort !== next.lanPort ||
      prev.allowLan !== next.allowLan;
    const relayChanged = prev.relayUrl !== next.relayUrl || prev.enabled !== next.enabled;
    const endpointsChanged =
      prev.lanPort !== next.lanPort ||
      prev.allowLan !== next.allowLan ||
      prev.customEndpointUrl !== next.customEndpointUrl ||
      prev.relayUrl !== next.relayUrl;

    if (needsRestart) {
      await this.stop();
      if (next.enabled) await this.start();
    } else if (relayChanged && next.enabled) {
      this.syncRelayClient(next);
    }
    if (endpointsChanged && next.enabled && this.connections.size > 0) {
      this.broadcastEvent('host:endpoints', { endpoints: this.buildAdvertisedEndpoints(next) });
    }
    this.syncPowerSaveState();
    this.emitStatusChanged();
    return this.getStatus();
  }

  async start(overridePort?: number): Promise<number> {
    if (this.httpServer) return this.listenPort!;
    this.stopped = false;
    this.hostIdentity ??= await this.deps.repository.getOrCreateHostIdentity();
    const settings = this.deps.repository.getSettings();
    const bindHost = settings.allowLan ? '0.0.0.0' : '127.0.0.1';
    const port = overridePort ?? settings.lanPort;

    const server = http.createServer((req, res) => {
      void this.handleHttpRequest(req, res);
    });
    const wss = new WebSocketServer({ noServer: true, maxPayload: 24 * 1024 * 1024 });
    server.on('upgrade', (req, socket, head) => {
      try {
        const url = new URL(req.url || '/', 'http://localhost');
        if (url.pathname !== '/ws') {
          socket.destroy();
          return;
        }
        wss.handleUpgrade(req, socket, head, (ws) => {
          const remoteIp = normalizeIp(req.socket.remoteAddress);
          this.attachVirtualSocket(wrapWsAsVirtualSocket(ws, remoteIp));
        });
      } catch {
        socket.destroy();
      }
    });

    await new Promise<void>((resolve, reject) => {
      server.once('error', (err) => {
        this.lastError = err instanceof Error ? err.message : String(err);
        reject(err);
      });
      server.listen(port, bindHost, () => {
        const addr = server.address();
        this.listenPort = typeof addr === 'object' && addr ? addr.port : port;
        this.lastError = undefined;
        resolve();
      });
    });

    this.httpServer = server;
    this.wss = wss;
    this.syncRelayClient(settings);
    this.emitStatusChanged();
    return this.listenPort!;
  }

  async stop(): Promise<void> {
    this.stopped = true;
    this.relayClient?.stop();
    this.relayClient = null;
    this.relayState = 'disabled';
    this.relayError = undefined;
    this.relayVersion = undefined;

    for (const timer of this.disconnectGraceTimers.values()) {
      clearTimeout(timer);
    }
    this.disconnectGraceTimers.clear();

    for (const conn of [...this.connections.values()]) {
      conn.socket.close(1001, 'gateway_stopped');
    }
    this.connections.clear();
    this.httpTokens.clear();

    for (const pending of [...this.pendingPairings.values()]) {
      clearTimeout(pending.timer);
      pending.resolve({ approved: false, error: '远程服务已关闭' });
    }
    this.pendingPairings.clear();

    if (this.wss) {
      this.wss.close();
      this.wss = null;
    }
    if (this.httpServer) {
      const server = this.httpServer;
      this.httpServer = null;
      this.listenPort = null;
      await new Promise<void>((resolve) => {
        server.close(() => resolve());
      });
    }
    this.syncPowerSaveState();
    this.emitStatusChanged();
  }

  async dispose(): Promise<void> {
    this.unsubscribeEvents?.();
    this.unsubscribeEvents = null;
    this.unsubscribeChatUpdates?.();
    this.unsubscribeChatUpdates = null;
    await this.stop();
  }

  onSystemResume(): void {
    this.relayClient?.reconnectNow();
  }

  async createPairingSession(): Promise<RemotePairingSessionView> {
    if (!this.httpServer || this.listenPort === null) {
      await this.updateSettings({ enabled: true });
    }
    this.hostIdentity ??= await this.deps.repository.getOrCreateHostIdentity();
    const settings = this.deps.repository.getSettings();
    const ecdh = generateNodeEcdhKeyPair();
    const sessionId = crypto.randomUUID();
    const pairingToken = randomBytesBase64Url(24);
    const manualCode = String(crypto.randomInt(100_000, 999_999));
    const expiresAt = Date.now() + PAIRING_TTL_MS;

    const endpoints = this.buildAdvertisedEndpoints(settings);

    const payload: PairingQrPayload = {
      v: 1,
      hostId: this.hostIdentity.hostId,
      hostName: this.hostIdentity.hostName,
      pairingToken,
      hostEcdhPub: ecdh.publicKeyB64,
      hostSignPub: this.hostIdentity.signKeyPair.publicKeyB64,
      endpoints,
      expiresAt,
    };

    this.prunePairingSessions();
    this.pairingSessions.set(sessionId, {
      sessionId,
      pairingToken,
      manualCode,
      payload,
      expiresAt,
      used: false,
    });

    return {
      sessionId,
      qrUri: encodePairingQrUri(payload),
      manualCode,
      payload,
      expiresAt,
    };
  }

  approvePairing(requestId: string, tier?: RemoteCapabilityTier): boolean {
    const pending = this.pendingPairings.get(requestId);
    if (!pending) return false;
    this.pendingPairings.delete(requestId);
    clearTimeout(pending.timer);
    const resolvedTier = tier ?? this.deps.repository.getSettings().defaultTier;
    pending.resolve({ approved: true, tier: resolvedTier });
    this.emitStatusChanged();
    return true;
  }

  rejectPairing(requestId: string): boolean {
    const pending = this.pendingPairings.get(requestId);
    if (!pending) return false;
    this.pendingPairings.delete(requestId);
    clearTimeout(pending.timer);
    pending.resolve({ approved: false, error: '桌面端拒绝了本次配对请求' });
    this.emitStatusChanged();
    return true;
  }

  setDeviceTier(deviceId: string, tier: RemoteCapabilityTier): RemotePairedDevice {
    const updated = this.deps.repository.setDeviceTier(deviceId, tier);
    for (const conn of this.connections.values()) {
      if (conn.deviceId === deviceId) {
        conn.tier = tier;
      }
    }
    this.emitStatusChanged();
    return updated;
  }

  /** Issues a persistent 12-hour HTTP upload bearer token bound to a paired device. */
  issueHttpTokenForDevice(deviceId: string): { httpToken: string; expiresAt: number } {
    this.pruneExpiredHttpTokens();
    const device = this.deps.repository.getDevice(deviceId);
    if (!device || device.revokedAt !== null) {
      throw new Error('设备未配对或已被移除');
    }
    const httpToken = randomBytesBase64Url(32);
    const expiresAt = Date.now() + HTTP_TOKEN_TTL_MS;
    this.httpTokens.set(httpToken, { deviceId, expiresAt });
    return { httpToken, expiresAt };
  }

  /** Persists uploaded attachment bytes in Desktop's upload staging dir and authorizes preview access. */
  saveUploadedAttachment(bytes: Buffer, rawName: string, mimeType?: string): ChatAttachmentRef {
    if (bytes.length === 0) {
      throw new Error('上传文件为空');
    }
    if (bytes.length > MAX_CHAT_ATTACHMENT_BYTES) {
      throw new Error(`文件超过上限（${Math.round(MAX_CHAT_ATTACHMENT_BYTES / (1024 * 1024))} MB）`);
    }
    fs.mkdirSync(this.deps.uploadDir, { recursive: true });
    const id = crypto.randomUUID();
    const safeName = path.basename(rawName || 'upload.bin').replaceAll(/[^\w.\-\u4e00-\u9fa5 ]/g, '_') || 'attachment.bin';
    const targetPath = path.join(this.deps.uploadDir, `${id}-${safeName}`);
    fs.writeFileSync(targetPath, bytes);

    const normalizedMime = mimeType?.split(';')[0]?.trim();
    const ref: ChatAttachmentRef = {
      id,
      name: safeName,
      path: targetPath,
      size: bytes.length,
      ...(normalizedMime ? { mimeType: normalizedMime } : {}),
      source: 'file',
      availability: 'available',
    };
    this.deps.docPreview?.authorizeStagedAttachments([ref]);
    return ref;
  }

  async revokeDevice(deviceId: string): Promise<boolean> {
    this.clearDisconnectGrace(deviceId);
    const revoked = this.deps.repository.revokeDevice(deviceId);
    for (const [token, info] of [...this.httpTokens.entries()]) {
      if (info.deviceId === deviceId) {
        this.httpTokens.delete(token);
      }
    }
    for (const [connId, conn] of [...this.connections.entries()]) {
      if (conn.deviceId === deviceId) {
        conn.socket.close(4003, 'revoked');
        this.connections.delete(connId);
      }
    }
    this.syncPowerSaveState();
    this.emitStatusChanged();
    return revoked;
  }

  /** Direct event push (e.g. speech stream) to a single paired device. */
  sendDeviceEvent(deviceId: string, topic: RemoteEventTopic, payload: unknown): void {
    for (const conn of this.connections.values()) {
      if (conn.deviceId !== deviceId) continue;
      this.enqueueEncryptedFrame(conn, {
        type: 'event',
        topic,
        seq: ++this.eventSeq,
        payload,
      });
    }
  }

  isDeviceBackpressured(deviceId: string): boolean {
    for (const conn of this.connections.values()) {
      if (conn.deviceId === deviceId && conn.socket.bufferedAmount > MAX_BACKPRESSURE_BYTES) {
        return true;
      }
    }
    return false;
  }

  // ── Internal HTTP handling ──────────────────────────────────────────────

  private async handleHttpRequest(req: IncomingMessage, res: ServerResponse): Promise<void> {
    setCorsHeaders(res, req.headers.origin);
    if (req.method === 'OPTIONS') {
      res.statusCode = 204;
      res.end();
      return;
    }

    let url: URL;
    try {
      url = new URL(req.url || '/', 'http://localhost');
    } catch {
      res.statusCode = 400;
      res.end('Bad Request');
      return;
    }

    try {
      if (req.method === 'GET' && url.pathname === '/api/health') {
        this.sendJson(res, 200, {
          ok: true,
          hostId: this.hostIdentity?.hostId ?? '',
          hostName: this.hostIdentity?.hostName ?? 'Buddy Desktop',
          version: this.deps.appVersion,
        });
        return;
      }

      if ((req.method === 'GET' || req.method === 'HEAD') && url.pathname === '/api/download/android-apk') {
        const token = url.searchParams.get('token') ?? '';
        const target = this.deps.resolveApkDownloadToken?.(token) ?? null;
        if (!target || !fs.existsSync(target.filePath)) {
          this.sendJson(res, 404, { ok: false, error: '安装包下载链接无效或已过期，请在桌面端刷新二维码' });
          return;
        }
        const stat = fs.statSync(target.filePath);
        const safeAsciiName = path.basename(target.fileName).replaceAll(/[^\w.-]/g, '_');
        res.statusCode = 200;
        res.setHeader('Content-Type', 'application/vnd.android.package-archive');
        res.setHeader('Content-Length', String(stat.size));
        res.setHeader('Content-Disposition', `attachment; filename="${safeAsciiName}"`);
        res.setHeader('Cache-Control', 'no-store');
        if (req.method === 'HEAD') {
          res.end();
          return;
        }
        const stream = fs.createReadStream(target.filePath);
        stream.on('error', () => {
          if (!res.headersSent) res.statusCode = 500;
          res.end();
        });
        res.once('close', () => stream.destroy());
        stream.pipe(res);
        return;
      }

      if (req.method === 'POST' && url.pathname === '/api/pair/request') {
        await this.handlePairRequest(req, res);
        return;
      }

      if ((req.method === 'GET' || req.method === 'HEAD') && url.pathname.startsWith('/api/media/')) {
        if (!this.verifyAssetSignature(url)) {
          this.sendJson(res, 401, { ok: false, error: '媒体链接签名无效或已过期' });
          return;
        }
        const token = decodeURIComponent(url.pathname.slice('/api/media/'.length));
        const controller = new AbortController();
        res.once('close', () => controller.abort());
        const webRes = await handleChatMediaRequest(token, {
          method: req.method,
          rangeHeader: typeof req.headers.range === 'string' ? req.headers.range : null,
          signal: controller.signal,
        });
        await pipeWebResponseToNode(webRes, res);
        return;
      }

      if ((req.method === 'GET' || req.method === 'HEAD') && url.pathname.startsWith('/api/doc/')) {
        if (!this.deps.docProtocolOptions) {
          this.sendJson(res, 404, { ok: false, error: '文档服务未启用' });
          return;
        }
        const isPdfjs = url.pathname.startsWith('/api/doc/pdfjs');
        if (!isPdfjs && !this.verifyAssetSignature(url)) {
          this.sendJson(res, 401, { ok: false, error: '文档链接签名无效或已过期' });
          return;
        }
        const host = isPdfjs ? 'pdfjs' : 'asset';
        const subPath = isPdfjs
          ? url.pathname.slice('/api/doc/pdfjs'.length) || '/'
          : url.pathname.slice('/api/doc/asset'.length) || '/';
        const webRes = handleDocAssetRequest(
          {
            host,
            pathname: subPath,
            method: req.method,
            rangeHeader: typeof req.headers.range === 'string' ? req.headers.range : null,
          },
          this.deps.docProtocolOptions,
        );
        await pipeWebResponseToNode(webRes, res);
        return;
      }

      if (req.method === 'POST' && url.pathname === '/api/attachments/upload') {
        await this.handleAttachmentUpload(req, res);
        return;
      }

      this.sendJson(res, 404, { ok: false, error: 'Not Found' });
    } catch (error) {
      if (!res.headersSent && !res.destroyed) {
        this.sendJson(res, 500, {
          ok: false,
          error: error instanceof Error ? error.message : String(error),
        });
      }
    }
  }

  private async handlePairRequest(req: IncomingMessage, res: ServerResponse): Promise<void> {
    this.prunePairingSessions();
    const bodyBuf = await readRequestBody(req, MAX_JSON_BODY_BYTES);
    let body: {
      pairingToken?: string;
      manualCode?: string;
      deviceId?: string;
      deviceName?: string;
      signPubB64?: string;
    };
    try {
      body = JSON.parse(bodyBuf.toString('utf8')) as typeof body;
    } catch {
      this.sendJson(res, 400, { ok: false, error: '配对请求 JSON 格式无效' });
      return;
    }

    const session = [...this.pairingSessions.values()].find(
      (s) =>
        !s.used &&
        s.expiresAt > Date.now() &&
        ((body.pairingToken && s.pairingToken === body.pairingToken) ||
          (body.manualCode && s.manualCode === body.manualCode.trim())),
    );
    if (!session) {
      this.sendJson(res, 401, { ok: false, error: '配对二维码或配对码无效或已过期，请在电脑端重新生成' });
      return;
    }

    const deviceId = typeof body.deviceId === 'string' && body.deviceId.trim() ? body.deviceId.trim().slice(0, 80) : '';
    const deviceName =
      typeof body.deviceName === 'string' && body.deviceName.trim()
        ? body.deviceName.trim().slice(0, 80)
        : 'Android 手机';
    const signPubB64 = typeof body.signPubB64 === 'string' ? body.signPubB64.trim() : '';
    if (!deviceId || !signPubB64) {
      this.sendJson(res, 400, { ok: false, error: '缺少设备标识或公钥' });
      return;
    }

    session.used = true;
    const remoteIp = normalizeIp(req.socket.remoteAddress);
    const requestId = crypto.randomUUID();
    const requestView: RemotePairingRequestView = {
      requestId,
      sessionId: session.sessionId,
      deviceId,
      deviceName,
      platform: 'android',
      remoteIp,
      requestedAt: Date.now(),
      expiresAt: Date.now() + PAIRING_TTL_MS,
    };

    const decision = this.deps.autoApprovePairingForTest
      ? { approved: true, tier: this.deps.repository.getSettings().defaultTier }
      : await new Promise<{ approved: boolean; tier?: RemoteCapabilityTier; error?: string }>((resolve) => {
          const timer = setTimeout(() => {
            this.pendingPairings.delete(requestId);
            this.emitStatusChanged();
            resolve({ approved: false, error: '桌面端确认超时，请重试' });
          }, PAIRING_TTL_MS);
          this.pendingPairings.set(requestId, {
            view: requestView,
            signPubB64,
            resolve,
            timer,
          });
          this.deps.onPairingRequest?.(requestView);
          this.emitStatusChanged();
        });

    if (!decision.approved) {
      this.sendJson(res, 403, { ok: false, error: decision.error ?? '配对被拒绝' });
      return;
    }

    const onConnectionLost = () => this.deps.onPairingCompleted?.(session.sessionId, '手机连接已断开，请刷新二维码后重试。');
    if (res.destroyed) {
      onConnectionLost();
      return;
    }
    let paired: RemotePairedDevice;
    try {
      this.hostIdentity ??= await this.deps.repository.getOrCreateHostIdentity();
      if (res.destroyed) {
        onConnectionLost();
        return;
      }
      paired = this.deps.repository.upsertPairedDevice({
        id: deviceId,
        name: deviceName,
        signPubB64,
        tier: decision.tier ?? this.deps.repository.getSettings().defaultTier,
        lastIp: remoteIp,
      });
      res.once('close', onConnectionLost);
      res.once('finish', () => {
        res.off('close', onConnectionLost);
        this.deps.onPairingCompleted?.(session.sessionId);
      });
    } catch (error) {
      this.deps.onPairingCompleted?.(session.sessionId, '保存配对失败，请刷新二维码后重试。');
      throw error;
    }
    this.syncPowerSaveState();
    this.emitStatusChanged();
    this.sendJson(res, 200, {
      ok: true,
      hostId: this.hostIdentity.hostId,
      hostName: this.hostIdentity.hostName,
      hostSignPub: this.hostIdentity.signKeyPair.publicKeyB64,
      device: paired,
      endpoints: session.payload.endpoints,
    });
  }

  private async handleAttachmentUpload(req: IncomingMessage, res: ServerResponse): Promise<void> {
    this.pruneExpiredHttpTokens();
    const authHeader = req.headers.authorization ?? '';
    const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
    const tokenInfo = token ? this.httpTokens.get(token) : undefined;
    if (!tokenInfo || tokenInfo.expiresAt <= Date.now()) {
      this.sendJson(res, 401, { ok: false, error: '未授权或会话令牌已过期' });
      return;
    }
    const device = this.deps.repository.getDevice(tokenInfo.deviceId);
    if (!device || device.revokedAt !== null) {
      this.sendJson(res, 403, { ok: false, error: '设备已被移除' });
      return;
    }

    const headerName = String(req.headers['x-file-name'] ?? 'upload.bin');
    let rawName: string;
    try {
      rawName = decodeURIComponent(headerName);
    } catch {
      rawName = headerName;
    }
    const mimeType = String(req.headers['x-file-mime'] ?? req.headers['content-type'] ?? 'application/octet-stream')
      .split(';')[0]
      ?.trim();
    const bytes = await readRequestBody(req, MAX_CHAT_ATTACHMENT_BYTES);
    const ref = this.saveUploadedAttachment(bytes, rawName, mimeType);
    this.sendJson(res, 200, { ok: true, attachment: ref });
  }

  // ── Internal WebSocket / E2EE Session Handling ──────────────────────────

  private attachVirtualSocket(socket: VirtualRemoteSocket): void {
    void this.runSocketLifecycle(socket);
  }

  private async runSocketLifecycle(socket: VirtualRemoteSocket): Promise<void> {
    this.hostIdentity ??= await this.deps.repository.getOrCreateHostIdentity();
    const hostIdentity = this.hostIdentity;
    const hostEcdh = generateNodeEcdhKeyPair();
    const nonceB64 = randomBytesBase64Url(24);
    let authed: AuthenticatedConnection | null = null;
    let queue: Promise<void> = Promise.resolve();

    const authTimer = setTimeout(() => {
      if (!authed) {
        socket.send(
          JSON.stringify({
            type: 'auth.error',
            code: 'AUTH_TIMEOUT',
            message: '握手认证超时',
          } satisfies RemoteWireMessage),
        );
        socket.close(4001, 'auth_timeout');
      }
    }, AUTH_TIMEOUT_MS);

    socket.send(
      JSON.stringify({
        type: 'auth.challenge',
        nonceB64,
        hostId: hostIdentity.hostId,
        hostName: hostIdentity.hostName,
        hostEcdhPub: hostEcdh.publicKeyB64,
        hostSignPub: hostIdentity.signKeyPair.publicKeyB64,
      } satisfies RemoteWireMessage),
    );

    socket.onMessage((raw) => {
      queue = queue
        .then(async () => {
          let wire: RemoteWireMessage;
          try {
            wire = JSON.parse(raw) as RemoteWireMessage;
          } catch {
            socket.close(4002, 'invalid_json');
            return;
          }

          if (!authed) {
            if (wire.type !== 'auth.response') {
              socket.close(4001, 'expected_auth_response');
              return;
            }
            const device = this.deps.repository.getDevice(wire.deviceId);
            if (!device || device.revokedAt !== null) {
              socket.send(
                JSON.stringify({
                  type: 'auth.error',
                  code: 'DEVICE_REVOKED',
                  message: '该设备未配对或已被电脑端移除',
                } satisfies RemoteWireMessage),
              );
              socket.close(4003, 'device_revoked');
              return;
            }

            const clientTranscript = buildClientAuthTranscript({
              nonceB64,
              hostId: hostIdentity.hostId,
              clientEcdhPub: wire.clientEcdhPub,
              hostEcdhPub: hostEcdh.publicKeyB64,
            });
            const verified = await verifyTextSignature(device.signPubB64, clientTranscript, wire.signatureB64);
            if (!verified) {
              socket.send(
                JSON.stringify({
                  type: 'auth.error',
                  code: 'BAD_SIGNATURE',
                  message: '设备身份签名校验失败',
                } satisfies RemoteWireMessage),
              );
              socket.close(4001, 'bad_signature');
              return;
            }

            const saltText = buildSessionSalt({
              nonceB64,
              hostId: hostIdentity.hostId,
              deviceId: device.id,
              clientEcdhPub: wire.clientEcdhPub,
              hostEcdhPub: hostEcdh.publicKeyB64,
            });
            const keys = deriveNodeDirectionalSessionKeys({
              ecdh: hostEcdh.ecdh,
              peerPublicKeyB64: wire.clientEcdhPub,
              saltText,
            });
            const hostSignatureB64 = await signText(
              hostIdentity.signKeyPair.privateKeyJwk,
              buildHostAuthTranscript({
                nonceB64,
                deviceId: device.id,
                clientEcdhPub: wire.clientEcdhPub,
                hostEcdhPub: hostEcdh.publicKeyB64,
              }),
            );

            clearTimeout(authTimer);
            const { httpToken, expiresAt: httpTokenExpiresAt } = this.issueHttpTokenForDevice(device.id);
            const offered = wire.capabilities ?? {};
            const capabilities: RemoteNegotiatedCapabilities = {
              ...(offered.chatDelta ? { chatDelta: true } : {}),
              ...(offered.snapshotRevision ? { snapshotRevision: true } : {}),
              ...(offered.idempotentSend ? { idempotentSend: true } : {}),
            };

            this.clearDisconnectGrace(device.id);

            authed = {
              connId: socket.id,
              deviceId: device.id,
              deviceName: device.name,
              tier: device.tier,
              capabilities,
              socket,
              keys,
              nextSendSeq: 1,
              expectedRecvSeq: 1,
              sendChain: Promise.resolve(),
              httpToken,
              httpTokenExpiresAt,
            };
            this.connections.set(socket.id, authed);
            this.deps.repository.touchDevice(device.id, socket.remoteIp);
            this.syncPowerSaveState();
            this.emitStatusChanged();

            socket.send(
              JSON.stringify({
                type: 'auth.ok',
                deviceId: device.id,
                tier: device.tier,
                hostSignatureB64,
                httpToken,
                httpTokenExpiresAt,
                endpoints: this.buildAdvertisedEndpoints(this.deps.repository.getSettings()),
                capabilities,
                chatRev: this.deps.eventHub.getChatRevision(),
                sessionGraceMs: this.deviceDisconnectGraceMs,
              } satisfies RemoteWireMessage),
            );
            return;
          }

          if (wire.type !== 'enc') {
            socket.close(4002, 'expected_encrypted_frame');
            return;
          }

          let frame: RemoteFrame;
          try {
            frame = decryptNodeRemoteFrame(authed.keys, 'c2s', authed.expectedRecvSeq, wire as EncryptedEnvelope);
            authed.expectedRecvSeq = wire.seq + 1;
          } catch {
            socket.close(4002, 'decrypt_failed');
            return;
          }

          await this.handleAuthenticatedFrame(authed, frame);
        })
        .catch((error) => {
          console.warn('[remote:ws] frame processing error', error);
        });
    });

    socket.onClose(() => {
      clearTimeout(authTimer);
      if (authed) {
        const current = authed;
        this.connections.delete(current.connId);
        // Keep current.httpToken until HTTP_TOKEN_TTL_MS or revokeDevice() so Android background
        // transitions (e.g., opening System Photo Picker) never invalidate active upload tokens.
        const stillOnline = [...this.connections.values()].some((c) => c.deviceId === current.deviceId);
        if (!stillOnline) {
          this.scheduleDeviceDisconnectCleanup(current.deviceId);
        }
        if (!this.stopped) {
          this.syncPowerSaveState();
          this.emitStatusChanged();
        }
      }
    });
  }

  private async handleAuthenticatedFrame(conn: AuthenticatedConnection, frame: RemoteFrame): Promise<void> {
    if (frame.type === 'ping') {
      this.enqueueEncryptedFrame(conn, { type: 'pong', ts: frame.ts });
      return;
    }
    if (frame.type !== 'rpc.req') return;

    try {
      const result = await this.deps.rpcRouter.dispatch(frame.method, frame.params, {
        deviceId: conn.deviceId,
        deviceName: conn.deviceName,
        tier: conn.tier,
      });
      this.enqueueEncryptedFrame(conn, {
        type: 'rpc.res',
        id: frame.id,
        ok: true,
        result,
      });
    } catch (error) {
      this.enqueueEncryptedFrame(conn, {
        type: 'rpc.res',
        id: frame.id,
        ok: false,
        error: {
          code: 'RPC_ERROR',
          message: error instanceof Error ? error.message : String(error),
        },
      });
    }
  }

  private enqueueEncryptedFrame(
    conn: AuthenticatedConnection,
    frame: RemoteFrame,
    sendOptions?: VirtualSocketSendOptions,
  ): void {
    const seq = conn.nextSendSeq++;
    conn.sendChain = conn.sendChain
      .then(() => {
        if (!this.connections.has(conn.connId)) return;
        const envelope = encryptNodeRemoteFrame(conn.keys, 's2c', seq, frame);
        if (this.connections.has(conn.connId)) {
          conn.socket.send(JSON.stringify(envelope), sendOptions);
        }
      })
      .catch((error) => {
        console.warn('[remote:ws] encrypt failed', error);
      });
  }

  private broadcastChatUpdate(update: ChatHubUpdate): void {
    if (this.connections.size === 0) return;
    const seq = ++this.eventSeq;
    const deltaFrame: RemoteFrame = {
      type: 'event',
      topic: 'chat:delta',
      seq,
      payload: update.delta ?? {
        baseRev: Math.max(0, update.rev - 1),
        rev: update.rev,
        fullSnapshot: update.snapshot,
      },
    };
    const legacyFrame: RemoteFrame = {
      type: 'event',
      topic: 'chat:snapshot',
      seq,
      payload: update.snapshot,
    };
    for (const conn of this.connections.values()) {
      this.enqueueEncryptedFrame(conn, conn.capabilities.chatDelta ? deltaFrame : legacyFrame);
    }
  }

  private broadcastEvent(topic: RemoteEventTopic, payload: unknown): void {
    if (this.connections.size === 0) return;
    const seq = ++this.eventSeq;
    const frame: RemoteFrame = { type: 'event', topic, seq, payload };
    for (const conn of this.connections.values()) {
      this.enqueueEncryptedFrame(conn, frame);
    }
  }

  private clearDisconnectGrace(deviceId: string): void {
    const timer = this.disconnectGraceTimers.get(deviceId);
    if (timer) {
      clearTimeout(timer);
      this.disconnectGraceTimers.delete(deviceId);
      this.syncStreamingInterest();
    }
  }

  private scheduleDeviceDisconnectCleanup(deviceId: string): void {
    this.clearDisconnectGrace(deviceId);
    const finalize = () => {
      this.disconnectGraceTimers.delete(deviceId);
      this.syncStreamingInterest();
      const stillOnline = [...this.connections.values()].some((c) => c.deviceId === deviceId);
      if (stillOnline) return;
      this.deps.onDeviceDisconnected?.(deviceId);
    };
    if (this.stopped || this.deviceDisconnectGraceMs <= 0) {
      finalize();
      return;
    }
    const timer = setTimeout(finalize, this.deviceDisconnectGraceMs);
    timer.unref?.();
    this.disconnectGraceTimers.set(deviceId, timer);
    this.syncStreamingInterest();
  }

  private buildAdvertisedEndpoints(settings: RemoteSettings): RemoteEndpoint[] {
    const endpoints: RemoteEndpoint[] = [];
    const port = this.listenPort ?? settings.lanPort;
    if (settings.allowLan && port !== null) {
      for (const ip of discoverLanIpv4Addresses()) {
        endpoints.push({ kind: 'lan', url: `http://${ip}:${port}` });
      }
    }
    if (endpoints.length === 0 && port !== null) {
      endpoints.push({ kind: 'lan', url: `http://127.0.0.1:${port}` });
    }
    if (settings.customEndpointUrl) {
      endpoints.push({ kind: 'custom', url: settings.customEndpointUrl });
    }
    if (settings.relayUrl && this.hostIdentity) {
      endpoints.push({ kind: 'relay', url: settings.relayUrl, roomId: this.hostIdentity.hostId });
    }
    return endpoints;
  }

  private syncRelayClient(settings: RemoteSettings): void {
    this.relayClient?.stop();
    this.relayClient = null;
    this.relayVersion = undefined;
    if (!settings.enabled || !settings.relayUrl || !this.hostIdentity) {
      this.relayState = 'disabled';
      this.relayError = undefined;
      return;
    }
    this.relayClient = new RelayTunnelClient({
      relayUrl: settings.relayUrl,
      hostId: this.hostIdentity.hostId,
      hostSignKeyPair: this.hostIdentity.signKeyPair,
      onVirtualSocket: (socket) => this.attachVirtualSocket(socket),
      onStateChanged: (state, error, info) => {
        this.relayState = state;
        this.relayError = error;
        if (info?.version) {
          this.relayVersion = info.version;
        } else if (state === 'disabled') {
          this.relayVersion = undefined;
        }
        this.syncPowerSaveState();
        this.emitStatusChanged();
      },
    });
    this.relayClient.start();
  }

  private syncStreamingInterest(): void {
    this.deps.eventHub.setStreamingInterest(
      !this.stopped && (this.connections.size > 0 || this.disconnectGraceTimers.size > 0),
    );
  }

  private syncPowerSaveState(): void {
    this.syncStreamingInterest();
    const settings = this.deps.repository.getSettings();
    const hasPairedDevices = this.deps.repository.listDevices(false).some((d) => d.revokedAt === null);
    const relayStandbyReady = this.relayState === 'connected' && hasPairedDevices;
    const shouldHold =
      settings.enabled &&
      settings.preventAppSuspension &&
      (this.connections.size > 0 || relayStandbyReady);
    this.deps.setPowerSaveActive?.(shouldHold);
  }

  private emitStatusChanged(): void {
    this.deps.onStatusChanged?.(this.getStatus());
  }

  private pruneExpiredHttpTokens(): void {
    const now = Date.now();
    for (const [token, info] of this.httpTokens) {
      if (info.expiresAt <= now) {
        this.httpTokens.delete(token);
      }
    }
  }

  private prunePairingSessions(): void {
    const now = Date.now();
    for (const [id, session] of this.pairingSessions) {
      if (session.expiresAt <= now || session.used) {
        this.pairingSessions.delete(id);
      }
    }
  }

  private computeAssetSignature(pathname: string, deviceId: string, exp: number): string {
    return crypto
      .createHmac('sha256', this.assetHmacSecret)
      .update(`${pathname}|${deviceId}|${exp}`)
      .digest('base64url');
  }

  private verifyAssetSignature(url: URL): boolean {
    const deviceId = url.searchParams.get('dev') ?? '';
    const exp = Number(url.searchParams.get('exp') ?? 0);
    const sig = url.searchParams.get('sig') ?? '';
    if (!deviceId || !Number.isFinite(exp) || exp <= Date.now() || !sig) return false;
    const device = this.deps.repository.getDevice(deviceId);
    if (!device || device.revokedAt !== null) return false;
    const expected = this.computeAssetSignature(url.pathname, deviceId, exp);
    try {
      return crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expected));
    } catch {
      return false;
    }
  }

  private sendJson(res: ServerResponse, statusCode: number, body: unknown): void {
    res.statusCode = statusCode;
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.end(JSON.stringify(body));
  }
}

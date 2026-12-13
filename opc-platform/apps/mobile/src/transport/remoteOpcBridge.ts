import type { ChatAttachmentRef } from '@opc/shared/domain';
import { encodeBytesToBase64 } from '../native/mobilePcmCapture';
import {
  buildClientAuthTranscript,
  buildHostAuthTranscript,
  buildSessionSalt,
  decryptRemoteFrame,
  deriveDirectionalSessionKeys,
  encryptRemoteFrame,
  generateEcdhKeyPair,
  signText,
  verifyTextSignature,
  type DirectionalSessionKeys,
  type EncryptedEnvelope,
  type PairingQrPayload,
  type RemoteCapabilityTier,
  type RemoteEndpoint,
  type RemoteEventTopic,
  type RemoteFrame,
  type RemoteMethod,
  type RemoteWireMessage,
} from '@opc/remote-protocol';
import {
  getOrCreateDeviceIdentity,
  resolveBestEndpoint,
  savePairedHost,
  type MobileDeviceIdentity,
  type ResolvedEndpoint,
  type StoredPairedHost,
} from './endpointManager';

export type ConnectionPhase =
  | 'unpaired'
  | 'connecting'
  | 'authenticating'
  | 'connected'
  | 'reconnecting'
  | 'revoked'
  | 'offline';

export interface ConnectionSnapshot {
  phase: ConnectionPhase;
  host: StoredPairedHost | null;
  activeEndpoint: ResolvedEndpoint | null;
  tier: RemoteCapabilityTier;
  rttMs: number | null;
  lastError: string | null;
}

type EventHandler = (payload: unknown) => void;
type StateListener = (state: ConnectionSnapshot) => void;

interface PendingRpc {
  resolve: (value: unknown) => void;
  reject: (error: Error) => void;
  timer: ReturnType<typeof setTimeout>;
}

export interface RemoteClientOptions {
  createWebSocket?: (url: string) => WebSocket;
  resolveEndpoint?: (endpoints: readonly RemoteEndpoint[], hostId?: string) => Promise<ResolvedEndpoint | null>;
}

/**
 * Mobile-side E2EE WebSocket + HTTP transport bridge for Buddy Android.
 *
 * Mirrors the desktop `OpcBridge` semantics (typed RPC invokes + reactive event stream)
 * while adding mutual ECDSA auth, ephemeral ECDH AES-256-GCM encryption, sequence
 * anti-replay protection, automatic LAN/Custom/Relay failover, and signed asset resolution.
 */
export class RemoteOpcBridge {
  private host: StoredPairedHost | null = null;
  private identity: MobileDeviceIdentity | null = null;
  private activeEndpoint: ResolvedEndpoint | null = null;
  private ws: WebSocket | null = null;
  private keys: DirectionalSessionKeys | null = null;
  private httpToken: string | null = null;
  private nextSendSeq = 1;
  private expectedRecvSeq = 1;
  private sendChain: Promise<void> = Promise.resolve();
  private phase: ConnectionPhase = 'unpaired';
  private tier: RemoteCapabilityTier = 'standard';
  private rttMs: number | null = null;
  private lastError: string | null = null;
  private stopped = true;
  private reconnectAttempt = 0;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private pingTimer: ReturnType<typeof setInterval> | null = null;
  private rpcSeq = 0;

  private readonly pendingRpcs = new Map<string, PendingRpc>();
  private readonly eventListeners = new Map<RemoteEventTopic, Set<EventHandler>>();
  private readonly stateListeners = new Set<StateListener>();

  constructor(private readonly options: RemoteClientOptions = {}) {}

  getState(): ConnectionSnapshot {
    return {
      phase: this.phase,
      host: this.host,
      activeEndpoint: this.activeEndpoint,
      tier: this.tier,
      rttMs: this.rttMs,
      lastError: this.lastError,
    };
  }

  subscribeState(listener: StateListener): () => void {
    this.stateListeners.add(listener);
    listener(this.getState());
    return () => {
      this.stateListeners.delete(listener);
    };
  }

  on<T = unknown>(topic: RemoteEventTopic, listener: (payload: T) => void): () => void {
    let set = this.eventListeners.get(topic);
    if (!set) {
      set = new Set();
      this.eventListeners.set(topic, set);
    }
    const wrapped = listener as EventHandler;
    set.add(wrapped);
    return () => {
      set?.delete(wrapped);
    };
  }

  /** Completes pairing using a scanned QR payload or manual endpoint + 6-digit code. */
  async pairWithHost(input: {
    qrPayload?: PairingQrPayload;
    manualEndpointUrl?: string;
    manualCode?: string;
    deviceName: string;
  }): Promise<StoredPairedHost> {
    const identity = await getOrCreateDeviceIdentity(input.deviceName);
    this.identity = identity;

    const endpoints: RemoteEndpoint[] = input.qrPayload
      ? input.qrPayload.endpoints
      : input.manualEndpointUrl
        ? [{ kind: 'custom', url: input.manualEndpointUrl.trim().replace(/\/+$/, '') }]
        : [];
    if (endpoints.length === 0) {
      throw new Error('缺少可连接的桌面主机地址');
    }

    const resolveFn = this.options.resolveEndpoint ?? resolveBestEndpoint;
    const directCandidates = endpoints.filter((ep) => ep.kind === 'lan' || ep.kind === 'custom');
    const resolved = await resolveFn(directCandidates, input.qrPayload?.hostId);
    const pairHttpBase =
      resolved?.httpBaseUrl ??
      (directCandidates[0] && 'url' in directCandidates[0] ? directCandidates[0].url.replace(/\/+$/, '') : null);
    if (!pairHttpBase) {
      throw new Error('配对阶段需要可直连的局域网或自定义 HTTPS 地址');
    }

    const response = await fetch(`${pairHttpBase}/api/pair/request`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        ...(input.qrPayload?.pairingToken ? { pairingToken: input.qrPayload.pairingToken } : {}),
        ...(input.manualCode ? { manualCode: input.manualCode.trim() } : {}),
        deviceId: identity.deviceId,
        deviceName: input.deviceName.trim() || identity.deviceName,
        signPubB64: identity.signKeyPair.publicKeyB64,
      }),
    });
    const json = (await response.json().catch(() => ({ ok: false, error: `HTTP ${response.status}` }))) as {
      ok?: boolean;
      error?: string;
      hostId?: string;
      hostName?: string;
      hostSignPub?: string;
      device?: { tier?: RemoteCapabilityTier };
      endpoints?: RemoteEndpoint[];
    };
    if (!response.ok || !json.ok || !json.hostId || !json.hostSignPub) {
      throw new Error(json.error || `配对失败（HTTP ${response.status}）`);
    }
    if (input.qrPayload && json.hostSignPub !== input.qrPayload.hostSignPub) {
      throw new Error('主机身份公钥与二维码不匹配，已中止配对以防中间人攻击');
    }

    const mergedEndpoints = mergeEndpoints(
      json.endpoints ?? endpoints,
      input.manualEndpointUrl ? [{ kind: 'custom', url: input.manualEndpointUrl.trim().replace(/\/+$/, '') }] : [],
    );

    const paired: StoredPairedHost = {
      hostId: json.hostId,
      hostName: json.hostName || input.qrPayload?.hostName || 'Buddy Desktop',
      hostSignPub: json.hostSignPub,
      tier: json.device?.tier ?? 'standard',
      endpoints: mergedEndpoints,
      pairedAt: Date.now(),
    };
    savePairedHost(paired);
    await this.connect(paired, identity);
    return paired;
  }

  async connect(host: StoredPairedHost, existingIdentity?: MobileDeviceIdentity): Promise<void> {
    this.host = host;
    this.tier = host.tier;
    this.identity = existingIdentity ?? (await getOrCreateDeviceIdentity());
    this.stopped = false;
    this.reconnectAttempt = 0;
    this.clearTimers();
    this.closeSocketOnly();
    await this.openConnection();
  }

  async reconnectNow(): Promise<void> {
    if (!this.host || this.stopped) return;
    this.clearTimers();
    this.closeSocketOnly();
    this.reconnectAttempt = 0;
    await this.openConnection();
  }

  updateEndpoints(nextEndpoints: RemoteEndpoint[]): void {
    if (!this.host) return;
    this.host = { ...this.host, endpoints: nextEndpoints };
    savePairedHost(this.host);
    void this.reconnectNow();
  }

  disconnect(nextPhase: ConnectionPhase = 'offline'): void {
    this.stopped = true;
    this.clearTimers();
    this.closeSocketOnly();
    this.rejectAllPending(new Error('远程连接已断开'));
    this.setPhase(nextPhase, null);
  }

  async call<T = unknown>(method: RemoteMethod, params?: unknown, timeoutMs = 20_000): Promise<T> {
    if (this.phase !== 'connected' || !this.ws || !this.keys) {
      throw new Error('尚未连接到桌面 Buddy，请检查网络或等待自动重连');
    }
    const id = `m-${++this.rpcSeq}-${Date.now().toString(36)}`;
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pendingRpcs.delete(id);
        reject(new Error(`远程调用超时：${method}`));
      }, timeoutMs);
      this.pendingRpcs.set(id, {
        timer,
        resolve: (val) => {
          clearTimeout(timer);
          resolve(val as T);
        },
        reject: (err) => {
          clearTimeout(timer);
          reject(err);
        },
      });
      this.sendEncrypted({ type: 'rpc.req', id, method, ...(params !== undefined ? { params } : {}) });
    });
  }

  /** Resolves a gateway-signed relative asset path (`/api/media/...`, `/api/doc/...`) into a full URL. */
  resolveAssetUrl(relativeOrAbsoluteUrl: string): string {
    if (/^https?:\/\//i.test(relativeOrAbsoluteUrl) || relativeOrAbsoluteUrl.startsWith('data:')) {
      return relativeOrAbsoluteUrl;
    }
    const base = this.activeEndpoint?.httpBaseUrl;
    if (!base) return relativeOrAbsoluteUrl;
    const normalized = relativeOrAbsoluteUrl.startsWith('/') ? relativeOrAbsoluteUrl : `/${relativeOrAbsoluteUrl}`;
    return `${base}${normalized}`;
  }

  /** Waits briefly for the WebSocket session to reach `connected` (e.g. after returning from Android file picker). */
  async waitUntilConnected(timeoutMs = 8_000): Promise<void> {
    if (this.phase === 'connected' && this.ws && this.keys) return;
    if (this.host && !this.stopped && this.phase !== 'connecting' && this.phase !== 'authenticating') {
      void this.reconnectNow();
    }
    const deadline = Date.now() + timeoutMs;
    await new Promise<void>((resolve, reject) => {
      let done = false;
      let timer: ReturnType<typeof setTimeout> | null = null;
      const finish = (err?: Error) => {
        if (done) return;
        done = true;
        if (timer) clearTimeout(timer);
        unsub();
        if (err) reject(err);
        else resolve();
      };
      const unsub = this.subscribeState((snap) => {
        if (snap.phase === 'connected' && this.ws && this.keys) {
          finish();
        } else if (snap.phase === 'revoked' || snap.phase === 'unpaired') {
          finish(new Error(snap.lastError || '设备未连接，请重新配对'));
        }
      });
      timer = setTimeout(() => {
        finish(new Error('与桌面 Buddy 连接尚未恢复，请稍后重试'));
      }, Math.max(200, deadline - Date.now()));
    });
  }

  /** Uploads a local Android photo/file to desktop Buddy, auto-refreshing tokens or falling back to E2EE RPC. */
  async uploadAttachment(file: File | Blob, fileName: string, mimeType?: string): Promise<ChatAttachmentRef> {
    await this.waitUntilConnected();
    const resolvedName = fileName || 'upload.bin';
    const resolvedMime = mimeType || file.type || 'application/octet-stream';

    const postHttp = async (token: string, base: string) => {
      const res = await fetch(`${base}/api/attachments/upload`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'X-File-Name': encodeURIComponent(resolvedName),
          'X-File-Mime': resolvedMime,
        },
        body: file,
      });
      const json = (await res.json().catch(() => ({ ok: false, error: `HTTP ${res.status}` }))) as {
        ok?: boolean;
        error?: string;
        attachment?: ChatAttachmentRef;
      };
      return { res, json };
    };

    const base = this.activeEndpoint?.httpBaseUrl;
    if (base) {
      if (!this.httpToken) {
        const refreshed = await this.call<{ httpToken: string; expiresAt: number }>('auth.refreshHttpToken');
        this.httpToken = refreshed.httpToken;
      }
      try {
        let { res, json } = await postHttp(this.httpToken, base);
        if (res.status === 401) {
          const refreshed = await this.call<{ httpToken: string; expiresAt: number }>('auth.refreshHttpToken');
          this.httpToken = refreshed.httpToken;
          ({ res, json } = await postHttp(this.httpToken, base));
        }
        if (res.ok && json.ok && json.attachment) {
          return json.attachment;
        }
        const errMsg = json.error || `文件上传失败（HTTP ${res.status}）`;
        if (res.status < 500 && res.status !== 401) {
          throw new Error(errMsg);
        }
        throw new Error(errMsg);
      } catch (err) {
        // Only fall through to E2EE WebSocket upload if HTTP transport itself failed (or stale auth) and size permits.
        const recoverable =
          err instanceof TypeError ||
          (err instanceof Error && /Failed to fetch|NetworkError|Load failed|HTTP 401|HTTP 5\d\d|未授权/i.test(err.message));
        if (!recoverable || file.size > 12 * 1024 * 1024) {
          throw err;
        }
      }
    }

    const MAX_RPC_UPLOAD_BYTES = 12 * 1024 * 1024;
    if (file.size > MAX_RPC_UPLOAD_BYTES) {
      throw new Error('中继/备用通道单文件上限为 12 MB，请压缩后或在局域网直连下上传');
    }
    const bytes = new Uint8Array(await file.arrayBuffer());
    const dataBase64 = encodeBytesToBase64(bytes);
    const rpcRes = await this.call<{ ok: boolean; attachment?: ChatAttachmentRef }>(
      'attachments.upload',
      { name: resolvedName, mimeType: resolvedMime, dataBase64 },
      45_000,
    );
    if (!rpcRes.ok || !rpcRes.attachment) {
      throw new Error('文件上传失败');
    }
    return rpcRes.attachment;
  }

  // ── Internal connection lifecycle ───────────────────────────────────────

  private async openConnection(): Promise<void> {
    if (this.stopped || !this.host || !this.identity) return;
    const host = this.host;
    const identity = this.identity;
    this.setPhase(this.reconnectAttempt > 0 ? 'reconnecting' : 'connecting', null);

    const resolveFn = this.options.resolveEndpoint ?? resolveBestEndpoint;
    const resolved = await resolveFn(host.endpoints, host.hostId);
    if (this.stopped || this.host?.hostId !== host.hostId) return;
    if (!resolved) {
      this.setPhase('reconnecting', '无法触达桌面 Buddy（电脑可能休眠、未开启远程连接或不在同一网络）');
      this.scheduleReconnect();
      return;
    }

    this.activeEndpoint = resolved;
    const createWs = this.options.createWebSocket ?? ((url: string) => new globalThis.WebSocket(url));
    let ws: WebSocket;
    try {
      ws = createWs(resolved.wsUrl);
    } catch (error) {
      this.setPhase('reconnecting', error instanceof Error ? error.message : String(error));
      this.scheduleReconnect();
      return;
    }

    this.ws = ws;
    this.keys = null;
    this.httpToken = null;
    this.nextSendSeq = 1;
    this.expectedRecvSeq = 1;
    this.sendChain = Promise.resolve();

    let clientEcdhPromise: ReturnType<typeof generateEcdhKeyPair> | null = null;
    let challengeState: {
      nonceB64: string;
      hostId: string;
      hostEcdhPub: string;
      clientEcdhPub: string;
      clientPrivateKey: CryptoKey;
    } | null = null;
    let recvChain: Promise<void> = Promise.resolve();

    ws.addEventListener('open', () => {
      if (this.ws !== ws) return;
      this.setPhase('authenticating', null);
    });

    ws.addEventListener('message', (event) => {
      if (this.ws !== ws) return;
      const raw = String(event.data ?? '');
      recvChain = recvChain
        .then(async () => {
          const wire = JSON.parse(raw) as RemoteWireMessage;
          if (wire.type === 'auth.challenge') {
            if (wire.hostId !== host.hostId || wire.hostSignPub !== host.hostSignPub) {
              ws.close(4001, 'host_identity_mismatch');
              this.setPhase('offline', '主机公钥校验失败，连接已中断');
              return;
            }
            clientEcdhPromise ??= generateEcdhKeyPair();
            const ecdh = await clientEcdhPromise;
            const sig = await signText(
              identity.signKeyPair.privateKeyJwk,
              buildClientAuthTranscript({
                nonceB64: wire.nonceB64,
                hostId: wire.hostId,
                clientEcdhPub: ecdh.publicKeyB64,
                hostEcdhPub: wire.hostEcdhPub,
              }),
            );
            challengeState = {
              nonceB64: wire.nonceB64,
              hostId: wire.hostId,
              hostEcdhPub: wire.hostEcdhPub,
              clientEcdhPub: ecdh.publicKeyB64,
              clientPrivateKey: ecdh.keyPair.privateKey,
            };
            if (this.ws === ws && ws.readyState === ws.OPEN) {
              ws.send(
                JSON.stringify({
                  type: 'auth.response',
                  deviceId: identity.deviceId,
                  clientEcdhPub: ecdh.publicKeyB64,
                  signatureB64: sig,
                } satisfies RemoteWireMessage),
              );
            }
            return;
          }

          if (wire.type === 'auth.ok') {
            if (!challengeState) {
              ws.close(4001, 'unexpected_auth_ok');
              return;
            }
            const hostValid = await verifyTextSignature(
              host.hostSignPub,
              buildHostAuthTranscript({
                nonceB64: challengeState.nonceB64,
                deviceId: identity.deviceId,
                clientEcdhPub: challengeState.clientEcdhPub,
                hostEcdhPub: challengeState.hostEcdhPub,
              }),
              wire.hostSignatureB64,
            );
            if (!hostValid) {
              ws.close(4001, 'bad_host_signature');
              this.setPhase('offline', '桌面主机双向签名验证失败');
              return;
            }

            this.keys = await deriveDirectionalSessionKeys({
              ownPrivateKey: challengeState.clientPrivateKey,
              peerPublicKeyB64: challengeState.hostEcdhPub,
              saltText: buildSessionSalt({
                nonceB64: challengeState.nonceB64,
                hostId: challengeState.hostId,
                deviceId: identity.deviceId,
                clientEcdhPub: challengeState.clientEcdhPub,
                hostEcdhPub: challengeState.hostEcdhPub,
              }),
            });
            this.httpToken = wire.httpToken;
            this.tier = wire.tier;
            this.reconnectAttempt = 0;
            this.rttMs = resolved.latencyMs || this.rttMs;
            if (this.host && this.host.tier !== wire.tier) {
              this.host = { ...this.host, tier: wire.tier };
              savePairedHost(this.host);
            }
            if (Array.isArray(wire.endpoints) && wire.endpoints.length > 0) {
              this.syncHostEndpoints(wire.endpoints);
            }
            this.setPhase('connected', null);
            this.startPingLoop();
            return;
          }

          if (wire.type === 'auth.error') {
            if (wire.code === 'DEVICE_REVOKED') {
              this.stopped = true;
              this.setPhase('revoked', wire.message || '此设备已被电脑端移除');
              ws.close(4003, 'revoked');
              return;
            }
            this.setPhase('reconnecting', wire.message || '认证失败');
            ws.close();
            return;
          }

          if (wire.type === 'enc' && this.keys) {
            const frame = await decryptRemoteFrame(this.keys, 's2c', this.expectedRecvSeq, wire as EncryptedEnvelope);
            this.expectedRecvSeq = wire.seq + 1;
            this.handleDecryptedFrame(frame);
          }
        })
        .catch((error) => {
          console.warn('[mobile:bridge] message error', error);
        });
    });

    ws.addEventListener('close', (closeEvent) => {
      if (this.ws !== ws) return;
      this.ws = null;
      this.keys = null;
      this.clearPingTimer();
      this.rejectAllPending(new Error('与桌面 Buddy 的连接已中断'));
      if (closeEvent.code === 4003) {
        this.stopped = true;
        this.setPhase('revoked', '该设备已被电脑端移除，请重新扫码配对');
        return;
      }
      if (!this.stopped) {
        this.setPhase('reconnecting', this.lastError || '连接中断，正在自动重连...');
        this.scheduleReconnect();
      }
    });

    ws.addEventListener('error', () => {
      if (this.ws !== ws) return;
      this.lastError = '连接桌面主机失败';
    });
  }

  private handleDecryptedFrame(frame: RemoteFrame): void {
    if (frame.type === 'pong') {
      this.rttMs = Math.max(1, Date.now() - frame.ts);
      this.emitState();
      return;
    }
    if (frame.type === 'rpc.res') {
      const waiter = this.pendingRpcs.get(frame.id);
      if (!waiter) return;
      this.pendingRpcs.delete(frame.id);
      if (frame.ok) waiter.resolve(frame.result);
      else waiter.reject(new Error(frame.error.message));
      return;
    }
    if (frame.type === 'event') {
      if (frame.topic === 'host:endpoints') {
        const payload = frame.payload as { endpoints?: unknown } | null;
        if (payload && Array.isArray(payload.endpoints)) {
          this.syncHostEndpoints(payload.endpoints);
        }
      }
      const listeners = this.eventListeners.get(frame.topic);
      if (!listeners) return;
      for (const listener of listeners) {
        try {
          listener(frame.payload);
        } catch (error) {
          console.warn('[mobile:bridge] listener failed', error);
        }
      }
    }
  }

  private sendEncrypted(frame: RemoteFrame): void {
    const ws = this.ws;
    const keys = this.keys;
    if (!ws || !keys || ws.readyState !== ws.OPEN) return;
    const seq = this.nextSendSeq++;
    this.sendChain = this.sendChain
      .then(async () => {
        if (this.ws !== ws || ws.readyState !== ws.OPEN) return;
        const envelope = await encryptRemoteFrame(keys, 'c2s', seq, frame);
        if (this.ws === ws && ws.readyState === ws.OPEN) {
          ws.send(JSON.stringify(envelope));
        }
      })
      .catch((error) => {
        console.warn('[mobile:bridge] encrypt send error', error);
      });
  }

  private startPingLoop(): void {
    this.clearPingTimer();
    this.pingTimer = setInterval(() => {
      if (this.phase === 'connected') {
        this.sendEncrypted({ type: 'ping', ts: Date.now() });
      }
    }, 15_000);
  }

  private scheduleReconnect(): void {
    if (this.stopped || this.reconnectTimer) return;
    this.reconnectAttempt += 1;
    const delayMs = Math.min(20_000, 1_200 * 2 ** Math.min(4, this.reconnectAttempt - 1));
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      void this.openConnection();
    }, delayMs);
  }

  private clearPingTimer(): void {
    if (this.pingTimer) {
      clearInterval(this.pingTimer);
      this.pingTimer = null;
    }
  }

  private clearTimers(): void {
    this.clearPingTimer();
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
  }

  private closeSocketOnly(): void {
    const ws = this.ws;
    this.ws = null;
    this.keys = null;
    if (ws) {
      try {
        ws.close();
      } catch {
        // Ignore.
      }
    }
  }

  private rejectAllPending(error: Error): void {
    for (const waiter of this.pendingRpcs.values()) {
      clearTimeout(waiter.timer);
      waiter.reject(error);
    }
    this.pendingRpcs.clear();
  }

  private syncHostEndpoints(rawEndpoints: readonly unknown[]): void {
    if (!this.host) return;
    const valid = rawEndpoints.filter((ep): ep is RemoteEndpoint => {
      if (!ep || typeof ep !== 'object') return false;
      const candidate = ep as Partial<RemoteEndpoint>;
      if (candidate.kind === 'lan' || candidate.kind === 'custom') {
        return typeof candidate.url === 'string' && /^https?:\/\//i.test(candidate.url);
      }
      if (candidate.kind === 'relay') {
        return (
          typeof candidate.url === 'string' &&
          /^wss?:\/\//i.test(candidate.url) &&
          typeof candidate.roomId === 'string' &&
          Boolean(candidate.roomId.trim())
        );
      }
      return false;
    });
    if (valid.length === 0) return;
    const next = mergeEndpoints(valid, []);
    if (JSON.stringify(next) === JSON.stringify(this.host.endpoints)) return;
    this.host = { ...this.host, endpoints: next };
    savePairedHost(this.host);
    this.emitState();
  }

  private setPhase(phase: ConnectionPhase, error: string | null): void {
    this.phase = phase;
    this.lastError = error;
    this.emitState();
  }

  private emitState(): void {
    const snap = this.getState();
    for (const listener of this.stateListeners) {
      listener(snap);
    }
  }
}

function mergeEndpoints(primary: readonly RemoteEndpoint[], extra: readonly RemoteEndpoint[]): RemoteEndpoint[] {
  const seen = new Set<string>();
  const out: RemoteEndpoint[] = [];
  for (const ep of [...primary, ...extra]) {
    const key = ep.kind === 'relay' ? `relay:${ep.url}:${ep.roomId}` : `${ep.kind}:${ep.url}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(ep);
  }
  return out;
}

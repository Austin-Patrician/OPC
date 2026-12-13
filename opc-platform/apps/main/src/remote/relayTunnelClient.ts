import { signText, type SerializedSigningKeyPair } from '@opc/remote-protocol';

export interface VirtualSocketSendOptions {
  /** Hint to relay v2 that this frame (e.g. live screencast) may be dropped under downstream congestion. */
  droppable?: boolean;
}

export interface VirtualRemoteSocket {
  readonly id: string;
  readonly remoteIp: string;
  readonly transport?: 'lan' | 'relay';
  readonly bufferedAmount: number;
  send(data: string, options?: VirtualSocketSendOptions): void;
  close(code?: number, reason?: string): void;
  onMessage(handler: (data: string) => void): void;
  onClose(handler: () => void): void;
}

export type RelayState = 'disabled' | 'disconnected' | 'connecting' | 'connected' | 'error';

export interface RelayTunnelClientDeps {
  relayUrl: string;
  hostId: string;
  hostSignKeyPair: SerializedSigningKeyPair;
  onVirtualSocket: (socket: VirtualRemoteSocket) => void;
  onStateChanged: (state: RelayState, error?: string, info?: { version?: string; protocolVersion?: number }) => void;
  /** Optional WebSocket factory for deterministic unit tests. */
  createWebSocket?: (url: string) => WebSocket;
  /** Optional heartbeat / timeout overrides for testing. */
  heartbeatIntervalMs?: number;
  pongTimeoutMs?: number;
  handshakeTimeoutMs?: number;
  baseReconnectDelayMs?: number;
  maxReconnectDelayMs?: number;
}

type RelayControlMessage =
  | { type: 'relay.challenge'; nonce: string }
  | { type: 'relay.ready'; version?: string; protocolVersion?: number }
  | { type: 'relay.pong'; ts?: number }
  | { type: 'relay.client_open'; clientConnId: string; remoteIp?: string }
  | { type: 'relay.client_close'; clientConnId: string }
  | { type: 'relay.data'; clientConnId: string; payload: string }
  | { type: 'relay.error'; message: string };

const DEFAULT_HEARTBEAT_INTERVAL_MS = 18_000;
const DEFAULT_PONG_TIMEOUT_MS = 6_000;
const DEFAULT_HANDSHAKE_TIMEOUT_MS = 8_000;
const DEFAULT_BASE_RECONNECT_MS = 1_000;
const DEFAULT_MAX_RECONNECT_MS = 30_000;

/**
 * Outbound encrypted-frame relay client (Phase 2+).
 *
 * Opens a single outbound WS/WSS connection to a stateless Buddy Relay server so
 * Android clients on 4G/5G can reach a desktop behind NAT without port-forwarding.
 *
 * Stability & congestion features:
 * - Exposes real `ws.bufferedAmount` on every `VirtualRemoteSocket` so backpressure works over relay.
 * - Marks high-rate screencast frames `droppable: true` on relay protocol v2+.
 * - Activity-aware host heartbeat (`relay.ping` / `relay.pong`) with explicit pong timeout so
 *   silent NAT/ISP drops never leave the desktop host stuck in a half-open "connected" state.
 * - Handshake timeout + jittered exponential backoff (`1s -> 30s`, ±20% jitter).
 */
export class RelayTunnelClient {
  private ws: WebSocket | null = null;
  private stopped = false;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private handshakeTimer: ReturnType<typeof setTimeout> | null = null;
  private heartbeatTimer: ReturnType<typeof setInterval> | null = null;
  private pongTimer: ReturnType<typeof setTimeout> | null = null;
  private attempt = 0;
  private state: RelayState = 'disabled';
  private lastError: string | undefined;
  private relayVersion: string | undefined;
  private relayProtocolVersion = 1;
  private lastInboundAt = 0;
  private readonly virtualSockets = new Map<
    string,
    {
      socket: VirtualRemoteSocket;
      messageHandlers: Set<(data: string) => void>;
      closeHandlers: Set<() => void>;
      closed: boolean;
    }
  >();

  private readonly heartbeatIntervalMs: number;
  private readonly pongTimeoutMs: number;
  private readonly handshakeTimeoutMs: number;
  private readonly baseReconnectDelayMs: number;
  private readonly maxReconnectDelayMs: number;

  constructor(private readonly deps: RelayTunnelClientDeps) {
    this.heartbeatIntervalMs = deps.heartbeatIntervalMs ?? DEFAULT_HEARTBEAT_INTERVAL_MS;
    this.pongTimeoutMs = deps.pongTimeoutMs ?? DEFAULT_PONG_TIMEOUT_MS;
    this.handshakeTimeoutMs = deps.handshakeTimeoutMs ?? DEFAULT_HANDSHAKE_TIMEOUT_MS;
    this.baseReconnectDelayMs = deps.baseReconnectDelayMs ?? DEFAULT_BASE_RECONNECT_MS;
    this.maxReconnectDelayMs = deps.maxReconnectDelayMs ?? DEFAULT_MAX_RECONNECT_MS;
  }

  getStatus(): { state: RelayState; error?: string; version?: string; protocolVersion?: number } {
    return {
      state: this.state,
      ...(this.lastError ? { error: this.lastError } : {}),
      ...(this.relayVersion ? { version: this.relayVersion } : {}),
      ...(this.state === 'connected' ? { protocolVersion: this.relayProtocolVersion } : {}),
    };
  }

  start(): void {
    this.stopped = false;
    this.attempt = 0;
    this.connect();
  }

  reconnectNow(): void {
    if (this.stopped) return;
    this.clearReconnectTimer();
    this.clearSocketTimers();
    this.attempt = 0;
    const oldWs = this.ws;
    this.ws = null;
    this.closeAllVirtualSockets();
    if (oldWs) {
      try {
        oldWs.close();
      } catch {
        // Ignore close error.
      }
    }
    this.connect();
  }

  stop(): void {
    this.stopped = true;
    this.clearReconnectTimer();
    this.clearSocketTimers();
    this.closeAllVirtualSockets();
    const oldWs = this.ws;
    this.ws = null;
    if (oldWs) {
      try {
        oldWs.close();
      } catch {
        // Ignore close error.
      }
    }
    this.relayVersion = undefined;
    this.relayProtocolVersion = 1;
    this.setState('disabled');
  }

  private setState(state: RelayState, error?: string): void {
    this.state = state;
    this.lastError = error;
    this.deps.onStateChanged(
      state,
      error,
      this.relayVersion || state === 'connected'
        ? {
            ...(this.relayVersion ? { version: this.relayVersion } : {}),
            ...(state === 'connected' ? { protocolVersion: this.relayProtocolVersion } : {}),
          }
        : undefined,
    );
  }

  private connect(): void {
    if (this.stopped) return;
    this.clearSocketTimers();
    this.setState('connecting');
    const url = `${this.deps.relayUrl.replace(/\/+$/, '')}/host?hostId=${encodeURIComponent(this.deps.hostId)}`;
    const createWs = this.deps.createWebSocket ?? ((targetUrl: string) => new globalThis.WebSocket(targetUrl));
    let ws: WebSocket;
    try {
      ws = createWs(url);
    } catch (error) {
      this.setState('error', error instanceof Error ? error.message : String(error));
      this.scheduleReconnect();
      return;
    }
    this.ws = ws;
    this.lastInboundAt = Date.now();

    this.handshakeTimer = setTimeout(() => {
      if (this.ws !== ws || this.state === 'connected') return;
      this.handshakeTimer = null;
      this.forceDropSocket(ws, '中继连接握手超时');
    }, this.handshakeTimeoutMs);
    this.handshakeTimer.unref?.();

    ws.addEventListener('message', (event) => {
      if (this.ws !== ws) return;
      this.lastInboundAt = Date.now();
      this.clearPongTimer();
      void this.handleMessage(ws, String(event.data ?? ''));
    });
    ws.addEventListener('error', () => {
      if (this.ws !== ws) return;
      this.setState('error', '无法连接到中继服务');
    });
    ws.addEventListener('close', () => {
      if (this.ws !== ws) return;
      this.ws = null;
      this.clearSocketTimers();
      this.closeAllVirtualSockets();
      if (!this.stopped) {
        this.setState('disconnected');
        this.scheduleReconnect();
      }
    });
  }

  private forceDropSocket(ws: WebSocket, reason: string): void {
    if (this.ws !== ws) return;
    this.ws = null;
    this.clearSocketTimers();
    this.closeAllVirtualSockets();
    try {
      ws.close();
    } catch {
      // Ignore close error.
    }
    if (!this.stopped) {
      this.setState('disconnected', reason);
      this.scheduleReconnect();
    }
  }

  private startHeartbeatLoop(ws: WebSocket): void {
    this.clearHeartbeatTimers();
    if (this.relayProtocolVersion < 2) return;
    const checkInterval = Math.max(50, Math.min(this.heartbeatIntervalMs, Math.floor(this.heartbeatIntervalMs / 2) || this.heartbeatIntervalMs));
    this.heartbeatTimer = setInterval(() => {
      if (this.ws !== ws || this.state !== 'connected' || ws.readyState !== 1) return;
      if (this.pongTimer) return;
      const idleMs = Date.now() - this.lastInboundAt;
      if (idleMs < this.heartbeatIntervalMs) return;
      try {
        ws.send(JSON.stringify({ type: 'relay.ping', ts: Date.now() }));
      } catch {
        this.forceDropSocket(ws, '中继心跳发送失败');
        return;
      }
      this.pongTimer = setTimeout(() => {
        this.pongTimer = null;
        if (this.ws === ws && this.state === 'connected') {
          this.forceDropSocket(ws, '中继心跳超时，正在重连');
        }
      }, this.pongTimeoutMs);
      this.pongTimer.unref?.();
    }, checkInterval);
    this.heartbeatTimer.unref?.();
  }

  private scheduleReconnect(): void {
    if (this.stopped || this.reconnectTimer) return;
    this.attempt += 1;
    const exp = Math.min(
      this.maxReconnectDelayMs,
      this.baseReconnectDelayMs * 2 ** Math.min(5, this.attempt - 1),
    );
    // ±20% jitter avoids synchronized reconnect storms after relay restarts.
    const jitter = exp * 0.2 * (Math.random() * 2 - 1);
    const delayMs = Math.max(50, Math.round(exp + jitter));
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      this.connect();
    }, delayMs);
    this.reconnectTimer.unref?.();
  }

  private clearReconnectTimer(): void {
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
  }

  private clearPongTimer(): void {
    if (this.pongTimer) {
      clearTimeout(this.pongTimer);
      this.pongTimer = null;
    }
  }

  private clearHeartbeatTimers(): void {
    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
    this.clearPongTimer();
  }

  private clearSocketTimers(): void {
    if (this.handshakeTimer) {
      clearTimeout(this.handshakeTimer);
      this.handshakeTimer = null;
    }
    this.clearHeartbeatTimers();
  }

  private async handleMessage(ws: WebSocket, raw: string): Promise<void> {
    let msg: RelayControlMessage;
    try {
      msg = JSON.parse(raw) as RelayControlMessage;
    } catch {
      return;
    }
    if (msg.type === 'relay.pong') {
      return;
    }
    if (msg.type === 'relay.challenge') {
      const signatureB64 = await signText(
        this.deps.hostSignKeyPair.privateKeyJwk,
        `buddy-relay-host-v1:${this.deps.hostId}:${msg.nonce}`,
      );
      if (this.ws === ws && ws.readyState === 1) {
        ws.send(
          JSON.stringify({
            type: 'relay.host_auth',
            hostId: this.deps.hostId,
            hostSignPub: this.deps.hostSignKeyPair.publicKeyB64,
            signatureB64,
          }),
        );
      }
      return;
    }
    if (msg.type === 'relay.ready') {
      if (this.handshakeTimer) {
        clearTimeout(this.handshakeTimer);
        this.handshakeTimer = null;
      }
      this.attempt = 0;
      this.relayVersion = typeof msg.version === 'string' && msg.version.trim() ? msg.version.trim() : undefined;
      this.relayProtocolVersion =
        typeof msg.protocolVersion === 'number' && Number.isFinite(msg.protocolVersion)
          ? msg.protocolVersion
          : 1;
      this.setState('connected');
      this.startHeartbeatLoop(ws);
      return;
    }
    if (msg.type === 'relay.error') {
      this.setState('error', msg.message);
      return;
    }
    if (msg.type === 'relay.client_open') {
      this.openVirtualSocket(msg.clientConnId, msg.remoteIp ?? 'relay');
      return;
    }
    if (msg.type === 'relay.client_close') {
      this.closeVirtualSocket(msg.clientConnId, false);
      return;
    }
    if (msg.type === 'relay.data') {
      const entry = this.virtualSockets.get(msg.clientConnId);
      if (!entry || entry.closed) return;
      for (const handler of entry.messageHandlers) {
        handler(msg.payload);
      }
    }
  }

  private openVirtualSocket(clientConnId: string, remoteIp: string): void {
    this.closeVirtualSocket(clientConnId, false);
    const messageHandlers = new Set<(data: string) => void>();
    const closeHandlers = new Set<() => void>();
    const getTunnelWs = () => this.ws;
    const socket: VirtualRemoteSocket = {
      id: `relay:${clientConnId}`,
      remoteIp,
      transport: 'relay',
      get bufferedAmount() {
        return getTunnelWs()?.bufferedAmount ?? 0;
      },
      send: (data: string, options?: VirtualSocketSendOptions) => {
        if (this.ws?.readyState === 1) {
          const includeDroppable = Boolean(options?.droppable) && this.relayProtocolVersion >= 2;
          this.ws.send(
            JSON.stringify({
              type: 'relay.data',
              clientConnId,
              payload: data,
              ...(includeDroppable ? { droppable: true } : {}),
            }),
          );
        }
      },
      close: (code?: number, reason?: string) => {
        if (this.ws?.readyState === 1) {
          this.ws.send(JSON.stringify({ type: 'relay.client_close', clientConnId, code, reason }));
        }
        this.closeVirtualSocket(clientConnId, false);
      },
      onMessage: (handler) => {
        messageHandlers.add(handler);
      },
      onClose: (handler) => {
        closeHandlers.add(handler);
      },
    };

    this.virtualSockets.set(clientConnId, { socket, messageHandlers, closeHandlers, closed: false });
    this.deps.onVirtualSocket(socket);
  }

  private closeVirtualSocket(clientConnId: string, notifyRelay: boolean): void {
    const entry = this.virtualSockets.get(clientConnId);
    if (!entry || entry.closed) return;
    entry.closed = true;
    this.virtualSockets.delete(clientConnId);
    if (notifyRelay && this.ws?.readyState === 1) {
      this.ws.send(JSON.stringify({ type: 'relay.client_close', clientConnId }));
    }
    for (const handler of entry.closeHandlers) {
      handler();
    }
  }

  private closeAllVirtualSockets(): void {
    for (const id of [...this.virtualSockets.keys()]) {
      this.closeVirtualSocket(id, false);
    }
  }
}

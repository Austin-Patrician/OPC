import { signText, type SerializedSigningKeyPair } from '@opc/remote-protocol';

export interface VirtualRemoteSocket {
  readonly id: string;
  readonly remoteIp: string;
  readonly bufferedAmount: number;
  send(data: string): void;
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
  onStateChanged: (state: RelayState, error?: string, info?: { version?: string }) => void;
}

type RelayControlMessage =
  | { type: 'relay.challenge'; nonce: string }
  | { type: 'relay.ready'; version?: string; protocolVersion?: number }
  | { type: 'relay.client_open'; clientConnId: string; remoteIp?: string }
  | { type: 'relay.client_close'; clientConnId: string }
  | { type: 'relay.data'; clientConnId: string; payload: string }
  | { type: 'relay.error'; message: string };

/**
 * Outbound encrypted-frame relay client (Phase 2).
 *
 * Opens a single outbound WSS connection to a stateless Buddy Relay server so
 * Android clients on 4G/5G can reach a desktop behind NAT without port-forwarding.
 * The relay only forwards opaque E2EE envelopes and never sees plaintext frames.
 */
export class RelayTunnelClient {
  private ws: WebSocket | null = null;
  private stopped = false;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private attempt = 0;
  private state: RelayState = 'disabled';
  private lastError: string | undefined;
  private relayVersion: string | undefined;
  private readonly virtualSockets = new Map<
    string,
    {
      socket: VirtualRemoteSocket;
      messageHandlers: Set<(data: string) => void>;
      closeHandlers: Set<() => void>;
      closed: boolean;
    }
  >();

  constructor(private readonly deps: RelayTunnelClientDeps) {}

  getStatus(): { state: RelayState; error?: string; version?: string } {
    return {
      state: this.state,
      ...(this.lastError ? { error: this.lastError } : {}),
      ...(this.relayVersion ? { version: this.relayVersion } : {}),
    };
  }

  start(): void {
    this.stopped = false;
    this.attempt = 0;
    this.connect();
  }

  reconnectNow(): void {
    if (this.stopped) return;
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    this.attempt = 0;
    try {
      this.ws?.close();
    } catch {
      // Ignore close error.
    }
    this.connect();
  }

  stop(): void {
    this.stopped = true;
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    this.closeAllVirtualSockets();
    try {
      this.ws?.close();
    } catch {
      // Ignore close error.
    }
    this.ws = null;
    this.relayVersion = undefined;
    this.setState('disabled');
  }

  private setState(state: RelayState, error?: string): void {
    this.state = state;
    this.lastError = error;
    this.deps.onStateChanged(state, error, this.relayVersion ? { version: this.relayVersion } : undefined);
  }

  private connect(): void {
    if (this.stopped) return;
    this.setState('connecting');
    const url = `${this.deps.relayUrl.replace(/\/+$/, '')}/host?hostId=${encodeURIComponent(this.deps.hostId)}`;
    let ws: WebSocket;
    try {
      ws = new globalThis.WebSocket(url);
    } catch (error) {
      this.setState('error', error instanceof Error ? error.message : String(error));
      this.scheduleReconnect();
      return;
    }
    this.ws = ws;

    ws.addEventListener('message', (event) => {
      if (this.ws !== ws) return;
      void this.handleMessage(ws, String(event.data ?? ''));
    });
    ws.addEventListener('error', () => {
      if (this.ws !== ws) return;
      this.setState('error', '无法连接到中继服务');
    });
    ws.addEventListener('close', () => {
      if (this.ws !== ws) return;
      this.ws = null;
      this.closeAllVirtualSockets();
      if (!this.stopped) {
        this.setState('disconnected');
        this.scheduleReconnect();
      }
    });
  }

  private scheduleReconnect(): void {
    if (this.stopped || this.reconnectTimer) return;
    this.attempt += 1;
    const delayMs = Math.min(30_000, 1_500 * 2 ** Math.min(4, this.attempt - 1));
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      this.connect();
    }, delayMs);
    this.reconnectTimer.unref?.();
  }

  private async handleMessage(ws: WebSocket, raw: string): Promise<void> {
    let msg: RelayControlMessage;
    try {
      msg = JSON.parse(raw) as RelayControlMessage;
    } catch {
      return;
    }
    if (msg.type === 'relay.challenge') {
      const signatureB64 = await signText(
        this.deps.hostSignKeyPair.privateKeyJwk,
        `buddy-relay-host-v1:${this.deps.hostId}:${msg.nonce}`,
      );
      if (this.ws === ws && ws.readyState === WebSocket.OPEN) {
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
      this.attempt = 0;
      this.relayVersion = typeof msg.version === 'string' && msg.version.trim() ? msg.version.trim() : undefined;
      this.setState('connected');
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
    const socket: VirtualRemoteSocket = {
      id: `relay:${clientConnId}`,
      remoteIp,
      get bufferedAmount() {
        return 0;
      },
      send: (data: string) => {
        if (this.ws?.readyState === WebSocket.OPEN) {
          this.ws.send(JSON.stringify({ type: 'relay.data', clientConnId, payload: data }));
        }
      },
      close: (code?: number, reason?: string) => {
        if (this.ws?.readyState === WebSocket.OPEN) {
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
    if (notifyRelay && this.ws?.readyState === WebSocket.OPEN) {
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

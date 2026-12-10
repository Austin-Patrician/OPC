import WebSocket, { type RawData } from 'ws';
import { createWsProxyAgent } from '../../network/wsProxyAgent';

export const QQ_INTENT_GROUP_AND_C2C = 1 << 25;

const OP_DISPATCH = 0;
const OP_HEARTBEAT = 1;
const OP_IDENTIFY = 2;
const OP_RESUME = 6;
const OP_RECONNECT = 7;
const OP_INVALID_SESSION = 9;
const OP_HELLO = 10;
const OP_HEARTBEAT_ACK = 11;

const BASE_BACKOFF_MS = 1000;
const MAX_BACKOFF_MS = 30_000;

export interface QQGatewayReadyUser {
  id?: string;
  username?: string;
}

interface QQGatewayPayload {
  op?: number;
  s?: number;
  t?: string;
  d?: Record<string, unknown> & {
    heartbeat_interval?: number;
    session_id?: string;
    user?: QQGatewayReadyUser;
  };
}

export interface QQSocketHooks {
  openUrl: () => Promise<string>;
  getToken: () => Promise<string>;
  onReady: (user?: QQGatewayReadyUser) => void;
  onReconnecting: () => void;
  onError: (message: string) => void;
  onDispatch: (eventType: string, data: Record<string, unknown>) => Promise<void>;
}

/**
 * Lightweight QQ Open Platform Gateway v2 WebSocket client supporting
 * Hello/Heartbeat/Identify, Session Resume (Op 6), Reconnect (Op 7),
 * Invalid Session recovery (Op 9), proxy-from-env, and exponential backoff.
 */
export class QQSocketClient {
  private ws: WebSocket | null = null;
  private heartbeatTimer: ReturnType<typeof setInterval> | null = null;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private stopped = false;
  private attempts = 0;
  private lastSeq: number | null = null;
  private sessionId: string | null = null;
  private canResume = false;
  private awaitAck = false;

  constructor(private readonly hooks: QQSocketHooks) {}

  async start(): Promise<void> {
    this.stopped = false;
    this.attempts = 0;
    this.canResume = false;
    await this.connectOnce();
  }

  stop(): void {
    this.stopped = true;
    this.canResume = false;
    this.sessionId = null;
    this.lastSeq = null;
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    this.teardownSocket();
  }

  private teardownSocket(): void {
    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
    if (this.ws) {
      try {
        this.ws.removeAllListeners();
        if (
          this.ws.readyState === WebSocket.OPEN ||
          this.ws.readyState === WebSocket.CONNECTING
        ) {
          this.ws.terminate();
        }
      } catch {
        // Ignore socket teardown failures.
      }
      this.ws = null;
    }
  }

  private scheduleReconnect(immediate = false): void {
    if (this.stopped || this.reconnectTimer) return;
    this.hooks.onReconnecting();
    const delay = immediate
      ? 250
      : Math.min(
          BASE_BACKOFF_MS * 2 ** this.attempts + Math.floor(Math.random() * 500),
          MAX_BACKOFF_MS,
        );
    if (!immediate) this.attempts += 1;
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      if (this.stopped) return;
      void this.connectOnce().catch((err) => {
        if (this.stopped) return;
        this.hooks.onError(err instanceof Error ? err.message : String(err));
        this.scheduleReconnect();
      });
    }, delay);
    this.reconnectTimer.unref?.();
  }

  private sendJson(ws: WebSocket, payload: Record<string, unknown>): void {
    if (ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify(payload));
    }
  }

  private startHeartbeat(ws: WebSocket, intervalMs: number): void {
    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
    const safeInterval = Math.max(5_000, Math.min(120_000, intervalMs));
    this.awaitAck = false;
    this.heartbeatTimer = setInterval(() => {
      if (this.ws !== ws) return;
      if (this.awaitAck) {
        ws.terminate();
        return;
      }
      this.awaitAck = true;
      this.sendJson(ws, { op: OP_HEARTBEAT, d: this.lastSeq });
    }, safeInterval);
    this.heartbeatTimer.unref?.();
  }

  private async connectOnce(): Promise<void> {
    this.teardownSocket();
    const [url, token] = await Promise.all([this.hooks.openUrl(), this.hooks.getToken()]);
    if (this.stopped) return;

    await new Promise<void>((resolve, reject) => {
      const agent = createWsProxyAgent(url);
      const ws = new WebSocket(url, agent ? { agent } : undefined);
      this.ws = ws;
      let settled = false;

      const finishResolve = () => {
        if (!settled) {
          settled = true;
          resolve();
        }
      };

      const finishReject = (err: Error) => {
        if (!settled) {
          settled = true;
          reject(err);
        }
      };

      ws.on('message', (raw: RawData) => {
        if (this.ws !== ws) return;
        let msg: QQGatewayPayload;
        try {
          msg = JSON.parse(raw.toString('utf8')) as QQGatewayPayload;
        } catch {
          return;
        }

        if (typeof msg.s === 'number' && Number.isFinite(msg.s)) {
          this.lastSeq = msg.s;
        }

        if (msg.op === OP_HELLO) {
          const interval = Number(msg.d?.heartbeat_interval ?? 45_000);
          this.startHeartbeat(ws, interval);

          if (this.canResume && this.sessionId && this.lastSeq !== null) {
            this.sendJson(ws, {
              op: OP_RESUME,
              d: {
                token: `QQBot ${token}`,
                session_id: this.sessionId,
                seq: this.lastSeq,
              },
            });
          } else {
            this.sendJson(ws, {
              op: OP_IDENTIFY,
              d: {
                token: `QQBot ${token}`,
                intents: QQ_INTENT_GROUP_AND_C2C,
                shard: [0, 1],
                properties: {
                  $os: process.platform,
                  $browser: 'buddy',
                  $device: 'buddy',
                },
              },
            });
          }
          return;
        }

        if (msg.op === OP_HEARTBEAT_ACK) {
          this.awaitAck = false;
          return;
        }

        if (msg.op === OP_RECONNECT) {
          this.canResume = true;
          this.teardownSocket();
          this.scheduleReconnect(true);
          return;
        }

        if (msg.op === OP_INVALID_SESSION) {
          this.canResume = false;
          this.sessionId = null;
          this.lastSeq = null;
          const errMsg = 'QQ Gateway 会话校验失败，请检查 AppID、AppSecret 及事件权限是否已开通。';
          this.hooks.onError(errMsg);
          finishReject(new Error(errMsg));
          this.teardownSocket();
          this.scheduleReconnect();
          return;
        }

        if (msg.op === OP_DISPATCH && typeof msg.t === 'string') {
          if (msg.t === 'READY') {
            this.attempts = 0;
            this.canResume = true;
            if (typeof msg.d?.session_id === 'string') {
              this.sessionId = msg.d.session_id;
            }
            this.hooks.onReady(msg.d?.user);
            finishResolve();
            return;
          }

          if (msg.t === 'RESUMED') {
            this.attempts = 0;
            this.canResume = true;
            this.hooks.onReady();
            finishResolve();
            return;
          }

          if (msg.d) {
            void this.hooks.onDispatch(msg.t, msg.d).catch((err) => {
              this.hooks.onError(err instanceof Error ? err.message : String(err));
            });
          }
        }
      });

      ws.on('error', (err) => {
        if (this.ws !== ws) return;
        const message = err instanceof Error ? err.message : String(err);
        this.hooks.onError(message);
        finishReject(err instanceof Error ? err : new Error(message));
      });

      ws.on('close', (code, reason) => {
        if (this.ws !== ws) return;
        this.teardownSocket();
        if (this.stopped) {
          finishResolve();
          return;
        }
        const reasonText = reason?.toString('utf8') || '';
        const err = new Error(
          reasonText
            ? `QQ Gateway 连接断开 (${code}: ${reasonText})`
            : `QQ Gateway 连接断开 (${code})`,
        );
        finishReject(err);
        this.scheduleReconnect();
      });
    });
  }
}

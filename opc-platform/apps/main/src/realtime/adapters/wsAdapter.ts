import WebSocket, { type RawData } from 'ws';
import type { RealtimeSourceSpec } from '@opc/shared/domain';
import { createWsProxyAgent } from '../../network/wsProxyAgent';
import type { RawObservation } from '../extractor';
import { MAX_HTTP_RESPONSE_BYTES } from '../validation';
import {
  createShortHash,
  tryParseJsonText,
  type RealtimeAdapterCallbacks,
  type RealtimeAdapterHandle,
} from './types';

export type WebSocketSourceSpec = Extract<RealtimeSourceSpec, { kind: 'websocket' }>;

function rawDataToString(data: RawData): string {
  if (typeof data === 'string') {
    if (Buffer.byteLength(data, 'utf8') > MAX_HTTP_RESPONSE_BYTES) {
      throw new Error(`WebSocket 消息体超过上限（最多 ${MAX_HTTP_RESPONSE_BYTES} 字节）`);
    }
    return data;
  }
  const buf = Array.isArray(data)
    ? Buffer.concat(data)
    : data instanceof ArrayBuffer
      ? Buffer.from(data)
      : data;
  if (buf.byteLength > MAX_HTTP_RESPONSE_BYTES) {
    throw new Error(`WebSocket 消息体超过上限（最多 ${MAX_HTTP_RESPONSE_BYTES} 字节）`);
  }
  return buf.toString('utf8');
}

function buildWsObservation(text: string, latencyMs?: number): RawObservation {
  const parsed = tryParseJsonText(text, '', 'auto');
  return {
    text,
    ...(parsed.ok ? { json: parsed.value } : {}),
    meta: {
      ...(latencyMs !== undefined ? { latencyMs } : {}),
      length: Buffer.byteLength(text, 'utf8'),
      hash: createShortHash(text),
    },
    observedAt: Date.now(),
  };
}

/** Connects once to a WebSocket endpoint, sends optional subscribe frames, and captures the first message. */
export async function probeWsOnce(
  source: WebSocketSourceSpec,
  timeoutMs = 8_000,
  signal?: AbortSignal,
): Promise<{ raw: RawObservation; preview: string }> {
  return new Promise((resolve, reject) => {
    const startedAt = Date.now();
    const agent = createWsProxyAgent(source.url);
    const ws = new WebSocket(source.url, {
      ...(source.headers ? { headers: source.headers } : {}),
      ...(agent ? { agent } : {}),
      handshakeTimeout: timeoutMs,
    });

    let settled = false;
    const cleanup = () => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
      ws.removeAllListeners();
      try {
        if (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING) {
          ws.close();
        }
      } catch {
        // Ignore teardown errors.
      }
    };

    const fail = (err: Error) => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(err);
    };

    const onAbort = () => fail(new Error('WebSocket 探测已取消'));
    if (signal?.aborted) {
      onAbort();
      return;
    }
    signal?.addEventListener('abort', onAbort, { once: true });

    const timer = setTimeout(() => {
      fail(new Error(`WebSocket 在 ${timeoutMs}ms 内未收到消息`));
    }, timeoutMs);
    timer.unref?.();

    ws.on('open', () => {
      for (const frame of source.subscribeMessages ?? []) {
        ws.send(frame);
      }
    });

    ws.on('message', (data) => {
      if (settled) return;
      try {
        const text = rawDataToString(data);
        const obs = buildWsObservation(text, Date.now() - startedAt);
        settled = true;
        cleanup();
        resolve({ raw: obs, preview: text.slice(0, 600) });
      } catch (err) {
        fail(err instanceof Error ? err : new Error(String(err)));
      }
    });

    ws.on('error', (err) => {
      fail(err instanceof Error ? err : new Error(String(err)));
    });

    ws.on('close', (code, reason) => {
      if (!settled) {
        const msg = reason?.toString('utf8') || '';
        fail(new Error(`WebSocket 在收到首条消息前关闭（code=${code}${msg ? `, reason=${msg}` : ''}）`));
      }
    });
  });
}

/** Maintains a reconnecting WebSocket stream with optional subscribe & heartbeat frames. */
export function startWsAdapter(
  source: WebSocketSourceSpec,
  callbacks: RealtimeAdapterCallbacks,
): RealtimeAdapterHandle {
  const baseMs = source.reconnectBaseMs ?? 2_000;
  const maxMs = source.reconnectMaxMs ?? 60_000;
  let stopped = false;
  let socket: WebSocket | null = null;
  let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  let heartbeatTimer: ReturnType<typeof setInterval> | null = null;
  let consecutiveFailures = 0;

  const clearTimers = () => {
    if (reconnectTimer) {
      clearTimeout(reconnectTimer);
      reconnectTimer = null;
    }
    if (heartbeatTimer) {
      clearInterval(heartbeatTimer);
      heartbeatTimer = null;
    }
  };

  const scheduleReconnect = () => {
    if (stopped) return;
    if (reconnectTimer) clearTimeout(reconnectTimer);
    const exponent = Math.min(Math.max(0, consecutiveFailures - 1), 6);
    const delay = Math.min(baseMs * 2 ** exponent, maxMs);
    reconnectTimer = setTimeout(() => {
      connect();
    }, delay);
    reconnectTimer.unref?.();
  };

  const connect = () => {
    if (stopped) return;
    clearTimers();

    const agent = createWsProxyAgent(source.url);
    const ws = new WebSocket(source.url, {
      ...(source.headers ? { headers: source.headers } : {}),
      ...(agent ? { agent } : {}),
    });
    socket = ws;
    let reportedDisconnectError = false;
    let openAt = Date.now();

    const reportFailureOnce = (error: Error) => {
      if (reportedDisconnectError || stopped) return;
      reportedDisconnectError = true;
      consecutiveFailures += 1;
      void callbacks.onError(error);
    };

    ws.on('open', () => {
      if (stopped || socket !== ws) return;
      consecutiveFailures = 0;
      openAt = Date.now();
      for (const frame of source.subscribeMessages ?? []) {
        ws.send(frame);
      }
      if (source.heartbeatMessage && source.heartbeatIntervalMs) {
        heartbeatTimer = setInterval(() => {
          if (!stopped && ws.readyState === WebSocket.OPEN) {
            ws.send(source.heartbeatMessage!);
          }
        }, source.heartbeatIntervalMs);
        heartbeatTimer.unref?.();
      }
    });

    ws.on('message', (data) => {
      if (stopped || socket !== ws) return;
      try {
        const text = rawDataToString(data);
        void callbacks.onObservation(buildWsObservation(text));
      } catch (err) {
        void callbacks.onError(err instanceof Error ? err : new Error(String(err)));
      }
    });

    ws.on('error', (err) => {
      if (stopped || socket !== ws) return;
      reportFailureOnce(err instanceof Error ? err : new Error(String(err)));
    });

    ws.on('close', (code, reason) => {
      clearTimers();
      if (socket === ws) socket = null;
      if (stopped) return;
      const msg = reason?.toString('utf8') || '';
      reportFailureOnce(
        new Error(
          `WebSocket 连接断开（code=${code}${msg ? `, reason=${msg}` : ''}，存活 ${Date.now() - openAt}ms）`,
        ),
      );
      scheduleReconnect();
    });
  };

  connect();

  return {
    stop: () => {
      stopped = true;
      clearTimers();
      const ws = socket;
      socket = null;
      if (ws) {
        ws.removeAllListeners();
        try {
          if (ws.readyState === WebSocket.CONNECTING) {
            ws.terminate();
          } else if (ws.readyState === WebSocket.OPEN) {
            ws.close(1000, 'flow stopped');
          }
        } catch {
          // Ignore shutdown errors.
        }
      }
    },
  };
}

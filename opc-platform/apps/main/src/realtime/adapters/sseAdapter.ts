import type { RealtimeSourceSpec } from '@opc/shared/domain';
import type { NetworkClient } from '../../network/networkClient';
import type { RawObservation } from '../extractor';
import { MAX_HTTP_RESPONSE_BYTES } from '../validation';
import {
  createShortHash,
  tryParseJsonText,
  type RealtimeAdapterCallbacks,
  type RealtimeAdapterHandle,
} from './types';

export type SseSourceSpec = Extract<RealtimeSourceSpec, { kind: 'sse' }>;

export interface SseAdapterDeps {
  network: NetworkClient;
}

interface ParsedSseEvent {
  eventType: string;
  data: string;
  id?: string;
  retryMs?: number;
}

class SseFrameParser {
  private eventType = '';
  private dataLines: string[] = [];
  private dataBytes = 0;
  private eventId: string | undefined;
  private carry = '';

  push(chunk: string): ParsedSseEvent[] {
    const events: ParsedSseEvent[] = [];
    const text = this.carry + chunk;
    const lines = text.split(/\r\n|\r|\n/);
    this.carry = lines.pop() ?? '';

    for (const line of lines) {
      if (line === '') {
        if (this.dataLines.length > 0) {
          const data = this.dataLines.join('\n');
          events.push({
            eventType: this.eventType || 'message',
            data,
            ...(this.eventId !== undefined ? { id: this.eventId } : {}),
          });
        }
        this.eventType = '';
        this.dataLines = [];
        this.dataBytes = 0;
        continue;
      }

      if (line.startsWith(':')) continue;

      const colonIdx = line.indexOf(':');
      const field = colonIdx === -1 ? line : line.slice(0, colonIdx);
      const rawVal = colonIdx === -1 ? '' : line.slice(colonIdx + 1);
      const value = rawVal.startsWith(' ') ? rawVal.slice(1) : rawVal;

      if (field === 'event') {
        this.eventType = value;
      } else if (field === 'data') {
        this.dataBytes += Buffer.byteLength(value, 'utf8') + 1;
        if (this.dataBytes > MAX_HTTP_RESPONSE_BYTES) {
          this.eventType = '';
          this.dataLines = [];
          this.dataBytes = 0;
          throw new Error(`SSE 事件数据体积超过上限（最多 ${MAX_HTTP_RESPONSE_BYTES} 字节）`);
        }
        this.dataLines.push(value);
      } else if (field === 'id' && !value.includes('\0')) {
        this.eventId = value;
      } else if (field === 'retry' && /^\d+$/.test(value)) {
        const retryVal = Number(value);
        if (Number.isFinite(retryVal)) {
          events.push({ eventType: '__retry__', data: '', retryMs: retryVal });
        }
      }
    }

    return events;
  }
}

function buildSseObservation(
  evt: ParsedSseEvent,
  httpStatus: number,
  latencyMs?: number,
): RawObservation {
  const parsed = tryParseJsonText(evt.data, '', 'auto');
  return {
    text: evt.data,
    ...(parsed.ok ? { json: parsed.value } : {}),
    meta: {
      status: httpStatus,
      ...(latencyMs !== undefined ? { latencyMs } : {}),
      length: Buffer.byteLength(evt.data, 'utf8'),
      hash: createShortHash(evt.data),
      filename: evt.eventType,
      ...(evt.id !== undefined ? { line: evt.id } : {}),
    },
    observedAt: Date.now(),
  };
}

function matchesEventFilter(source: SseSourceSpec, eventType: string): boolean {
  if (!source.eventTypes || source.eventTypes.length === 0) return true;
  return source.eventTypes.includes(eventType);
}

/** Connects once to an SSE stream and captures the first matching event for dry-run validation. */
export async function probeSseOnce(
  source: SseSourceSpec,
  network: NetworkClient,
  timeoutMs = 8_000,
  signal?: AbortSignal,
): Promise<{ raw: RawObservation; preview: string }> {
  const controller = new AbortController();
  const onAbort = () => controller.abort(signal?.reason);
  if (signal?.aborted) throw new Error('SSE 探测已取消');
  signal?.addEventListener('abort', onAbort, { once: true });

  const timer = setTimeout(() => {
    controller.abort(new Error(`SSE 在 ${timeoutMs}ms 内未收到事件`));
  }, timeoutMs);
  timer.unref?.();

  const startedAt = Date.now();
  try {
    const response = await network.fetch(
      source.url,
      {
        method: 'GET',
        headers: {
          Accept: 'text/event-stream',
          ...(source.headers ?? {}),
        },
        signal: controller.signal,
      },
      { purpose: 'tool', timeoutMs },
    );

    if (!response.ok) {
      throw new Error(`SSE 服务端返回状态码 ${response.status}`);
    }
    if (!response.body) {
      throw new Error('SSE 响应不包含流式正文');
    }

    const reader = response.body.getReader();
    const decoder = new TextDecoder('utf-8');
    const parser = new SseFrameParser();

    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (!value) continue;
        const frames = parser.push(decoder.decode(value, { stream: true }));
        for (const frame of frames) {
          if (frame.eventType === '__retry__') continue;
          if (!matchesEventFilter(source, frame.eventType)) continue;
          await reader.cancel().catch(() => undefined);
          return {
            raw: buildSseObservation(frame, response.status, Date.now() - startedAt),
            preview: frame.data.slice(0, 600),
          };
        }
      }
    } finally {
      reader.releaseLock();
    }

    throw new Error('SSE 连接在收到匹配事件前结束');
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', onAbort);
  }
}

/** Maintains a reconnecting Server-Sent Events (SSE) subscription with `Last-Event-ID` support. */
export function startSseAdapter(
  source: SseSourceSpec,
  deps: SseAdapterDeps,
  callbacks: RealtimeAdapterCallbacks,
): RealtimeAdapterHandle {
  const baseMs = source.reconnectBaseMs ?? 2_000;
  const maxMs = source.reconnectMaxMs ?? 60_000;
  let stopped = false;
  let currentAbort: AbortController | null = null;
  let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  let consecutiveFailures = 0;
  let lastEventId: string | undefined;
  let serverRetryHintMs: number | undefined;

  const scheduleReconnect = () => {
    if (stopped) return;
    if (reconnectTimer) clearTimeout(reconnectTimer);
    const exponent = Math.min(Math.max(0, consecutiveFailures - 1), 6);
    const computedDelay = Math.min(baseMs * 2 ** exponent, maxMs);
    const delay =
      consecutiveFailures <= 1 && serverRetryHintMs !== undefined
        ? Math.max(500, Math.min(serverRetryHintMs, maxMs))
        : computedDelay;
    reconnectTimer = setTimeout(() => {
      void connectLoop();
    }, delay);
    reconnectTimer.unref?.();
  };

  const connectLoop = async (): Promise<void> => {
    if (stopped) return;
    const abort = new AbortController();
    currentAbort = abort;

    try {
      const headers: Record<string, string> = {
        Accept: 'text/event-stream',
        ...(source.headers ?? {}),
      };
      if (lastEventId !== undefined) {
        headers['Last-Event-ID'] = lastEventId;
      }

      const response = await deps.network.fetch(
        source.url,
        { method: 'GET', headers, signal: abort.signal },
        { purpose: 'tool' },
      );

      if (!response.ok || !response.body) {
        throw new Error(`SSE 服务端返回状态码 ${response.status}`);
      }

      consecutiveFailures = 0;
      const reader = response.body.getReader();
      const decoder = new TextDecoder('utf-8');
      const parser = new SseFrameParser();

      try {
        while (!stopped) {
          const { done, value } = await reader.read();
          if (done) break;
          if (!value) continue;
          const frames = parser.push(decoder.decode(value, { stream: true }));
          for (const frame of frames) {
            if (stopped) break;
            if (frame.eventType === '__retry__' && frame.retryMs !== undefined) {
              serverRetryHintMs = frame.retryMs;
              continue;
            }
            if (frame.id !== undefined) lastEventId = frame.id;
            if (!matchesEventFilter(source, frame.eventType)) continue;
            await callbacks.onObservation(buildSseObservation(frame, response.status));
          }
        }
      } finally {
        reader.releaseLock();
      }

      if (!stopped) {
        consecutiveFailures += 1;
        await callbacks.onError(new Error('SSE 数据流已断开，准备重连'));
        scheduleReconnect();
      }
    } catch (err) {
      if (stopped || abort.signal.aborted) return;
      consecutiveFailures += 1;
      await callbacks.onError(err instanceof Error ? err : new Error(String(err)));
      scheduleReconnect();
    } finally {
      if (currentAbort === abort) currentAbort = null;
    }
  };

  void connectLoop();

  return {
    stop: () => {
      stopped = true;
      if (reconnectTimer) {
        clearTimeout(reconnectTimer);
        reconnectTimer = null;
      }
      currentAbort?.abort(new Error('sse adapter stopped'));
      currentAbort = null;
    },
  };
}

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

export type HttpSourceSpec = Extract<RealtimeSourceSpec, { kind: 'http' }>;

export interface HttpAdapterDeps {
  network: NetworkClient;
  /** Disables conditional 304 optimization when the flow inspects `meta.status` directly. */
  enableConditionalGet?: boolean;
}

async function readBoundedText(response: Response, maxBytes: number): Promise<string> {
  const lengthHeader = response.headers.get('content-length');
  if (lengthHeader) {
    const parsedLength = Number(lengthHeader);
    if (Number.isFinite(parsedLength) && parsedLength > maxBytes) {
      await response.body?.cancel().catch(() => undefined);
      throw new Error(`HTTP 响应体积超过上限（${parsedLength} > ${maxBytes} 字节）`);
    }
  }

  if (!response.body) {
    return '';
  }

  const reader = response.body.getReader();
  const chunks: Buffer[] = [];
  let total = 0;

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel().catch(() => undefined);
        throw new Error(`HTTP 响应体积超过上限（最多 ${maxBytes} 字节）`);
      }
      chunks.push(Buffer.from(value.buffer, value.byteOffset, value.byteLength));
    }
  } finally {
    reader.releaseLock();
  }

  return Buffer.concat(chunks, total).toString('utf8');
}

function buildHeaders(
  base?: Record<string, string>,
  conditional?: { etag?: string; lastModified?: string },
): Record<string, string> {
  const headers: Record<string, string> = { ...(base ?? {}) };
  if (conditional?.etag && !headers['If-None-Match'] && !headers['if-none-match']) {
    headers['If-None-Match'] = conditional.etag;
  }
  if (conditional?.lastModified && !headers['If-Modified-Since'] && !headers['if-modified-since']) {
    headers['If-Modified-Since'] = conditional.lastModified;
  }
  return headers;
}

async function fetchHttpObservation(
  source: HttpSourceSpec,
  network: NetworkClient,
  signal: AbortSignal,
  conditional?: { etag?: string; lastModified?: string },
): Promise<
  | { kind: 'not_modified'; latencyMs: number; etag?: string; lastModified?: string }
  | { kind: 'observation'; observation: RawObservation; preview: string; etag?: string; lastModified?: string }
> {
  const method = source.method ?? 'GET';
  const startedAt = Date.now();
  const timeoutMs = source.timeoutMs ?? 10_000;
  const response = await network.fetch(
    source.url,
    {
      method,
      headers: buildHeaders(source.headers, method === 'GET' ? conditional : undefined),
      ...(method === 'POST' && source.body !== undefined ? { body: source.body } : {}),
      signal,
    },
    { purpose: 'tool', timeoutMs },
  );

  const etag = response.headers.get('etag') ?? undefined;
  const lastModified = response.headers.get('last-modified') ?? undefined;

  if (response.status === 304 && (conditional?.etag || conditional?.lastModified)) {
    return {
      kind: 'not_modified',
      latencyMs: Math.max(0, Date.now() - startedAt),
      etag,
      lastModified,
    };
  }

  const text = await readBoundedText(response, MAX_HTTP_RESPONSE_BYTES);
  const latencyMs = Math.max(0, Date.now() - startedAt);
  const contentType = response.headers.get('content-type') ?? '';
  const parsed = tryParseJsonText(
    text,
    contentType,
    source.responseType === 'text' ? 'text' : source.responseType === 'json' ? 'json' : 'auto',
  );
  if (!parsed.ok && source.responseType === 'json' && response.ok) {
    throw new Error(parsed.error ?? 'HTTP 响应不是合法 JSON');
  }

  const observation: RawObservation = {
    text,
    ...(parsed.ok ? { json: parsed.value } : {}),
    meta: {
      status: response.status,
      latencyMs,
      length: Buffer.byteLength(text, 'utf8'),
      hash: createShortHash(text),
    },
    observedAt: Date.now(),
  };

  return {
    kind: 'observation',
    observation,
    preview: text.slice(0, 600),
    etag,
    lastModified,
  };
}

/** Executes one bounded HTTP probe against `source` for dry-run verification. */
export async function probeHttpOnce(
  source: HttpSourceSpec,
  network: NetworkClient,
  signal?: AbortSignal,
): Promise<{ raw: RawObservation; preview: string }> {
  const controller = new AbortController();
  const onAbort = () => controller.abort(signal?.reason);
  signal?.addEventListener('abort', onAbort, { once: true });
  try {
    const res = await fetchHttpObservation(source, network, controller.signal);
    if (res.kind !== 'observation') {
      throw new Error('探测未返回响应正文');
    }
    return { raw: res.observation, preview: res.preview };
  } finally {
    signal?.removeEventListener('abort', onAbort);
  }
}

/** Starts a non-overlapping HTTP polling loop with conditional GET & error backoff. */
export function startHttpAdapter(
  source: HttpSourceSpec,
  deps: HttpAdapterDeps,
  callbacks: RealtimeAdapterCallbacks,
): RealtimeAdapterHandle {
  let stopped = false;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let currentAbort: AbortController | null = null;
  let etag: string | undefined;
  let lastModified: string | undefined;
  let consecutiveErrors = 0;

  const scheduleNext = (delayMs: number): void => {
    if (stopped) return;
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => {
      void pollOnce();
    }, delayMs);
    timer.unref?.();
  };

  const pollOnce = async (): Promise<void> => {
    if (stopped) return;
    const abort = new AbortController();
    currentAbort = abort;

    try {
      const conditional =
        deps.enableConditionalGet !== false ? { etag, lastModified } : undefined;
      const result = await fetchHttpObservation(source, deps.network, abort.signal, conditional);
      if (stopped) return;

      consecutiveErrors = 0;
      if (result.etag) etag = result.etag;
      if (result.lastModified) lastModified = result.lastModified;

      if (result.kind === 'observation') {
        await callbacks.onObservation(result.observation);
      } else {
        await callbacks.onNotModified?.({
          checkedAt: Date.now(),
          latencyMs: result.latencyMs,
        });
      }
      scheduleNext(source.intervalMs);
    } catch (err) {
      if (stopped || abort.signal.aborted) return;
      consecutiveErrors += 1;
      const error = err instanceof Error ? err : new Error(String(err));
      await callbacks.onError(error);
      const backoffMs = Math.min(
        source.intervalMs * 2 ** Math.min(consecutiveErrors, 4),
        5 * 60_000,
      );
      scheduleNext(backoffMs);
    } finally {
      if (currentAbort === abort) currentAbort = null;
    }
  };

  scheduleNext(0);

  return {
    stop: () => {
      stopped = true;
      if (timer) {
        clearTimeout(timer);
        timer = null;
      }
      currentAbort?.abort(new Error('adapter stopped'));
      currentAbort = null;
    },
  };
}

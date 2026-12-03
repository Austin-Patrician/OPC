import type { NetworkClient } from '../../network/networkClient';
import {
  DEFAULT_POLL_INTERVAL_MS,
  DEFAULT_TIMEOUT_MS,
  DOWNLOAD_TIMEOUT_MS,
  MAX_DOWNLOAD_REDIRECTS,
  MAX_POLL_TRANSIENT_ERRORS,
  MAX_VIDEO_BYTES,
  REQUEST_TIMEOUT_MS,
  SUBMIT_TIMEOUT_MS,
  VideoGenerationError,
  type VideoGenerationRequest,
  type VideoGenerationResult,
  type VideoImageInput,
} from './videoTypes';

const PRESIGNED_QUERY_KEYS = new Set([
  'x-amz-signature',
  'x-amz-algorithm',
  'x-amz-credential',
  'x-tos-signature',
  'x-tos-algorithm',
  'x-oss-signature',
  'ossaccesskeyid',
  'q-signature',
  'q-sign-algorithm',
  'x-goog-signature',
  'x-goog-algorithm',
  'signature',
]);

const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);

export const POLL_PENDING = Symbol('poll-pending');

export class TransientRequestError extends Error {
  constructor(message: string, cause?: unknown) {
    super(message, cause !== undefined ? { cause } : undefined);
    this.name = 'TransientRequestError';
  }
}

export function isTimeoutError(error: unknown): boolean {
  if (!(error instanceof Error)) return false;
  return error.name === 'TimeoutError' || /timed?\s*out|aborted due to timeout/i.test(error.message);
}

/**
 * Only attaches provider auth headers when downloading from the provider's own origin
 * without object-storage presigned query parameters. Sending `Authorization: Bearer ...`
 * to a presigned S3/TOS/OSS/CDN URL triggers HTTP 400 (`Only one auth mechanism allowed`)
 * and leaks the provider API key to third-party origins.
 */
export function shouldAttachAuthHeaders(targetUrl: string, baseUrl: string): boolean {
  let target: URL;
  let base: URL;
  try {
    target = new URL(targetUrl);
    base = new URL(baseUrl);
  } catch {
    return false;
  }
  if (target.origin !== base.origin) return false;
  for (const key of target.searchParams.keys()) {
    if (PRESIGNED_QUERY_KEYS.has(key.toLowerCase())) {
      return false;
    }
  }
  if (target.searchParams.has('sig') && target.searchParams.has('se')) {
    return false;
  }
  return true;
}

export async function pollUntil<T>(
  req: VideoGenerationRequest,
  step: () => Promise<T | typeof POLL_PENDING>,
  taskId?: string,
): Promise<T> {
  const intervalMs = req.pollIntervalMs ?? DEFAULT_POLL_INTERVAL_MS;
  const timeoutMs = req.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const deadline = Date.now() + timeoutMs;
  let transientErrors = 0;

  while (true) {
    if (req.signal?.aborted) {
      throw new VideoGenerationError('视频生成已取消', {
        stage: 'poll',
        taskId,
        mayBeBilled: Boolean(taskId),
      });
    }
    if (Date.now() > deadline) {
      const suffix = taskId ? ` [taskId=${taskId}]` : '';
      throw new VideoGenerationError(
        `视频生成超时（超过 ${Math.round(timeoutMs / 1000)} 秒）${suffix}`,
        { stage: 'poll', taskId, mayBeBilled: Boolean(taskId) },
      );
    }
    let outcome: T | typeof POLL_PENDING = POLL_PENDING;
    try {
      outcome = await step();
      transientErrors = 0;
    } catch (error) {
      if (error instanceof VideoGenerationError) throw error;
      if (
        error instanceof TransientRequestError &&
        !req.signal?.aborted &&
        transientErrors + 1 < MAX_POLL_TRANSIENT_ERRORS &&
        Date.now() < deadline
      ) {
        transientErrors += 1;
      } else {
        const msg = error instanceof Error ? error.message : String(error);
        const suffix = taskId && !msg.includes(taskId) ? ` [taskId=${taskId}]` : '';
        throw new VideoGenerationError(`${msg}${suffix}`, {
          stage: 'poll',
          taskId,
          mayBeBilled: Boolean(taskId),
          cause: error,
        });
      }
    }
    if (outcome !== POLL_PENDING) return outcome;
    try {
      await sleepWithAbort(intervalMs, req.signal);
    } catch (error) {
      if (error instanceof VideoGenerationError) throw error;
      throw new VideoGenerationError(error instanceof Error ? error.message : String(error), {
        stage: 'poll',
        taskId,
        mayBeBilled: Boolean(taskId),
        cause: error,
      });
    }
  }
}

export async function requestJson(
  network: NetworkClient,
  url: string,
  options: {
    method: 'GET' | 'POST';
    headers: Record<string, string>;
    body?: Record<string, unknown> | FormData;
    signal?: AbortSignal;
    providerId?: string;
    stage?: 'submit' | 'poll';
    timeoutMs?: number;
    extractError?: (payload: Record<string, unknown>) => string | undefined;
  },
): Promise<Record<string, unknown>> {
  const stage = options.stage ?? (options.method === 'POST' ? 'submit' : 'poll');
  const timeoutMs = options.timeoutMs ?? (options.method === 'POST' ? SUBMIT_TIMEOUT_MS : REQUEST_TIMEOUT_MS);
  const signal = combineSignal(options.signal, timeoutMs);
  const isFormData = typeof FormData !== 'undefined' && options.body instanceof FormData;

  let response: Response;
  try {
    response = await network.fetch(
      url,
      {
        method: options.method,
        headers: {
          ...(options.body && !isFormData ? { 'content-type': 'application/json' } : {}),
          ...options.headers,
        },
        ...(options.body
          ? { body: isFormData ? (options.body as FormData) : JSON.stringify(options.body) }
          : {}),
        signal,
      },
      { purpose: 'video', providerId: options.providerId },
    );
  } catch (error) {
    if (options.signal?.aborted) {
      throw new Error('视频生成已取消', { cause: error });
    }
    const msg = error instanceof Error ? error.message : String(error);
    const timedOut = isTimeoutError(error);
    if (stage === 'submit') {
      const detail = timedOut
        ? `提交视频任务超时（超过 ${Math.round(timeoutMs / 1000)} 秒，服务端可能已收到请求）`
        : `提交视频任务网络中断（服务端可能已收到请求）：${msg}`;
      throw new VideoGenerationError(detail, {
        stage: 'submit',
        mayBeBilled: true,
        cause: error,
      });
    }
    const detail = timedOut
      ? `查询视频状态超时（超过 ${Math.round(timeoutMs / 1000)} 秒）`
      : `查询视频状态网络错误：${msg}`;
    throw new TransientRequestError(detail, error);
  }

  const text = await response.text();
  if (!response.ok) {
    let readable = text.slice(0, 300);
    try {
      const parsedErr = asRecord(JSON.parse(text) as unknown);
      const extracted =
        parsedErr && options.extractError
          ? options.extractError(parsedErr)
          : parsedErr
            ? extractStandardErrorMessage(parsedErr)
            : undefined;
      if (extracted) readable = extracted.slice(0, 300);
    } catch {
      // Keep raw text snippet.
    }
    const errText = `视频接口 HTTP ${response.status}: ${readable}`;
    if (stage === 'submit') {
      throw new VideoGenerationError(errText, { stage: 'submit', mayBeBilled: false });
    }
    if (response.status === 429 || response.status >= 500) {
      throw new TransientRequestError(errText);
    }
    throw new Error(errText);
  }
  try {
    const parsed = JSON.parse(text) as unknown;
    return asRecord(parsed) ?? {};
  } catch {
    throw new Error(`视频接口返回的不是 JSON: ${text.slice(0, 200)}`);
  }
}

function extractStandardErrorMessage(payload: Record<string, unknown>): string | undefined {
  const errObj = asRecord(payload.error);
  return asString(errObj?.message) ?? asString(payload.error) ?? asString(payload.message);
}

export async function downloadVideo(
  network: NetworkClient,
  url: string,
  options: {
    headers?: Record<string, string>;
    authBaseUrl?: string;
    signal?: AbortSignal;
    providerId?: string;
    durationSeconds?: number;
    taskId?: string;
  },
): Promise<VideoGenerationResult> {
  const signal = combineSignal(options.signal, DOWNLOAD_TIMEOUT_MS);
  let currentUrl = url;
  let response: Response | undefined;

  for (let hop = 0; hop <= MAX_DOWNLOAD_REDIRECTS; hop += 1) {
    const attachHeaders =
      options.headers &&
      (!options.authBaseUrl || shouldAttachAuthHeaders(currentUrl, options.authBaseUrl))
        ? options.headers
        : undefined;

    try {
      response = await network.fetch(
        currentUrl,
        {
          ...(attachHeaders ? { headers: attachHeaders, redirect: 'manual' as const } : {}),
          signal,
        },
        { purpose: 'video', providerId: options.providerId },
      );
    } catch (error) {
      const safeTarget = formatSafeUrlForError(currentUrl);
      const taskSuffix = options.taskId ? ` [taskId=${options.taskId}]` : '';
      const msg = error instanceof Error ? error.message : String(error);
      throw new VideoGenerationError(`下载生成的视频失败: ${msg} · ${safeTarget}${taskSuffix}`, {
        stage: 'download',
        taskId: options.taskId,
        downloadUrl: safeTarget,
        mayBeBilled: true,
        cause: error,
      });
    }

    if (attachHeaders && REDIRECT_STATUSES.has(response.status)) {
      const location = response.headers.get('location');
      if (location && hop < MAX_DOWNLOAD_REDIRECTS) {
        try {
          currentUrl = new URL(location, currentUrl).href;
          continue;
        } catch {
          // Fall through to non-OK error handling below.
        }
      }
    }
    break;
  }

  const safeTarget = formatSafeUrlForError(currentUrl);
  const taskSuffix = options.taskId ? ` [taskId=${options.taskId}]` : '';

  if (!response || !response.ok) {
    const status = response?.status ?? 0;
    const rawBody = response ? await response.text().catch(() => '') : '';
    const snippet = rawBody.replace(/\s+/g, ' ').trim().slice(0, 300);
    const detail = snippet ? `: ${snippet}` : '';
    throw new VideoGenerationError(
      `下载生成的视频失败: HTTP ${status}${detail} · ${safeTarget}${taskSuffix}`,
      {
        stage: 'download',
        taskId: options.taskId,
        downloadUrl: safeTarget,
        mayBeBilled: true,
      },
    );
  }

  const contentType = (response.headers.get('content-type') ?? '').toLowerCase();
  if (
    contentType.includes('application/json') ||
    contentType.includes('text/html') ||
    contentType.includes('text/plain')
  ) {
    const rawBody = await response.text().catch(() => '');
    const snippet = rawBody.replace(/\s+/g, ' ').trim().slice(0, 300);
    throw new VideoGenerationError(
      `下载生成的视频返回了非视频内容 (${contentType.split(';')[0]})${snippet ? `: ${snippet}` : ''} · ${safeTarget}${taskSuffix}`,
      {
        stage: 'download',
        taskId: options.taskId,
        downloadUrl: safeTarget,
        mayBeBilled: true,
      },
    );
  }

  const contentLength = Number(response.headers.get('content-length') ?? 0);
  if (Number.isFinite(contentLength) && contentLength > MAX_VIDEO_BYTES) {
    throw new VideoGenerationError(
      `生成的视频体积过大（${Math.round(contentLength / (1024 * 1024))} MB），超出 200 MB 上限${taskSuffix}`,
      {
        stage: 'download',
        taskId: options.taskId,
        downloadUrl: safeTarget,
        mayBeBilled: true,
      },
    );
  }
  const bytes = new Uint8Array(await response.arrayBuffer());
  if (bytes.byteLength === 0) {
    throw new VideoGenerationError(`下载的视频内容为空 · ${safeTarget}${taskSuffix}`, {
      stage: 'download',
      taskId: options.taskId,
      downloadUrl: safeTarget,
      mayBeBilled: true,
    });
  }
  if (bytes.byteLength > MAX_VIDEO_BYTES) {
    throw new VideoGenerationError(
      `生成的视频体积过大（${Math.round(bytes.byteLength / (1024 * 1024))} MB），超出 200 MB 上限${taskSuffix}`,
      {
        stage: 'download',
        taskId: options.taskId,
        downloadUrl: safeTarget,
        mayBeBilled: true,
      },
    );
  }
  return {
    bytes,
    mimeType: normalizeVideoMime(response.headers.get('content-type')),
    durationSeconds: options.durationSeconds,
    taskId: options.taskId,
  };
}

export function formatSafeUrlForError(rawUrl: string): string {
  try {
    const parsed = new URL(rawUrl);
    return parsed.search ? `${parsed.origin}${parsed.pathname}?<redacted>` : `${parsed.origin}${parsed.pathname}`;
  } catch {
    return rawUrl.split('?')[0] ?? rawUrl;
  }
}

export function normalizeVideoMime(raw: string | null | undefined): string {
  const lower = (raw ?? '').toLowerCase();
  if (lower.includes('webm')) return 'video/webm';
  return 'video/mp4';
}

export function combineSignal(signal: AbortSignal | undefined, timeoutMs: number): AbortSignal {
  const timeout = AbortSignal.timeout(timeoutMs);
  return signal ? AbortSignal.any([signal, timeout]) : timeout;
}

export function sleepWithAbort(ms: number, signal?: AbortSignal): Promise<void> {
  if (ms <= 0) return Promise.resolve();
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new Error('视频生成已取消'));
      return;
    }
    const timer = setTimeout(() => {
      cleanup();
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      cleanup();
      reject(new Error('视频生成已取消'));
    };
    const cleanup = () => {
      signal?.removeEventListener('abort', onAbort);
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

export function trimBase(baseUrl: string): string {
  return baseUrl.replace(/\/+$/, '');
}

export function toDataUrl(image: VideoImageInput): string {
  return `data:${image.mimeType};base64,${Buffer.from(image.bytes).toString('base64')}`;
}

export function imageExtOf(mimeType: string): string {
  const lower = mimeType.toLowerCase();
  if (lower.includes('jpeg') || lower.includes('jpg')) return 'jpg';
  if (lower.includes('webp')) return 'webp';
  return 'png';
}

export function base64Url(input: string): string {
  return Buffer.from(input, 'utf8').toString('base64url');
}

export function asRecord(value: unknown): Record<string, unknown> | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

export function asString(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim().length > 0 ? value : undefined;
}

export function asNumber(value: unknown): number | undefined {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && value.trim().length > 0) {
    const num = Number(value);
    if (Number.isFinite(num)) return num;
  }
  return undefined;
}

export function asHttpUrl(value: unknown): string | undefined {
  const str = asString(value)?.trim();
  if (!str || !/^https?:\/\//i.test(str)) return undefined;
  try {
    return new URL(str).href;
  } catch {
    return undefined;
  }
}

export function asVideoUrl(value: unknown, baseUrl?: string): string | undefined {
  const absolute = asHttpUrl(value);
  if (absolute) return absolute;
  const str = asString(value)?.trim();
  if (str && str.startsWith('/') && baseUrl) {
    try {
      return new URL(str, baseUrl).href;
    } catch {
      return undefined;
    }
  }
  return undefined;
}

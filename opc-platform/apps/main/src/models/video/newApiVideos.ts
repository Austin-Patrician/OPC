import type { NetworkClient } from '../../network/networkClient';
import {
  asHttpUrl,
  asNumber,
  asRecord,
  asString,
  asVideoUrl,
  combineSignal,
  downloadVideo,
  imageExtOf,
  POLL_PENDING,
  pollUntil,
  requestJson,
  toDataUrl,
  trimBase,
} from './videoTransport';
import {
  DOWNLOAD_TIMEOUT_MS,
  MAX_UPLOAD_MEDIA_BYTES,
  MEAICC_POLL_INTERVAL_MS,
  SUBMIT_TIMEOUT_MS,
  VideoGenerationError,
  type VideoGenerationRequest,
  type VideoGenerationResult,
  type VideoImageInput,
} from './videoTypes';

const MEAICC_MEDIA_BASE_URL = 'https://minioapi.meaicc.com';

const NEW_API_COMPLETED_STATES = new Set([
  'completed',
  'complete',
  'succeeded',
  'success',
  'finished',
  'finish',
  'done',
]);

const NEW_API_FAILED_STATES = new Set([
  'failed',
  'fail',
  'failure',
  'cancelled',
  'canceled',
  'expired',
  'error',
]);

/** Detects meaicc API hosts which follow the `input.media` + MinIO presigned upload protocol. */
export function isMeaiccBaseUrl(baseUrl: string): boolean {
  try {
    const host = new URL(baseUrl).hostname.toLowerCase();
    return host === 'meaicc.com' || host.endsWith('.meaicc.com');
  } catch {
    return false;
  }
}

function isFailedStatusText(state: string): boolean {
  const low = state.trim().toLowerCase();
  return (
    NEW_API_FAILED_STATES.has(low) ||
    low.startsWith('failed') ||
    low.startsWith('error')
  );
}

/**
 * Extracts failure details from New-API / relay payloads, including
 * `"FAILED: reason"` status strings and JSON-encoded `message` wrappers.
 */
export function extractNewApiFailureReason(payload: Record<string, unknown>): string | undefined {
  const rawStatus = asString(payload.status) ?? asString(payload.state);
  if (rawStatus && isFailedStatusText(rawStatus)) {
    const colon = rawStatus.indexOf(':');
    const detail = colon >= 0 ? rawStatus.slice(colon + 1).trim() : '';
    return detail || rawStatus;
  }

  const errObj = asRecord(payload.error);
  const errMsg = asString(errObj?.message) ?? asString(payload.error);
  if (errMsg) return errMsg;

  const failReason = asString(payload.fail_reason);
  if (failReason) return failReason;

  const message = asString(payload.message);
  if (message) {
    try {
      const inner = asRecord(JSON.parse(message) as unknown);
      if (inner) {
        const nested = extractNewApiFailureReason(inner);
        if (nested) return nested;
      }
    } catch {
      // Plain text message; only treat as failure if payload carries an error code or no task id.
    }
    if (asString(payload.code) && !asString(payload.id) && !asString(payload.task_id)) {
      return message;
    }
  }

  const nestedData = asRecord(payload.data);
  if (nestedData) {
    return extractNewApiFailureReason(nestedData);
  }
  return undefined;
}

/**
 * Extracts a downloadable video URL from New-API / One-API and custom relay status payloads.
 * Supports top-level, nested (`data`/`content`/`output`/`result`/`metadata`/`video`), arrays
 * (`data[0]`/`video_urls[0]`/`urls[0]`/`unsigned_urls[0]`), and relays placing CDN URLs in `object`.
 */
export function extractNewApiVideoUrl(
  payload: Record<string, unknown>,
  baseUrl?: string,
): string | undefined {
  const dataList = Array.isArray(payload.data) ? payload.data : [];
  const firstData = asRecord(dataList[0]);
  const dataObj = asRecord(payload.data);
  const contentObj = asRecord(payload.content);
  const outputObj = asRecord(payload.output);
  const resultObj = asRecord(payload.result);
  const metadataObj = asRecord(payload.metadata);
  const videoObj = asRecord(payload.video);

  const containers = [
    payload,
    dataObj,
    firstData,
    contentObj,
    outputObj,
    resultObj,
    metadataObj,
    videoObj,
  ];

  for (const container of containers) {
    if (!container) continue;
    for (const key of ['url', 'video_url', 'result_url', 'download_url'] as const) {
      const candidate = asVideoUrl(container[key], baseUrl);
      if (candidate) return candidate;
    }
  }

  for (const list of [
    payload.urls,
    payload.unsigned_urls,
    payload.video_urls,
    dataObj?.video_urls,
    outputObj?.video_urls,
  ]) {
    if (Array.isArray(list)) {
      const candidate = asVideoUrl(list[0], baseUrl);
      if (candidate) return candidate;
    }
  }

  // Some New-API / relay video adapters place the CDN download URL in `object` instead of `"video"`.
  return asHttpUrl(payload.object) ?? asHttpUrl(dataObj?.object);
}

function extractNewApiVideoDuration(payload: Record<string, unknown>): number | undefined {
  const dataObj = asRecord(payload.data);
  return (
    asNumber(payload.seconds) ??
    asNumber(payload.duration) ??
    asNumber(dataObj?.seconds) ??
    asNumber(dataObj?.duration)
  );
}

async function uploadMeaiccMedia(
  network: NetworkClient,
  image: VideoImageInput,
  role: 'first_frame' | 'last_frame',
  req: VideoGenerationRequest,
): Promise<string> {
  if (image.bytes.byteLength > MAX_UPLOAD_MEDIA_BYTES) {
    throw new VideoGenerationError(
      `参考图体积过大（${(image.bytes.byteLength / (1024 * 1024)).toFixed(1)} MB），超出 meaicc 单文件 10 MB 上限`,
      { stage: 'submit', mayBeBilled: false },
    );
  }
  const filename = `${role}-${Date.now()}.${imageExtOf(image.mimeType)}`;
  const signUrl = `${MEAICC_MEDIA_BASE_URL}/api/get-upload-url?filename=${encodeURIComponent(filename)}`;

  let signPayload: Record<string, unknown>;
  try {
    signPayload = await requestJson(network, signUrl, {
      method: 'GET',
      headers: { authorization: `Bearer ${req.apiKey}` },
      signal: req.signal,
      providerId: req.providerId,
      stage: 'poll',
      extractError: extractNewApiFailureReason,
    });
  } catch (error) {
    if (error instanceof VideoGenerationError) throw error;
    const msg = error instanceof Error ? error.message : String(error);
    throw new VideoGenerationError(`meaicc 参考图获取上传签名失败：${msg}`, {
      stage: 'submit',
      mayBeBilled: false,
      cause: error,
    });
  }

  const uploadUrl = asHttpUrl(signPayload.uploadUrl);
  const viewUrl = asHttpUrl(signPayload.viewUrl);
  if (!uploadUrl || !viewUrl) {
    throw new VideoGenerationError('meaicc 参考图签名接口未返回 uploadUrl 或 viewUrl', {
      stage: 'submit',
      mayBeBilled: false,
    });
  }

  let putResponse: Response;
  try {
    putResponse = await network.fetch(
      uploadUrl,
      {
        method: 'PUT',
        // Presigned MinIO URL already encodes auth in query parameters; never send Authorization header.
        headers: { 'content-type': image.mimeType },
        body: Buffer.from(image.bytes),
        signal: combineSignal(req.signal, DOWNLOAD_TIMEOUT_MS),
      },
      { purpose: 'video', providerId: req.providerId },
    );
  } catch (error) {
    if (req.signal?.aborted) {
      throw new VideoGenerationError('视频生成已取消', { stage: 'submit', mayBeBilled: false, cause: error });
    }
    const msg = error instanceof Error ? error.message : String(error);
    throw new VideoGenerationError(`meaicc 参考图直传失败：${msg}`, {
      stage: 'submit',
      mayBeBilled: false,
      cause: error,
    });
  }

  if (!putResponse.ok) {
    const bodyText = await putResponse.text().catch(() => '');
    const snippet = bodyText.replace(/\s+/g, ' ').trim().slice(0, 200);
    const detail = snippet ? ` (${snippet})` : '';
    throw new VideoGenerationError(
      `meaicc 参考图直传失败：HTTP ${putResponse.status}${detail}`,
      { stage: 'submit', mayBeBilled: false },
    );
  }
  return viewUrl;
}

/**
 * New-API / One-API & compatible relay video protocol (`new-api-videos`).
 * Keeps relay quirks (lenient URL extraction, `FAILED:` status parsing, first/last frame aliases,
 * and meaicc's MinIO direct upload + `input.media` schema) cleanly isolated from strict `openai-videos`.
 */
export async function generateNewApiVideos(
  req: VideoGenerationRequest,
  network: NetworkClient,
): Promise<VideoGenerationResult> {
  const baseUrl = trimBase(req.baseUrl);
  if (!baseUrl) {
    throw new VideoGenerationError('请先填写 New-API / 中转站的 Base URL', {
      stage: 'submit',
      mayBeBilled: false,
    });
  }
  const headers = { authorization: `Bearer ${req.apiKey}` };
  const meaicc = isMeaiccBaseUrl(baseUrl);

  let submitBody: Record<string, unknown>;
  if (meaicc) {
    const firstUrl = req.startImage
      ? await uploadMeaiccMedia(network, req.startImage, 'first_frame', req)
      : undefined;
    const lastUrl = req.endImage
      ? await uploadMeaiccMedia(network, req.endImage, 'last_frame', req)
      : undefined;
    const media: Array<{ type: 'first_frame' | 'last_frame'; url: string }> = [];
    if (firstUrl) media.push({ type: 'first_frame', url: firstUrl });
    if (lastUrl) media.push({ type: 'last_frame', url: lastUrl });

    const parameters: Record<string, unknown> = {
      ...(req.resolution ? { resolution: req.resolution } : {}),
      ...(req.aspectRatio ? { ratio: req.aspectRatio } : {}),
      ...(req.duration ? { duration: req.duration } : {}),
    };

    submitBody = {
      model: req.model,
      input: {
        prompt: req.prompt,
        ...(media.length > 0 ? { media } : {}),
      },
      ...(Object.keys(parameters).length > 0 ? { parameters } : {}),
    };
  } else {
    submitBody = {
      model: req.model,
      prompt: req.prompt,
      ...(req.duration ? { seconds: String(req.duration), duration: req.duration } : {}),
      ...(req.aspectRatio ? { aspect_ratio: req.aspectRatio } : {}),
      ...(req.resolution ? { resolution: req.resolution } : {}),
      ...(req.startImage ? { input_reference: toDataUrl(req.startImage) } : {}),
      ...(req.endImage ? { last_frame_image: toDataUrl(req.endImage) } : {}),
    };
  }

  const submit = await requestJson(network, `${baseUrl}/videos`, {
    method: 'POST',
    headers,
    body: submitBody,
    signal: req.signal,
    providerId: req.providerId,
    stage: 'submit',
    timeoutMs: SUBMIT_TIMEOUT_MS,
    extractError: extractNewApiFailureReason,
  });

  const submitFailure = extractNewApiFailureReason(submit);
  if (submitFailure) {
    throw new VideoGenerationError(`视频生成失败：${submitFailure}`, {
      stage: 'submit',
      mayBeBilled: false,
    });
  }

  const submitData = asRecord(submit.data);
  const taskId =
    asString(submit.id) ??
    asString(submit.task_id) ??
    asString(submitData?.id) ??
    asString(submitData?.task_id);
  const submitState = (asString(submit.status) ?? asString(submitData?.status) ?? '').toLowerCase();
  const directUrl = extractNewApiVideoUrl(submit, baseUrl);
  if (directUrl && (!submitState || NEW_API_COMPLETED_STATES.has(submitState))) {
    return downloadVideo(network, directUrl, {
      headers,
      authBaseUrl: baseUrl,
      signal: req.signal,
      providerId: req.providerId,
      durationSeconds: extractNewApiVideoDuration(submit) ?? req.duration,
      taskId,
    });
  }
  if (!taskId) {
    throw new VideoGenerationError('New-API 视频接口既未返回 task_id/id 也未返回视频 URL', {
      stage: 'submit',
      mayBeBilled: false,
    });
  }

  const pollReq: VideoGenerationRequest =
    meaicc && req.pollIntervalMs === undefined
      ? { ...req, pollIntervalMs: MEAICC_POLL_INTERVAL_MS }
      : req;

  const resolved = await pollUntil(
    pollReq,
    async () => {
      const statusPayload = await requestJson(
        network,
        `${baseUrl}/videos/${encodeURIComponent(taskId)}`,
        {
          method: 'GET',
          headers,
          signal: req.signal,
          providerId: req.providerId,
          stage: 'poll',
          extractError: extractNewApiFailureReason,
        },
      );
      const nestedData = asRecord(statusPayload.data);
      const rawState = asString(statusPayload.status) ?? asString(nestedData?.status) ?? '';
      const state = rawState.toLowerCase();
      if (NEW_API_COMPLETED_STATES.has(state)) {
        const extractedUrl = extractNewApiVideoUrl(statusPayload, baseUrl);
        if (!extractedUrl && meaicc) {
          throw new VideoGenerationError(
            `meaicc 任务已完成但未返回视频地址 [taskId=${taskId}]`,
            { stage: 'download', taskId, mayBeBilled: true },
          );
        }
        const url = extractedUrl ?? `${baseUrl}/videos/${encodeURIComponent(taskId)}/content`;
        return {
          url,
          duration: extractNewApiVideoDuration(statusPayload) ?? req.duration,
        };
      }
      if (isFailedStatusText(rawState)) {
        const failReason = extractNewApiFailureReason(statusPayload) ?? rawState;
        throw new VideoGenerationError(`视频生成失败：${failReason}`, {
          stage: 'poll',
          taskId,
          mayBeBilled: false,
        });
      }
      return POLL_PENDING;
    },
    taskId,
  );

  return downloadVideo(network, resolved.url, {
    headers,
    authBaseUrl: baseUrl,
    signal: req.signal,
    providerId: req.providerId,
    durationSeconds: resolved.duration,
    taskId,
  });
}

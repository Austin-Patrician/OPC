import type { NetworkClient } from '../../network/networkClient';
import { DIRECT_VIDEO_BASE_URLS } from '../videoCatalog';
import {
  asHttpUrl,
  asNumber,
  asRecord,
  asString,
  asVideoUrl,
  downloadVideo,
  POLL_PENDING,
  pollUntil,
  requestJson,
  toDataUrl,
  trimBase,
} from './videoTransport';
import {
  OPENROUTER_POLL_INTERVAL_MS,
  SUBMIT_TIMEOUT_MS,
  VideoGenerationError,
  type VideoGenerationRequest,
  type VideoGenerationResult,
} from './videoTypes';

const OPENROUTER_COMPLETED_STATES = new Set(['completed', 'succeeded', 'success']);
const OPENROUTER_FAILED_STATES = new Set(['failed', 'cancelled', 'canceled', 'expired', 'error']);

interface OpenRouterFrameImage {
  frame_type: 'first_frame' | 'last_frame';
  image_url: { url: string };
}

/**
 * OpenRouter `/api/v1/videos` asynchronous video generation protocol.
 * Supports `frame_images` (`first_frame` / `last_frame` with inline data URLs), `polling_url`,
 * pre-signed `urls[]` (unauthenticated) and `unsigned_urls[]` (authenticated `/content`).
 */
export async function generateOpenRouterVideos(
  req: VideoGenerationRequest,
  network: NetworkClient,
): Promise<VideoGenerationResult> {
  const baseUrl = trimBase(req.baseUrl || DIRECT_VIDEO_BASE_URLS.openrouter!);
  const headers = { authorization: `Bearer ${req.apiKey}` };

  const frameImages: OpenRouterFrameImage[] = [];
  if (req.startImage) {
    frameImages.push({
      frame_type: 'first_frame',
      image_url: { url: toDataUrl(req.startImage) },
    });
  }
  if (req.endImage) {
    frameImages.push({
      frame_type: 'last_frame',
      image_url: { url: toDataUrl(req.endImage) },
    });
  }

  const submit = await requestJson(network, `${baseUrl}/videos`, {
    method: 'POST',
    headers,
    body: {
      model: req.model,
      prompt: req.prompt,
      ...(req.duration ? { duration: req.duration } : {}),
      ...(req.aspectRatio ? { aspect_ratio: req.aspectRatio } : {}),
      ...(req.resolution ? { resolution: req.resolution } : {}),
      ...(req.generateAudio !== undefined ? { generate_audio: req.generateAudio } : {}),
      ...(frameImages.length > 0 ? { frame_images: frameImages } : {}),
    },
    signal: req.signal,
    providerId: req.providerId,
    stage: 'submit',
    timeoutMs: SUBMIT_TIMEOUT_MS,
  });

  const taskId = asString(submit.id);
  const submitState = (asString(submit.status) ?? '').toLowerCase();
  if (OPENROUTER_FAILED_STATES.has(submitState)) {
    const err = asRecord(submit.error);
    throw new VideoGenerationError(
      `OpenRouter 视频生成失败：${asString(err?.message) ?? asString(submit.error) ?? submitState}`,
      { stage: 'submit', taskId, mayBeBilled: false },
    );
  }

  const submitUrls = extractOpenRouterDownloadCandidates(submit, baseUrl, taskId);
  if (submitUrls.length > 0 && (!submitState || OPENROUTER_COMPLETED_STATES.has(submitState))) {
    return downloadWithFallback(network, submitUrls, {
      headers,
      authBaseUrl: baseUrl,
      signal: req.signal,
      providerId: req.providerId,
      durationSeconds: asNumber(submit.duration) ?? req.duration,
      taskId,
    });
  }

  const pollingUrl =
    asVideoUrl(submit.polling_url, baseUrl) ??
    (taskId ? `${baseUrl}/videos/${encodeURIComponent(taskId)}` : undefined);

  if (!pollingUrl) {
    throw new VideoGenerationError('OpenRouter 视频接口未返回 id 或 polling_url', {
      stage: 'submit',
      mayBeBilled: false,
    });
  }

  const pollReq: VideoGenerationRequest =
    req.pollIntervalMs === undefined
      ? { ...req, pollIntervalMs: OPENROUTER_POLL_INTERVAL_MS }
      : req;

  const resolved = await pollUntil(
    pollReq,
    async () => {
      const statusPayload = await requestJson(network, pollingUrl, {
        method: 'GET',
        headers,
        signal: req.signal,
        providerId: req.providerId,
        stage: 'poll',
      });
      const state = (asString(statusPayload.status) ?? '').toLowerCase();
      if (OPENROUTER_COMPLETED_STATES.has(state)) {
        const candidates = extractOpenRouterDownloadCandidates(statusPayload, baseUrl, taskId);
        if (candidates.length === 0) {
          throw new VideoGenerationError(
            `OpenRouter 视频任务已完成但未返回下载地址${taskId ? ` [taskId=${taskId}]` : ''}`,
            { stage: 'download', taskId, mayBeBilled: true },
          );
        }
        return {
          candidates,
          duration: asNumber(statusPayload.duration) ?? req.duration,
        };
      }
      if (OPENROUTER_FAILED_STATES.has(state)) {
        const err = asRecord(statusPayload.error);
        throw new VideoGenerationError(
          `OpenRouter 视频生成失败：${asString(err?.message) ?? asString(statusPayload.error) ?? state}`,
          { stage: 'poll', taskId, mayBeBilled: false },
        );
      }
      return POLL_PENDING;
    },
    taskId,
  );

  return downloadWithFallback(network, resolved.candidates, {
    headers,
    authBaseUrl: baseUrl,
    signal: req.signal,
    providerId: req.providerId,
    durationSeconds: resolved.duration,
    taskId,
  });
}

/**
 * Extracts ordered download candidates from an OpenRouter video status response:
 * 1. `urls[0]` (pre-signed provider storage URL — downloaded without Bearer auth)
 * 2. `unsigned_urls[0]` (authenticated OpenRouter `/content` proxy URL)
 * 3. Fallback `${baseUrl}/videos/${taskId}/content` when taskId is present.
 */
export function extractOpenRouterDownloadCandidates(
  payload: Record<string, unknown>,
  baseUrl: string,
  taskId?: string,
): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  const push = (candidate: string | undefined) => {
    if (candidate && !seen.has(candidate)) {
      seen.add(candidate);
      out.push(candidate);
    }
  };

  if (Array.isArray(payload.urls)) {
    for (const entry of payload.urls) {
      push(asHttpUrl(entry));
    }
  }
  if (Array.isArray(payload.unsigned_urls)) {
    for (const entry of payload.unsigned_urls) {
      push(asVideoUrl(entry, baseUrl));
    }
  }
  push(asVideoUrl(payload.url, baseUrl));
  push(asVideoUrl(payload.video_url, baseUrl));
  if (taskId) {
    push(`${baseUrl}/videos/${encodeURIComponent(taskId)}/content`);
  }
  return out;
}

async function downloadWithFallback(
  network: NetworkClient,
  candidates: readonly string[],
  options: {
    headers: Record<string, string>;
    authBaseUrl: string;
    signal?: AbortSignal;
    providerId?: string;
    durationSeconds?: number;
    taskId?: string;
  },
): Promise<VideoGenerationResult> {
  let lastError: unknown;
  for (let i = 0; i < candidates.length; i += 1) {
    try {
      return await downloadVideo(network, candidates[i]!, options);
    } catch (error) {
      lastError = error;
      if (options.signal?.aborted) throw error;
    }
  }
  throw lastError;
}

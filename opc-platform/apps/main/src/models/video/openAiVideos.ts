import type { NetworkClient } from '../../network/networkClient';
import { DIRECT_VIDEO_BASE_URLS } from '../videoCatalog';
import {
  asNumber,
  asRecord,
  asString,
  asVideoUrl,
  downloadVideo,
  imageExtOf,
  POLL_PENDING,
  pollUntil,
  requestJson,
  trimBase,
} from './videoTransport';
import {
  SUBMIT_TIMEOUT_MS,
  VideoGenerationError,
  type VideoGenerationRequest,
  type VideoGenerationResult,
} from './videoTypes';

const OPENAI_COMPLETED_STATES = new Set(['completed', 'succeeded']);
const OPENAI_FAILED_STATES = new Set(['failed', 'cancelled', 'canceled', 'expired', 'error']);

/**
 * Maps normalized aspect ratio & resolution hints to OpenAI `/v1/videos` `size` (`WIDTHxHEIGHT`).
 * Official Sora endpoints accept explicit pixel dimensions such as `1280x720` / `720x1280`.
 */
export function resolveOpenAiVideoSize(
  aspectRatio?: string,
  resolution?: string,
): string | undefined {
  const ratio = aspectRatio?.trim();
  const res = resolution?.trim().toLowerCase();
  if (!ratio && !res) return undefined;

  const high = res === '1080p';
  const low = res === '480p';
  switch (ratio) {
    case '9:16':
      return high ? '1080x1920' : low ? '480x854' : '720x1280';
    case '1:1':
      return high ? '1080x1080' : low ? '480x480' : '720x720';
    case '4:3':
      return high ? '1440x1080' : low ? '640x480' : '960x720';
    case '3:4':
      return high ? '1080x1440' : low ? '480x640' : '720x960';
    case '21:9':
      return high ? '1792x1024' : '1280x720';
    case '16:9':
    default:
      if (!ratio && !res) return undefined;
      return high ? '1920x1080' : low ? '854x480' : '1280x720';
  }
}

/**
 * Strict OpenAI `/v1/videos` (Sora) protocol implementation.
 * Uses `multipart/form-data` with a binary `input_reference` file when a start image is supplied,
 * polls `GET /v1/videos/{id}`, and fetches the asset from `GET /v1/videos/{id}/content`.
 */
export async function generateOpenAiVideos(
  req: VideoGenerationRequest,
  network: NetworkClient,
): Promise<VideoGenerationResult> {
  const baseUrl = trimBase(req.baseUrl || DIRECT_VIDEO_BASE_URLS['openai-video']!);
  const headers = { authorization: `Bearer ${req.apiKey}` };
  const size = resolveOpenAiVideoSize(req.aspectRatio, req.resolution);

  let submitBody: Record<string, unknown> | FormData;
  if (req.startImage) {
    const form = new FormData();
    form.append('model', req.model);
    form.append('prompt', req.prompt);
    if (req.duration) form.append('seconds', String(req.duration));
    if (size) form.append('size', size);
    const filename = `input-reference.${imageExtOf(req.startImage.mimeType)}`;
    const blob = new Blob([Buffer.from(req.startImage.bytes)], { type: req.startImage.mimeType });
    form.append('input_reference', blob, filename);
    submitBody = form;
  } else {
    submitBody = {
      model: req.model,
      prompt: req.prompt,
      ...(req.duration ? { seconds: String(req.duration) } : {}),
      ...(size ? { size } : {}),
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
  });

  const taskId = asString(submit.id);
  const submitState = (asString(submit.status) ?? '').toLowerCase();
  if (OPENAI_FAILED_STATES.has(submitState)) {
    const err = asRecord(submit.error);
    throw new VideoGenerationError(
      `OpenAI 视频生成失败：${asString(err?.message) ?? asString(submit.error) ?? submitState}`,
      { stage: 'submit', taskId, mayBeBilled: false },
    );
  }

  const directUrl = extractStrictOpenAiUrl(submit, baseUrl);
  if (directUrl && (!submitState || OPENAI_COMPLETED_STATES.has(submitState))) {
    return downloadVideo(network, directUrl, {
      headers,
      authBaseUrl: baseUrl,
      signal: req.signal,
      providerId: req.providerId,
      durationSeconds: asNumber(submit.seconds) ?? req.duration,
      taskId,
    });
  }

  if (!taskId) {
    throw new VideoGenerationError('OpenAI 视频接口既未返回 id 也未返回视频 URL', {
      stage: 'submit',
      mayBeBilled: false,
    });
  }

  const resolved = await pollUntil(
    req,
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
        },
      );
      const state = (asString(statusPayload.status) ?? '').toLowerCase();
      if (OPENAI_COMPLETED_STATES.has(state)) {
        const url =
          extractStrictOpenAiUrl(statusPayload, baseUrl) ??
          `${baseUrl}/videos/${encodeURIComponent(taskId)}/content`;
        return {
          url,
          duration: asNumber(statusPayload.seconds) ?? req.duration,
        };
      }
      if (OPENAI_FAILED_STATES.has(state)) {
        const err = asRecord(statusPayload.error);
        throw new VideoGenerationError(
          `OpenAI 视频生成失败：${asString(err?.message) ?? asString(statusPayload.error) ?? state}`,
          { stage: 'poll', taskId, mayBeBilled: false },
        );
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

function extractStrictOpenAiUrl(
  payload: Record<string, unknown>,
  baseUrl: string,
): string | undefined {
  return asVideoUrl(payload.url, baseUrl) ?? asVideoUrl(payload.video_url, baseUrl);
}

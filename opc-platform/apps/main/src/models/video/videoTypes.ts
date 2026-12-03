export const DEFAULT_POLL_INTERVAL_MS = 4_000;
export const OPENROUTER_POLL_INTERVAL_MS = 10_000;
export const MEAICC_POLL_INTERVAL_MS = 10_000;
export const DEFAULT_TIMEOUT_MS = 1_200_000;
export const REQUEST_TIMEOUT_MS = 60_000;
export const SUBMIT_TIMEOUT_MS = 240_000;
export const DOWNLOAD_TIMEOUT_MS = 180_000;
export const MAX_VIDEO_BYTES = 200 * 1024 * 1024;
export const MAX_UPLOAD_MEDIA_BYTES = 10 * 1024 * 1024;
export const MAX_DOWNLOAD_REDIRECTS = 5;
export const MAX_POLL_TRANSIENT_ERRORS = 5;

export type VideoGenerationFailureStage = 'submit' | 'poll' | 'download';

/** Structured failure carrying remote task metadata so callers can avoid duplicate billed retries. */
export class VideoGenerationError extends Error {
  readonly stage: VideoGenerationFailureStage;
  readonly taskId?: string;
  readonly downloadUrl?: string;
  readonly mayBeBilled: boolean;

  constructor(
    message: string,
    options: {
      stage: VideoGenerationFailureStage;
      taskId?: string;
      downloadUrl?: string;
      mayBeBilled?: boolean;
      cause?: unknown;
    },
  ) {
    super(message, options.cause !== undefined ? { cause: options.cause } : undefined);
    this.name = 'VideoGenerationError';
    this.stage = options.stage;
    this.taskId = options.taskId;
    this.downloadUrl = options.downloadUrl;
    this.mayBeBilled = options.mayBeBilled ?? options.stage === 'download';
  }
}

export interface VideoImageInput {
  bytes: Uint8Array;
  mimeType: string;
}

export interface VideoGenerationRequest {
  baseUrl: string;
  apiKey: string;
  model: string;
  prompt: string;
  protocol?: string;
  providerId?: string;
  startImage?: VideoImageInput;
  endImage?: VideoImageInput;
  duration?: number;
  aspectRatio?: string;
  resolution?: string;
  generateAudio?: boolean;
  negativePrompt?: string;
  signal?: AbortSignal;
  pollIntervalMs?: number;
  timeoutMs?: number;
}

export interface VideoGenerationResult {
  bytes: Uint8Array;
  mimeType: string;
  durationSeconds?: number;
  taskId?: string;
}

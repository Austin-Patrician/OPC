import {
  hasProviderKeyForScope,
  isBatchHttpSpeechProtocol,
  normalizeSpeechProtocol,
  type ModelOption,
  type ProviderConfig,
  type SpeechStreamEvent,
  type SpeechStreamStartInput,
  type SpeechStreamStartResult,
  type SpeechStreamStopResult,
  type SpeechSynthesizeInput,
  type SpeechSynthesizeResult,
  type SpeechTranscribeInput,
  type SpeechTranscribeResult,
} from "@opc/shared/domain";
import type { ModelConfigService } from "./modelConfigService";
import { synthesizeSpeech, transcribeAudio } from "./speech";
import {
  createSpeechStreamAdapter,
  type SpeechStreamAdapter,
} from "./speechStream";
import { resolveProviderBaseUrl } from "./wordless";
import {
  defaultNetworkClient,
  type NetworkClient,
} from "../network/networkClient";
import type { UsageRepository } from "../data/usageRepository";
import crypto from "node:crypto";

type SpeechRole = "asr" | "tts";

interface ResolvedTarget {
  providerId: string;
  modelId: string;
  baseUrl: string;
  apiKey: string;
  /** `ModelOption.api` — selects the wire protocol in `speech.ts` / `speechStream.ts`. */
  protocol: string;
}

interface ActiveStreamSession {
  id: string;
  ownerId: number | string;
  startedAt: number;
  providerId: string;
  modelId: string;
  adapter: SpeechStreamAdapter;
  emit: (event: SpeechStreamEvent) => void;
  closed: boolean;
  stopping?: Promise<SpeechStreamStopResult>;
  hasError: boolean;
  errorMessage?: string;
  audioBytes: number;
}

/**
 * Speech recognition and synthesis for the renderer (microphone / read aloud).
 *
 * Provider resolution mirrors `ImageService`: explicit model → configured
 * default → any configured model of that capability, preferring one that has a
 * key. Credentials never leave the main process; the renderer either sends
 * recorded bytes (batch HTTP / workspace file tool) or streams 16 kHz / 24 kHz
 * PCM16 chunks over IPC to a WebSocket / VAD-chunked stream session.
 */
export class SpeechService {
  private readonly streams = new Map<string, ActiveStreamSession>();

  constructor(
    private readonly models: ModelConfigService,
    private readonly network: NetworkClient = defaultNetworkClient,
    private readonly usage?: UsageRepository,
  ) {}

  transcribe = async (
    input: SpeechTranscribeInput,
  ): Promise<SpeechTranscribeResult> => {
    const resolved = this.resolveTarget("asr", input.modelId, {
      requireBatchHttp: true,
    });
    if ("error" in resolved) return { ok: false, error: resolved.error };

    const startedAt = Date.now();
    try {
      const result = await transcribeAudio({
        baseUrl: resolved.baseUrl,
        apiKey: resolved.apiKey,
        model: resolved.modelId,
        protocol: resolved.protocol,
        providerId: resolved.providerId,
        audio: input.audio,
        mimeType: input.mimeType,
        language: input.language,
        network: this.network,
      });
      this.usage?.recordSafely({
        idempotencyKey: `asr:${crypto.randomUUID()}`,
        startedAt,
        finishedAt: Date.now(),
        capability: "asr",
        operation: "speech transcription",
        origin: "renderer",
        providerId: resolved.providerId,
        modelId: resolved.modelId,
        status: "ok",
        billingUnit: "second",
        billedQuantity: result.seconds ?? 0,
        tokenSource:
          result.seconds === undefined
            ? "provider-duration-missing"
            : "provider",
        costSource: "unpriced",
      });
      return {
        ok: true,
        text: result.text,
        model: resolved.modelId,
        seconds: result.seconds,
      };
    } catch (error) {
      this.usage?.recordSafely({
        idempotencyKey: `asr:${crypto.randomUUID()}`,
        startedAt,
        finishedAt: Date.now(),
        capability: "asr",
        operation: "speech transcription",
        origin: "renderer",
        providerId: resolved.providerId,
        modelId: resolved.modelId,
        status: "error",
        billingUnit: "second",
        tokenSource: "provider-duration-missing",
        costSource: "unpriced",
        error: error instanceof Error ? error.message : String(error),
      });
      return {
        ok: false,
        error: error instanceof Error ? error.message : String(error),
      };
    }
  };

  synthesize = async (
    input: SpeechSynthesizeInput,
  ): Promise<SpeechSynthesizeResult> => {
    const resolved = this.resolveTarget("tts", input.modelId);
    if ("error" in resolved) return { ok: false, error: resolved.error };
    if (!input.text.trim()) return { ok: false, error: "要合成的文本不能为空" };

    const startedAt = Date.now();
    try {
      const result = await synthesizeSpeech({
        baseUrl: resolved.baseUrl,
        apiKey: resolved.apiKey,
        model: resolved.modelId,
        protocol: resolved.protocol,
        providerId: resolved.providerId,
        text: input.text,
        voice: input.voice,
        format: input.format,
        network: this.network,
      });
      this.usage?.recordSafely({
        idempotencyKey: `tts:${crypto.randomUUID()}`,
        startedAt,
        finishedAt: Date.now(),
        capability: "tts",
        operation: "speech synthesis",
        origin: "renderer",
        providerId: resolved.providerId,
        modelId: resolved.modelId,
        status: "ok",
        billingUnit: "character",
        billedQuantity: [...input.text].length,
        tokenSource: "text-length",
        costSource: "unpriced",
      });
      return {
        ok: true,
        bytes: new Uint8Array(result.bytes),
        mimeType: result.mimeType,
        model: resolved.modelId,
      };
    } catch (error) {
      this.usage?.recordSafely({
        idempotencyKey: `tts:${crypto.randomUUID()}`,
        startedAt,
        finishedAt: Date.now(),
        capability: "tts",
        operation: "speech synthesis",
        origin: "renderer",
        providerId: resolved.providerId,
        modelId: resolved.modelId,
        status: "error",
        billingUnit: "character",
        billedQuantity: [...input.text].length,
        tokenSource: "text-length",
        costSource: "unpriced",
        error: error instanceof Error ? error.message : String(error),
      });
      return {
        ok: false,
        error: error instanceof Error ? error.message : String(error),
      };
    }
  };

  /** True when at least one provider owns an ASR model and has credentials. */
  isAsrAvailable = (): boolean => this.isAvailable("asr");

  /** True when at least one enabled ASR model supports batch HTTP file upload. */
  isBatchAsrAvailable = (): boolean =>
    this.models
      .listProviders()
      .some(
        (provider) =>
          hasProviderKeyForScope(provider, "voice") &&
          provider.models.some(
            (model) =>
              isEnabled(model, "asr") && isBatchHttpSpeechProtocol(model.api),
          ),
      );

  /** True when at least one provider owns a TTS model and has credentials. */
  isTtsAvailable = (): boolean => this.isAvailable("tts");

  startStream = async (
    ownerId: number | string,
    input: SpeechStreamStartInput,
    emit: (event: SpeechStreamEvent) => void,
  ): Promise<SpeechStreamStartResult> => {
    const resolved = this.resolveTarget("asr", input.modelId);
    if ("error" in resolved) return { ok: false, error: resolved.error };

    const sessionId = crypto.randomUUID();
    const startedAt = Date.now();
    const session: ActiveStreamSession = {
      id: sessionId,
      ownerId,
      startedAt,
      providerId: resolved.providerId,
      modelId: resolved.modelId,
      adapter: undefined as unknown as SpeechStreamAdapter,
      emit,
      closed: false,
      hasError: false,
      audioBytes: 0,
    };

    const adapter = createSpeechStreamAdapter({
      providerId: resolved.providerId,
      modelId: resolved.modelId,
      protocol: resolved.protocol,
      baseUrl: resolved.baseUrl,
      apiKey: resolved.apiKey,
      language: input.language,
      network: this.network,
      callbacks: {
        onStatus: (status) => {
          if (!session.closed) {
            emit({ sessionId, type: "status", status });
          }
        },
        onPartial: (itemId, text) => {
          if (!session.closed) {
            emit({ sessionId, type: "partial", itemId, text });
          }
        },
        onCommit: (itemId, text) => {
          if (!session.closed) {
            emit({ sessionId, type: "commit", itemId, text });
          }
        },
        onError: (message, fatal) => {
          session.hasError = true;
          session.errorMessage = message;
          if (!session.closed) {
            emit({ sessionId, type: "error", error: message, fatal });
          }
        },
      },
    });
    session.adapter = adapter;

    try {
      await adapter.start();
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.usage?.recordSafely({
        idempotencyKey: `asr-stream:${sessionId}`,
        startedAt,
        finishedAt: Date.now(),
        capability: "asr",
        operation: "speech streaming transcription",
        origin: "renderer",
        providerId: resolved.providerId,
        modelId: resolved.modelId,
        status: "error",
        billingUnit: "second",
        billedQuantity: 0,
        tokenSource: "client-audio-duration",
        costSource: "unpriced",
        error: message,
      });
      return { ok: false, error: message };
    }

    this.streams.set(sessionId, session);
    return {
      ok: true,
      sessionId,
      mode: adapter.mode,
      sampleRate: adapter.sampleRate,
      model: resolved.modelId,
    };
  };

  pushAudio = (sessionId: string, pcm16: Uint8Array): void => {
    const session = this.streams.get(sessionId);
    if (!session || session.closed || pcm16.byteLength === 0) return;
    session.audioBytes += pcm16.byteLength;
    session.adapter.pushAudio(pcm16);
  };

  stopStream = async (sessionId: string): Promise<SpeechStreamStopResult> => {
    const session = this.streams.get(sessionId);
    if (!session) return { ok: true };
    if (session.stopping) return session.stopping;

    session.stopping = (async () => {
      try {
        await session.adapter.stop();
      } catch (error) {
        session.hasError = true;
        session.errorMessage =
          error instanceof Error ? error.message : String(error);
      }
      session.closed = true;
      this.streams.delete(sessionId);

      const bytesPerSecond = session.adapter.sampleRate * 2;
      const totalSeconds =
        session.audioBytes > 0 && bytesPerSecond > 0
          ? Math.round((session.audioBytes / bytesPerSecond) * 10) / 10
          : Math.round(((Date.now() - session.startedAt) / 1000) * 10) / 10;

      this.usage?.recordSafely({
        idempotencyKey: `asr-stream:${session.id}`,
        startedAt: session.startedAt,
        finishedAt: Date.now(),
        capability: "asr",
        operation: "speech streaming transcription",
        origin: "renderer",
        providerId: session.providerId,
        modelId: session.modelId,
        status: session.hasError ? "error" : "ok",
        billingUnit: "second",
        billedQuantity: totalSeconds,
        tokenSource: "client-audio-duration",
        costSource: "unpriced",
        ...(session.errorMessage ? { error: session.errorMessage } : {}),
      });

      session.emit({ sessionId: session.id, type: "ended", totalSeconds });
      return session.hasError
        ? { ok: false, error: session.errorMessage }
        : { ok: true };
    })();

    return session.stopping;
  };

  cancelStream = (sessionId: string): void => {
    const session = this.streams.get(sessionId);
    if (!session) return;
    session.closed = true;
    this.streams.delete(sessionId);
    session.adapter.cancel();
    session.emit({ sessionId: session.id, type: "ended" });
  };

  cancelStreamsForOwner = (ownerId: number | string): void => {
    for (const [id, session] of this.streams.entries()) {
      if (session.ownerId === ownerId) this.cancelStream(id);
    }
  };

  getStreamOwnerId = (sessionId: string): number | string | undefined =>
    this.streams.get(sessionId)?.ownerId;

  disposeAllStreams = (): void => {
    for (const id of [...this.streams.keys()]) {
      this.cancelStream(id);
    }
  };

  private isAvailable(role: SpeechRole): boolean {
    return this.models
      .listProviders()
      .some(
        (provider) =>
          hasProviderKeyForScope(provider, "voice") &&
          provider.models.some((model) => isEnabled(model, role)),
      );
  }

  private resolveTarget(
    role: SpeechRole,
    requestedModelId?: string,
    options: { requireBatchHttp?: boolean } = {},
  ): ResolvedTarget | { error: string } {
    const providers = this.models.listProviders();
    const defaults = this.models.getDefaults()[role];
    const matchesProtocol = (model: ModelOption) =>
      !options.requireBatchHttp || isBatchHttpSpeechProtocol(model.api);
    const owns = (provider: ProviderConfig) =>
      provider.models.some((model) => isEnabled(model, role) && matchesProtocol(model));

    const explicit = requestedModelId
      ? providers.find((provider) =>
          provider.models.some(
            (model) => model.id === requestedModelId && isEnabled(model, role),
          ),
        )
      : undefined;

    const isRealtimeOnlyDefault = (() => {
      if (!options.requireBatchHttp || requestedModelId || !defaults) return false;
      const dp = providers.find((provider) => provider.id === defaults.providerId);
      const dm = dp?.models.find((model) => model.id === defaults.modelId);
      return Boolean(
        dp &&
          hasProviderKeyForScope(dp, "voice") &&
          dm &&
          isEnabled(dm, role) &&
          !isBatchHttpSpeechProtocol(dm.api),
      );
    })();

    // Prefer a provider that can actually authenticate: the catalog may list a
    // voice provider before its key has been entered.
    const fallbackProvider =
      providers.find(
        (provider) => hasProviderKeyForScope(provider, "voice") && owns(provider),
      ) ?? providers.find(owns);

    const providerId =
      explicit?.id ??
      (isRealtimeOnlyDefault ? fallbackProvider?.id : defaults?.providerId) ??
      fallbackProvider?.id;
    const modelId =
      requestedModelId ??
      (!isRealtimeOnlyDefault && providerId === defaults?.providerId
        ? defaults?.modelId
        : undefined) ??
      providers
        .find((provider) => provider.id === providerId)
        ?.models.find((model) => isEnabled(model, role) && matchesProtocol(model))
        ?.id;

    if (!providerId || !modelId) {
      if (isRealtimeOnlyDefault && defaults) {
        return {
          error: `当前默认识别模型 ${defaults.modelId} 仅支持实时流式语音，文件转写请同时在 Voice 页启用一个支持文件转写的模型（如 Xiaomi MiMo 或 Whisper）`,
        };
      }
      const label = role === "asr" ? "语音识别" : "语音合成";
      return { error: `请先添加并选择一个${label}模型（设置 → 模型 → Voice）` };
    }

    const provider = providers.find((entry) => entry.id === providerId);
    if (!provider || !hasProviderKeyForScope(provider, "voice"))
      return { error: `请先在 Voice 页配置 ${providerId} 的凭证` };

    const model = provider.models.find((entry) => entry.id === modelId);
    if (!model || !isEnabled(model, role)) {
      return { error: `所选语音模型 ${modelId} 未启用（设置 → 模型 → Voice）` };
    }
    if (options.requireBatchHttp && !isBatchHttpSpeechProtocol(model.api)) {
      return {
        error: `所选语音模型 ${modelId} 仅支持实时流式语音，不支持整段文件转写`,
      };
    }

    const apiKey = this.models.readKey(providerId, "voice");
    if (!apiKey)
      return {
        error: `${providerId} 没有可用的 API Key（OAuth 凭证不支持语音接口）`,
      };

    const protocol = normalizeSpeechProtocol(model.api);
    const rawBase =
      provider.baseUrl ||
      DEFAULT_BASE_URLS[protocol] ||
      DEFAULT_BASE_URLS["xiaomi-audio"]!;

    return {
      providerId,
      modelId,
      baseUrl: resolveProviderBaseUrl(providerId, rawBase, protocol),
      apiKey,
      protocol,
    };
  }
}

/** A stored row is not enough: the Voice page's explicit switch must be on. */
function isEnabled(model: ModelOption, role: SpeechRole): boolean {
  return model.capability === role && model.voiceEnabled === true;
}

const DEFAULT_BASE_URLS: Record<string, string> = {
  "volcengine-sauc-asr": "https://openspeech.bytedance.com",
  "dashscope-realtime-asr": "https://dashscope.aliyuncs.com/api/v1",
  "dashscope-funasr-realtime": "https://dashscope.aliyuncs.com/api/v1",
  "openai-realtime-asr": "https://api.openai.com/v1",
  "xiaomi-audio": "https://api.xiaomimimo.com/v1",
  "openai-audio": "https://api.openai.com/v1",
};

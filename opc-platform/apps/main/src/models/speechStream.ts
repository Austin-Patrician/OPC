import crypto from 'node:crypto';
import zlib from 'node:zlib';
import WebSocket, { type RawData } from 'ws';
import {
  normalizeSpeechProtocol,
  speechProtocolMode,
  type SpeechLanguage,
  type SpeechProtocol,
  type SpeechStreamMode,
} from '@opc/shared/domain';
import type { NetworkClient } from '../network/networkClient';
import { createWsProxyAgent } from '../network/wsProxyAgent';
import { transcribeAudio } from './speech';

export const DEFAULT_PCM_SAMPLE_RATE = 16_000;
export const OPENAI_REALTIME_SAMPLE_RATE = 24_000;

const WS_HANDSHAKE_TIMEOUT_MS = 12_000;
const WS_FLUSH_TIMEOUT_MS = 2_800;

export interface SpeechStreamAdapterCallbacks {
  onStatus: (status: 'connecting' | 'listening' | 'flushing') => void;
  onPartial: (itemId: string, text: string) => void;
  onCommit: (itemId: string, text: string) => void;
  onError: (message: string, fatal: boolean) => void;
}

export interface SpeechStreamAdapter {
  readonly mode: SpeechStreamMode;
  readonly sampleRate: number;
  start(): Promise<void>;
  pushAudio(pcm16: Uint8Array): void;
  stop(): Promise<void>;
  cancel(): void;
}

export interface CreateSpeechStreamAdapterInput {
  providerId: string;
  modelId: string;
  protocol: string | undefined;
  baseUrl: string;
  apiKey: string;
  language?: SpeechLanguage;
  network?: NetworkClient;
  callbacks: SpeechStreamAdapterCallbacks;
}

export function streamSampleRateForProtocol(protocol: string | undefined): number {
  return normalizeSpeechProtocol(protocol) === 'openai-realtime-asr'
    ? OPENAI_REALTIME_SAMPLE_RATE
    : DEFAULT_PCM_SAMPLE_RATE;
}

export function createSpeechStreamAdapter(
  input: CreateSpeechStreamAdapterInput,
): SpeechStreamAdapter {
  const protocol = normalizeSpeechProtocol(input.protocol);
  switch (protocol) {
    case 'volcengine-sauc-asr':
      return new VolcengineSaucAdapter(input);
    case 'dashscope-realtime-asr':
    case 'openai-realtime-asr':
      return new OpenAiCompatibleRealtimeAdapter({ ...input, protocol });
    case 'dashscope-funasr-realtime':
      return new FunAsrRealtimeAdapter(input);
    case 'xiaomi-audio':
    case 'openai-audio':
    default:
      return new VadChunkedHttpAdapter(input, protocol);
  }
}

/** Derives a clean `ws(s)://` endpoint from a stored provider HTTP or WS base URL. */
export function resolveSpeechWsUrl(
  protocol: SpeechProtocol,
  rawBaseUrl: string,
  modelId: string,
): string {
  const trimmed = rawBaseUrl.trim();
  let url: URL;
  try {
    url = new URL(trimmed);
  } catch {
    throw new Error(`语音接口地址无效：${trimmed || '（空）'}`);
  }
  if (url.protocol === 'https:') url.protocol = 'wss:';
  else if (url.protocol === 'http:') url.protocol = 'ws:';
  else if (url.protocol !== 'wss:' && url.protocol !== 'ws:') {
    throw new Error(`不支持的语音协议头：${url.protocol}`);
  }

  const cleanModel = stripModelQuery(modelId);

  switch (protocol) {
    case 'dashscope-realtime-asr': {
      if (!url.pathname.includes('/api-ws/')) {
        url.pathname = '/api-ws/v1/realtime';
      }
      if (!url.searchParams.has('model')) {
        url.searchParams.set('model', cleanModel);
      }
      return url.toString();
    }
    case 'dashscope-funasr-realtime': {
      if (!url.pathname.includes('/api-ws/')) {
        url.pathname = '/api-ws/v1/inference';
      }
      return url.toString();
    }
    case 'openai-realtime-asr': {
      if (!url.pathname.endsWith('/realtime')) {
        const cleanPath = url.pathname.replace(/\/+$/, '');
        url.pathname = cleanPath && cleanPath !== '/' ? `${cleanPath}/realtime` : '/v1/realtime';
      }
      if (!url.searchParams.has('intent')) {
        url.searchParams.set('intent', 'transcription');
      }
      return url.toString();
    }
    case 'volcengine-sauc-asr': {
      const cleanPath = url.pathname.replace(/\/+$/, '');
      if (!cleanPath) {
        url.pathname = '/api/v3/sauc/bigmodel_async';
      }
      return url.toString();
    }
    default:
      return url.toString();
  }
}

function stripModelQuery(modelId: string): string {
  const idx = modelId.indexOf('?');
  return (idx >= 0 ? modelId.slice(0, idx) : modelId).trim();
}

function openWebSocket(url: string, headers: Record<string, string>): Promise<WebSocket> {
  return new Promise<WebSocket>((resolve, reject) => {
    const agent = createWsProxyAgent(url);
    const ws = new WebSocket(url, {
      headers,
      ...(agent ? { agent } : {}),
    });
    let settled = false;
    const timeout = setTimeout(() => {
      if (settled) return;
      settled = true;
      ws.terminate();
      reject(new Error('语音流连接超时，请检查网络或代理设置'));
    }, WS_HANDSHAKE_TIMEOUT_MS);

    const finishError = (err: Error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      ws.terminate();
      reject(err);
    };

    ws.once('open', () => {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      resolve(ws);
    });

    ws.once('unexpected-response', (_req, res) => {
      const chunks: Buffer[] = [];
      res.on('data', (chunk: Buffer) => chunks.push(chunk));
      res.on('end', () => {
        const body = Buffer.concat(chunks).toString('utf8').trim();
        finishError(
          new Error(
            `语音流握手失败 HTTP ${res.statusCode ?? 0}${body ? `: ${body.slice(0, 240)}` : ''}`,
          ),
        );
      });
      res.once('error', () => {
        finishError(new Error(`语音流握手失败 HTTP ${res.statusCode ?? 0}`));
      });
    });

    ws.once('error', (error) => {
      finishError(error instanceof Error ? error : new Error(String(error)));
    });
  });
}

function rawDataToBuffer(data: RawData): Buffer {
  if (Buffer.isBuffer(data)) return data;
  if (Array.isArray(data)) return Buffer.concat(data);
  return Buffer.from(data);
}

/** ── 1. DashScope Qwen3-ASR & OpenAI Realtime Adapter ───────────────────── */

class OpenAiCompatibleRealtimeAdapter implements SpeechStreamAdapter {
  readonly mode: SpeechStreamMode = 'realtime';
  readonly sampleRate: number;
  private readonly protocol: 'dashscope-realtime-asr' | 'openai-realtime-asr';
  private ws: WebSocket | null = null;
  private cancelled = false;
  private stopping = false;
  private sessionConfigured = false;
  private pendingAudio: Buffer[] = [];
  private partialByItem = new Map<string, string>();
  private committedItems = new Set<string>();
  private stopResolve: (() => void) | null = null;
  private stopDrainTimer: ReturnType<typeof setTimeout> | null = null;
  private fallbackItemCounter = 0;

  constructor(
    private readonly input: CreateSpeechStreamAdapterInput & {
      protocol: 'dashscope-realtime-asr' | 'openai-realtime-asr';
    },
  ) {
    this.protocol = input.protocol;
    this.sampleRate = streamSampleRateForProtocol(input.protocol);
  }

  async start(): Promise<void> {
    this.input.callbacks.onStatus('connecting');
    const url = resolveSpeechWsUrl(this.protocol, this.input.baseUrl, this.input.modelId);
    const headers: Record<string, string> = {
      Authorization: `Bearer ${this.input.apiKey}`,
    };
    if (this.protocol === 'openai-realtime-asr') {
      headers['OpenAI-Beta'] = 'realtime=v1';
    }

    const ws = await openWebSocket(url, headers);
    if (this.cancelled) {
      ws.close();
      return;
    }
    this.ws = ws;

    ws.on('message', (data) => {
      this.handleMessage(data);
    });
    ws.on('error', (error) => {
      if (this.cancelled) return;
      this.input.callbacks.onError(error instanceof Error ? error.message : String(error), true);
      this.finishStopWait();
    });
    ws.on('close', () => {
      this.flushUncommittedPartials();
      this.finishStopWait();
    });

    // DashScope accepts session.update immediately upon opening; OpenAI Beta waits for
    // transcription_session.created, or configures after brief fallback if proxy omits it.
    if (this.protocol === 'dashscope-realtime-asr') {
      this.sendSessionUpdate();
    } else {
      const initFallback = setTimeout(() => {
        if (!this.cancelled && !this.sessionConfigured) this.sendSessionUpdate();
      }, 150);
      initFallback.unref?.();
    }

    this.flushPendingAudio();
    this.input.callbacks.onStatus('listening');
  }

  pushAudio(pcm16: Uint8Array): void {
    if (this.cancelled || this.stopping || pcm16.byteLength === 0) return;
    const copy = Buffer.from(pcm16);
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) {
      this.pendingAudio.push(copy);
      return;
    }
    this.sendJson({
      event_id: `evt_${crypto.randomUUID()}`,
      type: 'input_audio_buffer.append',
      audio: copy.toString('base64'),
    });
  }

  async stop(): Promise<void> {
    if (this.cancelled) return;
    this.stopping = true;
    this.input.callbacks.onStatus('flushing');
    const ws = this.ws;
    if (!ws || ws.readyState !== WebSocket.OPEN) {
      this.flushUncommittedPartials();
      return;
    }

    this.flushPendingAudio();
    this.sendJson({
      event_id: `evt_${crypto.randomUUID()}`,
      type: 'input_audio_buffer.commit',
    });
    if (this.protocol === 'dashscope-realtime-asr') {
      this.sendJson({
        event_id: `evt_${crypto.randomUUID()}`,
        type: 'session.finish',
      });
    }

    await new Promise<void>((resolve) => {
      this.stopResolve = resolve;
      const hardTimeout = setTimeout(() => {
        this.flushUncommittedPartials();
        this.finishStopWait();
      }, WS_FLUSH_TIMEOUT_MS);
      hardTimeout.unref?.();

      // If nothing unfinalized is in flight after commit, settle soon after trailing events.
      this.scheduleIdleStopDrain(550);
    });

    this.closeSocket();
  }

  cancel(): void {
    this.cancelled = true;
    this.pendingAudio = [];
    this.finishStopWait();
    this.closeSocket();
  }

  private sendSessionUpdate(): void {
    if (this.sessionConfigured || !this.ws || this.ws.readyState !== WebSocket.OPEN) return;
    this.sessionConfigured = true;
    const lang = this.input.language && this.input.language !== 'auto' ? this.input.language : undefined;
    const cleanModel = stripModelQuery(this.input.modelId);

    if (this.protocol === 'dashscope-realtime-asr') {
      this.sendJson({
        event_id: `evt_${crypto.randomUUID()}`,
        type: 'session.update',
        session: {
          modalities: ['text'],
          input_audio_format: 'pcm',
          sample_rate: this.sampleRate,
          input_audio_transcription: lang ? { language: lang } : {},
          turn_detection: {
            type: 'server_vad',
            threshold: 0.2,
            silence_duration_ms: 450,
          },
        },
      });
      return;
    }

    this.sendJson({
      event_id: `evt_${crypto.randomUUID()}`,
      type: 'transcription_session.update',
      session: {
        input_audio_format: 'pcm16',
        input_audio_transcription: {
          model: cleanModel,
          ...(lang ? { language: lang } : {}),
        },
        turn_detection: {
          type: 'server_vad',
          threshold: 0.5,
          prefix_padding_ms: 300,
          silence_duration_ms: 480,
        },
      },
    });
  }

  private handleMessage(data: RawData): void {
    if (this.cancelled) return;
    let event: Record<string, unknown>;
    try {
      event = JSON.parse(rawDataToBuffer(data).toString('utf8')) as Record<string, unknown>;
    } catch {
      return;
    }
    const type = typeof event.type === 'string' ? event.type : '';
    if (!type) return;

    if (type === 'transcription_session.created' || type === 'session.created') {
      this.sendSessionUpdate();
      return;
    }

    if (type === 'error') {
      const errObj = event.error as { message?: string; code?: string } | undefined;
      const msg = errObj?.message || errObj?.code || '实时语音接口返回错误';
      this.input.callbacks.onError(msg, true);
      this.finishStopWait();
      return;
    }

    if (type === 'conversation.item.input_audio_transcription.delta') {
      const itemId = this.resolveItemId(event);
      if (this.committedItems.has(itemId)) return;
      const delta = typeof event.delta === 'string' ? event.delta : '';
      if (!delta) return;
      const next = `${this.partialByItem.get(itemId) ?? ''}${delta}`;
      this.partialByItem.set(itemId, next);
      this.input.callbacks.onPartial(itemId, next);
      if (this.stopping) this.scheduleIdleStopDrain(500);
      return;
    }

    // DashScope Qwen3-ASR Realtime emits `.text` with confirmed `text` + tentative `stash`.
    if (type === 'conversation.item.input_audio_transcription.text') {
      const itemId = this.resolveItemId(event);
      if (this.committedItems.has(itemId)) return;
      const confirmed = typeof event.text === 'string' ? event.text : '';
      const stash = typeof event.stash === 'string' ? event.stash : '';
      const combined = `${confirmed}${stash}`;
      this.partialByItem.set(itemId, combined);
      this.input.callbacks.onPartial(itemId, combined);
      if (this.stopping) this.scheduleIdleStopDrain(500);
      return;
    }

    if (type === 'conversation.item.input_audio_transcription.completed') {
      const itemId = this.resolveItemId(event);
      if (this.committedItems.has(itemId)) return;
      this.committedItems.add(itemId);
      const fallback = this.partialByItem.get(itemId) ?? '';
      this.partialByItem.delete(itemId);
      const transcript = (typeof event.transcript === 'string' ? event.transcript : fallback).trim();
      if (transcript) {
        this.input.callbacks.onCommit(itemId, transcript);
      }
      if (this.stopping && this.partialByItem.size === 0) {
        this.scheduleIdleStopDrain(220);
      }
      return;
    }

    if (type === 'session.finished') {
      this.flushUncommittedPartials();
      this.finishStopWait();
    }
  }

  private resolveItemId(event: Record<string, unknown>): string {
    if (typeof event.item_id === 'string' && event.item_id) return event.item_id;
    return `rt-${this.fallbackItemCounter}`;
  }

  private flushPendingAudio(): void {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN || this.pendingAudio.length === 0) return;
    for (const chunk of this.pendingAudio) {
      this.sendJson({
        event_id: `evt_${crypto.randomUUID()}`,
        type: 'input_audio_buffer.append',
        audio: chunk.toString('base64'),
      });
    }
    this.pendingAudio = [];
  }

  private flushUncommittedPartials(): void {
    if (this.cancelled) return;
    for (const [itemId, text] of this.partialByItem.entries()) {
      const trimmed = text.trim();
      if (trimmed && !this.committedItems.has(itemId)) {
        this.committedItems.add(itemId);
        this.input.callbacks.onCommit(itemId, trimmed);
      }
    }
    this.partialByItem.clear();
    this.fallbackItemCounter += 1;
  }

  private scheduleIdleStopDrain(ms: number): void {
    if (this.stopDrainTimer) clearTimeout(this.stopDrainTimer);
    this.stopDrainTimer = setTimeout(() => {
      if (this.partialByItem.size > 0 && this.ws?.readyState === WebSocket.OPEN) {
        return;
      }
      this.flushUncommittedPartials();
      this.finishStopWait();
    }, ms);
    this.stopDrainTimer.unref?.();
  }

  private finishStopWait(): void {
    if (this.stopDrainTimer) {
      clearTimeout(this.stopDrainTimer);
      this.stopDrainTimer = null;
    }
    const resolve = this.stopResolve;
    this.stopResolve = null;
    resolve?.();
  }

  private sendJson(payload: Record<string, unknown>): void {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return;
    this.ws.send(JSON.stringify(payload));
  }

  private closeSocket(): void {
    const ws = this.ws;
    this.ws = null;
    if (!ws) return;
    try {
      if (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING) {
        ws.close();
      }
    } catch {
      ws.terminate();
    }
  }
}

/** ── 2. DashScope Fun-ASR Realtime Adapter ─────────────────────────────── */

class FunAsrRealtimeAdapter implements SpeechStreamAdapter {
  readonly mode: SpeechStreamMode = 'realtime';
  readonly sampleRate = DEFAULT_PCM_SAMPLE_RATE;
  private ws: WebSocket | null = null;
  private taskId = crypto.randomUUID();
  private cancelled = false;
  private stopping = false;
  private taskStarted = false;
  private sentenceIndex = 0;
  private activePartial = '';
  private pendingAudio: Buffer[] = [];
  private stopResolve: (() => void) | null = null;

  constructor(private readonly input: CreateSpeechStreamAdapterInput) {}

  async start(): Promise<void> {
    this.input.callbacks.onStatus('connecting');
    const url = resolveSpeechWsUrl(
      'dashscope-funasr-realtime',
      this.input.baseUrl,
      this.input.modelId,
    );
    const ws = await openWebSocket(url, {
      Authorization: `Bearer ${this.input.apiKey}`,
    });
    if (this.cancelled) {
      ws.close();
      return;
    }
    this.ws = ws;

    await new Promise<void>((resolve, reject) => {
      let settled = false;
      const startTimer = setTimeout(() => {
        if (settled) return;
        settled = true;
        reject(new Error('Fun-ASR 启动超时'));
      }, WS_HANDSHAKE_TIMEOUT_MS);

      ws.on('message', (data) => {
        const text = rawDataToBuffer(data).toString('utf8');
        let msg: FunAsrMessage;
        try {
          msg = JSON.parse(text) as FunAsrMessage;
        } catch {
          return;
        }
        const event = msg.header?.event;
        if (event === 'task-started') {
          this.taskStarted = true;
          if (!settled) {
            settled = true;
            clearTimeout(startTimer);
            resolve();
          }
          this.flushPendingAudio();
          return;
        }
        if (event === 'task-failed') {
          const reason = msg.header?.error_message || 'Fun-ASR 任务失败';
          if (!settled) {
            settled = true;
            clearTimeout(startTimer);
            reject(new Error(reason));
          } else if (!this.cancelled) {
            this.input.callbacks.onError(reason, true);
            this.finishStopWait();
          }
          return;
        }
        if (event === 'result-generated') {
          const sentence = msg.payload?.output?.sentence;
          if (!sentence || typeof sentence.text !== 'string') return;
          const itemId = `funasr-${this.sentenceIndex}`;
          if (sentence.sentence_end) {
            this.activePartial = '';
            const final = sentence.text.trim();
            if (final) this.input.callbacks.onCommit(itemId, final);
            this.sentenceIndex += 1;
          } else {
            this.activePartial = sentence.text;
            this.input.callbacks.onPartial(itemId, sentence.text);
          }
          return;
        }
        if (event === 'task-finished') {
          this.flushPartial();
          this.finishStopWait();
        }
      });

      ws.once('error', (error) => {
        const err = error instanceof Error ? error : new Error(String(error));
        if (!settled) {
          settled = true;
          clearTimeout(startTimer);
          reject(err);
        } else if (!this.cancelled) {
          this.input.callbacks.onError(err.message, true);
          this.finishStopWait();
        }
      });

      ws.once('close', () => {
        if (!settled) {
          settled = true;
          clearTimeout(startTimer);
          reject(new Error('Fun-ASR 连接已提前关闭'));
        } else {
          this.flushPartial();
          this.finishStopWait();
        }
      });

      ws.send(
        JSON.stringify({
          header: {
            action: 'run-task',
            task_id: this.taskId,
            streaming: 'duplex',
          },
          payload: {
            task_group: 'audio',
            task: 'asr',
            function: 'recognition',
            model: stripModelQuery(this.input.modelId),
            parameters: {
              format: 'pcm',
              sample_rate: this.sampleRate,
              punctuation_prediction_enabled: true,
              inverse_text_normalization_enabled: true,
              ...(this.input.language && this.input.language !== 'auto'
                ? { language_hints: [this.input.language] }
                : {}),
            },
            input: {},
          },
        }),
      );
    });

    this.input.callbacks.onStatus('listening');
  }

  pushAudio(pcm16: Uint8Array): void {
    if (this.cancelled || this.stopping || pcm16.byteLength === 0) return;
    const copy = Buffer.from(pcm16);
    if (!this.ws || !this.taskStarted || this.ws.readyState !== WebSocket.OPEN) {
      this.pendingAudio.push(copy);
      return;
    }
    this.ws.send(copy);
  }

  async stop(): Promise<void> {
    if (this.cancelled) return;
    this.stopping = true;
    this.input.callbacks.onStatus('flushing');
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) {
      this.flushPartial();
      return;
    }
    this.flushPendingAudio();

    await new Promise<void>((resolve) => {
      this.stopResolve = resolve;
      const timer = setTimeout(() => {
        this.flushPartial();
        this.finishStopWait();
      }, WS_FLUSH_TIMEOUT_MS);
      timer.unref?.();

      this.ws?.send(
        JSON.stringify({
          header: {
            action: 'finish-task',
            task_id: this.taskId,
            streaming: 'duplex',
          },
          payload: { input: {} },
        }),
      );
    });
    this.closeSocket();
  }

  cancel(): void {
    this.cancelled = true;
    this.pendingAudio = [];
    this.finishStopWait();
    this.closeSocket();
  }

  private flushPendingAudio(): void {
    if (!this.ws || !this.taskStarted || this.ws.readyState !== WebSocket.OPEN) return;
    for (const chunk of this.pendingAudio) {
      this.ws.send(chunk);
    }
    this.pendingAudio = [];
  }

  private flushPartial(): void {
    if (this.cancelled) return;
    const trimmed = this.activePartial.trim();
    if (trimmed) {
      this.input.callbacks.onCommit(`funasr-${this.sentenceIndex}`, trimmed);
      this.activePartial = '';
      this.sentenceIndex += 1;
    }
  }

  private finishStopWait(): void {
    const resolve = this.stopResolve;
    this.stopResolve = null;
    resolve?.();
  }

  private closeSocket(): void {
    const ws = this.ws;
    this.ws = null;
    if (!ws) return;
    try {
      if (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING) {
        ws.close();
      }
    } catch {
      ws.terminate();
    }
  }
}

interface FunAsrMessage {
  header?: { event?: string; error_message?: string };
  payload?: {
    output?: {
      sentence?: { text?: string; sentence_end?: boolean };
    };
  };
}

/** ── 3. Volcengine / Doubao SAUC Binary WebSocket Adapter ──────────────── */

const VOLC_PROTOCOL_VER_HEADER = 0x11;
const VOLC_MSG_FULL_CLIENT = 0x1;
const VOLC_MSG_AUDIO_ONLY = 0x2;
const VOLC_MSG_SERVER_RESPONSE = 0x9;
const VOLC_MSG_SERVER_ERROR = 0xf;
const VOLC_FLAG_POS_SEQ = 0x1;
const VOLC_FLAG_LAST_MASK = 0x2;
const VOLC_FLAG_NEG_WITH_SEQ = 0x3;
const VOLC_SER_RAW = 0x0;
const VOLC_SER_JSON = 0x1;
const VOLC_COMP_GZIP = 0x1;

export function parseVolcCredentials(rawKey: string): Record<string, string> {
  const trimmed = rawKey.trim();
  if (trimmed.startsWith('{')) {
    try {
      const parsed = JSON.parse(trimmed) as {
        appKey?: string;
        appId?: string;
        accessKey?: string;
        accessToken?: string;
      };
      const appKey = (parsed.appKey ?? parsed.appId ?? '').trim();
      const accessKey = (parsed.accessKey ?? parsed.accessToken ?? '').trim();
      if (appKey && accessKey) {
        return { 'X-Api-App-Key': appKey, 'X-Api-Access-Key': accessKey };
      }
    } catch {
      // Fall through to single-key header.
    }
  }
  const colonIdx = trimmed.indexOf(':');
  if (colonIdx > 0 && colonIdx < trimmed.length - 1 && !/\s/.test(trimmed)) {
    const left = trimmed.slice(0, colonIdx);
    const right = trimmed.slice(colonIdx + 1);
    return { 'X-Api-App-Key': left, 'X-Api-Access-Key': right };
  }
  return { 'X-Api-Key': trimmed };
}

export function resolveVolcResourceId(modelId: string): string {
  const qIndex = modelId.indexOf('?');
  if (qIndex >= 0) {
    const params = new URLSearchParams(modelId.slice(qIndex + 1));
    const override = params.get('resourceId')?.trim();
    if (override) return override;
  }
  const clean = stripModelQuery(modelId);
  if (clean.startsWith('volc.')) return clean;
  if (clean === 'bigasr-streaming') return 'volc.bigasr.sauc.duration';
  return 'volc.seedasr.sauc.duration';
}

export function packVolcFullClientRequest(seq: number, payload: unknown): Buffer {
  const header = Buffer.from([
    VOLC_PROTOCOL_VER_HEADER,
    (VOLC_MSG_FULL_CLIENT << 4) | VOLC_FLAG_POS_SEQ,
    (VOLC_SER_JSON << 4) | VOLC_COMP_GZIP,
    0x00,
  ]);
  const compressed = zlib.gzipSync(Buffer.from(JSON.stringify(payload), 'utf8'));
  const meta = Buffer.allocUnsafe(8);
  meta.writeInt32BE(seq, 0);
  meta.writeUInt32BE(compressed.byteLength, 4);
  return Buffer.concat([header, meta, compressed]);
}

export function packVolcAudioPacket(seq: number, pcm16: Uint8Array, isLast: boolean): Buffer {
  const flags = isLast ? VOLC_FLAG_NEG_WITH_SEQ : VOLC_FLAG_POS_SEQ;
  const header = Buffer.from([
    VOLC_PROTOCOL_VER_HEADER,
    (VOLC_MSG_AUDIO_ONLY << 4) | flags,
    (VOLC_SER_RAW << 4) | VOLC_COMP_GZIP,
    0x00,
  ]);
  const compressed = zlib.gzipSync(Buffer.from(pcm16));
  const meta = Buffer.allocUnsafe(8);
  meta.writeInt32BE(isLast ? -Math.abs(seq) : seq, 0);
  meta.writeUInt32BE(compressed.byteLength, 4);
  return Buffer.concat([header, meta, compressed]);
}

export interface UnpackedVolcPacket {
  kind: 'response' | 'error';
  isLast: boolean;
  errorCode?: number;
  errorMessage?: string;
  payload?: VolcSaucPayload;
}

export interface VolcSaucPayload {
  result?: {
    text?: string;
    utterances?: {
      text?: string;
      definite?: boolean;
      start_time?: number;
      end_time?: number;
    }[];
  };
}

export function unpackVolcServerPacket(frame: Buffer): UnpackedVolcPacket | null {
  if (frame.byteLength < 4) return null;
  const headerBytes = (frame[0]! & 0x0f) * 4;
  if (frame.byteLength < headerBytes) return null;

  const msgType = (frame[1]! >> 4) & 0x0f;
  const flags = frame[1]! & 0x0f;
  const serialization = (frame[2]! >> 4) & 0x0f;
  const compression = frame[2]! & 0x0f;
  const isLast = (flags & VOLC_FLAG_LAST_MASK) !== 0;

  let offset = headerBytes;
  if (msgType === VOLC_MSG_SERVER_ERROR) {
    if (frame.byteLength < offset + 8) return { kind: 'error', isLast: true, errorMessage: '豆包语音返回未知错误帧' };
    const errorCode = frame.readInt32BE(offset);
    const size = frame.readUInt32BE(offset + 4);
    offset += 8;
    const rawMsg = frame.subarray(offset, offset + size);
    const textBytes = compression === VOLC_COMP_GZIP ? zlib.gunzipSync(rawMsg) : rawMsg;
    return {
      kind: 'error',
      isLast: true,
      errorCode,
      errorMessage: textBytes.toString('utf8') || `豆包语音错误 (${errorCode})`,
    };
  }

  if (msgType !== VOLC_MSG_SERVER_RESPONSE) return null;

  if ((flags & 0x01) !== 0) {
    offset += 4; // sequence number
  }
  if (frame.byteLength < offset + 4) return null;
  const payloadSize = frame.readUInt32BE(offset);
  offset += 4;
  if (payloadSize === 0 || frame.byteLength < offset + payloadSize) {
    return { kind: 'response', isLast };
  }
  const rawPayload = frame.subarray(offset, offset + payloadSize);
  const decompressed = compression === VOLC_COMP_GZIP ? zlib.gunzipSync(rawPayload) : rawPayload;
  if (serialization !== VOLC_SER_JSON) {
    return { kind: 'response', isLast };
  }
  const payload = JSON.parse(decompressed.toString('utf8')) as VolcSaucPayload;
  return { kind: 'response', isLast, payload };
}

class VolcengineSaucAdapter implements SpeechStreamAdapter {
  readonly mode: SpeechStreamMode = 'realtime';
  readonly sampleRate = DEFAULT_PCM_SAMPLE_RATE;
  private ws: WebSocket | null = null;
  private seq = 1;
  private cancelled = false;
  private stopping = false;
  private committedCount = 0;
  private trailingPartial = '';
  private fallbackTextCommitted = '';
  private stopResolve: (() => void) | null = null;

  constructor(private readonly input: CreateSpeechStreamAdapterInput) {}

  async start(): Promise<void> {
    this.input.callbacks.onStatus('connecting');
    const url = resolveSpeechWsUrl('volcengine-sauc-asr', this.input.baseUrl, this.input.modelId);
    const resourceId = resolveVolcResourceId(this.input.modelId);
    const headers: Record<string, string> = {
      ...parseVolcCredentials(this.input.apiKey),
      'X-Api-Resource-Id': resourceId,
      'X-Api-Request-Id': crypto.randomUUID(),
      'X-Api-Connect-Id': crypto.randomUUID(),
    };

    const ws = await openWebSocket(url, headers);
    if (this.cancelled) {
      ws.close();
      return;
    }
    this.ws = ws;

    ws.on('message', (data) => {
      this.handleFrame(rawDataToBuffer(data));
    });
    ws.on('error', (error) => {
      if (this.cancelled) return;
      this.input.callbacks.onError(error instanceof Error ? error.message : String(error), true);
      this.finishStopWait();
    });
    ws.on('close', () => {
      this.flushTrailingPartial();
      this.finishStopWait();
    });

    const initFrame = packVolcFullClientRequest(this.seq, {
      user: { uid: 'buddy-desktop' },
      audio: {
        format: 'pcm',
        codec: 'raw',
        rate: this.sampleRate,
        bits: 16,
        channel: 1,
      },
      request: {
        model_name: 'bigmodel',
        enable_itn: true,
        enable_punc: true,
        show_utterances: true,
      },
    });
    this.seq += 1;
    ws.send(initFrame);
    this.input.callbacks.onStatus('listening');
  }

  pushAudio(pcm16: Uint8Array): void {
    if (this.cancelled || this.stopping || pcm16.byteLength === 0) return;
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return;
    const packet = packVolcAudioPacket(this.seq, pcm16, false);
    this.seq += 1;
    this.ws.send(packet);
  }

  async stop(): Promise<void> {
    if (this.cancelled) return;
    this.stopping = true;
    this.input.callbacks.onStatus('flushing');
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) {
      this.flushTrailingPartial();
      return;
    }

    await new Promise<void>((resolve) => {
      this.stopResolve = resolve;
      const timer = setTimeout(() => {
        this.flushTrailingPartial();
        this.finishStopWait();
      }, WS_FLUSH_TIMEOUT_MS);
      timer.unref?.();

      const lastPacket = packVolcAudioPacket(this.seq, new Uint8Array(0), true);
      this.seq += 1;
      this.ws?.send(lastPacket);
    });
    this.closeSocket();
  }

  cancel(): void {
    this.cancelled = true;
    this.finishStopWait();
    this.closeSocket();
  }

  private handleFrame(buf: Buffer): void {
    if (this.cancelled) return;
    let packet: UnpackedVolcPacket | null;
    try {
      packet = unpackVolcServerPacket(buf);
    } catch (error) {
      this.input.callbacks.onError(
        error instanceof Error ? error.message : '解析豆包语音返回帧失败',
        true,
      );
      this.finishStopWait();
      return;
    }
    if (!packet) return;

    if (packet.kind === 'error') {
      const msg = packet.errorMessage || `豆包语音返回错误 (${packet.errorCode ?? 'unknown'})`;
      this.input.callbacks.onError(msg, true);
      this.finishStopWait();
      return;
    }

    const result = packet.payload?.result;
    const utterances = result?.utterances;
    if (Array.isArray(utterances) && utterances.length > 0) {
      while (this.committedCount < utterances.length) {
        const entry = utterances[this.committedCount];
        if (!entry?.definite) break;
        const final = (entry.text ?? '').trim();
        const itemId = `volc-${this.committedCount}`;
        this.committedCount += 1;
        this.trailingPartial = '';
        if (final) {
          this.input.callbacks.onCommit(itemId, final);
        }
      }
      const pending = utterances
        .slice(this.committedCount)
        .map((entry) => entry.text ?? '')
        .join('')
        .trim();
      if (pending !== this.trailingPartial) {
        this.trailingPartial = pending;
        if (pending) {
          this.input.callbacks.onPartial(`volc-active-${this.committedCount}`, pending);
        }
      }
    } else if (typeof result?.text === 'string' && result.text.trim()) {
      const full = result.text.trim();
      const deltaPart = full.startsWith(this.fallbackTextCommitted)
        ? full.slice(this.fallbackTextCommitted.length).trim()
        : full;
      this.trailingPartial = deltaPart;
      if (deltaPart) {
        this.input.callbacks.onPartial(`volc-active-${this.committedCount}`, deltaPart);
      }
    }

    if (packet.isLast) {
      this.flushTrailingPartial();
      this.finishStopWait();
    }
  }

  private flushTrailingPartial(): void {
    if (this.cancelled) return;
    const trimmed = this.trailingPartial.trim();
    if (trimmed) {
      this.fallbackTextCommitted = `${this.fallbackTextCommitted}${trimmed}`;
      this.input.callbacks.onCommit(`volc-${this.committedCount}`, trimmed);
      this.committedCount += 1;
      this.trailingPartial = '';
    }
  }

  private finishStopWait(): void {
    const resolve = this.stopResolve;
    this.stopResolve = null;
    resolve?.();
  }

  private closeSocket(): void {
    const ws = this.ws;
    this.ws = null;
    if (!ws) return;
    try {
      if (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING) {
        ws.close();
      }
    } catch {
      ws.terminate();
    }
  }
}

/** ── 4. Local PCM VAD Chunked HTTP Adapter (Xiaomi MiMo / Whisper) ──────── */

const FRAME_SAMPLES_20MS = 320; // 20 ms at 16 kHz
const FRAME_BYTES_20MS = FRAME_SAMPLES_20MS * 2;
const PRE_ROLL_FRAMES = 8; // 160 ms lead-in preserved before onset
const HANGOVER_SILENCE_FRAMES = 28; // 560 ms silence splits a phrase
const MIN_SEGMENT_FRAMES = 16; // 320 ms minimum non-empty voice segment
const MAX_SEGMENT_FRAMES = 500; // 10 s forced ceiling
const SOFT_SPLIT_WINDOW_START_FRAMES = 400; // 8 s: split early if dip observed

class VadChunkedHttpAdapter implements SpeechStreamAdapter {
  readonly mode: SpeechStreamMode;
  readonly sampleRate = DEFAULT_PCM_SAMPLE_RATE;

  private cancelled = false;
  private stopping = false;
  private residual = Buffer.alloc(0);
  private preRoll: Buffer[] = [];
  private segmentFrames: Buffer[] = [];
  private speechStarted = false;
  private silenceFrames = 0;
  private noiseFloor = 0.008;
  private segmentCounter = 0;
  private queue: Promise<void> = Promise.resolve();
  private readonly abortControllers = new Set<AbortController>();

  constructor(
    private readonly input: CreateSpeechStreamAdapterInput,
    private readonly protocol: SpeechProtocol,
  ) {
    this.mode = speechProtocolMode(protocol);
  }

  async start(): Promise<void> {
    this.input.callbacks.onStatus('listening');
  }

  pushAudio(pcm16: Uint8Array): void {
    if (this.cancelled || this.stopping || pcm16.byteLength === 0) return;
    this.residual = Buffer.concat([this.residual, Buffer.from(pcm16)]);

    while (this.residual.byteLength >= FRAME_BYTES_20MS) {
      const frame = Buffer.from(this.residual.subarray(0, FRAME_BYTES_20MS));
      this.residual = Buffer.from(this.residual.subarray(FRAME_BYTES_20MS));
      this.processFrame(frame);
    }
  }

  async stop(): Promise<void> {
    if (this.cancelled) return;
    this.stopping = true;
    this.input.callbacks.onStatus('flushing');

    if (this.residual.byteLength >= 2) {
      const evenLen = this.residual.byteLength - (this.residual.byteLength % 2);
      if (evenLen > 0) this.processFrame(Buffer.from(this.residual.subarray(0, evenLen)));
      this.residual = Buffer.alloc(0);
    }

    if (this.speechStarted && this.segmentFrames.length >= Math.min(MIN_SEGMENT_FRAMES, 8)) {
      this.commitSegment();
    } else {
      this.resetSegment();
    }

    await this.queue;
  }

  cancel(): void {
    this.cancelled = true;
    this.residual = Buffer.alloc(0);
    this.resetSegment();
    for (const controller of this.abortControllers) {
      controller.abort();
    }
    this.abortControllers.clear();
  }

  private processFrame(frame: Buffer): void {
    const rms = computePcm16Rms(frame);
    const onsetThreshold = Math.max(0.015, this.noiseFloor * 2.6);
    const voiced = rms >= onsetThreshold;

    if (!this.speechStarted) {
      this.preRoll.push(frame);
      if (this.preRoll.length > PRE_ROLL_FRAMES) this.preRoll.shift();

      if (voiced) {
        this.speechStarted = true;
        this.silenceFrames = 0;
        this.segmentFrames.push(...this.preRoll);
        this.preRoll = [];
      } else {
        this.noiseFloor = this.noiseFloor * 0.96 + Math.min(rms, 0.04) * 0.04;
      }
      return;
    }

    this.segmentFrames.push(frame);
    if (voiced) {
      this.silenceFrames = 0;
    } else {
      this.silenceFrames += 1;
    }

    const totalFrames = this.segmentFrames.length;
    const hitHangover = this.silenceFrames >= HANGOVER_SILENCE_FRAMES;
    const hitSoftSplit = totalFrames >= SOFT_SPLIT_WINDOW_START_FRAMES && !voiced;
    const hitHardCap = totalFrames >= MAX_SEGMENT_FRAMES;

    if (hitHangover || hitSoftSplit || hitHardCap) {
      if (totalFrames >= MIN_SEGMENT_FRAMES) {
        this.commitSegment();
      } else {
        this.resetSegment();
      }
    }
  }

  private commitSegment(): void {
    const pcm = Buffer.concat(this.segmentFrames);
    this.resetSegment();
    if (pcm.byteLength === 0) return;

    const itemId = `vad-${++this.segmentCounter}`;
    const wav = encodePcm16Wav(pcm, this.sampleRate);

    this.queue = this.queue.then(async () => {
      if (this.cancelled) return;
      const controller = new AbortController();
      this.abortControllers.add(controller);
      try {
        const result = await transcribeAudio({
          baseUrl: this.input.baseUrl,
          apiKey: this.input.apiKey,
          model: stripModelQuery(this.input.modelId),
          protocol: this.protocol,
          providerId: this.input.providerId,
          audio: wav,
          mimeType: 'audio/wav',
          language: this.input.language,
          network: this.input.network,
          signal: controller.signal,
          onDelta:
            this.protocol === 'xiaomi-audio'
              ? (partial) => {
                  if (!this.cancelled && partial.trim()) {
                    this.input.callbacks.onPartial(itemId, partial.trim());
                  }
                }
              : undefined,
        });
        if (!this.cancelled && result.text.trim()) {
          this.input.callbacks.onCommit(itemId, result.text.trim());
        }
      } catch (error) {
        if (this.cancelled || (error instanceof Error && error.name === 'AbortError')) return;
        const message = error instanceof Error ? error.message : String(error);
        // Brief ambient clicks below speech intelligibility may return empty content; skip softly.
        if (message.includes('没有返回文本')) return;
        const fatal = /HTTP\s+(401|403|404)/i.test(message);
        this.input.callbacks.onError(message, fatal);
      } finally {
        this.abortControllers.delete(controller);
      }
    });
  }

  private resetSegment(): void {
    this.speechStarted = false;
    this.silenceFrames = 0;
    this.segmentFrames = [];
    this.preRoll = [];
  }
}

export function computePcm16Rms(pcm16Le: Uint8Array): number {
  const sampleCount = Math.floor(pcm16Le.byteLength / 2);
  if (sampleCount <= 0) return 0;
  const view = new DataView(pcm16Le.buffer, pcm16Le.byteOffset, sampleCount * 2);
  let sum = 0;
  for (let i = 0; i < sampleCount; i += 1) {
    const sample = view.getInt16(i * 2, true) / 32768;
    sum += sample * sample;
  }
  return Math.sqrt(sum / sampleCount);
}

/** Prepends a canonical 44-byte mono 16-bit PCM WAV header in O(1). */
export function encodePcm16Wav(pcm16Le: Uint8Array, sampleRate: number): Uint8Array {
  const dataBytes = pcm16Le.byteLength - (pcm16Le.byteLength % 2);
  const out = Buffer.allocUnsafe(44 + dataBytes);
  out.write('RIFF', 0, 4, 'ascii');
  out.writeUInt32LE(36 + dataBytes, 4);
  out.write('WAVE', 8, 4, 'ascii');
  out.write('fmt ', 12, 4, 'ascii');
  out.writeUInt32LE(16, 16);
  out.writeUInt16LE(1, 20);
  out.writeUInt16LE(1, 22);
  out.writeUInt32LE(sampleRate, 24);
  out.writeUInt32LE(sampleRate * 2, 28);
  out.writeUInt16LE(2, 32);
  out.writeUInt16LE(16, 34);
  out.write('data', 36, 4, 'ascii');
  out.writeUInt32LE(dataBytes, 40);
  if (dataBytes > 0) {
    Buffer.from(pcm16Le.buffer, pcm16Le.byteOffset, dataBytes).copy(out, 44);
  }
  return new Uint8Array(out.buffer, out.byteOffset, out.byteLength);
}

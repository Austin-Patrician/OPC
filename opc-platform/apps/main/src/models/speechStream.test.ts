import http from 'node:http';
import type { AddressInfo } from 'node:net';
import zlib from 'node:zlib';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { WebSocketServer } from 'ws';
import type { SpeechStreamEvent } from '@opc/shared/domain';
import type { NetworkClient } from '../network/networkClient';
import {
  createSpeechStreamAdapter,
  encodePcm16Wav,
  packVolcAudioPacket,
  packVolcFullClientRequest,
  parseVolcCredentials,
  resolveSpeechWsUrl,
  resolveVolcResourceId,
  unpackVolcServerPacket,
} from './speechStream';

let server: http.Server;
let wss: WebSocketServer;
let port = 0;
let lastWsPath = '';
let lastWsHeaders: http.IncomingHttpHeaders = {};
let scenario: 'volcengine' | 'dashscope-qwen' | 'dashscope-funasr' | 'openai' = 'volcengine';

function packVolcServerJsonFrame(seq: number, isLast: boolean, payload: unknown): Buffer {
  const header = Buffer.from([
    0x11,
    (0x9 << 4) | (isLast ? 0x3 : 0x1),
    (0x1 << 4) | 0x1,
    0x00,
  ]);
  const gz = zlib.gzipSync(Buffer.from(JSON.stringify(payload), 'utf8'));
  const meta = Buffer.allocUnsafe(8);
  meta.writeInt32BE(isLast ? -Math.abs(seq) : seq, 0);
  meta.writeUInt32BE(gz.byteLength, 4);
  return Buffer.concat([header, meta, gz]);
}

function packVolcServerErrorFrame(errorCode: number, message: string): Buffer {
  const header = Buffer.from([0x11, 0xf0, 0x10, 0x00]);
  const msgBuf = Buffer.from(message, 'utf8');
  const meta = Buffer.allocUnsafe(8);
  meta.writeInt32BE(errorCode, 0);
  meta.writeUInt32BE(msgBuf.byteLength, 4);
  return Buffer.concat([header, meta, msgBuf]);
}

function generateTonePcm16(ms: number, sampleRate = 16_000, amp = 8_000): Uint8Array {
  const samples = Math.round((ms * sampleRate) / 1000);
  const buf = Buffer.allocUnsafe(samples * 2);
  for (let i = 0; i < samples; i += 1) {
    const val = Math.round(Math.sin((i / sampleRate) * 2 * Math.PI * 440) * amp);
    buf.writeInt16LE(val, i * 2);
  }
  return new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
}

beforeAll(async () => {
  server = http.createServer((_req, res) => {
    res.writeHead(404).end('not found');
  });
  wss = new WebSocketServer({ server });

  wss.on('connection', (ws, req) => {
    lastWsPath = req.url ?? '';
    lastWsHeaders = req.headers;

    if (scenario === 'openai') {
      ws.send(JSON.stringify({ type: 'transcription_session.created', session: { id: 's1' } }));
    }

    let gotConfig = false;
    ws.on('message', (raw, isBinary) => {
      if (scenario === 'volcengine') {
        const frame = Buffer.isBuffer(raw) ? raw : Buffer.from(raw as ArrayBuffer);
        const msgType = (frame[1]! >> 4) & 0xf;
        const flags = frame[1]! & 0xf;
        const isLast = (flags & 0x2) !== 0;

        if (msgType === 0x1) {
          gotConfig = true;
          return;
        }
        if (msgType === 0x2 && gotConfig) {
          if (!isLast) {
            ws.send(
              packVolcServerJsonFrame(1, false, {
                result: { utterances: [{ text: '你好世', definite: false }] },
              }),
            );
          } else {
            ws.send(
              packVolcServerJsonFrame(2, true, {
                result: { utterances: [{ text: '你好世界。', definite: true }] },
              }),
            );
          }
        }
        return;
      }

      if (scenario === 'dashscope-qwen') {
        if (isBinary) return;
        const msg = JSON.parse(raw.toString('utf8')) as { type?: string };
        if (msg.type === 'input_audio_buffer.append') {
          ws.send(
            JSON.stringify({
              type: 'conversation.item.input_audio_transcription.text',
              item_id: 'q1',
              text: '你好',
              stash: '百炼',
            }),
          );
        } else if (msg.type === 'session.finish') {
          ws.send(
            JSON.stringify({
              type: 'conversation.item.input_audio_transcription.completed',
              item_id: 'q1',
              transcript: '你好百炼',
            }),
          );
          ws.send(JSON.stringify({ type: 'session.finished' }));
        }
        return;
      }

      if (scenario === 'dashscope-funasr') {
        if (!isBinary) {
          const msg = JSON.parse(raw.toString('utf8')) as { header?: { action?: string } };
          if (msg.header?.action === 'run-task') {
            ws.send(JSON.stringify({ header: { event: 'task-started' } }));
          } else if (msg.header?.action === 'finish-task') {
            ws.send(
              JSON.stringify({
                header: { event: 'result-generated' },
                payload: { output: { sentence: { text: 'FunASR 完成。', sentence_end: true } } },
              }),
            );
            ws.send(JSON.stringify({ header: { event: 'task-finished' } }));
          }
        } else {
          ws.send(
            JSON.stringify({
              header: { event: 'result-generated' },
              payload: { output: { sentence: { text: 'FunASR 识别', sentence_end: false } } },
            }),
          );
        }
        return;
      }

      if (scenario === 'openai' && !isBinary) {
        const msg = JSON.parse(raw.toString('utf8')) as { type?: string };
        if (msg.type === 'input_audio_buffer.append') {
          ws.send(
            JSON.stringify({
              type: 'conversation.item.input_audio_transcription.delta',
              item_id: 'oa1',
              delta: 'Hello ',
            }),
          );
        } else if (msg.type === 'input_audio_buffer.commit') {
          ws.send(
            JSON.stringify({
              type: 'conversation.item.input_audio_transcription.completed',
              item_id: 'oa1',
              transcript: 'Hello world.',
            }),
          );
        }
      }
    });
  });

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  port = (server.address() as AddressInfo).port;
});

afterAll(async () => {
  wss.close();
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

describe('speechStream helpers & Volcengine binary framing', () => {
  it('resolves WebSocket endpoints cleanly across all streaming protocols', () => {
    expect(
      resolveSpeechWsUrl('volcengine-sauc-asr', 'https://openspeech.bytedance.com', 'seed-asr-2.0-streaming'),
    ).toBe('wss://openspeech.bytedance.com/api/v3/sauc/bigmodel_async');

    expect(
      resolveSpeechWsUrl('dashscope-realtime-asr', 'https://dashscope.aliyuncs.com/api/v1', 'qwen3-asr-flash-realtime'),
    ).toBe('wss://dashscope.aliyuncs.com/api-ws/v1/realtime?model=qwen3-asr-flash-realtime');

    expect(
      resolveSpeechWsUrl('dashscope-funasr-realtime', 'https://dashscope.aliyuncs.com/api/v1', 'fun-asr-realtime'),
    ).toBe('wss://dashscope.aliyuncs.com/api-ws/v1/inference');

    expect(
      resolveSpeechWsUrl('openai-realtime-asr', 'https://newapi.20250230.xyz/v1', 'gpt-4o-transcribe'),
    ).toBe('wss://newapi.20250230.xyz/v1/realtime?intent=transcription');
  });

  it('supports both single API Key and legacy AppID:AccessToken for Volcengine', () => {
    expect(parseVolcCredentials('volc-single-key-123')).toEqual({
      'X-Api-Key': 'volc-single-key-123',
    });
    expect(parseVolcCredentials('987654321:secret-access-token')).toEqual({
      'X-Api-App-Key': '987654321',
      'X-Api-Access-Key': 'secret-access-token',
    });
    expect(resolveVolcResourceId('seed-asr-2.0-streaming')).toBe('volc.seedasr.sauc.duration');
    expect(resolveVolcResourceId('bigasr-streaming')).toBe('volc.bigasr.sauc.duration');
    expect(resolveVolcResourceId('seed-asr-2.0-streaming?resourceId=volc.seedasr.sauc.concurrent')).toBe(
      'volc.seedasr.sauc.concurrent',
    );
  });

  it('packs & unpacks Volcengine SAUC v3 binary frames accurately', () => {
    const req = packVolcFullClientRequest(1, { request: { model_name: 'bigmodel' } });
    expect(req[0]).toBe(0x11);
    expect(req[1]).toBe(0x11);
    expect(req[2]).toBe(0x11);
    expect(req.readInt32BE(4)).toBe(1);

    const lastAudio = packVolcAudioPacket(5, new Uint8Array([1, 2, 3, 4]), true);
    expect(lastAudio[1]).toBe(0x23);
    expect(lastAudio.readInt32BE(4)).toBe(-5);

    const ok = unpackVolcServerPacket(
      packVolcServerJsonFrame(2, true, { result: { utterances: [{ text: '完成', definite: true }] } }),
    );
    expect(ok).toEqual({
      kind: 'response',
      isLast: true,
      payload: { result: { utterances: [{ text: '完成', definite: true }] } },
    });

    const err = unpackVolcServerPacket(packVolcServerErrorFrame(45000010, 'quota exceeded'));
    expect(err).toEqual({
      kind: 'error',
      isLast: true,
      errorCode: 45000010,
      errorMessage: 'quota exceeded',
    });
  });
});

describe('speechStream live WebSocket & VAD adapters', () => {
  it('streams audio to Volcengine SAUC and maps utterances definite state', async () => {
    scenario = 'volcengine';
    const events: SpeechStreamEvent[] = [];
    const adapter = createSpeechStreamAdapter({
      providerId: 'volcengine-speech',
      modelId: 'seed-asr-2.0-streaming',
      protocol: 'volcengine-sauc-asr',
      baseUrl: `http://127.0.0.1:${port}/api/v3/sauc/bigmodel_async`,
      apiKey: 'single-volc-key',
      callbacks: {
        onStatus: (status) => events.push({ sessionId: 's', type: 'status', status }),
        onPartial: (itemId, text) => events.push({ sessionId: 's', type: 'partial', itemId, text }),
        onCommit: (itemId, text) => events.push({ sessionId: 's', type: 'commit', itemId, text }),
        onError: (error, fatal) => events.push({ sessionId: 's', type: 'error', error, fatal }),
      },
    });

    await adapter.start();
    expect(lastWsHeaders['x-api-key']).toBe('single-volc-key');
    expect(lastWsHeaders['x-api-resource-id']).toBe('volc.seedasr.sauc.duration');

    adapter.pushAudio(generateTonePcm16(100));
    await new Promise((r) => setTimeout(r, 40));
    await adapter.stop();

    expect(events.some((e) => e.type === 'partial' && e.text === '你好世')).toBe(true);
    expect(events.some((e) => e.type === 'commit' && e.text === '你好世界。')).toBe(true);
  });

  it('streams DashScope Qwen3-ASR Realtime events with .text + .completed', async () => {
    scenario = 'dashscope-qwen';
    const events: SpeechStreamEvent[] = [];
    const adapter = createSpeechStreamAdapter({
      providerId: 'bailian',
      modelId: 'qwen3-asr-flash-realtime',
      protocol: 'dashscope-realtime-asr',
      baseUrl: `http://127.0.0.1:${port}`,
      apiKey: 'dash-key',
      language: 'zh',
      callbacks: {
        onStatus: (status) => events.push({ sessionId: 's', type: 'status', status }),
        onPartial: (itemId, text) => events.push({ sessionId: 's', type: 'partial', itemId, text }),
        onCommit: (itemId, text) => events.push({ sessionId: 's', type: 'commit', itemId, text }),
        onError: (error, fatal) => events.push({ sessionId: 's', type: 'error', error, fatal }),
      },
    });

    await adapter.start();
    expect(lastWsPath).toBe('/api-ws/v1/realtime?model=qwen3-asr-flash-realtime');
    expect(lastWsHeaders.authorization).toBe('Bearer dash-key');

    adapter.pushAudio(generateTonePcm16(100));
    await new Promise((r) => setTimeout(r, 40));
    await adapter.stop();

    expect(events.some((e) => e.type === 'partial' && e.text === '你好百炼')).toBe(true);
    expect(events.some((e) => e.type === 'commit' && e.text === '你好百炼')).toBe(true);
  });

  it('streams DashScope Fun-ASR Realtime binary frames cleanly', async () => {
    scenario = 'dashscope-funasr';
    const events: SpeechStreamEvent[] = [];
    const adapter = createSpeechStreamAdapter({
      providerId: 'bailian',
      modelId: 'fun-asr-realtime',
      protocol: 'dashscope-funasr-realtime',
      baseUrl: `http://127.0.0.1:${port}`,
      apiKey: 'dash-key',
      callbacks: {
        onStatus: (status) => events.push({ sessionId: 's', type: 'status', status }),
        onPartial: (itemId, text) => events.push({ sessionId: 's', type: 'partial', itemId, text }),
        onCommit: (itemId, text) => events.push({ sessionId: 's', type: 'commit', itemId, text }),
        onError: (error, fatal) => events.push({ sessionId: 's', type: 'error', error, fatal }),
      },
    });

    await adapter.start();
    expect(lastWsPath).toBe('/api-ws/v1/inference');
    adapter.pushAudio(generateTonePcm16(100));
    await new Promise((r) => setTimeout(r, 40));
    await adapter.stop();

    expect(events.some((e) => e.type === 'partial' && e.text === 'FunASR 识别')).toBe(true);
    expect(events.some((e) => e.type === 'commit' && e.text === 'FunASR 完成。')).toBe(true);
  });

  it('uses 24kHz PCM16 and OpenAI Beta headers for openai-realtime-asr', async () => {
    scenario = 'openai';
    const events: SpeechStreamEvent[] = [];
    const adapter = createSpeechStreamAdapter({
      providerId: 'openai',
      modelId: 'gpt-4o-transcribe',
      protocol: 'openai-realtime-asr',
      baseUrl: `http://127.0.0.1:${port}/v1`,
      apiKey: 'oa-key',
      callbacks: {
        onStatus: (status) => events.push({ sessionId: 's', type: 'status', status }),
        onPartial: (itemId, text) => events.push({ sessionId: 's', type: 'partial', itemId, text }),
        onCommit: (itemId, text) => events.push({ sessionId: 's', type: 'commit', itemId, text }),
        onError: (error, fatal) => events.push({ sessionId: 's', type: 'error', error, fatal }),
      },
    });

    expect(adapter.sampleRate).toBe(24_000);
    await adapter.start();
    expect(lastWsPath).toBe('/v1/realtime?intent=transcription');
    expect(lastWsHeaders['openai-beta']).toBe('realtime=v1');

    adapter.pushAudio(generateTonePcm16(100, 24_000));
    await new Promise((r) => setTimeout(r, 40));
    await adapter.stop();

    expect(events.some((e) => e.type === 'partial' && e.text === 'Hello ')).toBe(true);
    expect(events.some((e) => e.type === 'commit' && e.text === 'Hello world.')).toBe(true);
  });

  it('segments pauses locally via VAD for Xiaomi MiMo SSE streaming', async () => {
    let calls = 0;
    const network = {
      fetch: async () => {
        calls += 1;
        const encoder = new TextEncoder();
        const stream = new ReadableStream({
          start(controller) {
            controller.enqueue(encoder.encode('data: {"choices":[{"delta":{"content":"第一"}}]}\n\n'));
            controller.enqueue(encoder.encode(`data: {"choices":[{"delta":{"content":"句${calls}"},"finish_reason":"stop"}]}\n\n`));
            controller.enqueue(encoder.encode('data: [DONE]\n\n'));
            controller.close();
          },
        });
        return new Response(stream, {
          status: 200,
          headers: { 'content-type': 'text/event-stream' },
        });
      },
      childEnv: () => ({}),
    } as unknown as NetworkClient;

    const events: SpeechStreamEvent[] = [];
    const adapter = createSpeechStreamAdapter({
      providerId: 'xiaomi',
      modelId: 'mimo-v2.5-asr',
      protocol: 'xiaomi-audio',
      baseUrl: 'https://api.xiaomimimo.com/v1',
      apiKey: 'mi-key',
      network,
      callbacks: {
        onStatus: (status) => events.push({ sessionId: 's', type: 'status', status }),
        onPartial: (itemId, text) => events.push({ sessionId: 's', type: 'partial', itemId, text }),
        onCommit: (itemId, text) => events.push({ sessionId: 's', type: 'commit', itemId, text }),
        onError: (error, fatal) => events.push({ sessionId: 's', type: 'error', error, fatal }),
      },
    });

    await adapter.start();
    // Utterance 1: 420ms speech + 600ms silence -> triggers chunk BEFORE stop()!
    adapter.pushAudio(generateTonePcm16(420, 16_000, 9_000));
    adapter.pushAudio(new Uint8Array(Math.round(0.6 * 16_000 * 2)));
    await new Promise((r) => setTimeout(r, 60));

    expect(calls).toBe(1);
    expect(events.some((e) => e.type === 'commit' && e.text === '第一句1')).toBe(true);

    // Utterance 2 flushed upon stop()
    adapter.pushAudio(generateTonePcm16(360, 16_000, 9_000));
    await adapter.stop();

    expect(calls).toBe(2);
    expect(events.some((e) => e.type === 'commit' && e.text === '第一句2')).toBe(true);
  });

  it('produces valid 44-byte WAV headers cleanly', () => {
    const wav = encodePcm16Wav(new Uint8Array([1, 2, 3, 4]), 16_000);
    expect(wav.byteLength).toBe(48);
    expect(String.fromCharCode(...wav.subarray(0, 4))).toBe('RIFF');
    expect(String.fromCharCode(...wav.subarray(8, 12))).toBe('WAVE');
  });
});

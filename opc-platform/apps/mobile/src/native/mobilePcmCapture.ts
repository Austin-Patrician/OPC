import {
  computeFloatRms,
  normalizedMeterLevel,
  resampleMonoFloatToPcm16,
} from '@opc/shared/voiceDraft';
import { ensureMicrophonePermission } from './androidBridge';

export interface MobilePcmCaptureOptions {
  targetSampleRate: number;
  chunkMs?: number;
  meterIntervalMs?: number;
  onAudio: (pcm16: Uint8Array) => void;
  onLevel: (level: number) => void;
}

const WORKLET_PROCESSOR_SOURCE = `
class OpcMobilePcmCaptureProcessor extends AudioWorkletProcessor {
  constructor(options) {
    super();
    const opts = options.processorOptions || {};
    this.targetRate = opts.targetSampleRate || 16000;
    this.chunkSamples = Math.max(320, Math.round((this.targetRate * (opts.chunkMs || 200)) / 1000));
    this.meterEvery = Math.max(160, Math.round((sampleRate * (opts.meterIntervalMs || 50)) / 1000));
    this.ratio = sampleRate / this.targetRate;
    this.phase = 0;
    this.prevSample = 0;
    this.hasPrev = false;
    this.outBuf = new Int16Array(this.chunkSamples);
    this.outIdx = 0;
    this.meterSumSq = 0;
    this.meterCount = 0;
  }

  emitSample(sample) {
    const clamped = sample < -1 ? -1 : sample > 1 ? 1 : sample;
    this.outBuf[this.outIdx++] = clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff;
    if (this.outIdx >= this.chunkSamples) {
      const payload = this.outBuf.buffer.slice(0);
      this.port.postMessage({ type: 'audio', buffer: payload }, [payload]);
      this.outIdx = 0;
    }
  }

  process(inputs) {
    const channel = inputs && inputs[0] && inputs[0][0];
    if (!channel || channel.length === 0) return true;

    for (let i = 0; i < channel.length; i += 1) {
      const s = channel[i];
      this.meterSumSq += s * s;
      this.meterCount += 1;
    }
    if (this.meterCount >= this.meterEvery) {
      const rms = Math.sqrt(this.meterSumSq / this.meterCount);
      const level = Math.min(1, Math.pow(rms * 3.8, 0.75));
      this.port.postMessage({ type: 'level', level });
      this.meterSumSq = 0;
      this.meterCount = 0;
    }

    if (Math.abs(this.ratio - 1) < 1e-6) {
      for (let i = 0; i < channel.length; i += 1) {
        this.emitSample(channel[i]);
      }
      return true;
    }

    if (!this.hasPrev) {
      this.prevSample = channel[0];
      this.hasPrev = true;
    }

    const totalAvail = channel.length;
    while (this.phase < totalAvail) {
      const base = Math.floor(this.phase);
      const frac = this.phase - base;
      const s0 = base <= 0 ? this.prevSample : channel[base - 1];
      const s1 = channel[base < totalAvail ? base : totalAvail - 1];
      this.emitSample(s0 + (s1 - s0) * frac);
      this.phase += this.ratio;
    }
    this.phase -= totalAvail;
    this.prevSample = channel[totalAvail - 1];
    return true;
  }
}
registerProcessor('opc-mobile-pcm-capture', OpcMobilePcmCaptureProcessor);
`;

export function encodeBytesToBase64(bytes: Uint8Array): string {
  if (bytes.byteLength === 0) return '';
  const chunks: string[] = [];
  const step = 0x8000;
  for (let i = 0; i < bytes.length; i += step) {
    const slice = bytes.subarray(i, i + step);
    chunks.push(String.fromCharCode(...slice));
  }
  return btoa(chunks.join(''));
}

export function describeMicrophoneError(err: unknown): string {
  const name = err && typeof err === 'object' && 'name' in err ? String((err as { name?: unknown }).name) : '';
  const message = err instanceof Error ? err.message : String(err);
  if (name === 'NotAllowedError' || name === 'PermissionDeniedError' || name === 'SecurityError') {
    return '无法获取麦克风权限，请在系统设置开启麦克风授权';
  }
  if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
    return '未检测到可用的手机麦克风设备';
  }
  if (name === 'NotReadableError' || name === 'TrackStartError') {
    return '手机麦克风正被其他应用占用，请稍后再试';
  }
  return message ? `麦克风启动失败：${message}` : '无法启动手机麦克风';
}

/**
 * Captures live phone microphone audio via Web Audio (`AudioWorkletNode` with `ScriptProcessorNode`
 * fallback) as mono signed 16-bit PCM frames after ensuring Android runtime permission is granted.
 */
export async function startMobilePcmCapture(
  options: MobilePcmCaptureOptions,
): Promise<() => Promise<void>> {
  const granted = await ensureMicrophonePermission();
  if (!granted) {
    throw new DOMException('Microphone permission denied', 'NotAllowedError');
  }
  if (!navigator.mediaDevices?.getUserMedia) {
    throw new Error('当前环境不支持麦克风采集');
  }

  const stream = await navigator.mediaDevices.getUserMedia({
    audio: {
      channelCount: 1,
      echoCancellation: true,
      noiseSuppression: true,
      autoGainControl: true,
    },
  });

  const AudioCtx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!AudioCtx) {
    for (const t of stream.getTracks()) t.stop();
    throw new Error('当前 WebView 不支持 AudioContext');
  }

  const chunkMs = options.chunkMs ?? 200;
  const meterIntervalMs = options.meterIntervalMs ?? 50;
  let audioContext: AudioContext;
  try {
    audioContext = new AudioCtx({ sampleRate: options.targetSampleRate });
  } catch {
    audioContext = new AudioCtx();
  }
  if (audioContext.state === 'suspended') {
    await audioContext.resume().catch(() => undefined);
  }

  const source = audioContext.createMediaStreamSource(stream);
  let stopped = false;

  const stopTracks = () => {
    for (const track of stream.getTracks()) track.stop();
  };

  if (typeof AudioWorkletNode !== 'undefined' && audioContext.audioWorklet) {
    const blob = new Blob([WORKLET_PROCESSOR_SOURCE], { type: 'application/javascript' });
    const blobUrl = URL.createObjectURL(blob);
    try {
      await audioContext.audioWorklet.addModule(blobUrl);
      const workletNode = new AudioWorkletNode(audioContext, 'opc-mobile-pcm-capture', {
        numberOfInputs: 1,
        numberOfOutputs: 1,
        channelCount: 1,
        processorOptions: {
          targetSampleRate: options.targetSampleRate,
          chunkMs,
          meterIntervalMs,
        },
      });
      const silentSink = audioContext.createGain();
      silentSink.gain.value = 0;

      workletNode.port.onmessage = (
        event: MessageEvent<{ type: string; buffer?: ArrayBuffer; level?: number }>,
      ) => {
        if (stopped) return;
        const data = event.data;
        if (data?.type === 'audio' && data.buffer) {
          options.onAudio(new Uint8Array(data.buffer));
        } else if (data?.type === 'level' && typeof data.level === 'number') {
          options.onLevel(data.level);
        }
      };

      source.connect(workletNode);
      workletNode.connect(silentSink);
      silentSink.connect(audioContext.destination);

      return async () => {
        if (stopped) return;
        stopped = true;
        workletNode.port.onmessage = null;
        try {
          source.disconnect();
          workletNode.disconnect();
          silentSink.disconnect();
        } catch {
          // Ignore teardown errors on already-closed graph.
        }
        stopTracks();
        await audioContext.close().catch(() => undefined);
      };
    } catch {
      // Fall back to ScriptProcessor below.
    } finally {
      URL.revokeObjectURL(blobUrl);
    }
  }

  const processor = audioContext.createScriptProcessor(4096, 1, 1);
  const silentSink = audioContext.createGain();
  silentSink.gain.value = 0;
  let lastMeterAt = 0;

  processor.onaudioprocess = (event: AudioProcessingEvent) => {
    if (stopped) return;
    const channel = event.inputBuffer.getChannelData(0);
    const now = performance.now();
    if (now - lastMeterAt >= meterIntervalMs) {
      lastMeterAt = now;
      options.onLevel(normalizedMeterLevel(computeFloatRms(channel)));
    }
    const pcm = resampleMonoFloatToPcm16(
      channel,
      audioContext.sampleRate,
      options.targetSampleRate,
    );
    if (pcm.byteLength > 0) options.onAudio(pcm);
  };

  source.connect(processor);
  processor.connect(silentSink);
  silentSink.connect(audioContext.destination);

  return async () => {
    if (stopped) return;
    stopped = true;
    processor.onaudioprocess = null;
    try {
      source.disconnect();
      processor.disconnect();
      silentSink.disconnect();
    } catch {
      // Ignore teardown errors.
    }
    stopTracks();
    await audioContext.close().catch(() => undefined);
  };
}

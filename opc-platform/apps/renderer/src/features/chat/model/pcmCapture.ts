import {
  computeFloatRms,
  normalizedMeterLevel,
  resampleMonoFloatToPcm16,
} from '@opc/shared/voiceDraft';

export { computeFloatRms, normalizedMeterLevel, resampleMonoFloatToPcm16 };

export interface PcmCaptureOptions {
  /** Target PCM16 mono sample rate requested by the active ASR backend (16000 or 24000 Hz). */
  targetSampleRate: number;
  /** Emitted frame cadence in ms (default 100 ms). */
  chunkMs?: number;
  /** Metering update interval in ms (default 40 ms). */
  meterIntervalMs?: number;
  onAudio: (pcm16: Uint8Array) => void;
  onLevel: (level: number) => void;
}

const WORKLET_PROCESSOR_SOURCE = `
class OpcPcmCaptureProcessor extends AudioWorkletProcessor {
  constructor(options) {
    super();
    const opts = options.processorOptions || {};
    this.targetRate = opts.targetSampleRate || 16000;
    this.chunkSamples = Math.max(320, Math.round((this.targetRate * (opts.chunkMs || 100)) / 1000));
    this.meterEvery = Math.max(160, Math.round((sampleRate * (opts.meterIntervalMs || 40)) / 1000));
    this.ratio = sampleRate / this.targetRate;
    this.phase = 0;
    this.prevSample = 0;
    this.hasPrev = false;
    this.outBuf = new Int16Array(this.chunkSamples);
    this.outIdx = 0;
    this.meterSumSq = 0;
    this.meterCount = 0;
  }

  flushChunk() {
    if (this.outIdx === 0) return;
    const slice = this.outBuf.slice(0, this.outIdx);
    this.outIdx = 0;
    this.port.postMessage({ type: 'audio', buffer: slice.buffer }, [slice.buffer]);
  }

  pushOutputSample(sample) {
    const clamped = sample < -1 ? -1 : sample > 1 ? 1 : sample;
    this.outBuf[this.outIdx++] = clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff;
    if (this.outIdx >= this.chunkSamples) {
      this.flushChunk();
    }
  }

  process(inputs) {
    const channel = inputs[0] && inputs[0][0];
    if (!channel || channel.length === 0) return true;

    for (let i = 0; i < channel.length; i++) {
      const v = channel[i];
      this.meterSumSq += v * v;
      this.meterCount += 1;
      if (this.meterCount >= this.meterEvery) {
        const rms = Math.sqrt(this.meterSumSq / this.meterCount);
        this.meterSumSq = 0;
        this.meterCount = 0;
        const level = Math.min(1, Math.pow(rms * 3.8, 0.75));
        this.port.postMessage({ type: 'level', level });
      }
    }

    if (Math.abs(this.ratio - 1) < 1e-6) {
      for (let i = 0; i < channel.length; i++) {
        this.pushOutputSample(channel[i]);
      }
      return true;
    }

    // Continuous fractional phase accumulator preserves exact pitch across 128-sample render quanta.
    if (!this.hasPrev) {
      this.prevSample = channel[0];
      this.hasPrev = true;
    }
    let pos = this.phase;
    while (pos < channel.length) {
      const idx = Math.floor(pos);
      const frac = pos - idx;
      const s0 = idx === 0 ? this.prevSample : channel[idx - 1];
      const s1 = channel[idx];
      this.pushOutputSample(s0 + (s1 - s0) * frac);
      pos += this.ratio;
    }
    this.phase = pos - channel.length;
    this.prevSample = channel[channel.length - 1];
    return true;
  }
}
registerProcessor('opc-pcm-capture', OpcPcmCaptureProcessor);
`;

/**
 * Starts real-time mono PCM16 capture + loudness metering from a `MediaStream`.
 * Uses an off-thread `AudioWorkletNode` with continuous phase resampling when
 * available, falling back cleanly to `ScriptProcessorNode` in constrained hosts.
 */
export async function startPcmCapture(
  stream: MediaStream,
  options: PcmCaptureOptions,
): Promise<() => Promise<void>> {
  const chunkMs = options.chunkMs ?? 100;
  const meterIntervalMs = options.meterIntervalMs ?? 40;
  const audioContext = new AudioContext();
  if (audioContext.state === 'suspended') {
    await audioContext.resume().catch(() => undefined);
  }
  const source = audioContext.createMediaStreamSource(stream);
  let stopped = false;

  if (audioContext.audioWorklet && typeof AudioWorkletNode !== 'undefined') {
    const blobUrl = URL.createObjectURL(
      new Blob([WORKLET_PROCESSOR_SOURCE], { type: 'application/javascript' }),
    );
    try {
      await audioContext.audioWorklet.addModule(blobUrl);
      const workletNode = new AudioWorkletNode(audioContext, 'opc-pcm-capture', {
        numberOfInputs: 1,
        numberOfOutputs: 1,
        channelCount: 1,
        processorOptions: {
          targetSampleRate: options.targetSampleRate,
          chunkMs,
          meterIntervalMs,
        },
      });
      // Connect via muted gain node so Chromium always pulls render quanta without speaker feedback.
      const silentSink = audioContext.createGain();
      silentSink.gain.value = 0;

      workletNode.port.onmessage = (event: MessageEvent<{ type: string; buffer?: ArrayBuffer; level?: number }>) => {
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
    await audioContext.close().catch(() => undefined);
  };
}

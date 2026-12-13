import {
  computeFloatRms,
  normalizedMeterLevel,
  resampleMonoFloatToPcm16,
} from '@opc/shared/voiceDraft';

export { computeFloatRms, normalizedMeterLevel, resampleMonoFloatToPcm16 };

export interface AudioWaveformSampler {
  /** Fills `out` with normalized [0..1] bar amplitudes reacting to live speech. */
  sampleBars(out: Float32Array): void;
  /** Latest normalized loudness [0..1]. */
  getLevel(): number;
}

export interface VoiceWaveformSampleInput {
  /** Byte frequency bins from AnalyserNode.getByteFrequencyData (0..255), or null when unavailable. */
  frequencyData: Uint8Array | null;
  /** AudioContext sampleRate in Hz (e.g. 48000 or 16000). */
  sampleRate: number;
  /** AnalyserNode.fftSize (e.g. 512). */
  fftSize: number;
  /** Ring buffer of recent normalized RMS levels [0..1]. */
  levelHistory: Float32Array;
  /** Next write index into `levelHistory`. */
  historyCursor: number;
  /** Current instant loudness [0..1]. */
  currentLevel: number;
}

const VOICE_BAND_MIN_HZ = 140;
const VOICE_BAND_MAX_HZ = 3_200;
const WAVEFORM_NOISE_GATE = 0.035;
const LEVEL_HISTORY_SIZE = 32;

/**
 * Pure bar-amplitude mapper for the real-time composer voice waveform.
 * Maps human voice frequency formants + outward-rippling RMS history onto a
 * center-weighted bell envelope so silence stays calm and speech blooms smoothly.
 */
export function computeVoiceWaveformBars(
  out: Float32Array,
  input: VoiceWaveformSampleInput,
): void {
  const count = out.length;
  if (count === 0) return;

  const { frequencyData, sampleRate, fftSize, levelHistory, historyCursor, currentLevel } = input;
  const historyLen = levelHistory.length;
  const center = (count - 1) / 2;

  const hasFreq = Boolean(frequencyData && frequencyData.length > 2 && sampleRate > 0 && fftSize > 0);
  const binHz = hasFreq ? sampleRate / fftSize : 0;
  const minBin = hasFreq ? Math.max(1, Math.ceil(VOICE_BAND_MIN_HZ / binHz)) : 0;
  const maxBin = hasFreq
    ? Math.min(frequencyData!.length - 1, Math.max(minBin + 1, Math.ceil(VOICE_BAND_MAX_HZ / binHz)))
    : 0;
  const binSpan = Math.max(1, maxBin - minBin);

  // Average energy across the core speech band prevents single-bin harmonic notches
  // from creating unnatural craters at the center of the waveform.
  let voiceBandAvg = 0;
  if (hasFreq) {
    let bandSum = 0;
    const bandCount = maxBin - minBin + 1;
    for (let b = minBin; b <= maxBin; b += 1) {
      bandSum += (frequencyData![b] ?? 0) / 255;
    }
    voiceBandAvg = bandCount > 0 ? bandSum / bandCount : 0;
  }

  for (let i = 0; i < count; i += 1) {
    const dist = center > 0 ? Math.abs(i - center) / center : 0;
    const bell = Math.pow(Math.cos(dist * Math.PI * 0.5), 1.3);
    const envelope = 0.1 + 0.9 * bell;

    let rmsRipple = currentLevel;
    if (historyLen > 0) {
      const delay = Math.min(historyLen - 1, Math.round(dist * 7));
      const idx = (historyCursor - 1 - delay + historyLen * 2) % historyLen;
      rmsRipple = levelHistory[idx] ?? currentLevel;
    }

    let rawEnergy: number;
    if (hasFreq) {
      const warped = Math.pow(dist, 1.3);
      const exactBin = minBin + warped * binSpan;
      const bMid = Math.min(maxBin, Math.round(exactBin));
      const bPrev = Math.max(minBin, bMid - 1);
      const bNext = Math.min(maxBin, bMid + 1);
      const localFreq =
        ((frequencyData![bPrev] ?? 0) * 0.25 +
          (frequencyData![bMid] ?? 0) * 0.5 +
          (frequencyData![bNext] ?? 0) * 0.25) /
        255;
      rawEnergy = localFreq * 0.58 + voiceBandAvg * 0.14 + rmsRipple * 0.28;
    } else {
      const harmonic = 0.86 + 0.14 * Math.sin(i * 1.15);
      rawEnergy = rmsRipple * harmonic;
    }

    const gated =
      rawEnergy <= WAVEFORM_NOISE_GATE
        ? 0
        : (rawEnergy - WAVEFORM_NOISE_GATE) / (1 - WAVEFORM_NOISE_GATE);
    const shaped = gated > 0 ? Math.pow(Math.min(1, gated), 0.82) * envelope : 0;
    out[i] = Math.max(0, Math.min(1, shaped));
  }
}

export interface PcmCaptureOptions {
  /** Target PCM16 mono sample rate requested by the active ASR backend (16000 or 24000 Hz). */
  targetSampleRate: number;
  /** Emitted frame cadence in ms (default 100 ms). */
  chunkMs?: number;
  /** Metering update interval in ms (default 40 ms). */
  meterIntervalMs?: number;
  onAudio: (pcm16: Uint8Array) => void;
  onLevel: (level: number) => void;
  /** Called once capture is running with a zero-re-render waveform sampler handle. */
  onSamplerReady?: (sampler: AudioWaveformSampler) => void;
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

  // Read-only parallel AnalyserNode for 60fps voice-band waveform visualization
  // (never connected to destination, so zero speaker feedback or PCM interference).
  let analyser: AnalyserNode | null = null;
  let freqBins: Uint8Array<ArrayBuffer> | null = null;
  try {
    if (typeof audioContext.createAnalyser === 'function') {
      analyser = audioContext.createAnalyser();
      analyser.fftSize = 512;
      analyser.smoothingTimeConstant = 0.62;
      analyser.minDecibels = -82;
      analyser.maxDecibels = -18;
      freqBins = new Uint8Array(analyser.frequencyBinCount);
      source.connect(analyser);
    }
  } catch {
    analyser = null;
    freqBins = null;
  }

  const levelHistory = new Float32Array(LEVEL_HISTORY_SIZE);
  let historyCursor = 0;
  let currentLevel = 0;

  const recordLevel = (level: number) => {
    currentLevel = level;
    levelHistory[historyCursor] = level;
    historyCursor = (historyCursor + 1) % LEVEL_HISTORY_SIZE;
    options.onLevel(level);
  };

  const sampler: AudioWaveformSampler = {
    sampleBars: (out: Float32Array) => {
      if (stopped) {
        out.fill(0);
        return;
      }
      if (analyser && freqBins) {
        analyser.getByteFrequencyData(freqBins);
      }
      computeVoiceWaveformBars(out, {
        frequencyData: freqBins,
        sampleRate: audioContext.sampleRate,
        fftSize: analyser?.fftSize ?? 512,
        levelHistory,
        historyCursor,
        currentLevel,
      });
    },
    getLevel: () => (stopped ? 0 : currentLevel),
  };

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
          recordLevel(data.level);
        }
      };

      source.connect(workletNode);
      workletNode.connect(silentSink);
      silentSink.connect(audioContext.destination);
      options.onSamplerReady?.(sampler);

      return async () => {
        if (stopped) return;
        stopped = true;
        workletNode.port.onmessage = null;
        try {
          source.disconnect();
          analyser?.disconnect();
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
      recordLevel(normalizedMeterLevel(computeFloatRms(channel)));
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
  options.onSamplerReady?.(sampler);

  return async () => {
    if (stopped) return;
    stopped = true;
    processor.onaudioprocess = null;
    try {
      source.disconnect();
      analyser?.disconnect();
      processor.disconnect();
      silentSink.disconnect();
    } catch {
      // Ignore teardown errors.
    }
    await audioContext.close().catch(() => undefined);
  };
}

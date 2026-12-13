import { describe, expect, it } from 'vitest';
import {
  computeFloatRms,
  computeVoiceWaveformBars,
  resampleMonoFloatToPcm16,
} from './pcmCapture';
import { computeWaveformBarCount } from '../ui/VoiceWaveformBar';

describe('pcmCapture helpers', () => {
  it('resamples 48kHz float32 audio down to 16kHz and 24kHz PCM16 cleanly', () => {
    const input = new Float32Array(4800); // 100ms at 48kHz
    for (let i = 0; i < input.length; i += 1) {
      input[i] = Math.sin((i / 48000) * 2 * Math.PI * 440) * 0.5;
    }

    const pcm16 = resampleMonoFloatToPcm16(input, 48_000, 16_000);
    expect(pcm16.byteLength).toBe(1600 * 2);

    const pcm24 = resampleMonoFloatToPcm16(input, 48_000, 24_000);
    expect(pcm24.byteLength).toBe(2400 * 2);
  });

  it('clamps out-of-range float samples safely on 1:1 passthrough', () => {
    const pcm = resampleMonoFloatToPcm16(new Float32Array([-2, 2, 0]), 16_000, 16_000);
    const view = new DataView(pcm.buffer);
    expect(view.getInt16(0, true)).toBe(-32768);
    expect(view.getInt16(2, true)).toBe(32767);
    expect(view.getInt16(4, true)).toBe(0);
  });

  it('computes expected RMS amplitude', () => {
    expect(computeFloatRms(new Float32Array(0))).toBe(0);
    expect(computeFloatRms(new Float32Array([0.5, -0.5]))).toBeCloseTo(0.5, 4);
  });

  it('maps silence to zero and live voice-band FFT energy to a symmetric center-peaked waveform', () => {
    const bars = new Float32Array(41);
    const silentFreq = new Uint8Array(256);
    const silentHistory = new Float32Array(32);

    computeVoiceWaveformBars(bars, {
      frequencyData: silentFreq,
      sampleRate: 48_000,
      fftSize: 512,
      levelHistory: silentHistory,
      historyCursor: 0,
      currentLevel: 0,
    });
    expect(Math.max(...bars)).toBe(0);

    // Simulate strong human speech formants across 180Hz-2500Hz.
    const speechFreq = new Uint8Array(256);
    for (let bin = 2; bin <= 28; bin += 1) {
      speechFreq[bin] = 210;
    }
    const speechHistory = new Float32Array(32).fill(0.65);
    computeVoiceWaveformBars(bars, {
      frequencyData: speechFreq,
      sampleRate: 48_000,
      fftSize: 512,
      levelHistory: speechHistory,
      historyCursor: 10,
      currentLevel: 0.72,
    });

    const center = bars[20]!;
    const midLeft = bars[10]!;
    const midRight = bars[30]!;
    const outerLeft = bars[0]!;
    const outerRight = bars[40]!;

    expect(center).toBeGreaterThan(0.65);
    expect(center).toBeGreaterThan(midLeft);
    expect(midLeft).toBeGreaterThan(outerLeft);
    expect(midLeft).toBeCloseTo(midRight, 4);
    expect(outerLeft).toBeCloseTo(outerRight, 4);
    expect(Math.max(...bars)).toBeLessThanOrEqual(1);
    expect(Math.min(...bars)).toBeGreaterThanOrEqual(0);
  });

  it('falls back cleanly to RMS history when AnalyserNode frequency data is unavailable', () => {
    const bars = new Float32Array(31);
    const history = new Float32Array(32).fill(0.55);
    computeVoiceWaveformBars(bars, {
      frequencyData: null,
      sampleRate: 48_000,
      fftSize: 512,
      levelHistory: history,
      historyCursor: 5,
      currentLevel: 0.55,
    });
    expect(bars[15]).toBeGreaterThan(0.4);
    expect(bars[15]).toBeGreaterThan(bars[0]!);
  });

  it('computes odd symmetric bar counts across viewport widths', () => {
    expect(computeWaveformBarCount(0)).toBe(21);
    expect(computeWaveformBarCount(360) % 2).toBe(1);
    expect(computeWaveformBarCount(640) % 2).toBe(1);
    expect(computeWaveformBarCount(2000)).toBe(89);
  });
});

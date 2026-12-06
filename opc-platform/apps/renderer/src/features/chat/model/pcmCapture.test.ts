import { describe, expect, it } from 'vitest';
import { computeFloatRms, resampleMonoFloatToPcm16 } from './pcmCapture';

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
});

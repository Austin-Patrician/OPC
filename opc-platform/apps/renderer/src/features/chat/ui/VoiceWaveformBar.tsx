import { memo, useEffect, useRef, type RefObject } from 'react';
import { cn } from '@/shared/lib/cn';
import type { AudioWaveformSampler } from '../model/pcmCapture';

export type VoiceWaveformPhase = 'connecting' | 'recording' | 'transcribing';

interface VoiceWaveformBarProps {
  phase: VoiceWaveformPhase;
  samplerRef: RefObject<AudioWaveformSampler | null>;
  className?: string;
}

const BAR_WIDTH_PX = 1.75;
const BAR_PITCH_PX = 5.5;
const MIN_BAR_COUNT = 21;
const MAX_BAR_COUNT = 89;
const MIN_BAR_HEIGHT_PX = 2.6;
const REDUCED_MOTION_INTERVAL_MS = 160;

/** Computes an odd bar count that fills the available width with symmetric spacing. */
export function computeWaveformBarCount(widthPx: number): number {
  if (!Number.isFinite(widthPx) || widthPx <= 0) return MIN_BAR_COUNT;
  const raw = Math.floor((widthPx - 8) / BAR_PITCH_PX);
  const clamped = Math.max(MIN_BAR_COUNT, Math.min(MAX_BAR_COUNT, raw));
  return clamped % 2 === 0 ? clamped - 1 : clamped;
}

function readBarInkColor(element: HTMLElement | null): string {
  if (typeof window === 'undefined') return '#111827';
  const target = element ?? document.documentElement;
  const computed = window.getComputedStyle(target).color;
  return computed && computed !== 'rgba(0, 0, 0, 0)' ? computed : '#111827';
}

function readPrefersReducedMotion(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false;
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

/**
 * Minimalist real-time vertical-bar audio waveform canvas for the chat composer.
 * Draws hairline vertical bars with center-weighted acoustic dynamics at 60fps
 * directly from the microphone sampler ref without causing React re-renders.
 */
export const VoiceWaveformBar = memo(function VoiceWaveformBar({
  phase,
  samplerRef,
  className,
}: VoiceWaveformBarProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const phaseRef = useRef<VoiceWaveformPhase>(phase);
  phaseRef.current = phase;

  useEffect(() => {
    const container = containerRef.current;
    const canvas = canvasRef.current;
    if (!container || !canvas) return undefined;
    const ctx = canvas.getContext('2d');
    if (!ctx) return undefined;

    let width = Math.max(120, container.clientWidth || 320);
    let height = Math.max(28, container.clientHeight || 34);
    let barCount = computeWaveformBarCount(width);
    let targetBars = new Float32Array(barCount);
    let displayBars = new Float32Array(barCount);
    let inkColor = readBarInkColor(container);

    const syncCanvasSize = () => {
      width = Math.max(120, container.clientWidth || width);
      height = Math.max(28, container.clientHeight || height);
      const nextCount = computeWaveformBarCount(width);
      if (nextCount !== barCount) {
        const nextDisplay = new Float32Array(nextCount);
        for (let i = 0; i < nextCount; i += 1) {
          const oldIdx = Math.min(
            barCount - 1,
            Math.round((i / Math.max(1, nextCount - 1)) * Math.max(0, barCount - 1)),
          );
          nextDisplay[i] = displayBars[oldIdx] ?? 0;
        }
        barCount = nextCount;
        targetBars = new Float32Array(barCount);
        displayBars = nextDisplay;
      }
      const dpr = Math.min(window.devicePixelRatio || 1, 3);
      const backingW = Math.round(width * dpr);
      const backingH = Math.round(height * dpr);
      if (canvas.width !== backingW || canvas.height !== backingH) {
        canvas.width = backingW;
        canvas.height = backingH;
      }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };

    const drawFrame = (timeSec: number, dt: number, reducedMotion: boolean) => {
      const currentPhase = phaseRef.current;
      const center = (barCount - 1) / 2;

      if (currentPhase === 'recording') {
        const sampler = samplerRef.current;
        if (sampler) {
          sampler.sampleBars(targetBars);
        } else {
          targetBars.fill(0);
        }
      } else if (currentPhase === 'connecting') {
        for (let i = 0; i < barCount; i += 1) {
          const dist = center > 0 ? Math.abs(i - center) / center : 0;
          const bell = Math.pow(Math.cos(dist * Math.PI * 0.5), 1.6);
          if (reducedMotion) {
            targetBars[i] = 0.08 * bell;
          } else {
            const wave = 0.5 + 0.5 * Math.sin(timeSec * 3.2 - dist * 5.2);
            targetBars[i] = (0.04 + 0.14 * wave) * bell;
          }
        }
      } else {
        // transcribing: calm converging settle pulse
        for (let i = 0; i < barCount; i += 1) {
          const dist = center > 0 ? Math.abs(i - center) / center : 0;
          const bell = Math.pow(Math.cos(dist * Math.PI * 0.5), 1.8);
          if (reducedMotion) {
            targetBars[i] = 0.06 * bell;
          } else {
            const pulse = 0.5 + 0.5 * Math.sin(timeSec * 2.4 + dist * 3.4);
            targetBars[i] = (0.03 + 0.11 * pulse) * bell;
          }
        }
      }

      const clampedDt = Math.min(0.12, Math.max(0.004, dt));
      const attackAlpha = reducedMotion ? 0.45 : 1 - Math.exp(-clampedDt / 0.03);
      const releaseAlpha = reducedMotion ? 0.35 : 1 - Math.exp(-clampedDt / 0.115);

      for (let i = 0; i < barCount; i += 1) {
        const target = targetBars[i] ?? 0;
        const prev = displayBars[i] ?? 0;
        const factor = target >= prev ? attackAlpha : releaseAlpha;
        displayBars[i] = prev + (target - prev) * factor;
      }

      ctx.clearRect(0, 0, width, height);
      ctx.fillStyle = inkColor;

      const totalSpan = (barCount - 1) * BAR_PITCH_PX + BAR_WIDTH_PX;
      const startX = (width - totalSpan) / 2;
      const midY = height / 2;
      const maxBarHeight = Math.max(12, height - 6);
      const radius = BAR_WIDTH_PX / 2;

      for (let i = 0; i < barCount; i += 1) {
        const dist = center > 0 ? Math.abs(i - center) / center : 0;
        const amp = displayBars[i] ?? 0;
        const barH = MIN_BAR_HEIGHT_PX + amp * (maxBarHeight - MIN_BAR_HEIGHT_PX);
        const x = startX + i * BAR_PITCH_PX;
        const y = midY - barH / 2;

        // Edge resting dots are lighter; active spoken peaks render at crisp full ink contrast.
        const restingAlpha = currentPhase === 'recording' ? 0.36 + (1 - dist) * 0.18 : 0.28 + (1 - dist) * 0.14;
        ctx.globalAlpha = Math.min(0.95, restingAlpha + amp * 0.58);

        ctx.beginPath();
        if (typeof ctx.roundRect === 'function') {
          ctx.roundRect(x, y, BAR_WIDTH_PX, barH, radius);
        } else {
          ctx.rect(x, y, BAR_WIDTH_PX, barH);
        }
        ctx.fill();
      }
      ctx.globalAlpha = 1;
    };

    const reducedMotionQuery =
      typeof window.matchMedia === 'function'
        ? window.matchMedia('(prefers-reduced-motion: reduce)')
        : null;

    let rafId: number | null = null;
    let reducedTimerId: number | null = null;
    let lastTimestamp: number | null = null;

    const stopLoop = () => {
      if (rafId !== null) {
        window.cancelAnimationFrame(rafId);
        rafId = null;
      }
      if (reducedTimerId !== null) {
        window.clearInterval(reducedTimerId);
        reducedTimerId = null;
      }
      lastTimestamp = null;
    };

    const tick = (timestamp: number) => {
      if (document.hidden) {
        rafId = null;
        lastTimestamp = null;
        return;
      }
      const dt = lastTimestamp === null ? 0.016 : (timestamp - lastTimestamp) / 1000;
      lastTimestamp = timestamp;
      drawFrame(timestamp / 1000, dt, false);
      rafId = window.requestAnimationFrame(tick);
    };

    const startLoop = () => {
      stopLoop();
      syncCanvasSize();
      if (document.hidden) return;
      const reduced = reducedMotionQuery?.matches ?? readPrefersReducedMotion();
      if (reduced) {
        drawFrame(performance.now() / 1000, 0.16, true);
        reducedTimerId = window.setInterval(() => {
          if (!document.hidden) {
            drawFrame(performance.now() / 1000, REDUCED_MOTION_INTERVAL_MS / 1000, true);
          }
        }, REDUCED_MOTION_INTERVAL_MS);
        return;
      }
      rafId = window.requestAnimationFrame(tick);
    };

    const resizeObserver =
      typeof ResizeObserver === 'function'
        ? new ResizeObserver(() => {
            syncCanvasSize();
            if (reducedMotionQuery?.matches ?? readPrefersReducedMotion()) {
              drawFrame(performance.now() / 1000, 0.016, true);
            }
          })
        : null;
    resizeObserver?.observe(container);

    const themeObserver =
      typeof MutationObserver === 'function'
        ? new MutationObserver(() => {
            inkColor = readBarInkColor(container);
            if (reducedMotionQuery?.matches ?? readPrefersReducedMotion()) {
              drawFrame(performance.now() / 1000, 0.016, true);
            }
          })
        : null;
    themeObserver?.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['data-theme', 'data-palette', 'class'],
    });

    const onVisibilityChange = () => {
      if (document.hidden) stopLoop();
      else startLoop();
    };
    const onMotionPrefChange = () => startLoop();

    document.addEventListener('visibilitychange', onVisibilityChange);
    reducedMotionQuery?.addEventListener('change', onMotionPrefChange);

    startLoop();

    return () => {
      stopLoop();
      resizeObserver?.disconnect();
      themeObserver?.disconnect();
      document.removeEventListener('visibilitychange', onVisibilityChange);
      reducedMotionQuery?.removeEventListener('change', onMotionPrefChange);
    };
  }, [samplerRef]);

  return (
    <div
      ref={containerRef}
      data-testid="voice-waveform-bar"
      data-voice-phase={phase}
      className={cn(
        'buddy-voice-waveform relative flex h-9 min-w-0 flex-1 items-center justify-center overflow-hidden text-ink select-none',
        className,
      )}
    >
      <canvas
        ref={canvasRef}
        aria-hidden="true"
        className="pointer-events-none block h-full w-full"
      />
    </div>
  );
});

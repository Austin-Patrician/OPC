import { describe, expect, it } from 'vitest';
import {
  canPanImage,
  clampPanOffset,
  clampScale,
  computeActualSizeScale,
  computeDoubleClickTargetScale,
  computeEffectiveMaxZoom,
  computeWheelZoomFactor,
  IMAGE_DEFAULT_MAX_ZOOM,
  IMAGE_HARD_MAX_ZOOM,
  IMAGE_MIN_ZOOM,
  INITIAL_IMAGE_TRANSFORM,
  normalizeWheelDelta,
  panByDelta,
  zoomAroundPoint,
  type ImageViewportMetrics,
} from './imageZoom';

const DESKTOP_METRICS: ImageViewportMetrics = {
  viewportWidth: 1000,
  viewportHeight: 700,
  baseWidth: 800,
  baseHeight: 600,
};

describe('imageZoom geometry & wheel math', () => {
  it('keeps the exact image pixel under the pointer pinned during local zoom-in', () => {
    // Pointer rests 200px right and 100px above viewport center.
    const focal = { x: 200, y: -100 };
    const start = INITIAL_IMAGE_TRANSFORM;

    // Image-space coordinate under pointer before zoom: u = (200 - 0)/1 = 200, v = -100.
    const zoomed = zoomAroundPoint(start, 3, focal, DESKTOP_METRICS);

    expect(zoomed.scale).toBe(3);
    // Scaled image is 2400x1800 inside 1000x700 -> maxPanX = 700, maxPanY = 550.
    // Raw target: x' = 200 - 200*3 = -400 (within ±700), y' = -100 - (-100)*3 = 200 (within ±550).
    expect(zoomed.x).toBeCloseTo(-400, 6);
    expect(zoomed.y).toBeCloseTo(200, 6);

    // Verify image point (200, -100) still projects to (200, -100) in viewport space.
    expect(zoomed.x + zoomed.scale * 200).toBeCloseTo(focal.x, 6);
    expect(zoomed.y + zoomed.scale * -100).toBeCloseTo(focal.y, 6);

    // Zoom in further around a different pointer location while already panned.
    const focal2 = { x: -120, y: 80 };
    const u2 = (focal2.x - zoomed.x) / zoomed.scale;
    const v2 = (focal2.y - zoomed.y) / zoomed.scale;
    const zoomedMore = zoomAroundPoint(zoomed, 5, focal2, DESKTOP_METRICS);
    expect(zoomedMore.x + zoomedMore.scale * u2).toBeCloseTo(focal2.x, 6);
    expect(zoomedMore.y + zoomedMore.scale * v2).toBeCloseTo(focal2.y, 6);
  });

  it('re-centers cleanly and clamps pan offset when zooming back out to fit', () => {
    const zoomed = zoomAroundPoint(INITIAL_IMAGE_TRANSFORM, 4, { x: 350, y: 240 }, DESKTOP_METRICS);
    expect(Math.abs(zoomed.x)).toBeGreaterThan(0);
    expect(Math.abs(zoomed.y)).toBeGreaterThan(0);

    const reset = zoomAroundPoint(zoomed, 1, { x: 350, y: 240 }, DESKTOP_METRICS);
    expect(reset).toEqual({ scale: 1, x: 0, y: 0 });
  });

  it('snaps smoothly to 1.0 when zooming back close to 100%', () => {
    const snapped = zoomAroundPoint(
      { scale: 1.2, x: -30, y: 20 },
      1.015,
      { x: 0, y: 0 },
      DESKTOP_METRICS,
    );
    expect(snapped).toEqual({ scale: 1, x: 0, y: 0 });
  });

  it('clamps pan offsets strictly to viewport edges and avoids -0', () => {
    // At 2x, 800x600 becomes 1600x1200 in 1000x700 -> maxX = 300, maxY = 250.
    const clamped = clampPanOffset(999, -999, 2, DESKTOP_METRICS);
    expect(clamped).toEqual({ x: 300, y: -250 });

    const fitted = clampPanOffset(-0.001, 50, 1, DESKTOP_METRICS);
    expect(Object.is(fitted.x, 0)).toBe(true);
    expect(Object.is(fitted.y, 0)).toBe(true);
    expect(canPanImage(1, DESKTOP_METRICS)).toBe(false);
    expect(canPanImage(2, DESKTOP_METRICS)).toBe(true);
  });

  it('falls back gracefully to viewport bounds before image base dimensions are measured', () => {
    const unmeasured: ImageViewportMetrics = {
      viewportWidth: 1000,
      viewportHeight: 600,
      baseWidth: 0,
      baseHeight: 0,
    };
    const panned = panByDelta({ scale: 2, x: 0, y: 0 }, 800, -400, unmeasured);
    expect(panned).toEqual({ scale: 2, x: 500, y: -300 });
  });

  it('produces odd-symmetric, bounded wheel zoom factors for mouse notches and trackpad pinch', () => {
    expect(computeWheelZoomFactor(0)).toBe(1);
    expect(computeWheelZoomFactor(Number.NaN)).toBe(1);

    // Mouse wheel up (negative deltaY) zooms in; down zooms out symmetrically.
    const upNotch = computeWheelZoomFactor(-100, 0);
    const downNotch = computeWheelZoomFactor(100, 0);
    expect(upNotch).toBeGreaterThan(1.2);
    expect(upNotch).toBeLessThan(1.3);
    expect(upNotch * downNotch).toBeCloseTo(1, 10);

    // Fine trackpad pinch delta produces smooth small steps.
    const pinchStep = computeWheelZoomFactor(-4, 0);
    expect(pinchStep).toBeGreaterThan(1.01);
    expect(pinchStep).toBeLessThan(1.04);

    // Line mode (deltaMode = 1) and page mode (deltaMode = 2) normalize cleanly.
    expect(normalizeWheelDelta(3, 1)).toBe(48);
    expect(normalizeWheelDelta(-1, 2)).toBe(-400);
    expect(computeWheelZoomFactor(-3, 1)).toBeGreaterThan(1.1);
  });

  it('expands effective max zoom for tall/wide high-resolution screenshots up to hard cap', () => {
    // 800x6000 tall webpage screenshot fitted into 100x750 box -> actual pixels at 8x.
    const actual = computeActualSizeScale(800, 6000, 100, 750);
    expect(actual).toBeCloseTo(8, 6);
    expect(computeEffectiveMaxZoom(actual)).toBe(16);

    // Extreme 1600x20000 screenshot still respects hard GPU cap.
    expect(computeEffectiveMaxZoom(30)).toBe(IMAGE_HARD_MAX_ZOOM);

    // Normal photo keeps default 8x max zoom.
    expect(computeEffectiveMaxZoom(1.5)).toBe(IMAGE_DEFAULT_MAX_ZOOM);
    expect(clampScale(0.1)).toBe(IMAGE_MIN_ZOOM);
  });

  it('computes intuitive double-click toggle scales', () => {
    // Standard image zooms to 2.5x from fit.
    expect(computeDoubleClickTargetScale(1, 1.5, 8)).toBe(2.5);
    // High-res image zooms up to actual pixels (capped at 4x).
    expect(computeDoubleClickTargetScale(1, 3.2, 8)).toBeCloseTo(3.2, 6);
    expect(computeDoubleClickTargetScale(1, 8, 16)).toBe(4);
    // Already zoomed resets to fit (1).
    expect(computeDoubleClickTargetScale(2.5, 3.2, 8)).toBe(1);
  });
});

import { describe, expect, it } from 'vitest';
import {
  captureTextZoomAnchor,
  computeNextTextZoom,
  computePreviewZoomTransform,
  computeTextZoomScrollAdjustment,
  DEFAULT_TEXT_MAX_ZOOM,
  DEFAULT_TEXT_MIN_ZOOM,
  updatePreviewZoomAnchor,
} from './textZoom';

describe('textZoom wheel & scroll anchor math', () => {
  it('zooms in on negative deltaY and out on positive deltaY symmetrically', () => {
    const zoomedIn = computeNextTextZoom(1, -100, 0);
    expect(zoomedIn).toBeGreaterThan(1.2);
    expect(zoomedIn).toBeLessThan(1.3);

    const back = computeNextTextZoom(zoomedIn, 100, 0);
    expect(back).toBe(1);
  });

  it('clamps strictly to min and max bounds while allowing fine trackpad steps', () => {
    expect(computeNextTextZoom(DEFAULT_TEXT_MAX_ZOOM, -120, 0)).toBe(DEFAULT_TEXT_MAX_ZOOM);
    expect(computeNextTextZoom(DEFAULT_TEXT_MIN_ZOOM, 120, 0)).toBe(DEFAULT_TEXT_MIN_ZOOM);

    // A small pinch gesture from min zoom still moves instead of rounding back down.
    const nudged = computeNextTextZoom(DEFAULT_TEXT_MIN_ZOOM, -1, 0);
    expect(nudged).toBeGreaterThan(DEFAULT_TEXT_MIN_ZOOM);

    // Custom bounds are respected.
    expect(computeNextTextZoom(1, -120, 0, { maxZoom: 1.1 })).toBe(1.1);
  });

  it('snaps smoothly back to 1 when crossing close to 100%', () => {
    expect(computeNextTextZoom(1.03, 4, 0)).toBe(1);
    expect(computeNextTextZoom(0.97, -4, 0)).toBe(1);
    // Zero or invalid deltas leave current zoom unchanged.
    expect(computeNextTextZoom(1.4, 0, 0)).toBe(1.4);
    expect(computeNextTextZoom(1.4, Number.NaN, 0)).toBe(1.4);
  });

  it('computes scroll deltas that keep the hovered content point under the pointer', () => {
    const scrollerRect = { left: 100, top: 80 };
    const beforeContentRect = { left: 160, top: -120 };
    const pointer = { clientX: 360, clientY: 280 };

    const anchor = captureTextZoomAnchor(
      beforeContentRect,
      scrollerRect,
      pointer.clientX,
      pointer.clientY,
      1,
      1.5,
    );
    expect(anchor.anchorX).toBe(200);
    expect(anchor.anchorY).toBe(400);

    // After CSS zoom increases to 1.5, suppose the centered block shifts slightly left.
    const afterContentRect = { left: 140, top: -120 };
    const adj = computeTextZoomScrollAdjustment(anchor, afterContentRect, scrollerRect, 1.5);
    // Horizontal: (140 + 200*1.5) - 360 = 440 - 360 = +80.
    // Vertical: (-120 + 400*1.5) - 280 = 480 - 280 = +200.
    expect(adj).toEqual({ deltaX: 80, deltaY: 200 });
  });

  it('ignores sub-pixel and invalid zoom scroll adjustments', () => {
    const anchor = captureTextZoomAnchor({ left: 0, top: 0 }, { left: 0, top: 0 }, 100, 100, 1, 1);
    expect(computeTextZoomScrollAdjustment(anchor, { left: 0.2, top: -0.3 }, { left: 0, top: 0 }, 1)).toEqual({
      deltaX: 0,
      deltaY: 0,
    });
    expect(computeTextZoomScrollAdjustment(anchor, { left: 0, top: 0 }, { left: 0, top: 0 }, 0)).toEqual({
      deltaX: 0,
      deltaY: 0,
    });
  });

  it('computes GPU preview transform keeping the hovered point fixed without re-reading layout', () => {
    const baseContentRect = { left: 120, top: 60 };
    const scrollerRect = { left: 80, top: 40 };
    const anchor = captureTextZoomAnchor(baseContentRect, scrollerRect, 320, 260, 1, 1.5);

    const preview = computePreviewZoomTransform(anchor, baseContentRect, scrollerRect, 1, 1.5);
    expect(preview.scale).toBe(1.5);
    // Point (200, 200) inside baseContentRect maps back to (320, 260).
    expect(baseContentRect.left + preview.translateX + 200 * preview.scale).toBeCloseTo(320, 6);
    expect(baseContentRect.top + preview.translateY + 200 * preview.scale).toBeCloseTo(260, 6);

    // Moving the pointer mid-gesture re-anchors cleanly against the preview transform.
    const nextAnchor = updatePreviewZoomAnchor(
      baseContentRect,
      scrollerRect,
      preview,
      470,
      360,
      1,
      2,
    );
    expect(nextAnchor.anchorX).toBeCloseTo(300, 6);
    expect(nextAnchor.anchorY).toBeCloseTo(266.666667, 5);
    const preview2 = computePreviewZoomTransform(nextAnchor, baseContentRect, scrollerRect, 1, 2);
    expect(baseContentRect.left + preview2.translateX + nextAnchor.anchorX * preview2.scale).toBeCloseTo(
      470,
      6,
    );
    expect(baseContentRect.top + preview2.translateY + nextAnchor.anchorY * preview2.scale).toBeCloseTo(
      360,
      6,
    );
  });
});

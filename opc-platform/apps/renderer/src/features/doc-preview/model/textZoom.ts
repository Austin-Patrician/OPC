import { clampScale, computeWheelZoomFactor } from '@/shared/ui/imageZoom';

export const DEFAULT_TEXT_MIN_ZOOM = 0.5;
export const DEFAULT_TEXT_MAX_ZOOM = 2.5;
const SNAP_TO_ONE_EPSILON = 0.025;
const SCROLL_ADJUST_EPSILON = 0.5;

export interface TextZoomRect {
  left: number;
  top: number;
}

export interface TextZoomAnchor {
  anchorX: number;
  anchorY: number;
  viewportX: number;
  viewportY: number;
  targetZoom: number;
}

export interface TextZoomLimits {
  minZoom?: number;
  maxZoom?: number;
}

export interface TextZoomPreviewTransform {
  translateX: number;
  translateY: number;
  scale: number;
}

/**
 * Computes the next zoom factor for `Ctrl/Cmd + wheel` or trackpad pinch gestures,
 * snapping smoothly back to `1` when approaching 100%.
 */
export function computeNextTextZoom(
  currentZoom: number,
  deltaY: number,
  deltaMode = 0,
  limits: TextZoomLimits = {},
): number {
  const minZoom = limits.minZoom ?? DEFAULT_TEXT_MIN_ZOOM;
  const maxZoom = limits.maxZoom ?? DEFAULT_TEXT_MAX_ZOOM;
  const safeCurrent = clampScale(currentZoom, minZoom, maxZoom);
  const factor = computeWheelZoomFactor(deltaY, deltaMode);
  if (factor === 1) return safeCurrent;

  const target = safeCurrent * factor;
  let next = clampScale(target, minZoom, maxZoom);
  const movingTowardOne =
    (safeCurrent > 1 && target < safeCurrent) || (safeCurrent < 1 && target > safeCurrent);
  if (movingTowardOne && Math.abs(next - 1) < SNAP_TO_ONE_EPSILON) {
    next = 1;
  }
  return next;
}

/**
 * Captures the pointer position in unscaled content coordinates so scroll offsets
 * can keep the hovered line pinned after CSS `zoom` reflows the document.
 */
export function captureTextZoomAnchor(
  contentRect: TextZoomRect,
  scrollerRect: TextZoomRect,
  clientX: number,
  clientY: number,
  currentZoom: number,
  targetZoom: number,
): TextZoomAnchor {
  const safeZoom = Number.isFinite(currentZoom) && currentZoom > 0 ? currentZoom : 1;
  return {
    anchorX: (clientX - contentRect.left) / safeZoom,
    anchorY: (clientY - contentRect.top) / safeZoom,
    viewportX: clientX - scrollerRect.left,
    viewportY: clientY - scrollerRect.top,
    targetZoom,
  };
}

/**
 * Returns the `scrollLeft`/`scrollTop` deltas needed after a CSS `zoom` change
 * to keep the captured content point directly under the pointer.
 */
export function computeTextZoomScrollAdjustment(
  anchor: TextZoomAnchor,
  contentRect: TextZoomRect,
  scrollerRect: TextZoomRect,
  appliedZoom: number,
): { deltaX: number; deltaY: number } {
  if (!Number.isFinite(appliedZoom) || appliedZoom <= 0) {
    return { deltaX: 0, deltaY: 0 };
  }
  const rawDeltaX =
    contentRect.left + anchor.anchorX * appliedZoom - (scrollerRect.left + anchor.viewportX);
  const rawDeltaY =
    contentRect.top + anchor.anchorY * appliedZoom - (scrollerRect.top + anchor.viewportY);
  return {
    deltaX: Number.isFinite(rawDeltaX) && Math.abs(rawDeltaX) >= SCROLL_ADJUST_EPSILON ? rawDeltaX : 0,
    deltaY: Number.isFinite(rawDeltaY) && Math.abs(rawDeltaY) >= SCROLL_ADJUST_EPSILON ? rawDeltaY : 0,
  };
}

/**
 * Re-anchors a gesture pointer against the un-transformed base layout rectangle while
 * a GPU `transform` preview is active, avoiding layout reads during rapid wheel/pinch frames.
 */
export function updatePreviewZoomAnchor(
  baseContentRect: TextZoomRect,
  scrollerRect: TextZoomRect,
  prevTransform: TextZoomPreviewTransform,
  clientX: number,
  clientY: number,
  baseZoom: number,
  targetZoom: number,
): TextZoomAnchor {
  const effectiveZoom =
    Number.isFinite(baseZoom) && baseZoom > 0 && Number.isFinite(prevTransform.scale) && prevTransform.scale > 0
      ? baseZoom * prevTransform.scale
      : 1;
  return {
    anchorX: (clientX - (baseContentRect.left + prevTransform.translateX)) / effectiveZoom,
    anchorY: (clientY - (baseContentRect.top + prevTransform.translateY)) / effectiveZoom,
    viewportX: clientX - scrollerRect.left,
    viewportY: clientY - scrollerRect.top,
    targetZoom,
  };
}

/**
 * Computes a GPU-composited `translate3d + scale` transform (origin `0 0`) that previews
 * `targetZoom` relative to `baseZoom` with zero layout reflow while pinning the hovered point.
 */
export function computePreviewZoomTransform(
  anchor: TextZoomAnchor,
  baseContentRect: TextZoomRect,
  scrollerRect: TextZoomRect,
  baseZoom: number,
  targetZoom: number,
): TextZoomPreviewTransform {
  const safeBase = Number.isFinite(baseZoom) && baseZoom > 0 ? baseZoom : 1;
  const scale = targetZoom / safeBase;
  const pointerClientX = scrollerRect.left + anchor.viewportX;
  const pointerClientY = scrollerRect.top + anchor.viewportY;
  const localX = anchor.anchorX * safeBase;
  const localY = anchor.anchorY * safeBase;
  return {
    translateX: pointerClientX - baseContentRect.left - localX * scale,
    translateY: pointerClientY - baseContentRect.top - localY * scale,
    scale,
  };
}

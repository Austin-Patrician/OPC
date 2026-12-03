export const IMAGE_MIN_ZOOM = 0.5;
export const IMAGE_DEFAULT_MAX_ZOOM = 8;
export const IMAGE_HARD_MAX_ZOOM = 20;
export const IMAGE_ZOOM_BUTTON_STEP = 1.25;
export const IMAGE_KEYBOARD_PAN_STEP = 64;

export interface ImageZoomTransform {
  scale: number;
  x: number;
  y: number;
}

export interface ImageViewportMetrics {
  viewportWidth: number;
  viewportHeight: number;
  baseWidth: number;
  baseHeight: number;
}

export interface ImagePoint {
  x: number;
  y: number;
}

export interface ZoomLimits {
  minScale?: number;
  maxScale?: number;
  snapToOne?: boolean;
}

export const INITIAL_IMAGE_TRANSFORM: ImageZoomTransform = {
  scale: 1,
  x: 0,
  y: 0,
};

function sanitizeZero(value: number): number {
  return Math.abs(value) < 0.01 ? 0 : value;
}

/**
 * Ratio needed to render the image at 1:1 natural CSS pixels relative to its
 * current fitted (`scale = 1`) box.
 */
export function computeActualSizeScale(
  naturalWidth: number,
  naturalHeight: number,
  baseWidth: number,
  baseHeight: number,
): number {
  if (
    !Number.isFinite(naturalWidth) ||
    !Number.isFinite(naturalHeight) ||
    !Number.isFinite(baseWidth) ||
    !Number.isFinite(baseHeight) ||
    naturalWidth <= 0 ||
    naturalHeight <= 0 ||
    baseWidth <= 0 ||
    baseHeight <= 0
  ) {
    return 1;
  }
  return Math.max(naturalWidth / baseWidth, naturalHeight / baseHeight);
}

/**
 * Allows inspecting ultra-tall or ultra-wide screenshots beyond 1:1 actual pixels
 * while capping extreme scales to protect GPU memory.
 */
export function computeEffectiveMaxZoom(
  actualSizeScale: number,
  baseMax = IMAGE_DEFAULT_MAX_ZOOM,
): number {
  const safeActual = Number.isFinite(actualSizeScale) && actualSizeScale > 0 ? actualSizeScale : 1;
  return Math.min(IMAGE_HARD_MAX_ZOOM, Math.max(baseMax, Math.ceil(safeActual * 2)));
}

export function clampScale(
  scale: number,
  minScale = IMAGE_MIN_ZOOM,
  maxScale = IMAGE_DEFAULT_MAX_ZOOM,
): number {
  if (!Number.isFinite(scale)) return 1;
  return Math.min(maxScale, Math.max(minScale, scale));
}

/**
 * Maximum pan distance from the viewport center along each axis so the image
 * edges never drift away from the viewport bounds.
 */
export function computePanBounds(scale: number, metrics: ImageViewportMetrics): ImagePoint {
  const { viewportWidth, viewportHeight, baseWidth, baseHeight } = metrics;

  let maxX = 0;
  if (viewportWidth > 0) {
    if (baseWidth > 0) {
      maxX = Math.max(0, (baseWidth * scale - viewportWidth) / 2);
    } else if (scale > 1) {
      maxX = (viewportWidth * (scale - 1)) / 2;
    }
  }

  let maxY = 0;
  if (viewportHeight > 0) {
    if (baseHeight > 0) {
      maxY = Math.max(0, (baseHeight * scale - viewportHeight) / 2);
    } else if (scale > 1) {
      maxY = (viewportHeight * (scale - 1)) / 2;
    }
  }

  return { x: maxX, y: maxY };
}

export function canPanImage(scale: number, metrics: ImageViewportMetrics): boolean {
  const bounds = computePanBounds(scale, metrics);
  return bounds.x > 0.5 || bounds.y > 0.5;
}

export function clampPanOffset(
  x: number,
  y: number,
  scale: number,
  metrics: ImageViewportMetrics,
): ImagePoint {
  const bounds = computePanBounds(scale, metrics);
  const clampedX = Math.min(bounds.x, Math.max(-bounds.x, Number.isFinite(x) ? x : 0));
  const clampedY = Math.min(bounds.y, Math.max(-bounds.y, Number.isFinite(y) ? y : 0));
  return {
    x: sanitizeZero(clampedX),
    y: sanitizeZero(clampedY),
  };
}

/** Normalizes WheelEvent deltas across pixel, line, and page delta modes. */
export function normalizeWheelDelta(delta: number, deltaMode = 0): number {
  if (!Number.isFinite(delta)) return 0;
  if (deltaMode === 1) return delta * 16;
  if (deltaMode === 2) return delta * 400;
  return delta;
}

/**
 * Smooth, odd-symmetric zoom multiplier for both discrete mouse wheels
 * (`Ctrl + wheel`, ~1.26x per notch) and fine-grained trackpad pinch gestures.
 */
export function computeWheelZoomFactor(deltaY: number, deltaMode = 0): number {
  const normalized = normalizeWheelDelta(deltaY, deltaMode);
  if (normalized === 0) return 1;
  return Math.exp(-0.24 * Math.tanh(normalized / 45));
}

/**
 * Zooms to `targetScale` while keeping the image pixel under `focalPoint`
 * (measured relative to the viewport center) pinned under the cursor.
 */
export function zoomAroundPoint(
  current: ImageZoomTransform,
  targetScale: number,
  focalPoint: ImagePoint,
  metrics: ImageViewportMetrics,
  limits: ZoomLimits = {},
): ImageZoomTransform {
  const minScale = limits.minScale ?? IMAGE_MIN_ZOOM;
  const maxScale = limits.maxScale ?? IMAGE_DEFAULT_MAX_ZOOM;
  let nextScale = clampScale(targetScale, minScale, maxScale);

  const movingTowardOne =
    (current.scale > 1 && targetScale < current.scale) ||
    (current.scale < 1 && targetScale > current.scale);
  if (limits.snapToOne !== false && movingTowardOne && Math.abs(nextScale - 1) < 0.025) {
    nextScale = 1;
  }

  if (Math.abs(nextScale - current.scale) < 1e-6) {
    const reclamped = clampPanOffset(current.x, current.y, current.scale, metrics);
    if (reclamped.x === current.x && reclamped.y === current.y) return current;
    return { scale: current.scale, x: reclamped.x, y: reclamped.y };
  }

  const ratio = nextScale / current.scale;
  const rawX = focalPoint.x - (focalPoint.x - current.x) * ratio;
  const rawY = focalPoint.y - (focalPoint.y - current.y) * ratio;
  const clamped = clampPanOffset(rawX, rawY, nextScale, metrics);

  return {
    scale: nextScale,
    x: clamped.x,
    y: clamped.y,
  };
}

export function panByDelta(
  current: ImageZoomTransform,
  deltaX: number,
  deltaY: number,
  metrics: ImageViewportMetrics,
): ImageZoomTransform {
  const clamped = clampPanOffset(current.x + deltaX, current.y + deltaY, current.scale, metrics);
  if (clamped.x === current.x && clamped.y === current.y) return current;
  return {
    scale: current.scale,
    x: clamped.x,
    y: clamped.y,
  };
}

/** Double-click zooms into a readable local view, or resets back to fit when zoomed. */
export function computeDoubleClickTargetScale(
  currentScale: number,
  actualSizeScale: number,
  maxScale: number,
): number {
  if (currentScale > 1.05) return 1;
  const preferred = Math.max(2.5, Math.min(actualSizeScale, 4));
  return clampScale(preferred, 1, maxScale);
}

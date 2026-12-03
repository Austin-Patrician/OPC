import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type MutableRefObject,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import { cn } from '@/shared/lib/cn';
import {
  canPanImage,
  clampPanOffset,
  clampScale,
  computeActualSizeScale,
  computeDoubleClickTargetScale,
  computeEffectiveMaxZoom,
  computeWheelZoomFactor,
  IMAGE_DEFAULT_MAX_ZOOM,
  IMAGE_MIN_ZOOM,
  IMAGE_ZOOM_BUTTON_STEP,
  INITIAL_IMAGE_TRANSFORM,
  normalizeWheelDelta,
  panByDelta,
  zoomAroundPoint,
  type ImageViewportMetrics,
  type ImageZoomTransform,
} from './imageZoom';

export interface ImageZoomController {
  zoomIn: () => void;
  zoomOut: () => void;
  reset: () => void;
  toggleActualSize: () => void;
  setScale: (scale: number) => void;
  panBy: (deltaX: number, deltaY: number) => void;
}

export interface ImageZoomSnapshot {
  scale: number;
  minScale: number;
  maxScale: number;
  actualSizeScale: number;
  naturalWidth: number;
  naturalHeight: number;
  isActualSize: boolean;
  canPan: boolean;
}

export interface ZoomableImageViewportProps {
  src: string;
  alt: string;
  onError?: () => void;
  surface?: 'dark' | 'light' | 'muted';
  minScale?: number;
  baseMaxScale?: number;
  resetKey?: string | number;
  controllerRef?: MutableRefObject<ImageZoomController | null>;
  onStateChange?: (snapshot: ImageZoomSnapshot) => void;
  className?: string;
  imageClassName?: string;
}

const SURFACE_CLASSES: Record<NonNullable<ZoomableImageViewportProps['surface']>, string> = {
  dark: 'bg-neutral-950/90',
  light: 'bg-white',
  muted: 'bg-surface-muted/75',
};

const EMPTY_METRICS: ImageViewportMetrics = {
  viewportWidth: 0,
  viewportHeight: 0,
  baseWidth: 0,
  baseHeight: 0,
};

interface DragSession {
  pointerId: number;
  startX: number;
  startY: number;
  originX: number;
  originY: number;
}

interface PinchSession {
  initialDistance: number;
  initialTransform: ImageZoomTransform;
  initialMidpoint: { x: number; y: number };
}

/**
 * Interactive image stage supporting cursor-anchored `Ctrl/Cmd + wheel` & trackpad pinch
 * zoom, pointer drag panning, plain-wheel 2D panning when zoomed, touch pinch, and
 * double-click local zoom toggle.
 */
export function ZoomableImageViewport({
  src,
  alt,
  onError,
  surface = 'dark',
  minScale = IMAGE_MIN_ZOOM,
  baseMaxScale = IMAGE_DEFAULT_MAX_ZOOM,
  resetKey,
  controllerRef,
  onStateChange,
  className,
  imageClassName,
}: ZoomableImageViewportProps) {
  const viewportRef = useRef<HTMLDivElement>(null);
  const imgRef = useRef<HTMLImageElement>(null);
  const metricsRef = useRef<ImageViewportMetrics>(EMPTY_METRICS);
  const transformRef = useRef<ImageZoomTransform>(INITIAL_IMAGE_TRANSFORM);
  const dragRef = useRef<DragSession | null>(null);
  const activePointersRef = useRef<Map<number, { x: number; y: number }>>(new Map());
  const pinchRef = useRef<PinchSession | null>(null);

  const [transform, setTransformState] = useState<ImageZoomTransform>(INITIAL_IMAGE_TRANSFORM);
  const [animate, setAnimate] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [naturalSize, setNaturalSize] = useState<{ width: number; height: number }>({
    width: 0,
    height: 0,
  });
  const [metricsVersion, setMetricsVersion] = useState(0);

  const actualSizeScale = computeActualSizeScale(
    naturalSize.width,
    naturalSize.height,
    metricsRef.current.baseWidth,
    metricsRef.current.baseHeight,
  );
  const maxScale = computeEffectiveMaxZoom(actualSizeScale, baseMaxScale);
  const maxScaleRef = useRef(maxScale);
  maxScaleRef.current = maxScale;
  const actualSizeScaleRef = useRef(actualSizeScale);
  actualSizeScaleRef.current = actualSizeScale;

  const commitTransform = useCallback(
    (next: ImageZoomTransform, shouldAnimate: boolean) => {
      transformRef.current = next;
      setAnimate(shouldAnimate);
      setTransformState(next);
    },
    [],
  );

  const measure = useCallback((): ImageViewportMetrics => {
    const viewport = viewportRef.current;
    const img = imgRef.current;
    if (img && img.complete && img.naturalWidth > 0 && img.naturalHeight > 0) {
      setNaturalSize((prev) =>
        prev.width === img.naturalWidth && prev.height === img.naturalHeight
          ? prev
          : { width: img.naturalWidth, height: img.naturalHeight },
      );
    }
    const next: ImageViewportMetrics = {
      viewportWidth: viewport?.clientWidth ?? 0,
      viewportHeight: viewport?.clientHeight ?? 0,
      baseWidth: img?.offsetWidth ?? 0,
      baseHeight: img?.offsetHeight ?? 0,
    };
    const prev = metricsRef.current;
    const changed =
      prev.viewportWidth !== next.viewportWidth ||
      prev.viewportHeight !== next.viewportHeight ||
      prev.baseWidth !== next.baseWidth ||
      prev.baseHeight !== next.baseHeight;
    metricsRef.current = next;
    if (changed) {
      const current = transformRef.current;
      const clamped = clampPanOffset(current.x, current.y, current.scale, next);
      if (clamped.x !== current.x || clamped.y !== current.y) {
        const adjusted = { scale: current.scale, x: clamped.x, y: clamped.y };
        transformRef.current = adjusted;
        setAnimate(false);
        setTransformState(adjusted);
      }
      setMetricsVersion((v) => v + 1);
    }
    return next;
  }, []);

  // Reset transform when explicitly requested (modal reopened / different file).
  useEffect(() => {
    dragRef.current = null;
    pinchRef.current = null;
    activePointersRef.current.clear();
    setDragging(false);
    commitTransform(INITIAL_IMAGE_TRANSFORM, false);
  }, [resetKey, commitTransform]);

  // Reset natural size when src changes; onLoad repopulates it.
  useEffect(() => {
    setNaturalSize({ width: 0, height: 0 });
  }, [src]);

  // Track viewport and fitted image box dimensions across window resizes.
  useEffect(() => {
    measure();
    if (typeof ResizeObserver === 'undefined') return undefined;
    const observer = new ResizeObserver(() => {
      measure();
    });
    if (viewportRef.current) observer.observe(viewportRef.current);
    if (imgRef.current) observer.observe(imgRef.current);
    return () => observer.disconnect();
  }, [measure, src]);

  // Non-passive wheel listener so Ctrl/Cmd + wheel & trackpad pinch prevent browser page zoom.
  useEffect(() => {
    const viewport = viewportRef.current;
    if (!viewport) return undefined;

    const onWheel = (event: WheelEvent) => {
      const metrics =
        metricsRef.current.viewportWidth > 0 && metricsRef.current.baseWidth > 0
          ? metricsRef.current
          : measure();

      if (event.ctrlKey || event.metaKey) {
        event.preventDefault();
        event.stopPropagation();
        const rect = viewport.getBoundingClientRect();
        const focalPoint = {
          x: event.clientX - rect.left - rect.width / 2,
          y: event.clientY - rect.top - rect.height / 2,
        };
        const factor = computeWheelZoomFactor(event.deltaY, event.deltaMode);
        const current = transformRef.current;
        const next = zoomAroundPoint(current, current.scale * factor, focalPoint, metrics, {
          minScale,
          maxScale: maxScaleRef.current,
        });
        commitTransform(next, false);
        return;
      }

      if (canPanImage(transformRef.current.scale, metrics)) {
        event.preventDefault();
        event.stopPropagation();
        const dx = normalizeWheelDelta(event.deltaX, event.deltaMode);
        const dy = normalizeWheelDelta(event.deltaY, event.deltaMode);
        const next = panByDelta(transformRef.current, -dx, -dy, metrics);
        commitTransform(next, false);
      }
    };

    viewport.addEventListener('wheel', onWheel, { passive: false });
    return () => viewport.removeEventListener('wheel', onWheel);
  }, [commitTransform, measure, minScale]);

  const zoomToScale = useCallback(
    (targetScale: number, focalPoint = { x: 0, y: 0 }, snapToOne = true) => {
      const metrics =
        metricsRef.current.viewportWidth > 0 ? metricsRef.current : measure();
      const next = zoomAroundPoint(transformRef.current, targetScale, focalPoint, metrics, {
        minScale,
        maxScale: maxScaleRef.current,
        snapToOne,
      });
      commitTransform(next, true);
    },
    [commitTransform, measure, minScale],
  );

  const zoomIn = useCallback(() => {
    zoomToScale(transformRef.current.scale * IMAGE_ZOOM_BUTTON_STEP);
  }, [zoomToScale]);

  const zoomOut = useCallback(() => {
    zoomToScale(transformRef.current.scale / IMAGE_ZOOM_BUTTON_STEP);
  }, [zoomToScale]);

  const reset = useCallback(() => {
    commitTransform(INITIAL_IMAGE_TRANSFORM, true);
  }, [commitTransform]);

  const toggleActualSize = useCallback(() => {
    const targetActual = clampScale(actualSizeScaleRef.current, minScale, maxScaleRef.current);
    if (targetActual <= 1.05) {
      commitTransform(INITIAL_IMAGE_TRANSFORM, true);
      return;
    }
    if (Math.abs(transformRef.current.scale - targetActual) < 0.08) {
      commitTransform(INITIAL_IMAGE_TRANSFORM, true);
    } else {
      zoomToScale(targetActual, { x: 0, y: 0 }, false);
    }
  }, [commitTransform, minScale, zoomToScale]);

  const setScale = useCallback(
    (nextScale: number) => {
      if (Math.abs(nextScale - 1) < 0.001) {
        commitTransform(INITIAL_IMAGE_TRANSFORM, true);
        return;
      }
      zoomToScale(nextScale, { x: 0, y: 0 }, false);
    },
    [commitTransform, zoomToScale],
  );

  const panBy = useCallback(
    (deltaX: number, deltaY: number) => {
      const metrics =
        metricsRef.current.viewportWidth > 0 ? metricsRef.current : measure();
      const next = panByDelta(transformRef.current, deltaX, deltaY, metrics);
      commitTransform(next, true);
    },
    [commitTransform, measure],
  );

  useEffect(() => {
    if (!controllerRef) return undefined;
    controllerRef.current = {
      zoomIn,
      zoomOut,
      reset,
      toggleActualSize,
      setScale,
      panBy,
    };
    return () => {
      controllerRef.current = null;
    };
  }, [controllerRef, panBy, reset, setScale, toggleActualSize, zoomIn, zoomOut]);

  const canPan = canPanImage(transform.scale, metricsRef.current);
  const isActualSize =
    actualSizeScale > 1.05 && Math.abs(transform.scale - actualSizeScale) < 0.08;

  useEffect(() => {
    onStateChange?.({
      scale: transform.scale,
      minScale,
      maxScale,
      actualSizeScale,
      naturalWidth: naturalSize.width,
      naturalHeight: naturalSize.height,
      isActualSize,
      canPan,
    });
  }, [
    onStateChange,
    transform.scale,
    minScale,
    maxScale,
    actualSizeScale,
    naturalSize.width,
    naturalSize.height,
    isActualSize,
    canPan,
    metricsVersion,
  ]);

  const handlePointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.pointerType === 'mouse' && event.button !== 0) return;

    activePointersRef.current.set(event.pointerId, {
      x: event.clientX,
      y: event.clientY,
    });

    if (activePointersRef.current.size === 2) {
      dragRef.current = null;
      setDragging(false);
      const viewport = viewportRef.current;
      if (!viewport) return;
      const rect = viewport.getBoundingClientRect();
      const [p1, p2] = Array.from(activePointersRef.current.values());
      if (!p1 || !p2) return;
      const dist = Math.hypot(p2.x - p1.x, p2.y - p1.y);
      if (dist > 0) {
        pinchRef.current = {
          initialDistance: dist,
          initialTransform: transformRef.current,
          initialMidpoint: {
            x: (p1.x + p2.x) / 2 - rect.left - rect.width / 2,
            y: (p1.y + p2.y) / 2 - rect.top - rect.height / 2,
          },
        };
      }
      return;
    }

    const metrics =
      metricsRef.current.viewportWidth > 0 ? metricsRef.current : measure();
    if (!canPanImage(transformRef.current.scale, metrics)) return;

    dragRef.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      originX: transformRef.current.x,
      originY: transformRef.current.y,
    };
    setDragging(true);
    try {
      event.currentTarget.setPointerCapture(event.pointerId);
    } catch {
      // Synthetic pointer events in tests may not support capture.
    }
  };

  const handlePointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (activePointersRef.current.has(event.pointerId)) {
      activePointersRef.current.set(event.pointerId, {
        x: event.clientX,
        y: event.clientY,
      });
    }

    if (pinchRef.current && activePointersRef.current.size === 2) {
      const viewport = viewportRef.current;
      if (!viewport) return;
      const metrics =
        metricsRef.current.viewportWidth > 0 ? metricsRef.current : measure();
      const rect = viewport.getBoundingClientRect();
      const [p1, p2] = Array.from(activePointersRef.current.values());
      if (!p1 || !p2) return;
      const dist = Math.hypot(p2.x - p1.x, p2.y - p1.y);
      if (dist <= 0) return;

      const session = pinchRef.current;
      const targetScale = session.initialTransform.scale * (dist / session.initialDistance);
      const currentMidpoint = {
        x: (p1.x + p2.x) / 2 - rect.left - rect.width / 2,
        y: (p1.y + p2.y) / 2 - rect.top - rect.height / 2,
      };
      const zoomed = zoomAroundPoint(
        session.initialTransform,
        targetScale,
        session.initialMidpoint,
        metrics,
        { minScale, maxScale: maxScaleRef.current },
      );
      const panned = panByDelta(
        zoomed,
        currentMidpoint.x - session.initialMidpoint.x,
        currentMidpoint.y - session.initialMidpoint.y,
        metrics,
      );
      commitTransform(panned, false);
      return;
    }

    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    const metrics =
      metricsRef.current.viewportWidth > 0 ? metricsRef.current : measure();
    const clamped = clampPanOffset(
      drag.originX + (event.clientX - drag.startX),
      drag.originY + (event.clientY - drag.startY),
      transformRef.current.scale,
      metrics,
    );
    commitTransform(
      { scale: transformRef.current.scale, x: clamped.x, y: clamped.y },
      false,
    );
  };

  const endPointer = (event: ReactPointerEvent<HTMLDivElement>) => {
    activePointersRef.current.delete(event.pointerId);
    if (activePointersRef.current.size < 2) {
      pinchRef.current = null;
    }
    if (dragRef.current?.pointerId === event.pointerId) {
      dragRef.current = null;
      setDragging(false);
      try {
        if (event.currentTarget.hasPointerCapture(event.pointerId)) {
          event.currentTarget.releasePointerCapture(event.pointerId);
        }
      } catch {
        // Ignore if capture was already released.
      }
    }
  };

  const handleDoubleClick = (event: React.MouseEvent<HTMLDivElement>) => {
    const viewport = viewportRef.current;
    if (!viewport) return;
    const metrics =
      metricsRef.current.viewportWidth > 0 ? metricsRef.current : measure();
    const rect = viewport.getBoundingClientRect();
    const focalPoint = {
      x: event.clientX - rect.left - rect.width / 2,
      y: event.clientY - rect.top - rect.height / 2,
    };
    const targetScale = computeDoubleClickTargetScale(
      transformRef.current.scale,
      actualSizeScaleRef.current,
      maxScaleRef.current,
    );
    if (targetScale === 1) {
      commitTransform(INITIAL_IMAGE_TRANSFORM, true);
      return;
    }
    const next = zoomAroundPoint(transformRef.current, targetScale, focalPoint, metrics, {
      minScale,
      maxScale: maxScaleRef.current,
      snapToOne: false,
    });
    commitTransform(next, true);
  };

  const cursorClass = dragging
    ? 'cursor-grabbing'
    : canPan
      ? 'cursor-grab'
      : 'cursor-zoom-in';

  return (
    <div
      ref={viewportRef}
      data-testid="zoomable-image-viewport"
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={endPointer}
      onPointerCancel={endPointer}
      onDoubleClick={handleDoubleClick}
      className={cn(
        'relative flex h-full w-full min-h-0 min-w-0 select-none items-center justify-center overflow-hidden p-4',
        SURFACE_CLASSES[surface],
        canPan && 'touch-none',
        cursorClass,
        className,
      )}
    >
      <img
        ref={imgRef}
        src={src}
        alt={alt}
        draggable={false}
        onLoad={(event) => {
          const { naturalWidth, naturalHeight } = event.currentTarget;
          if (naturalWidth > 0 && naturalHeight > 0) {
            setNaturalSize({ width: naturalWidth, height: naturalHeight });
          }
          measure();
        }}
        onError={onError}
        style={{
          transform: `translate(${transform.x}px, ${transform.y}px) scale(${transform.scale})`,
          transformOrigin: 'center center',
        }}
        className={cn(
          'max-h-full max-w-full select-none object-contain',
          animate && 'motion-safe:transition-transform motion-safe:duration-150 motion-safe:ease-out',
          imageClassName,
        )}
      />
    </div>
  );
}

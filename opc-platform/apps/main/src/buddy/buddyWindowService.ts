import path from 'node:path';
import { BrowserWindow, screen } from 'electron';
import {
  IPC,
  type BuddyAnchorPosition,
  type BuddyOverlayDock,
  type BuddyOverlayPrefsPatch,
  type BuddyOverlaySignalPayload,
  type BuddyOverlaySize,
  type BuddyOverlayState,
  type BuddyPeekSide,
  type BuddyScreenPosition,
} from '@opc/shared/ipc';

export interface BuddyRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface BuddyPoint {
  x: number;
  y: number;
}

/** Returns true when two window rects share identical integer position and dimensions. */
export function rectsEqual(a: BuddyRect, b: BuddyRect): boolean {
  return a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height;
}

/** Returns true when `inner` lies completely inside `outer`. */
export function rectContains(outer: BuddyRect, inner: BuddyRect): boolean {
  return (
    inner.x >= outer.x &&
    inner.y >= outer.y &&
    inner.x + inner.width <= outer.x + outer.width &&
    inner.y + inner.height <= outer.y + outer.height
  );
}

/** Rejects Win32 `-32000` minimized sentinel coordinates and zero-sized bounds. */
export function isValidTrackedMainBounds(rect: BuddyRect): boolean {
  return rect.width > 0 && rect.height > 0 && rect.x > -30000 && rect.y > -30000;
}

export const DEFAULT_BUDDY_ANCHOR: BuddyAnchorPosition = { right: 24, bottom: 24 };

export const BUDDY_WINDOW_DIMENSIONS: Record<
  BuddyOverlaySize,
  { width: number; height: number; bearSize: number; bottomPad: number }
> = {
  sm: { width: 248, height: 248, bearSize: 116, bottomPad: 24 },
  md: { width: 268, height: 288, bearSize: 156, bottomPad: 24 },
  lg: { width: 288, height: 328, bearSize: 196, bottomPad: 24 },
};

/** Computes the bear circle's screen geometry inside an overlay window rect. */
export function getBearGeometry(
  bounds: Pick<BuddyRect, 'x' | 'y'>,
  size: BuddyOverlaySize,
): {
  left: number;
  right: number;
  top: number;
  bottom: number;
  centerX: number;
  centerY: number;
  bearSize: number;
  bottomPad: number;
  width: number;
  height: number;
} {
  const dims = BUDDY_WINDOW_DIMENSIONS[size];
  const leftOffset = (dims.width - dims.bearSize) / 2;
  const left = bounds.x + leftOffset;
  const right = left + dims.bearSize;
  const bottom = bounds.y + dims.height - dims.bottomPad;
  const top = bottom - dims.bearSize;
  return {
    left,
    right,
    top,
    bottom,
    centerX: left + dims.bearSize / 2,
    centerY: top + dims.bearSize / 2,
    bearSize: dims.bearSize,
    bottomPad: dims.bottomPad,
    width: dims.width,
    height: dims.height,
  };
}

/** Returns true when the bear body center lies inside `mainBounds`. */
export function isBuddyInsideMainWindow(
  buddyBounds: Pick<BuddyRect, 'x' | 'y'>,
  mainBounds: BuddyRect,
  size: BuddyOverlaySize,
): boolean {
  const bear = getBearGeometry(buddyBounds, size);
  return (
    bear.centerX >= mainBounds.x &&
    bear.centerX <= mainBounds.x + mainBounds.width &&
    bear.centerY >= mainBounds.y &&
    bear.centerY <= mainBounds.y + mainBounds.height
  );
}

/** Picks `'left'` or `'right'` peek edge based on which horizontal half of `container` the bear sits in. */
export function resolvePeekSideForRect(
  buddyBounds: Pick<BuddyRect, 'x' | 'y'>,
  container: BuddyRect,
  size: BuddyOverlaySize,
): BuddyPeekSide {
  const bear = getBearGeometry(buddyBounds, size);
  return bear.centerX < container.x + container.width / 2 ? 'left' : 'right';
}

/** Converts floating buddy screen coordinates into main-window-relative `{ right, bottom }` anchor offsets. */
export function computeAnchorFromBuddyBounds(
  buddyBounds: Pick<BuddyRect, 'x' | 'y'>,
  mainBounds: BuddyRect,
  size: BuddyOverlaySize,
): BuddyAnchorPosition {
  const dims = BUDDY_WINDOW_DIMENSIONS[size];
  const bear = getBearGeometry(buddyBounds, size);
  const maxRight = Math.max(0, mainBounds.width - dims.bearSize);
  const maxBottom = Math.max(0, mainBounds.height - dims.bearSize);
  return {
    right: Math.round(Math.min(maxRight, Math.max(0, mainBounds.x + mainBounds.width - bear.right))),
    bottom: Math.round(Math.min(maxBottom, Math.max(0, mainBounds.y + mainBounds.height - bear.bottom))),
  };
}

/** Computes vertical distance from `mainBounds` bottom edge to the bear's bottom edge (for app side-peek). */
export function computePeekBottomOffset(
  buddyBounds: Pick<BuddyRect, 'y'>,
  mainBounds: BuddyRect,
  size: BuddyOverlaySize,
): number {
  const dims = BUDDY_WINDOW_DIMENSIONS[size];
  const bearBottom = buddyBounds.y + dims.height - dims.bottomPad;
  const maxBottom = Math.max(0, mainBounds.height - dims.bearSize);
  return Math.round(Math.min(maxBottom, Math.max(0, mainBounds.y + mainBounds.height - bearBottom)));
}

/**
 * Clamps buddy overlay bounds against a display work area while allowing padding
 * (bubbles/aura) to extend beyond edges as long as at least 72px of the bear remains grabbable.
 */
export function clampBuddyBoundsToWorkArea(
  bounds: BuddyRect,
  workArea: BuddyRect,
  bearSize: number,
  bottomPad: number,
): BuddyRect {
  const keepVisible = Math.min(72, bearSize);
  const leftOffset = (bounds.width - bearSize) / 2;
  const bearRightOffset = leftOffset + bearSize;
  const bearBottomOffset = bounds.height - bottomPad;
  const bearTopOffset = bearBottomOffset - bearSize;

  const minX = workArea.x + keepVisible - bearRightOffset;
  const maxX = Math.max(minX, workArea.x + workArea.width - keepVisible - leftOffset);
  const minY = workArea.y + keepVisible - bearBottomOffset;
  const maxY = Math.max(minY, workArea.y + workArea.height - keepVisible - bearTopOffset);

  return {
    x: Math.round(Math.min(maxX, Math.max(minX, bounds.x))),
    y: Math.round(Math.min(maxY, Math.max(minY, bounds.y))),
    width: Math.round(bounds.width),
    height: Math.round(bounds.height),
  };
}

/** Places the floating bear anchored relative to `mainBounds` (`{ right: 24, bottom: 24 }` by default). */
export function computeAnchoredBuddyBounds(
  mainBounds: BuddyRect,
  size: BuddyOverlaySize,
  workArea: BuddyRect,
  anchor?: BuddyAnchorPosition | null,
): BuddyRect {
  const dims = BUDDY_WINDOW_DIMENSIONS[size];
  const effectiveAnchor = anchor ?? DEFAULT_BUDDY_ANCHOR;
  const maxRight = Math.max(0, mainBounds.width - dims.bearSize);
  const maxBottom = Math.max(0, mainBounds.height - dims.bearSize);
  const rightOffset = Math.min(maxRight, Math.max(0, effectiveAnchor.right));
  const bottomOffset = Math.min(maxBottom, Math.max(0, effectiveAnchor.bottom));
  const rawX = mainBounds.x + mainBounds.width - rightOffset - (dims.width + dims.bearSize) / 2;
  const rawY = mainBounds.y + mainBounds.height - bottomOffset - (dims.height - dims.bottomPad);
  return clampBuddyBoundsToWorkArea(
    { x: Math.round(rawX), y: Math.round(rawY), width: dims.width, height: dims.height },
    workArea,
    dims.bearSize,
    dims.bottomPad,
  );
}

/** Places the floating overlay flush on the display's left or right edge for desktop side-peek docking. */
export function computePeekBuddyBounds(
  currentBounds: BuddyRect,
  size: BuddyOverlaySize,
  workArea: BuddyRect,
  side: BuddyPeekSide = 'right',
): BuddyRect {
  const dims = BUDDY_WINDOW_DIMENSIONS[size];
  const targetX = side === 'left' ? workArea.x : workArea.x + workArea.width - dims.width;
  const clamped = clampBuddyBoundsToWorkArea(
    {
      x: targetX,
      y: currentBounds.y,
      width: dims.width,
      height: dims.height,
    },
    workArea,
    dims.bearSize,
    dims.bottomPad,
  );
  return {
    ...clamped,
    x: Math.round(targetX),
  };
}

/** Places the floating overlay flush against `mainBounds` left or right border for in-app side-peek docking. */
export function computeAppPeekBuddyBounds(
  mainBounds: BuddyRect,
  size: BuddyOverlaySize,
  side: BuddyPeekSide,
  bottomOffset: number,
  workArea: BuddyRect,
): BuddyRect {
  const dims = BUDDY_WINDOW_DIMENSIONS[size];
  const maxBottom = Math.max(0, mainBounds.height - dims.bearSize);
  const clampedBottom = Math.min(maxBottom, Math.max(0, bottomOffset));
  const rawX = side === 'left' ? mainBounds.x : mainBounds.x + mainBounds.width - dims.width;
  const rawY = mainBounds.y + mainBounds.height - clampedBottom - (dims.height - dims.bottomPad);
  const clamped = clampBuddyBoundsToWorkArea(
    { x: Math.round(rawX), y: Math.round(rawY), width: dims.width, height: dims.height },
    workArea,
    dims.bearSize,
    dims.bottomPad,
  );
  const minWorkX = workArea.x;
  const maxWorkX = Math.max(minWorkX, workArea.x + workArea.width - dims.width);
  return {
    ...clamped,
    x: Math.round(Math.min(maxWorkX, Math.max(minWorkX, rawX))),
  };
}

/**
 * Computes new overlay bounds from a cursor delta relative to drag start, explicitly preserving
 * DIP width/height to prevent transparent-window drift across mixed-DPI monitors on Windows.
 */
export function computeDraggedBuddyBounds(
  startWin: BuddyRect,
  startCursor: BuddyPoint,
  currentCursor: BuddyPoint,
  size: BuddyOverlaySize,
  workArea: BuddyRect,
): BuddyRect {
  const dims = BUDDY_WINDOW_DIMENSIONS[size];
  return clampBuddyBoundsToWorkArea(
    {
      x: Math.round(startWin.x + (currentCursor.x - startCursor.x)),
      y: Math.round(startWin.y + (currentCursor.y - startCursor.y)),
      width: dims.width,
      height: dims.height,
    },
    workArea,
    dims.bearSize,
    dims.bottomPad,
  );
}

/** Keeps the bottom-center bear anchor steady when cycling companion size. */
export function computeResizedBuddyBounds(
  currentBounds: BuddyRect,
  nextSize: BuddyOverlaySize,
  workArea: BuddyRect,
): BuddyRect {
  const dims = BUDDY_WINDOW_DIMENSIONS[nextSize];
  const prevCenterX = currentBounds.x + currentBounds.width / 2;
  const prevBottom = currentBounds.y + currentBounds.height;
  return clampBuddyBoundsToWorkArea(
    {
      x: Math.round(prevCenterX - dims.width / 2),
      y: Math.round(prevBottom - dims.height),
      width: dims.width,
      height: dims.height,
    },
    workArea,
    dims.bearSize,
    dims.bottomPad,
  );
}

/** Determines whether the desktop floating Buddy overlay should be displayed. */
export function shouldShowBuddyOverlay(
  state: BuddyOverlayState | null,
  mainWindowOpen: boolean,
  mainWindowVisible = true,
): boolean {
  if (!mainWindowOpen || !state) return false;
  if (!state.enabled || !state.desktopFloat) return false;
  const isDetached = Boolean(state.screenPosition);
  if (!isDetached && !mainWindowVisible) return false;
  if (state.hidden && !isDetached && !state.anchorPosition) return false;
  return true;
}

/**
 * Evaluates whether `mainWindow` is actually visible on-screen rather than
 * minimized, hidden, or parked at Win32's `(-32000, -32000)` sentinel bounds
 * while Chromium/DWM transition events settle.
 */
export function isMainWindowActuallyVisible(input: {
  exists: boolean;
  destroyed: boolean;
  visible: boolean;
  minimized: boolean;
  minimizedLatch?: boolean;
  bounds?: BuddyRect | null;
}): boolean {
  if (!input.exists || input.destroyed) return false;
  if (!input.visible || input.minimized || input.minimizedLatch) return false;
  if (input.bounds && !isValidTrackedMainBounds(input.bounds)) return false;
  return true;
}

export interface BuddyWindowServiceOptions {
  mainDir: string;
  isDev: boolean;
  rendererUrl?: string;
  isSmoke?: boolean;
}

/**
 * Manages the standalone transparent, frameless, click-through Electron `BrowserWindow`
 * that hosts Buddy above the desktop and tracks `mainWindow` when not manually dragged elsewhere.
 */
export class BuddyWindowService {
  private mainWindow: BrowserWindow | null = null;
  private unbindMainListeners: (() => void) | null = null;
  private buddyWindow: BrowserWindow | null = null;
  private buddyReady = false;
  private appliedAlwaysOnTop: boolean | null = null;
  private state: BuddyOverlayState | null = null;
  private interactive = false;
  private mainHiddenToTray = false;
  private mainMinimized = false;
  private mainMinimizedAt = 0;
  private visibilityTimers: Array<ReturnType<typeof setTimeout>> = [];
  private prePeekBounds: BuddyRect | null = null;
  private peekBottomOffset: number | null = null;
  private lastAppliedBounds: BuddyRect | null = null;
  private lastTrackedMainBounds: BuddyRect | null = null;
  private cachedWorkArea: { workArea: BuddyRect; cachedAt: number } | null = null;
  private dragSession: {
    startCursor: BuddyPoint;
    startWin: BuddyRect;
    timer: ReturnType<typeof setInterval>;
  } | null = null;

  constructor(private readonly options: BuddyWindowServiceOptions) {}

  isBuddyWindow(win: BrowserWindow | null | undefined): boolean {
    return Boolean(win && this.buddyWindow && win === this.buddyWindow);
  }

  attachMainWindow(win: BrowserWindow): void {
    this.unbindMainListeners?.();
    this.clearVisibilityTimers();
    this.mainWindow = win;
    this.mainHiddenToTray = false;
    this.mainMinimized = !win.isDestroyed() && win.isMinimized();
    this.mainMinimizedAt = this.mainMinimized ? Date.now() : 0;

    // Sync solely from post-commit canonical `mainWindow.getBounds()` on every `move`/`resize`:
    // mixing Win32 `will-move` (`WM_MOVING`, which includes invisible thick-frame border insets
    // on `titleBarStyle: 'hidden'`) or dropping intermediate frames causes severe drag jitter.
    const handleBoundsTransition = (final: boolean) => {
      if (final) this.cachedWorkArea = null;
      if (win.isDestroyed()) return;
      const bounds = this.safeWindowBounds(win);
      const hiddenOrMinimized =
        win.isMinimized() || !win.isVisible() || (bounds !== null && !isValidTrackedMainBounds(bounds));
      if (hiddenOrMinimized) {
        this.syncMainWindowVisibility();
        this.scheduleVisibilityRecheck();
        return;
      }
      // Recover if the OS restored the window (e.g. Win+D toggle) without emitting `restore`/`focus`.
      if (this.mainMinimized && Date.now() - this.mainMinimizedAt > 250) {
        this.mainMinimized = false;
      }
      if (
        !this.mainMinimized &&
        this.state &&
        !this.state.screenPosition &&
        (!this.buddyWindow || !this.buddyWindow.isVisible())
      ) {
        this.syncMainWindowVisibility();
        return;
      }
      this.syncAnchoredBoundsToMain(final);
    };

    const handleMoveOrResize = () => handleBoundsTransition(false);
    const handleFinalBoundsChange = () => handleBoundsTransition(true);
    const handleMaximize = () => {
      this.mainMinimized = false;
      handleBoundsTransition(true);
      this.scheduleVisibilityRecheck();
    };
    const handleUnmaximize = () => {
      if (!win.isDestroyed() && !win.isMinimized()) {
        this.mainMinimized = false;
      }
      handleBoundsTransition(true);
    };
    const handleMinimize = () => {
      this.mainMinimized = true;
      this.mainMinimizedAt = Date.now();
      this.syncMainWindowVisibility();
      this.scheduleVisibilityRecheck();
    };
    const handleRestore = () => {
      this.mainMinimized = false;
      this.syncMainWindowVisibility();
      this.scheduleVisibilityRecheck();
    };
    const handleShowOrFocus = () => {
      if (!win.isDestroyed() && !win.isMinimized()) {
        this.mainMinimized = false;
      }
      this.syncMainWindowVisibility();
      this.scheduleVisibilityRecheck();
    };
    const handleHideOrBlur = () => {
      this.syncMainWindowVisibility();
      this.scheduleVisibilityRecheck();
    };
    const handleClosed = () => {
      this.clearVisibilityTimers();
      this.unbindMainListeners?.();
      this.unbindMainListeners = null;
      this.mainWindow = null;
      this.mainHiddenToTray = false;
      this.mainMinimized = false;
      this.mainMinimizedAt = 0;
      this.cancelDragSession();
      this.destroyBuddyWindow();
    };

    win.on('move', handleMoveOrResize);
    win.on('moved', handleFinalBoundsChange);
    win.on('resize', handleMoveOrResize);
    win.on('resized', handleFinalBoundsChange);
    win.on('maximize', handleMaximize);
    win.on('unmaximize', handleUnmaximize);
    win.on('minimize', handleMinimize);
    win.on('restore', handleRestore);
    win.on('hide', handleHideOrBlur);
    win.on('blur', handleHideOrBlur);
    win.on('show', handleShowOrFocus);
    win.on('focus', handleShowOrFocus);
    win.on('closed', handleClosed);

    this.unbindMainListeners = () => {
      this.clearVisibilityTimers();
      if (!win.isDestroyed()) {
        win.off('move', handleMoveOrResize);
        win.off('moved', handleFinalBoundsChange);
        win.off('resize', handleMoveOrResize);
        win.off('resized', handleFinalBoundsChange);
        win.off('maximize', handleMaximize);
        win.off('unmaximize', handleUnmaximize);
        win.off('minimize', handleMinimize);
        win.off('restore', handleRestore);
        win.off('hide', handleHideOrBlur);
        win.off('blur', handleHideOrBlur);
        win.off('show', handleShowOrFocus);
        win.off('focus', handleShowOrFocus);
        win.off('closed', handleClosed);
      }
    };

    this.applyCurrentVisibilityAndBounds();
  }

  getState(): BuddyOverlayState | null {
    return this.state;
  }

  syncState(rawNext: BuddyOverlayState): void {
    const prev = this.state;
    const next = this.adoptLegacyStateIfNeeded(rawNext);
    this.state = next;
    this.resetBoundsTrackingCache();

    if (this.buddyWindow && !this.buddyWindow.isDestroyed() && this.buddyReady) {
      this.sendStateIfChanged(this.buddyWindow, next);
    }

    if (!next.enabled || !next.desktopFloat) {
      this.cancelDragSession();
      this.destroyBuddyWindow();
      return;
    }

    const visible = this.isOverlayVisible(next);
    if (!visible) {
      this.hideBuddyWindow();
      return;
    }

    const win = this.ensureBuddyWindow();
    this.applyWindowLevel(win, next.alwaysOnTop);

    if (!this.buddyReady) return;

    const currentBounds = win.getBounds();
    const sizeChanged = prev !== null && prev.size !== next.size;
    const dockChanged = prev !== null && prev.dock !== next.dock;
    const positionCleared = Boolean(prev?.screenPosition && !next.screenPosition);
    const prevAnchor = prev?.anchorPosition ?? null;
    const nextAnchor = next.anchorPosition ?? null;
    const anchorChanged =
      prev !== null &&
      (prevAnchor?.right !== nextAnchor?.right || prevAnchor?.bottom !== nextAnchor?.bottom);
    const screenPosChanged =
      prev !== null &&
      (prev.screenPosition?.x !== next.screenPosition?.x ||
        prev.screenPosition?.y !== next.screenPosition?.y);

    let targetBounds: BuddyRect | null = null;
    if (next.dock === 'peek' && (dockChanged || !prev)) {
      this.prePeekBounds = currentBounds;
      const peeked = this.resolvePeekBounds(next, currentBounds);
      targetBounds = peeked.bounds;
      if (peeked.side !== (next.peekSide ?? 'right')) {
        const syncedState: BuddyOverlayState = { ...next, peekSide: peeked.side };
        this.state = syncedState;
        win.webContents.send(IPC.buddy.stateEvent, syncedState);
        this.pushPrefsPatchToMain({ peekSide: peeked.side });
      }
    } else if (prev?.dock === 'peek' && next.dock !== 'peek') {
      this.peekBottomOffset = null;
      targetBounds = next.screenPosition
        ? this.resolveFloatingBounds(next, this.prePeekBounds ?? currentBounds)
        : this.resolveFloatingBounds(next, currentBounds);
      this.prePeekBounds = null;
    } else if (next.dock === 'peek' && (sizeChanged || anchorChanged || positionCleared || !win.isVisible())) {
      const peeked = this.resolvePeekBounds(next, currentBounds, next.peekSide);
      targetBounds = peeked.bounds;
    } else if (positionCleared || anchorChanged || screenPosChanged) {
      targetBounds = this.resolveFloatingBounds(next, currentBounds);
    } else if (sizeChanged && next.screenPosition) {
      targetBounds = computeResizedBuddyBounds(
        currentBounds,
        next.size,
        this.workAreaForRect(currentBounds),
      );
    } else if (sizeChanged || !win.isVisible()) {
      targetBounds = this.resolveFloatingBounds(next, currentBounds);
    }

    if (targetBounds) {
      this.applyBuddyBounds(win, targetBounds);
      if (next.screenPosition && next.dock !== 'peek' && (sizeChanged || !win.isVisible())) {
        const nextPos = { x: targetBounds.x, y: targetBounds.y };
        if (nextPos.x !== next.screenPosition.x || nextPos.y !== next.screenPosition.y) {
          this.state = { ...this.state, screenPosition: nextPos };
          this.pushPrefsPatchToMain({ screenPosition: nextPos });
        }
      }
    }

    if (!win.isVisible()) {
      this.clearIdleDestroyTimer();
      win.showInactive();
    }
  }

  emitSignal(signal: BuddyOverlaySignalPayload): void {
    if (this.buddyWindow && !this.buddyWindow.isDestroyed() && this.buddyReady) {
      this.buddyWindow.webContents.send(IPC.buddy.signalEvent, signal);
    }
  }

  setInteractive(interactive: boolean): void {
    if (!this.buddyWindow || this.buddyWindow.isDestroyed()) return;
    const effective = this.dragSession ? true : interactive;
    if (this.interactive === effective) return;
    this.interactive = effective;
    this.buddyWindow.setIgnoreMouseEvents(!effective, { forward: true });
  }

  dragStart(): void {
    if (!this.buddyWindow || this.buddyWindow.isDestroyed() || !this.state) return;
    this.cancelDragSession();
    const startCursor = screen.getCursorScreenPoint();
    const startWin = this.buddyWindow.getBounds();
    this.lastAppliedBounds = startWin;
    this.setInteractive(true);
    const timer = setInterval(() => {
      this.dragMove();
    }, 16);
    timer.unref?.();
    this.dragSession = { startCursor, startWin, timer };
  }

  dragMove(): void {
    if (!this.dragSession || !this.buddyWindow || this.buddyWindow.isDestroyed() || !this.state) {
      return;
    }
    const cursor = screen.getCursorScreenPoint();
    const workArea = screen.getDisplayNearestPoint(cursor).workArea;
    const next = computeDraggedBuddyBounds(
      this.dragSession.startWin,
      this.dragSession.startCursor,
      cursor,
      this.state.size,
      workArea,
    );
    this.applyBuddyBounds(this.buddyWindow, next);
  }

  dragEnd(): BuddyScreenPosition | null {
    if (!this.dragSession) return this.state?.screenPosition ?? null;
    this.dragMove();
    this.cancelDragSession();
    this.resetBoundsTrackingCache();
    if (!this.buddyWindow || this.buddyWindow.isDestroyed()) return null;

    const finalBounds = this.buddyWindow.getBounds();
    const size = this.state?.size ?? 'md';
    const mainVisible = this.isMainWindowVisible();
    const mainBounds = mainVisible ? this.mainWindow!.getBounds() : null;

    if (this.state && mainBounds && isBuddyInsideMainWindow(finalBounds, mainBounds, size)) {
      const anchor = computeAnchorFromBuddyBounds(finalBounds, mainBounds, size);
      const peekSide = resolvePeekSideForRect(finalBounds, mainBounds, size);
      const snappedBounds = computeAnchoredBuddyBounds(
        mainBounds,
        size,
        this.workAreaForRect(mainBounds),
        anchor,
      );
      this.applyBuddyBounds(this.buddyWindow, snappedBounds);
      this.peekBottomOffset = null;
      const nextState: BuddyOverlayState = {
        ...this.state,
        dock: 'floating',
        peekSide,
        anchorPosition: anchor,
        screenPosition: null,
      };
      this.state = nextState;
      if (this.buddyReady) {
        this.buddyWindow.webContents.send(IPC.buddy.stateEvent, nextState);
      }
      this.pushPrefsPatchToMain({
        dock: 'floating',
        peekSide,
        position: anchor,
        screenPosition: null,
      });
      return null;
    }

    const pos: BuddyScreenPosition = { x: finalBounds.x, y: finalBounds.y };
    const workArea = this.workAreaForRect(finalBounds);
    const peekSide = resolvePeekSideForRect(finalBounds, workArea, size);
    this.peekBottomOffset = null;
    if (this.state) {
      const nextState: BuddyOverlayState = {
        ...this.state,
        dock: 'floating',
        peekSide,
        anchorPosition: null,
        screenPosition: pos,
      };
      this.state = nextState;
      if (this.buddyReady) {
        this.buddyWindow.webContents.send(IPC.buddy.stateEvent, nextState);
      }
    }
    this.pushPrefsPatchToMain({
      dock: 'floating',
      peekSide,
      position: null,
      screenPosition: pos,
    });
    return pos;
  }

  resetPosition(): void {
    this.cancelDragSession();
    this.prePeekBounds = null;
    this.peekBottomOffset = null;
    if (this.state) {
      const nextState: BuddyOverlayState = {
        ...this.state,
        dock: 'floating',
        peekSide: 'right',
        anchorPosition: null,
        screenPosition: null,
      };
      this.state = nextState;
      if (this.buddyWindow && !this.buddyWindow.isDestroyed() && this.buddyReady) {
        this.buddyWindow.webContents.send(IPC.buddy.stateEvent, nextState);
      }
    }
    this.pushPrefsPatchToMain({
      dock: 'floating',
      peekSide: 'right',
      position: null,
      screenPosition: null,
    });
    this.syncAnchoredBoundsToMain(true);
  }

  updatePrefsFromOverlay(patch: BuddyOverlayPrefsPatch): void {
    if (this.state) {
      const next: BuddyOverlayState = {
        ...this.state,
        ...(patch.enabled !== undefined ? { enabled: patch.enabled } : {}),
        ...(patch.desktopFloat !== undefined ? { desktopFloat: patch.desktopFloat } : {}),
        ...(patch.alwaysOnTop !== undefined ? { alwaysOnTop: patch.alwaysOnTop } : {}),
        ...(patch.size !== undefined ? { size: patch.size } : {}),
        ...(patch.dock !== undefined ? { dock: patch.dock as BuddyOverlayDock } : {}),
        ...(patch.peekSide !== undefined ? { peekSide: patch.peekSide } : {}),
        ...(patch.bubbles !== undefined ? { bubbles: patch.bubbles } : {}),
        ...(patch.position !== undefined ? { anchorPosition: patch.position } : {}),
        ...(patch.screenPosition !== undefined ? { screenPosition: patch.screenPosition } : {}),
      };
      this.syncState(next);
    }
    this.pushPrefsPatchToMain(patch);
  }

  focusMain(route?: string): void {
    const win = this.mainWindow;
    if (!win || win.isDestroyed()) return;
    if (win.isMinimized()) win.restore();
    win.show();
    win.focus();
    if (route) {
      win.webContents.send(IPC.buddy.navigateEvent, route);
    }
  }

  setMainWindowHiddenToTray(hidden: boolean): void {
    if (this.mainHiddenToTray === hidden) return;
    this.mainHiddenToTray = hidden;
    this.syncMainWindowVisibility();
  }

  dispose(): void {
    this.clearVisibilityTimers();
    this.cancelDragSession();
    this.unbindMainListeners?.();
    this.unbindMainListeners = null;
    this.mainWindow = null;
    this.mainHiddenToTray = false;
    this.mainMinimized = false;
    this.mainMinimizedAt = 0;
    this.destroyBuddyWindow();
  }

  private safeWindowBounds(win: BrowserWindow): BuddyRect | null {
    try {
      return win.getBounds();
    } catch {
      return null;
    }
  }

  private clearVisibilityTimers(): void {
    while (this.visibilityTimers.length > 0) {
      const timer = this.visibilityTimers.pop();
      if (timer) clearTimeout(timer);
    }
  }

  private scheduleVisibilityRecheck(): void {
    this.clearVisibilityTimers();
    for (const delayMs of [60, 200]) {
      const timer = setTimeout(() => {
        if (!this.mainWindow || this.mainWindow.isDestroyed()) return;
        const bounds = this.safeWindowBounds(this.mainWindow);
        if (
          this.mainMinimized &&
          Date.now() - this.mainMinimizedAt >= 180 &&
          this.mainWindow.isVisible() &&
          !this.mainWindow.isMinimized() &&
          bounds !== null &&
          isValidTrackedMainBounds(bounds)
        ) {
          this.mainMinimized = false;
        }
        this.syncMainWindowVisibility();
      }, delayMs);
      timer.unref?.();
      this.visibilityTimers.push(timer);
    }
  }

  private static readonly HIDDEN_IDLE_DESTROY_MS = 3 * 60_000;
  private idleDestroyTimer: ReturnType<typeof setTimeout> | null = null;
  private lastBroadcastStateKey: string | null = null;

  private clearIdleDestroyTimer(): void {
    if (this.idleDestroyTimer) {
      clearTimeout(this.idleDestroyTimer);
      this.idleDestroyTimer = null;
    }
  }

  private scheduleIdleDestroyIfHidden(): void {
    this.clearIdleDestroyTimer();
    if (!this.buddyWindow || this.buddyWindow.isDestroyed()) return;
    const phase = this.state?.activity?.phase ?? 'idle';
    const busy =
      phase === 'thinking' ||
      phase === 'delegating' ||
      phase === 'working' ||
      phase === 'organizing' ||
      phase === 'typing' ||
      phase === 'waiting_user';
    if (busy) return;
    this.idleDestroyTimer = setTimeout(() => {
      this.idleDestroyTimer = null;
      if (!this.buddyWindow || this.buddyWindow.isDestroyed()) return;
      if (!this.isOverlayVisible(this.state)) {
        this.destroyBuddyWindow();
      }
    }, BuddyWindowService.HIDDEN_IDLE_DESTROY_MS);
    this.idleDestroyTimer.unref?.();
  }

  private sendStateIfChanged(win: BrowserWindow, next: BuddyOverlayState, force = false): void {
    const key = JSON.stringify(next);
    if (!force && this.lastBroadcastStateKey === key) return;
    this.lastBroadcastStateKey = key;
    win.webContents.send(IPC.buddy.stateEvent, next);
  }

  private hideBuddyWindow(): void {
    this.cancelDragSession();
    this.setInteractive(false);
    if (this.buddyWindow && !this.buddyWindow.isDestroyed()) {
      this.buddyWindow.hide();
      this.scheduleIdleDestroyIfHidden();
    }
  }

  private adoptLegacyStateIfNeeded(next: BuddyOverlayState): BuddyOverlayState {
    if (next.peekSide !== undefined || !this.isMainWindowVisible()) {
      return next;
    }
    const mainBounds = this.mainWindow!.getBounds();
    if (next.screenPosition) {
      const dims = BUDDY_WINDOW_DIMENSIONS[next.size];
      const candidate: BuddyRect = {
        x: next.screenPosition.x,
        y: next.screenPosition.y,
        width: dims.width,
        height: dims.height,
      };
      if (isBuddyInsideMainWindow(candidate, mainBounds, next.size)) {
        const anchor = computeAnchorFromBuddyBounds(candidate, mainBounds, next.size);
        const peekSide = resolvePeekSideForRect(candidate, mainBounds, next.size);
        this.pushPrefsPatchToMain({ position: anchor, screenPosition: null, peekSide });
        return { ...next, peekSide, anchorPosition: anchor, screenPosition: null };
      }
      const peekSide = resolvePeekSideForRect(candidate, this.workAreaForRect(candidate), next.size);
      this.pushPrefsPatchToMain({ peekSide });
      return { ...next, peekSide };
    }
    const floating = this.resolveFloatingBounds(next);
    const peekSide = resolvePeekSideForRect(floating, mainBounds, next.size);
    this.pushPrefsPatchToMain({ peekSide });
    return { ...next, peekSide };
  }

  private isMainWindowVisible(): boolean {
    const win = this.mainWindow;
    if (this.mainHiddenToTray || !win || win.isDestroyed()) return false;
    return isMainWindowActuallyVisible({
      exists: true,
      destroyed: false,
      visible: win.isVisible(),
      minimized: win.isMinimized(),
      minimizedLatch: this.mainMinimized,
      bounds: this.safeWindowBounds(win),
    });
  }

  private isOverlayVisible(state: BuddyOverlayState | null): boolean {
    if (this.options.isSmoke) return false;
    const mainOpen = Boolean(this.mainWindow && !this.mainWindow.isDestroyed());
    return shouldShowBuddyOverlay(state, mainOpen, this.isMainWindowVisible());
  }

  private resetBoundsTrackingCache(): void {
    this.lastTrackedMainBounds = null;
    this.cachedWorkArea = null;
  }

  private workAreaForRect(rect: BuddyRect): BuddyRect {
    return screen.getDisplayMatching(rect).workArea;
  }

  private resolveTrackedWorkArea(mainBounds: BuddyRect): BuddyRect {
    const now = Date.now();
    if (
      this.cachedWorkArea &&
      now - this.cachedWorkArea.cachedAt < 250 &&
      rectContains(this.cachedWorkArea.workArea, mainBounds)
    ) {
      return this.cachedWorkArea.workArea;
    }
    const workArea = this.workAreaForRect(mainBounds);
    this.cachedWorkArea = { workArea, cachedAt: now };
    return workArea;
  }

  private resolveFloatingBounds(
    state: BuddyOverlayState,
    fallbackBounds?: BuddyRect,
  ): BuddyRect {
    const dims = BUDDY_WINDOW_DIMENSIONS[state.size];
    if (state.screenPosition) {
      const candidate: BuddyRect = {
        x: state.screenPosition.x,
        y: state.screenPosition.y,
        width: dims.width,
        height: dims.height,
      };
      return clampBuddyBoundsToWorkArea(
        candidate,
        this.workAreaForRect(candidate),
        dims.bearSize,
        dims.bottomPad,
      );
    }
    if (this.mainWindow && !this.mainWindow.isDestroyed()) {
      const mainBounds = this.mainWindow.getBounds();
      return computeAnchoredBuddyBounds(
        mainBounds,
        state.size,
        this.workAreaForRect(mainBounds),
        state.anchorPosition,
      );
    }
    const base = fallbackBounds ?? { x: 100, y: 100, width: dims.width, height: dims.height };
    return clampBuddyBoundsToWorkArea(
      { ...base, width: dims.width, height: dims.height },
      screen.getPrimaryDisplay().workArea,
      dims.bearSize,
      dims.bottomPad,
    );
  }

  private resolvePeekBounds(
    state: BuddyOverlayState,
    referenceBounds: BuddyRect,
    keepSide?: BuddyPeekSide,
  ): { bounds: BuddyRect; side: BuddyPeekSide } {
    if (!state.screenPosition && this.mainWindow && !this.mainWindow.isDestroyed()) {
      const mainBounds = this.mainWindow.getBounds();
      const side = keepSide ?? resolvePeekSideForRect(referenceBounds, mainBounds, state.size);
      const bottomOffset =
        this.peekBottomOffset ??
        computePeekBottomOffset(referenceBounds, mainBounds, state.size);
      this.peekBottomOffset = bottomOffset;
      return {
        side,
        bounds: computeAppPeekBuddyBounds(
          mainBounds,
          state.size,
          side,
          bottomOffset,
          this.workAreaForRect(mainBounds),
        ),
      };
    }

    const workArea = this.workAreaForRect(referenceBounds);
    const side = keepSide ?? resolvePeekSideForRect(referenceBounds, workArea, state.size);
    this.peekBottomOffset = null;
    return {
      side,
      bounds: computePeekBuddyBounds(referenceBounds, state.size, workArea, side),
    };
  }

  private shouldTrackMainWindow(): boolean {
    return Boolean(
      !this.dragSession &&
        this.buddyWindow &&
        !this.buddyWindow.isDestroyed() &&
        this.buddyReady &&
        this.state &&
        !this.state.screenPosition &&
        this.isMainWindowVisible(),
    );
  }

  private syncAnchoredBoundsToMain(force = false): void {
    if (!this.shouldTrackMainWindow() || !this.state || !this.buddyWindow) return;
    const mainBounds = this.mainWindow!.getBounds();
    if (!isValidTrackedMainBounds(mainBounds)) return;
    if (!force && this.lastTrackedMainBounds && rectsEqual(mainBounds, this.lastTrackedMainBounds)) {
      return;
    }
    this.lastTrackedMainBounds = mainBounds;
    const workArea = this.resolveTrackedWorkArea(mainBounds);

    if (this.state.dock === 'peek') {
      const side = this.state.peekSide ?? 'right';
      const bottomOffset =
        this.peekBottomOffset ??
        (this.state.anchorPosition?.bottom ?? DEFAULT_BUDDY_ANCHOR.bottom);
      const target = computeAppPeekBuddyBounds(
        mainBounds,
        this.state.size,
        side,
        bottomOffset,
        workArea,
      );
      this.applyBuddyBounds(this.buddyWindow, target);
      return;
    }

    const target = computeAnchoredBuddyBounds(
      mainBounds,
      this.state.size,
      workArea,
      this.state.anchorPosition,
    );
    this.applyBuddyBounds(this.buddyWindow, target);
  }

  private syncMainWindowVisibility(): void {
    if (!this.state) return;
    if (!this.isOverlayVisible(this.state)) {
      this.hideBuddyWindow();
      return;
    }

    const adopted = this.adoptLegacyStateIfNeeded(this.state);
    this.state = adopted;
    this.resetBoundsTrackingCache();

    const win = this.buddyWindow;
    if (!win || win.isDestroyed()) {
      this.applyCurrentVisibilityAndBounds();
      return;
    }
    if (!this.buddyReady) {
      return;
    }

    this.sendStateIfChanged(win, adopted);
    this.syncAnchoredBoundsToMain(true);
    if (!win.isVisible()) {
      this.clearIdleDestroyTimer();
      win.showInactive();
    }
  }

  private applyBuddyBounds(win: BrowserWindow, target: BuddyRect): void {
    const prev = this.lastAppliedBounds;
    if (prev && rectsEqual(prev, target)) {
      return;
    }
    this.lastAppliedBounds = target;
    win.setBounds(target);
  }

  private applyCurrentVisibilityAndBounds(): void {
    if (!this.state) return;
    this.syncState(this.state);
  }

  private ensureBuddyWindow(): BrowserWindow {
    this.clearIdleDestroyTimer();
    if (this.buddyWindow && !this.buddyWindow.isDestroyed()) {
      return this.buddyWindow;
    }

    const size = this.state?.size ?? 'md';
    const initialBounds = this.state
      ? this.resolveFloatingBounds(this.state)
      : { x: 0, y: 0, width: BUDDY_WINDOW_DIMENSIONS[size].width, height: BUDDY_WINDOW_DIMENSIONS[size].height };

    this.buddyReady = false;
    this.appliedAlwaysOnTop = null;
    this.interactive = false;
    this.lastAppliedBounds = null;
    this.resetBoundsTrackingCache();

    const win = new BrowserWindow({
      x: initialBounds.x,
      y: initialBounds.y,
      width: initialBounds.width,
      height: initialBounds.height,
      transparent: true,
      frame: false,
      hasShadow: false,
      resizable: false,
      movable: true,
      minimizable: false,
      maximizable: false,
      fullscreenable: false,
      skipTaskbar: true,
      focusable: false,
      show: false,
      backgroundColor: '#00000000',
      webPreferences: {
        preload: path.join(this.options.mainDir, '../preload/buddy.cjs'),
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
        webSecurity: true,
        spellcheck: false,
      },
    });

    win.setIgnoreMouseEvents(true, { forward: true });
    this.applyWindowLevel(win, this.state?.alwaysOnTop ?? true);

    win.once('ready-to-show', () => {
      if (win.isDestroyed()) return;
      this.buddyReady = true;
      if (this.state) {
        const adopted = this.adoptLegacyStateIfNeeded(this.state);
        this.state = adopted;
        this.sendStateIfChanged(win, adopted, true);
      }
      if (this.isOverlayVisible(this.state)) {
        const floatingBounds = this.resolveFloatingBounds(this.state!);
        let bounds = floatingBounds;
        if (this.state!.dock === 'peek') {
          const peeked = this.resolvePeekBounds(this.state!, floatingBounds, this.state!.peekSide);
          bounds = peeked.bounds;
        }
        this.applyBuddyBounds(win, bounds);
        win.showInactive();
      } else {
        this.hideBuddyWindow();
      }
    });

    win.on('closed', () => {
      this.cancelDragSession();
      this.lastAppliedBounds = null;
      this.resetBoundsTrackingCache();
      if (this.buddyWindow === win) {
        this.buddyWindow = null;
        this.buddyReady = false;
        this.appliedAlwaysOnTop = null;
        this.interactive = false;
      }
    });

    if (this.options.isDev && this.options.rendererUrl) {
      const origin = this.options.rendererUrl.replace(/\/$/, '');
      void win.loadURL(`${origin}/buddy.html`);
    } else {
      void win.loadFile(path.join(this.options.mainDir, '../renderer/buddy.html'));
    }

    this.buddyWindow = win;
    return win;
  }

  private applyWindowLevel(win: BrowserWindow, alwaysOnTop: boolean): void {
    if (win.isDestroyed()) return;
    if (this.appliedAlwaysOnTop === alwaysOnTop) return;
    this.appliedAlwaysOnTop = alwaysOnTop;
    win.setAlwaysOnTop(alwaysOnTop, process.platform === 'darwin' ? 'floating' : 'normal');
    if (process.platform === 'darwin') {
      // `skipTransformProcessType: true` stops Electron from toggling macOS
      // `TransformProcessType`, which otherwise blurs/refocuses `mainWindow` and
      // strobes the window/Dock on startup.
      win.setVisibleOnAllWorkspaces(alwaysOnTop, {
        visibleOnFullScreen: false,
        skipTransformProcessType: true,
      });
    }
  }

  private pushPrefsPatchToMain(patch: BuddyOverlayPrefsPatch): void {
    if (this.mainWindow && !this.mainWindow.isDestroyed()) {
      this.mainWindow.webContents.send(IPC.buddy.prefsPatchEvent, patch);
    }
  }

  private cancelDragSession(): void {
    if (!this.dragSession) return;
    clearInterval(this.dragSession.timer);
    this.dragSession = null;
  }

  private destroyBuddyWindow(): void {
    this.clearIdleDestroyTimer();
    this.lastBroadcastStateKey = null;
    const win = this.buddyWindow;
    this.buddyWindow = null;
    this.buddyReady = false;
    this.appliedAlwaysOnTop = null;
    this.interactive = false;
    this.lastAppliedBounds = null;
    this.resetBoundsTrackingCache();
    if (win && !win.isDestroyed()) {
      win.destroy();
    }
  }
}

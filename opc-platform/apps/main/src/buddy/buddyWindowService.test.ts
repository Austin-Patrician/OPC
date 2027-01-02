import { EventEmitter } from 'node:events';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { BrowserWindow } from 'electron';
import type { BuddyOverlayState } from '@opc/shared/ipc';

vi.mock('electron', () => {
  const workArea = { x: 0, y: 25, width: 1440, height: 875 };
  return {
    BrowserWindow: vi.fn(),
    screen: {
      getDisplayMatching: () => ({ workArea }),
      getPrimaryDisplay: () => ({ workArea }),
      getCursorScreenPoint: () => ({ x: 500, y: 500 }),
      getDisplayNearestPoint: () => ({ workArea }),
    },
  };
});

import {
  BUDDY_WINDOW_DIMENSIONS,
  BuddyWindowService,
  computeAnchorFromBuddyBounds,
  computeAnchoredBuddyBounds,
  computeAppPeekBuddyBounds,
  computeDraggedBuddyBounds,
  computePeekBottomOffset,
  computePeekBuddyBounds,
  computeResizedBuddyBounds,
  getBearGeometry,
  isBuddyInsideMainWindow,
  isMainWindowActuallyVisible,
  isValidTrackedMainBounds,
  rectContains,
  rectsEqual,
  resolvePeekSideForRect,
  shouldShowBuddyOverlay,
} from './buddyWindowService';

const PRIMARY_WORK_AREA = { x: 0, y: 25, width: 1440, height: 875 };
const SECONDARY_LEFT_WORK_AREA = { x: -1920, y: 0, width: 1920, height: 1080 };

function baseState(overrides: Partial<BuddyOverlayState> = {}): BuddyOverlayState {
  return {
    enabled: true,
    desktopFloat: true,
    alwaysOnTop: true,
    size: 'md',
    dock: 'floating',
    bubbles: true,
    screenPosition: null,
    hidden: false,
    isOnChatPage: true,
    theme: 'light',
    locale: 'zh-CN',
    ...overrides,
  };
}

describe('buddyWindowService layout & visibility helpers', () => {
  it('anchors the bear cleanly at the bottom-right corner of mainWindow', () => {
    const main = { x: 100, y: 80, width: 1200, height: 760 };
    const dims = BUDDY_WINDOW_DIMENSIONS.md;
    const anchored = computeAnchoredBuddyBounds(main, 'md', PRIMARY_WORK_AREA);

    expect(anchored.width).toBe(dims.width);
    expect(anchored.height).toBe(dims.height);
    // Bear right edge inside buddy bounds sits 24px left of mainWindow right edge.
    const bearRight = anchored.x + (dims.width + dims.bearSize) / 2;
    const bearBottom = anchored.y + dims.height - dims.bottomPad;
    expect(bearRight).toBe(main.x + main.width - 24);
    expect(bearBottom).toBe(main.y + main.height - 24);
  });

  it('tracks multi-monitor negative coordinates and preserves exact dimensions during drag', () => {
    const startWin = { x: 80, y: 400, width: 268, height: 288 };
    const dragged = computeDraggedBuddyBounds(
      startWin,
      { x: 200, y: 500 },
      { x: -600, y: 420 },
      'md',
      SECONDARY_LEFT_WORK_AREA,
    );

    expect(dragged).toEqual({
      x: -720,
      y: 320,
      width: 268,
      height: 288,
    });
  });

  it('clamps off-screen drag coordinates so at least 72px of the bear body stays reachable', () => {
    const startWin = { x: 1200, y: 500, width: 268, height: 288 };
    const draggedFarRight = computeDraggedBuddyBounds(
      startWin,
      { x: 1300, y: 600 },
      { x: 2500, y: 1800 },
      'md',
      PRIMARY_WORK_AREA,
    );

    const dims = BUDDY_WINDOW_DIMENSIONS.md;
    const bearLeftX = draggedFarRight.x + (dims.width - dims.bearSize) / 2;
    const bearTopY = draggedFarRight.y + dims.height - dims.bottomPad - dims.bearSize;
    expect(bearLeftX).toBe(PRIMARY_WORK_AREA.x + PRIMARY_WORK_AREA.width - 72);
    expect(bearTopY).toBe(PRIMARY_WORK_AREA.y + PRIMARY_WORK_AREA.height - 72);
  });

  it('positions side-peek flush against the right edge of the work area and preserves vertical anchor on resize', () => {
    const peek = computePeekBuddyBounds(
      { x: 900, y: 420, width: 268, height: 288 },
      'md',
      PRIMARY_WORK_AREA,
    );
    expect(peek.x).toBe(PRIMARY_WORK_AREA.x + PRIMARY_WORK_AREA.width - BUDDY_WINDOW_DIMENSIONS.md.width);

    const resized = computeResizedBuddyBounds(
      { x: 600, y: 400, width: 268, height: 288 },
      'lg',
      PRIMARY_WORK_AREA,
    );
    expect(resized.width).toBe(BUDDY_WINDOW_DIMENSIONS.lg.width);
    expect(resized.height).toBe(BUDDY_WINDOW_DIMENSIONS.lg.height);
    // Bottom-center remains stable (600 + 134 = 734 -> 734 - 144 = 590; 400 + 288 = 688 -> 688 - 328 = 360).
    expect(resized.x).toBe(590);
    expect(resized.y).toBe(360);
  });

  it('controls overlay visibility across welcome-canvas hiding vs dragged-out free float', () => {
    expect(shouldShowBuddyOverlay(null, true)).toBe(false);
    expect(shouldShowBuddyOverlay(baseState({ enabled: false }), true)).toBe(false);
    expect(shouldShowBuddyOverlay(baseState({ desktopFloat: false }), true)).toBe(false);
    expect(shouldShowBuddyOverlay(baseState(), false)).toBe(false);
    expect(shouldShowBuddyOverlay(baseState({ hidden: true, screenPosition: null }), true)).toBe(false);
    expect(shouldShowBuddyOverlay(baseState({ hidden: true, anchorPosition: { right: 120, bottom: 80 }, screenPosition: null }), true)).toBe(true);
    expect(shouldShowBuddyOverlay(baseState({ hidden: true, screenPosition: { x: 40, y: 40 } }), true)).toBe(true);
    expect(shouldShowBuddyOverlay(baseState({ screenPosition: null }), true, false)).toBe(false);
    expect(shouldShowBuddyOverlay(baseState({ screenPosition: { x: 40, y: 40 } }), true, false)).toBe(true);
    expect(shouldShowBuddyOverlay(baseState(), true)).toBe(true);
  });

  it('detects whether the bear center is inside mainWindow and follows window moves when attached', () => {
    const main = { x: 100, y: 80, width: 1000, height: 700 };
    const dims = BUDDY_WINDOW_DIMENSIONS.md;
    // Place bear in left-middle of mainWindow.
    const inLeft = { x: 120, y: 260, width: dims.width, height: dims.height };
    expect(isBuddyInsideMainWindow(inLeft, main, 'md')).toBe(true);
    expect(resolvePeekSideForRect(inLeft, main, 'md')).toBe('left');

    const anchor = computeAnchorFromBuddyBounds(inLeft, main, 'md');
    const movedMain = { x: 320, y: 140, width: 1000, height: 700 };
    const followed = computeAnchoredBuddyBounds(movedMain, 'md', PRIMARY_WORK_AREA, anchor);
    expect(followed.x - inLeft.x).toBe(220);
    expect(followed.y - inLeft.y).toBe(60);

    // Place bear outside mainWindow (right of main.x + main.width).
    const outside = { x: 1120, y: 260, width: dims.width, height: dims.height };
    expect(isBuddyInsideMainWindow(outside, main, 'md')).toBe(false);
  });

  it('snaps side-peek to mainWindow left/right borders when inside app and display left/right edges when external', () => {
    const main = { x: 140, y: 100, width: 960, height: 680 };
    const dims = BUDDY_WINDOW_DIMENSIONS.md;

    const appLeftPeek = computeAppPeekBuddyBounds(main, 'md', 'left', 180, PRIMARY_WORK_AREA);
    expect(appLeftPeek.x).toBe(main.x);
    expect(getBearGeometry(appLeftPeek, 'md').bottom).toBe(main.y + main.height - 180);

    const appRightPeek = computeAppPeekBuddyBounds(main, 'md', 'right', 24, PRIMARY_WORK_AREA);
    expect(appRightPeek.x).toBe(main.x + main.width - dims.width);

    const movedMain = { x: 240, y: 130, width: 960, height: 680 };
    const movedLeftPeek = computeAppPeekBuddyBounds(movedMain, 'md', 'left', 180, PRIMARY_WORK_AREA);
    expect(movedLeftPeek.x).toBe(movedMain.x);
    expect(computePeekBottomOffset(movedLeftPeek, movedMain, 'md')).toBe(180);

    const desktopLeftPeek = computePeekBuddyBounds(
      { x: 40, y: 300, width: dims.width, height: dims.height },
      'md',
      PRIMARY_WORK_AREA,
      'left',
    );
    expect(desktopLeftPeek.x).toBe(PRIMARY_WORK_AREA.x);
  });

  it('guards against Win32 minimized sentinel bounds and validates rect tracking helpers', () => {
    const a = { x: 120, y: 80, width: 1260, height: 800 };
    expect(rectsEqual(a, { x: 120, y: 80, width: 1260, height: 800 })).toBe(true);
    expect(rectsEqual(a, { x: 121, y: 80, width: 1260, height: 800 })).toBe(false);

    expect(rectContains(PRIMARY_WORK_AREA, { x: 40, y: 40, width: 1200, height: 800 })).toBe(true);
    expect(rectContains(PRIMARY_WORK_AREA, { x: -10, y: 40, width: 1200, height: 800 })).toBe(false);

    expect(isValidTrackedMainBounds(a)).toBe(true);
    expect(isValidTrackedMainBounds({ x: -1920, y: 40, width: 1200, height: 800 })).toBe(true);
    expect(isValidTrackedMainBounds({ x: -32000, y: -32000, width: 160, height: 28 })).toBe(false);
    expect(isValidTrackedMainBounds({ x: 100, y: 100, width: 0, height: 800 })).toBe(false);

    expect(
      isMainWindowActuallyVisible({
        exists: true,
        destroyed: false,
        visible: true,
        minimized: false,
        minimizedLatch: false,
        bounds: a,
      }),
    ).toBe(true);
    expect(
      isMainWindowActuallyVisible({
        exists: true,
        destroyed: false,
        visible: true,
        minimized: false,
        minimizedLatch: true,
        bounds: a,
      }),
    ).toBe(false);
    expect(
      isMainWindowActuallyVisible({
        exists: true,
        destroyed: false,
        visible: true,
        minimized: false,
        minimizedLatch: false,
        bounds: { x: -32000, y: -32000, width: 160, height: 28 },
      }),
    ).toBe(false);
  });
});

class FakeWindow extends EventEmitter {
  visible = true;
  minimized = false;
  destroyed = false;
  bounds = { x: 100, y: 80, width: 1260, height: 800 };
  hideCalls = 0;
  showInactiveCalls = 0;
  ignoreMouseCalls: boolean[] = [];
  webContents = { send: vi.fn() };

  isDestroyed = () => this.destroyed;
  isVisible = () => this.visible;
  isMinimized = () => this.minimized;
  getBounds = () => this.bounds;
  setBounds = (next: { x: number; y: number; width: number; height: number }) => {
    this.bounds = { ...next };
  };
  hide = () => {
    this.visible = false;
    this.hideCalls += 1;
  };
  showInactive = () => {
    this.visible = true;
    this.showInactiveCalls += 1;
  };
  setIgnoreMouseEvents = (ignore: boolean) => {
    this.ignoreMouseCalls.push(ignore);
  };
  setAlwaysOnTop = vi.fn();
  setVisibleOnAllWorkspaces = vi.fn();
  destroy = () => {
    this.destroyed = true;
    this.visible = false;
  };
}

describe('BuddyWindowService minimize & visibility latch', () => {
  const services: BuddyWindowService[] = [];

  afterEach(() => {
    vi.useRealTimers();
    while (services.length > 0) {
      services.pop()?.dispose();
    }
  });

  function setupAttachedService() {
    const main = new FakeWindow();
    const overlay = new FakeWindow();
    const service = new BuddyWindowService({ mainDir: '/app/out/main', isDev: false });
    services.push(service);

    const internal = service as unknown as {
      buddyWindow: BrowserWindow | null;
      buddyReady: boolean;
      state: BuddyOverlayState | null;
      cachedWorkArea: { workArea: { x: number; y: number; width: number; height: number }; cachedAt: number } | null;
      syncState: (s: BuddyOverlayState) => void;
    };
    internal.buddyWindow = overlay as unknown as BrowserWindow;
    internal.buddyReady = true;
    internal.state = baseState({ peekSide: 'right', screenPosition: null });
    internal.cachedWorkArea = { workArea: PRIMARY_WORK_AREA, cachedAt: Date.now() + 60_000 };

    service.attachMainWindow(main as unknown as BrowserWindow);
    return { main, overlay, service, internal };
  }

  it('hides attached buddy immediately on minimize even when isMinimized() lags and stays hidden on syncState', () => {
    vi.useFakeTimers();
    const { main, overlay, service } = setupAttachedService();
    expect(overlay.visible).toBe(true);
    service.setInteractive(true);

    // Win32 minimize can emit `minimize` slightly before `isMinimized()` flips true.
    main.minimized = false;
    main.emit('minimize');
    expect(overlay.visible).toBe(false);
    expect(overlay.hideCalls).toBeGreaterThanOrEqual(1);
    expect(overlay.ignoreMouseCalls.at(-1)).toBe(true);

    // Subsequent renderer syncState while minimized must not re-show the attached buddy.
    main.minimized = true;
    service.syncState(baseState({ peekSide: 'right', screenPosition: null }));
    expect(overlay.visible).toBe(false);

    // Restoring main window brings attached buddy back once bounds are valid.
    main.minimized = false;
    main.bounds = { x: 120, y: 90, width: 1260, height: 800 };
    main.emit('restore');
    expect(overlay.visible).toBe(true);
    expect(overlay.showInactiveCalls).toBeGreaterThanOrEqual(1);
  });

  it('hides attached buddy when Win32 moves mainWindow to (-32000, -32000) sentinel bounds before minimize settles', () => {
    vi.useFakeTimers();
    const { main, overlay } = setupAttachedService();
    expect(overlay.visible).toBe(true);

    main.bounds = { x: -32000, y: -32000, width: 160, height: 28 };
    main.emit('move');
    expect(overlay.visible).toBe(false);
    expect(overlay.hideCalls).toBeGreaterThanOrEqual(1);

    // Restoring valid bounds via `moved` re-shows the attached buddy automatically.
    main.bounds = { x: 140, y: 100, width: 1260, height: 800 };
    vi.advanceTimersByTime(300);
    main.emit('moved');
    expect(overlay.visible).toBe(true);
  });

  it('keeps the attached buddy hidden while in the tray despite stale visibility and incoming state', () => {
    vi.useFakeTimers();
    const { main, overlay, service } = setupAttachedService();

    service.setMainWindowHiddenToTray(true);
    main.emit('blur');
    vi.advanceTimersByTime(300);
    service.syncState(baseState({ peekSide: 'right' }));
    expect(overlay.visible).toBe(false);

    service.setMainWindowHiddenToTray(false);
    expect(overlay.visible).toBe(true);
  });

  it('keeps a detached buddy visible while the main window is in the tray', () => {
    const { main, overlay, service } = setupAttachedService();
    service.syncState(baseState({ peekSide: 'right', screenPosition: { x: 300, y: 200 } }));

    service.setMainWindowHiddenToTray(true);
    main.hide();
    main.emit('hide');
    expect(overlay.visible).toBe(true);
  });

  it('does not re-apply window level on redundant syncState/focus/blur and skips macOS process transform', () => {
    const { main, overlay, service } = setupAttachedService();
    const initialAlwaysOnTopCalls = overlay.setAlwaysOnTop.mock.calls.length;
    const initialWorkspaceCalls = overlay.setVisibleOnAllWorkspaces.mock.calls.length;

    // Redundant syncs and focus/blur events with unchanged alwaysOnTop must be no-ops.
    service.syncState(baseState({ peekSide: 'right', alwaysOnTop: true }));
    main.emit('blur');
    main.emit('focus');
    service.syncState(baseState({ peekSide: 'right', alwaysOnTop: true }));
    expect(overlay.setAlwaysOnTop).toHaveBeenCalledTimes(initialAlwaysOnTopCalls);
    expect(overlay.setVisibleOnAllWorkspaces).toHaveBeenCalledTimes(initialWorkspaceCalls);

    if (process.platform === 'darwin') {
      expect(overlay.setVisibleOnAllWorkspaces).toHaveBeenLastCalledWith(true, {
        visibleOnFullScreen: false,
        skipTransformProcessType: true,
      });
    }

    // Toggling alwaysOnTop applies once with the new value.
    service.syncState(baseState({ peekSide: 'right', alwaysOnTop: false }));
    expect(overlay.setAlwaysOnTop).toHaveBeenCalledTimes(initialAlwaysOnTopCalls + 1);
    if (process.platform === 'darwin') {
      expect(overlay.setVisibleOnAllWorkspaces).toHaveBeenCalledTimes(initialWorkspaceCalls + 1);
      expect(overlay.setVisibleOnAllWorkspaces).toHaveBeenLastCalledWith(false, {
        visibleOnFullScreen: false,
        skipTransformProcessType: true,
      });
    }
  });
});

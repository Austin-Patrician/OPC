import type {
  RemoteBrowserFramePayload,
  RemoteBrowserInputEvent,
  RemoteBrowserTakeoverState,
  RemoteBrowserTargetView,
} from '@opc/remote-protocol';
import type { BrowserBroker, BrowserCdpPageTarget } from '../browser/broker';

export interface RemoteBrowserStreamDeps {
  browser?: Pick<BrowserBroker, 'listCdpPageTargets' | 'activateCdpPageTarget'>;
  /** Emits encoded JPEG frames to the owning remote device. */
  onFrame: (deviceId: string, frame: RemoteBrowserFramePayload) => void;
  /** Emits takeover state transitions to both desktop UI banner and remote client. */
  onStateChanged: (state: RemoteBrowserTakeoverState) => void;
  /** Returns true when outbound socket buffer is congested so we drop frames cleanly. */
  isBackpressured?: (deviceId: string) => boolean;
  /** Optional WebSocket factory for unit testing without launching Chrome. */
  createWebSocket?: (url: string) => CdpWebSocketLike;
}

export interface CdpWebSocketLike {
  readyState: number;
  send(data: string): void;
  close(): void;
  addEventListener(type: 'open' | 'close' | 'error' | 'message', listener: (event: unknown) => void): void;
}

interface ActiveTakeover {
  deviceId: string;
  deviceName: string;
  target: BrowserCdpPageTarget;
  ws: CdpWebSocketLike;
  nextCmdId: number;
  pending: Map<number, { resolve: (value: unknown) => void; reject: (err: Error) => void }>;
  frameSeq: number;
  lastWidth: number;
  lastHeight: number;
  currentUrl: string;
  currentTitle: string;
  startedAt: number;
  idleTimer: ReturnType<typeof setTimeout> | null;
}

const WS_OPEN = 1;
const IDLE_STOP_MS = 3 * 60_000;

const KEY_DEFINITIONS: Record<
  Extract<RemoteBrowserInputEvent, { kind: 'key' }>['key'],
  { key: string; code: string; windowsVirtualKeyCode: number }
> = {
  Enter: { key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 },
  Backspace: { key: 'Backspace', code: 'Backspace', windowsVirtualKeyCode: 8 },
  Escape: { key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 },
  Tab: { key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9 },
  ArrowUp: { key: 'ArrowUp', code: 'ArrowUp', windowsVirtualKeyCode: 38 },
  ArrowDown: { key: 'ArrowDown', code: 'ArrowDown', windowsVirtualKeyCode: 40 },
  ArrowLeft: { key: 'ArrowLeft', code: 'ArrowLeft', windowsVirtualKeyCode: 37 },
  ArrowRight: { key: 'ArrowRight', code: 'ArrowRight', windowsVirtualKeyCode: 39 },
};

function clampNorm(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(1, value));
}

/**
 * Streams a live desktop Chrome tab over direct CDP (`Page.startScreencast`) to an
 * authorized Android device and forwards normalized touch/drag/scroll/keyboard inputs.
 *
 * Security & resource invariants:
 * - Single active takeover session at a time (desktop owner sees a live banner & can cut off instantly).
 * - Immediately acks every CDP frame and drops frames when mobile link is backpressured.
 * - Auto-stops on disconnect, explicit stop, or 3-minute input inactivity.
 */
export class RemoteBrowserStream {
  private active: ActiveTakeover | null = null;

  constructor(private readonly deps: RemoteBrowserStreamDeps) {}

  getState(): RemoteBrowserTakeoverState {
    if (!this.active) return { active: false };
    return {
      active: true,
      deviceId: this.active.deviceId,
      deviceName: this.active.deviceName,
      targetId: this.active.target.id,
      url: this.active.currentUrl,
      title: this.active.currentTitle,
      startedAt: this.active.startedAt,
    };
  }

  async listTargets(launchIfStopped = false): Promise<RemoteBrowserTargetView[]> {
    if (!this.deps.browser) return [];
    const targets = await this.deps.browser.listCdpPageTargets({ launchManagedIfStopped: launchIfStopped });
    return targets.map((target) => ({
      id: target.id,
      title: target.title || target.url || '未命名标签页',
      url: target.url,
      active: this.active?.target.id === target.id,
    }));
  }

  async startStream(input: {
    deviceId: string;
    deviceName: string;
    targetId?: string;
    maxWidth?: number;
    maxHeight?: number;
    quality?: number;
  }): Promise<RemoteBrowserTakeoverState> {
    if (!this.deps.browser) {
      throw new Error('桌面端未启用浏览器服务');
    }
    const targets = await this.deps.browser.listCdpPageTargets({ launchManagedIfStopped: true });
    if (targets.length === 0) {
      throw new Error('未检测到运行中的 Chrome 调试标签页，请先在桌面端启用个人浏览器（托管或附着模式）');
    }
    const chosen =
      (input.targetId ? targets.find((t) => t.id === input.targetId) : undefined) ??
      targets.find((t) => t.url && t.url !== 'about:blank') ??
      targets[0]!;

    // Stop any previous takeover stream cleanly before opening the new one.
    await this.stopStream();
    await this.deps.browser.activateCdpPageTarget(chosen.id).catch(() => undefined);

    const createWs =
      this.deps.createWebSocket ?? ((url: string) => new globalThis.WebSocket(url) as unknown as CdpWebSocketLike);
    const ws = createWs(chosen.webSocketDebuggerUrl);

    const session: ActiveTakeover = {
      deviceId: input.deviceId,
      deviceName: input.deviceName,
      target: chosen,
      ws,
      nextCmdId: 1,
      pending: new Map(),
      frameSeq: 0,
      lastWidth: 1280,
      lastHeight: 800,
      currentUrl: chosen.url,
      currentTitle: chosen.title,
      startedAt: Date.now(),
      idleTimer: null,
    };
    this.active = session;

    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('连接浏览器 CDP 超时')), 6_000);
      ws.addEventListener('open', () => {
        clearTimeout(timer);
        resolve();
      });
      ws.addEventListener('error', () => {
        clearTimeout(timer);
        reject(new Error('无法连接到浏览器 CDP WebSocket'));
      });
    });

    ws.addEventListener('message', (rawEvent: unknown) => {
      if (this.active !== session) return;
      const data = typeof (rawEvent as { data?: unknown })?.data === 'string'
        ? (rawEvent as { data: string }).data
        : String(rawEvent ?? '');
      this.handleCdpMessage(session, data);
    });
    ws.addEventListener('close', () => {
      if (this.active === session) {
        this.cleanupSession(session);
      }
    });

    const maxWidth = Math.max(360, Math.min(1440, Math.round(input.maxWidth ?? 1080)));
    const maxHeight = Math.max(360, Math.min(1920, Math.round(input.maxHeight ?? 1920)));
    const quality = Math.max(30, Math.min(85, Math.round(input.quality ?? 60)));

    await this.sendCdp(session, 'Page.enable', {});
    await this.sendCdp(session, 'Page.startScreencast', {
      format: 'jpeg',
      quality,
      maxWidth,
      maxHeight,
      everyNthFrame: 2,
    });
    this.bumpIdleTimer(session);
    const state = this.getState();
    this.deps.onStateChanged(state);
    return state;
  }

  async sendInput(deviceId: string, event: RemoteBrowserInputEvent): Promise<void> {
    const session = this.active;
    if (!session || session.deviceId !== deviceId) {
      throw new Error('当前没有活跃的远程浏览器接管会话');
    }
    this.bumpIdleTimer(session);
    const x = Math.round(clampNorm('normX' in event ? event.normX : 0) * session.lastWidth);
    const y = Math.round(clampNorm('normY' in event ? event.normY : 0) * session.lastHeight);

    switch (event.kind) {
      case 'tap':
        await this.sendCdp(session, 'Input.dispatchMouseEvent', {
          type: 'mouseMoved',
          x,
          y,
          button: 'none',
        });
        await this.sendCdp(session, 'Input.dispatchMouseEvent', {
          type: 'mousePressed',
          x,
          y,
          button: 'left',
          buttons: 1,
          clickCount: 1,
        });
        await this.sendCdp(session, 'Input.dispatchMouseEvent', {
          type: 'mouseReleased',
          x,
          y,
          button: 'left',
          buttons: 0,
          clickCount: 1,
        });
        return;
      case 'mouse_down':
        await this.sendCdp(session, 'Input.dispatchMouseEvent', {
          type: 'mousePressed',
          x,
          y,
          button: event.button ?? 'left',
          buttons: event.button === 'right' ? 2 : 1,
          clickCount: 1,
        });
        return;
      case 'mouse_move':
        await this.sendCdp(session, 'Input.dispatchMouseEvent', {
          type: 'mouseMoved',
          x,
          y,
          button: 'left',
          buttons: 1,
        });
        return;
      case 'mouse_up':
        await this.sendCdp(session, 'Input.dispatchMouseEvent', {
          type: 'mouseReleased',
          x,
          y,
          button: event.button ?? 'left',
          buttons: 0,
          clickCount: 1,
        });
        return;
      case 'wheel':
        await this.sendCdp(session, 'Input.dispatchMouseEvent', {
          type: 'mouseWheel',
          x,
          y,
          deltaX: Number.isFinite(event.deltaX) ? event.deltaX : 0,
          deltaY: Number.isFinite(event.deltaY) ? event.deltaY : 0,
        });
        return;
      case 'insert_text':
        if (typeof event.text === 'string' && event.text.length > 0) {
          await this.sendCdp(session, 'Input.insertText', { text: event.text.slice(0, 500) });
        }
        return;
      case 'key': {
        const def = KEY_DEFINITIONS[event.key];
        if (!def) return;
        await this.sendCdp(session, 'Input.dispatchKeyEvent', {
          type: 'keyDown',
          key: def.key,
          code: def.code,
          windowsVirtualKeyCode: def.windowsVirtualKeyCode,
          nativeVirtualKeyCode: def.windowsVirtualKeyCode,
        });
        await this.sendCdp(session, 'Input.dispatchKeyEvent', {
          type: 'keyUp',
          key: def.key,
          code: def.code,
          windowsVirtualKeyCode: def.windowsVirtualKeyCode,
          nativeVirtualKeyCode: def.windowsVirtualKeyCode,
        });
      }
    }
  }

  async navigate(deviceId: string, action: 'back' | 'forward' | 'reload' | { url: string }): Promise<void> {
    const session = this.active;
    if (!session || session.deviceId !== deviceId) {
      throw new Error('当前没有活跃的远程浏览器接管会话');
    }
    this.bumpIdleTimer(session);
    if (action === 'reload') {
      await this.sendCdp(session, 'Page.reload', {});
      return;
    }
    if (action === 'back' || action === 'forward') {
      const history = (await this.sendCdp(session, 'Page.getNavigationHistory', {})) as {
        currentIndex?: number;
        entries?: Array<{ id: number }>;
      };
      const idx = (history.currentIndex ?? 0) + (action === 'back' ? -1 : 1);
      const entry = history.entries?.[idx];
      if (entry) {
        await this.sendCdp(session, 'Page.navigateToHistoryEntry', { entryId: entry.id });
      }
      return;
    }
    const parsed = new URL(action.url);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      throw new Error('仅允许导航至 http/https 网址');
    }
    await this.sendCdp(session, 'Page.navigate', { url: parsed.href });
  }

  async stopStream(deviceId?: string): Promise<void> {
    const session = this.active;
    if (!session) return;
    if (deviceId && session.deviceId !== deviceId) return;
    try {
      if (session.ws.readyState === WS_OPEN) {
        await Promise.race([
          this.sendCdp(session, 'Page.stopScreencast', {}),
          new Promise<void>((resolve) => setTimeout(resolve, 600)),
        ]);
      }
    } catch {
      // Best-effort CDP stop before closing socket.
    }
    this.cleanupSession(session);
  }

  async dispose(): Promise<void> {
    await this.stopStream();
  }

  private bumpIdleTimer(session: ActiveTakeover): void {
    if (session.idleTimer) clearTimeout(session.idleTimer);
    session.idleTimer = setTimeout(() => {
      if (this.active === session) {
        void this.stopStream(session.deviceId);
      }
    }, IDLE_STOP_MS);
    session.idleTimer.unref?.();
  }

  private cleanupSession(session: ActiveTakeover): void {
    const wasActive = this.active === session;
    if (wasActive) {
      this.active = null;
    }
    if (session.idleTimer) {
      clearTimeout(session.idleTimer);
      session.idleTimer = null;
    }
    for (const waiter of session.pending.values()) {
      waiter.reject(new Error('远程浏览器推流已结束'));
    }
    session.pending.clear();
    if (session.ws.readyState !== 3) {
      try {
        session.ws.close();
      } catch {
        // Already closed.
      }
    }
    if (wasActive) {
      this.deps.onStateChanged({ active: false });
    }
  }

  private sendCdp(session: ActiveTakeover, method: string, params: Record<string, unknown>): Promise<unknown> {
    if (session.ws.readyState !== WS_OPEN) {
      return Promise.reject(new Error('CDP 连接已断开'));
    }
    const id = session.nextCmdId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        session.pending.delete(id);
        reject(new Error(`CDP 命令超时：${method}`));
      }, 6_000);
      session.pending.set(id, {
        resolve: (value) => {
          clearTimeout(timer);
          resolve(value);
        },
        reject: (err) => {
          clearTimeout(timer);
          reject(err);
        },
      });
      session.ws.send(JSON.stringify({ id, method, params }));
    });
  }

  private handleCdpMessage(session: ActiveTakeover, raw: string): void {
    let parsed: { id?: number; result?: unknown; error?: { message?: string }; method?: string; params?: Record<string, unknown> };
    try {
      parsed = JSON.parse(raw) as typeof parsed;
    } catch {
      return;
    }
    if (typeof parsed.id === 'number') {
      const waiter = session.pending.get(parsed.id);
      if (waiter) {
        session.pending.delete(parsed.id);
        if (parsed.error) waiter.reject(new Error(parsed.error.message || 'CDP 命令执行失败'));
        else waiter.resolve(parsed.result);
      }
      return;
    }
    if (parsed.method === 'Page.frameNavigated') {
      const frame = parsed.params?.frame as { parentId?: string; url?: string } | undefined;
      if (frame && !frame.parentId && typeof frame.url === 'string') {
        session.currentUrl = frame.url;
        this.deps.onStateChanged(this.getState());
      }
      return;
    }
    if (parsed.method === 'Page.screencastFrame') {
      const params = parsed.params ?? {};
      const sessionId = typeof params.sessionId === 'number' ? params.sessionId : undefined;
      if (sessionId !== undefined && session.ws.readyState === WS_OPEN) {
        // Always ack immediately so Chrome does not stall frame production.
        session.ws.send(
          JSON.stringify({
            id: session.nextCmdId++,
            method: 'Page.screencastFrameAck',
            params: { sessionId },
          }),
        );
      }
      const dataB64 = typeof params.data === 'string' ? params.data : '';
      if (!dataB64) return;
      const meta = (params.metadata ?? {}) as { deviceWidth?: number; deviceHeight?: number; timestamp?: number };
      if (typeof meta.deviceWidth === 'number' && meta.deviceWidth > 0) session.lastWidth = meta.deviceWidth;
      if (typeof meta.deviceHeight === 'number' && meta.deviceHeight > 0) session.lastHeight = meta.deviceHeight;
      if (this.deps.isBackpressured?.(session.deviceId)) return;

      session.frameSeq += 1;
      this.deps.onFrame(session.deviceId, {
        targetId: session.target.id,
        dataB64,
        mimeType: 'image/jpeg',
        width: session.lastWidth,
        height: session.lastHeight,
        url: session.currentUrl,
        title: session.currentTitle,
        seq: session.frameSeq,
        timestamp: Date.now(),
      });
    }
  }
}

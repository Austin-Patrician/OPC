import type {
  ChatSnapshot,
  ChatStreamDelta,
  OpcBridge,
  SendMessageInput,
  ToggleMessageReactionInput,
} from '@opc/shared/ipc';
import {
  applyStreamDeltaToSnapshot,
  preserveSnapshotReferences,
} from './chatSnapshotUtils';
import { EMPTY_SNAPSHOT, type ChatTransport } from './chatTransport';

interface PendingStreamBuffer {
  conversationId: string;
  messageId: string;
  text: string;
  replace: boolean;
}

export interface StreamFrameScheduler {
  request(callback: () => void): number;
  cancel(id: number): void;
  isHidden(): boolean;
}

const DEFAULT_SCHEDULER: StreamFrameScheduler = {
  request(callback) {
    if (typeof window !== 'undefined' && typeof window.requestAnimationFrame === 'function') {
      return window.requestAnimationFrame(callback);
    }
    return Number(setTimeout(callback, 16));
  },
  cancel(id) {
    if (typeof window !== 'undefined' && typeof window.cancelAnimationFrame === 'function') {
      window.cancelAnimationFrame(id);
      return;
    }
    clearTimeout(id);
  },
  isHidden() {
    return typeof document !== 'undefined' && document.hidden;
  },
};

/**
 * Adaptive per-frame reveal budget for Option A (smooth burst reveal).
 *
 * - Small arrivals (<= 4 UTF-16 units) flush immediately on the very next rAF
 *   with zero artificial latency.
 * - Large upstream TCP/SSE bursts drain proportionally across ~2–4 frames
 *   (`ceil(len / 3)`) without ever splitting UTF-16 surrogate pairs (emojis),
 *   eliminating choppy block jumps while keeping backlog under ~80ms.
 */
export function computeAdaptiveRevealCount(bufferedText: string): number {
  const len = bufferedText.length;
  if (len <= 4) return len;
  let count = Math.max(4, Math.ceil(len / 3));
  if (count < len) {
    const lastCode = bufferedText.charCodeAt(count - 1);
    if (lastCode >= 0xd800 && lastCode <= 0xdbff) {
      count += 1;
    }
  }
  return Math.min(len, count);
}

/**
 * IPC-backed transport. Structural transitions arrive over `chat:snapshot`;
 * live streaming text arrives as ~60B `chat:stream` deltas and is coalesced
 * with adaptive VSync (`requestAnimationFrame`) pacing so React commits at
 * most once per display frame with O(1) structural sharing.
 */
export class IpcChatTransport implements ChatTransport {
  private snapshot: ChatSnapshot = EMPTY_SNAPSHOT;
  private hydrated = false;
  private readonly listeners = new Set<() => void>();
  private unsubscribeBridge: (() => void) | null = null;
  private unsubscribeStream: (() => void) | null = null;
  private pendingStream: PendingStreamBuffer | null = null;
  private scheduledFrameId: number | null = null;
  private readonly scheduler: StreamFrameScheduler;

  constructor(
    private readonly bridge: OpcBridge,
    scheduler: StreamFrameScheduler = DEFAULT_SCHEDULER,
  ) {
    this.scheduler = scheduler;
    this.unsubscribeBridge = bridge.chat.onSnapshot((snapshot) => {
      this.applyAuthoritativeSnapshot(snapshot);
    });

    if (typeof bridge.chat.onStreamDelta === 'function') {
      this.unsubscribeStream = bridge.chat.onStreamDelta((delta) => {
        this.enqueueStreamDelta(delta);
      });
    }

    void bridge.chat.getSnapshot().then((snapshot) => {
      if (this.hydrated) return;
      this.applyAuthoritativeSnapshot(snapshot);
    });
  }

  getSnapshot = (): ChatSnapshot => this.snapshot;

  isHydrated = (): boolean => this.hydrated;

  loadOlderMessages = (conversationId: string, beforeMessageId: string) =>
    this.bridge.chat.loadOlderMessages(conversationId, beforeMessageId);

  searchMessages = (input: Parameters<OpcBridge['chat']['searchMessages']>[0]) =>
    this.bridge.chat.searchMessages(input);

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  sendMessage = (input: SendMessageInput): void => {
    void this.bridge.chat.sendMessage(input);
  };

  toggleReaction = (input: ToggleMessageReactionInput) =>
    this.bridge.chat.toggleReaction(input);

  markRead = (conversationId: string): void => {
    void this.bridge.chat.markRead(conversationId);
  };

  dispose = (): void => {
    this.cancelScheduledFrame();
    this.pendingStream = null;
    this.unsubscribeBridge?.();
    this.unsubscribeBridge = null;
    this.unsubscribeStream?.();
    this.unsubscribeStream = null;
    this.listeners.clear();
  };

  private applyAuthoritativeSnapshot(incoming: ChatSnapshot): void {
    this.cancelScheduledFrame();
    this.pendingStream = null;
    this.snapshot = preserveSnapshotReferences(this.snapshot, incoming);
    this.hydrated = true;
    this.emit();
  }

  private enqueueStreamDelta(event: ChatStreamDelta): void {
    if (!event.delta) return;
    const current = this.pendingStream;
    if (
      current &&
      (current.conversationId !== event.conversationId || current.messageId !== event.messageId)
    ) {
      // Flush the previous stream message before buffering a different one.
      this.drainPendingStream(true);
    }

    if (event.replace || !this.pendingStream) {
      this.pendingStream = {
        conversationId: event.conversationId,
        messageId: event.messageId,
        text: event.delta,
        replace: Boolean(event.replace),
      };
    } else {
      this.pendingStream.text += event.delta;
    }

    if (this.scheduler.isHidden()) {
      this.cancelScheduledFrame();
      this.drainPendingStream(true);
      return;
    }

    if (this.scheduledFrameId === null) {
      this.scheduledFrameId = this.scheduler.request(() => {
        this.scheduledFrameId = null;
        this.drainPendingStream(this.scheduler.isHidden());
        if (this.pendingStream && this.scheduledFrameId === null) {
          this.scheduledFrameId = this.scheduler.request(this.handleNextFrame);
        }
      });
    }
  }

  private readonly handleNextFrame = (): void => {
    this.scheduledFrameId = null;
    this.drainPendingStream(this.scheduler.isHidden());
    if (this.pendingStream && this.scheduledFrameId === null) {
      this.scheduledFrameId = this.scheduler.request(this.handleNextFrame);
    }
  };

  private drainPendingStream(drainAll: boolean): void {
    const buffer = this.pendingStream;
    if (!buffer || !buffer.text) {
      this.pendingStream = null;
      return;
    }

    let chunk: string;
    const replace = buffer.replace;
    if (drainAll || replace) {
      chunk = buffer.text;
      this.pendingStream = null;
    } else {
      const revealCount = computeAdaptiveRevealCount(buffer.text);
      if (revealCount >= buffer.text.length) {
        chunk = buffer.text;
        this.pendingStream = null;
      } else {
        chunk = buffer.text.slice(0, revealCount);
        buffer.text = buffer.text.slice(revealCount);
      }
    }

    const next = applyStreamDeltaToSnapshot(this.snapshot, {
      conversationId: buffer.conversationId,
      messageId: buffer.messageId,
      delta: chunk,
      ...(replace ? { replace: true } : {}),
    });
    if (next !== this.snapshot) {
      this.snapshot = next;
      this.emit();
    }
  }

  private cancelScheduledFrame(): void {
    if (this.scheduledFrameId !== null) {
      this.scheduler.cancel(this.scheduledFrameId);
      this.scheduledFrameId = null;
    }
  }

  private emit(): void {
    this.listeners.forEach((listener) => listener());
  }
}

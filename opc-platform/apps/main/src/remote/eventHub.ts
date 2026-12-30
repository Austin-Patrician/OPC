import {
  computeChatDelta,
  type ChatDeltaPayload,
  type ChatSnapshotSyncResponse,
  type RemoteEventTopic,
  type SyncableChatSnapshot,
  type SyncableMessage,
} from '@opc/remote-protocol';

export type RemoteEventListener = (topic: RemoteEventTopic, payload: unknown) => void;

export interface ChatHubUpdate {
  rev: number;
  delta: ChatDeltaPayload | null;
  snapshot: SyncableChatSnapshot;
}

export type ChatUpdateListener = (update: ChatHubUpdate) => void;

const MAX_DELTA_RING_ENTRIES = 24;
const MAX_DELTA_RING_BYTES = 128 * 1024;

interface BufferedDeltaEntry {
  delta: ChatDeltaPayload;
  approxBytes: number;
}

/**
 * Lightweight transport-agnostic pub/sub hub bridging main-process service events
 * to connected Android clients, with:
 * - Coalescing on high-frequency `chat:snapshot` pushes (`90ms` default)
 * - Incremental `chat:delta` diffing (O(1) streaming `textAppend` payloads)
 * - Bounded delta ring buffer (`24` entries / `128 KB`) so brief Wi-Fi <-> 5G
 *   roaming reconnects recover without downloading a full 100-message snapshot.
 */
export class RemoteEventHub {
  private readonly listeners = new Set<RemoteEventListener>();
  private readonly chatUpdateListeners = new Set<ChatUpdateListener>();
  private pendingSnapshot: SyncableChatSnapshot | null = null;
  private snapshotTimer: ReturnType<typeof setTimeout> | null = null;
  private lastSnapshotSentAt = 0;

  private chatRev = 0;
  private lastChatSnapshot: SyncableChatSnapshot | null = null;
  private readonly deltaRing: BufferedDeltaEntry[] = [];
  private deltaRingBytes = 0;
  /**
   * When false (e.g. zero connected mobile clients and no active reconnect grace
   * window), skip expensive 90ms `computeChatDelta` + `JSON.stringify` passes on
   * desktop streaming updates while still keeping `chatRev` monotonic.
   */
  private streamingInterest = true;

  constructor(private readonly snapshotThrottleMs = 90) {}

  setStreamingInterest(active: boolean): void {
    if (this.streamingInterest === active) return;
    this.streamingInterest = active;
    if (!active) {
      if (this.snapshotTimer) {
        clearTimeout(this.snapshotTimer);
        this.snapshotTimer = null;
      }
      this.pendingSnapshot = null;
      this.deltaRing.length = 0;
      this.deltaRingBytes = 0;
    }
  }

  hasStreamingInterest(): boolean {
    return this.streamingInterest;
  }

  subscribe(listener: RemoteEventListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  /** Receives revision-tagged chat updates with precomputed `chat:delta` (or `null` when a full snapshot is required). */
  subscribeChatUpdates(listener: ChatUpdateListener): () => void {
    this.chatUpdateListeners.add(listener);
    return () => {
      this.chatUpdateListeners.delete(listener);
    };
  }

  get subscriberCount(): number {
    return this.listeners.size + this.chatUpdateListeners.size;
  }

  getChatRevision(): number {
    return this.chatRev;
  }

  /**
   * Resolves a revision-aware `chat.getSnapshot({ knownRev })` request:
   * - `unchanged` (~40B) when the client is already on the latest revision
   * - `deltas` when every missed delta since `knownRev` sits inside the ring buffer
   * - `full` fallback when the client is fresh or missed more than the buffer window.
   */
  getChatSyncSince<S extends SyncableChatSnapshot>(
    knownRev: number | undefined,
    currentSnapshot: S,
  ): ChatSnapshotSyncResponse<S> {
    if (this.pendingSnapshot !== null) {
      // Flush any coalesced snapshot so revision and snapshot state are strictly aligned.
      this.flushPendingSnapshot();
    }
    if (this.lastChatSnapshot === null) {
      this.lastChatSnapshot = currentSnapshot;
      this.chatRev = Math.max(1, this.chatRev);
    } else if (this.lastChatSnapshot !== currentSnapshot) {
      // Capture any synchronous state mutation that bypassed throttled publish.
      this.commitChatSnapshot(currentSnapshot, false);
    }

    const latestRev = this.chatRev;
    if (typeof knownRev === 'number' && Number.isInteger(knownRev) && knownRev > 0) {
      if (knownRev === latestRev) {
        return { mode: 'unchanged', rev: latestRev };
      }
      if (knownRev < latestRev && this.deltaRing.length > 0) {
        const startIdx = this.deltaRing.findIndex((entry) => entry.delta.baseRev === knownRev);
        if (startIdx !== -1) {
          const slice = this.deltaRing.slice(startIdx).map((entry) => entry.delta);
          let contiguous = true;
          let expectedBase = knownRev;
          for (const item of slice) {
            if (item.baseRev !== expectedBase) {
              contiguous = false;
              break;
            }
            expectedBase = item.rev;
          }
          if (contiguous && expectedBase === latestRev) {
            return {
              mode: 'deltas',
              rev: latestRev,
              deltas: slice as ChatDeltaPayload<SyncableMessage, S>[],
            };
          }
        }
      }
    }

    return {
      mode: 'full',
      rev: latestRev,
      snapshot: currentSnapshot,
    };
  }

  /**
   * Notifies mobile subscribers of an in-flight desktop streaming delta without
   * computing diffs when no mobile client is connected or in reconnect grace.
   */
  publishStreamSnapshot(snapshot: SyncableChatSnapshot): void {
    if (!this.streamingInterest) return;
    if (this.snapshotThrottleMs > 0) {
      this.scheduleSnapshot(snapshot);
      return;
    }
    this.commitChatSnapshot(snapshot, true);
  }

  publish(topic: RemoteEventTopic, payload: unknown): void {
    if (topic === 'chat:snapshot') {
      const snap = payload as SyncableChatSnapshot;
      if (!this.streamingInterest) {
        if (this.lastChatSnapshot !== snap) {
          this.chatRev += 1;
          this.lastChatSnapshot = snap;
          this.deltaRing.length = 0;
          this.deltaRingBytes = 0;
        }
        if (this.listeners.size > 0) {
          this.emitNow('chat:snapshot', snap);
        }
        return;
      }
      if (this.snapshotThrottleMs > 0) {
        this.scheduleSnapshot(snap);
        return;
      }
      this.commitChatSnapshot(snap, true);
      return;
    }
    if (this.listeners.size === 0) return;
    this.emitNow(topic, payload);
  }

  dispose(): void {
    if (this.snapshotTimer) {
      clearTimeout(this.snapshotTimer);
      this.snapshotTimer = null;
    }
    this.pendingSnapshot = null;
    this.deltaRing.length = 0;
    this.deltaRingBytes = 0;
    this.lastChatSnapshot = null;
    this.listeners.clear();
    this.chatUpdateListeners.clear();
  }

  private scheduleSnapshot(payload: SyncableChatSnapshot): void {
    const now = Date.now();
    const elapsed = now - this.lastSnapshotSentAt;
    if (elapsed >= this.snapshotThrottleMs && !this.snapshotTimer) {
      this.lastSnapshotSentAt = now;
      this.commitChatSnapshot(payload, true);
      return;
    }
    this.pendingSnapshot = payload;
    if (this.snapshotTimer) return;
    const waitMs = Math.max(10, this.snapshotThrottleMs - elapsed);
    this.snapshotTimer = setTimeout(() => {
      this.flushPendingSnapshot();
    }, waitMs);
    this.snapshotTimer.unref?.();
  }

  private flushPendingSnapshot(): void {
    if (this.snapshotTimer) {
      clearTimeout(this.snapshotTimer);
      this.snapshotTimer = null;
    }
    const latest = this.pendingSnapshot;
    this.pendingSnapshot = null;
    if (latest !== null) {
      this.lastSnapshotSentAt = Date.now();
      this.commitChatSnapshot(latest, true);
    }
  }

  private commitChatSnapshot(next: SyncableChatSnapshot, notify: boolean): void {
    const prev = this.lastChatSnapshot;
    if (prev === next) return;

    const baseRev = this.chatRev;
    const nextRev = baseRev + 1;
    const delta = prev ? computeChatDelta(prev, next, baseRev, nextRev) : null;

    this.chatRev = nextRev;
    this.lastChatSnapshot = next;

    if (delta) {
      const approxBytes = JSON.stringify(delta).length;
      if (approxBytes <= MAX_DELTA_RING_BYTES) {
        this.deltaRing.push({ delta, approxBytes });
        this.deltaRingBytes += approxBytes;
        while (
          this.deltaRing.length > MAX_DELTA_RING_ENTRIES ||
          this.deltaRingBytes > MAX_DELTA_RING_BYTES
        ) {
          const evicted = this.deltaRing.shift();
          if (evicted) this.deltaRingBytes -= evicted.approxBytes;
        }
      } else {
        this.deltaRing.length = 0;
        this.deltaRingBytes = 0;
      }
    } else {
      // Structural discontinuity invalidates prior contiguous deltas.
      this.deltaRing.length = 0;
      this.deltaRingBytes = 0;
    }

    if (!notify) return;

    if (this.chatUpdateListeners.size > 0) {
      const update: ChatHubUpdate = { rev: nextRev, delta, snapshot: next };
      for (const listener of this.chatUpdateListeners) {
        try {
          listener(update);
        } catch (error) {
          console.warn('[remote:eventHub] chat update listener error', error);
        }
      }
    }
    if (this.listeners.size > 0) {
      this.emitNow('chat:snapshot', next);
    }
  }

  private emitNow(topic: RemoteEventTopic, payload: unknown): void {
    for (const listener of this.listeners) {
      try {
        listener(topic, payload);
      } catch (error) {
        console.warn('[remote:eventHub] listener error', error);
      }
    }
  }
}

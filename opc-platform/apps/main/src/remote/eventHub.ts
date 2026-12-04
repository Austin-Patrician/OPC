import type { RemoteEventTopic } from '@opc/remote-protocol';

export type RemoteEventListener = (topic: RemoteEventTopic, payload: unknown) => void;

/**
 * Lightweight transport-agnostic pub/sub hub bridging main-process service events
 * to connected Android clients, with coalescing on high-frequency `chat:snapshot`
 * pushes so mobile links are never overwhelmed during fast token streaming.
 */
export class RemoteEventHub {
  private readonly listeners = new Set<RemoteEventListener>();
  private pendingSnapshot: unknown = null;
  private snapshotTimer: ReturnType<typeof setTimeout> | null = null;
  private lastSnapshotSentAt = 0;

  constructor(private readonly snapshotThrottleMs = 60) {}

  subscribe(listener: RemoteEventListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  get subscriberCount(): number {
    return this.listeners.size;
  }

  publish(topic: RemoteEventTopic, payload: unknown): void {
    if (this.listeners.size === 0) return;
    if (topic === 'chat:snapshot' && this.snapshotThrottleMs > 0) {
      this.scheduleSnapshot(payload);
      return;
    }
    this.emitNow(topic, payload);
  }

  dispose(): void {
    if (this.snapshotTimer) {
      clearTimeout(this.snapshotTimer);
      this.snapshotTimer = null;
    }
    this.pendingSnapshot = null;
    this.listeners.clear();
  }

  private scheduleSnapshot(payload: unknown): void {
    const now = Date.now();
    const elapsed = now - this.lastSnapshotSentAt;
    if (elapsed >= this.snapshotThrottleMs && !this.snapshotTimer) {
      this.lastSnapshotSentAt = now;
      this.emitNow('chat:snapshot', payload);
      return;
    }
    this.pendingSnapshot = payload;
    if (this.snapshotTimer) return;
    const waitMs = Math.max(10, this.snapshotThrottleMs - elapsed);
    this.snapshotTimer = setTimeout(() => {
      this.snapshotTimer = null;
      const latest = this.pendingSnapshot;
      this.pendingSnapshot = null;
      if (latest !== null) {
        this.lastSnapshotSentAt = Date.now();
        this.emitNow('chat:snapshot', latest);
      }
    }, waitMs);
    this.snapshotTimer.unref?.();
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

/**
 * Direct low-latency stream tap for the Router's `models.streamSimple()` calls.
 *
 * Observing `pi-ai` events synchronously as they arrive from the SSE socket
 * eliminates the 50ms `pi-durable` `pi.live` polling cadence, lets `pi.live`
 * persistence stay relaxed (avoiding 1s synchronous SQLite stalls mid-stream),
 * removes per-turn `conversation.watch()` scans, and provides ground-truth
 * upstream timing (API wait, thinking duration, chunk rate, and max gap).
 */

export interface RouterStreamTelemetry {
  calls: number;
  firstApiWaitMs: number | null;
  thinkingDurationMs: number;
  firstTextAt: number | null;
  lastTextAt: number | null;
  textChunks: number;
  textChars: number;
  maxChunkGapMs: number;
}

export interface RouterStreamSink {
  /** Fired if a new `streamSimple` attempt begins after a prior call emitted partial text. */
  onReset?: () => void;
  /** Fired synchronously for each visible text delta before `pi-durable` consumes it. */
  onTextDelta?: (delta: string) => void;
  /** Fired once per LLM call when the first tool call delta arrives. */
  onToolRound?: () => void;
}

export interface RouterStreamTracker {
  resetTurn(): void;
  beginCall(): (event: unknown) => void;
  getTelemetry(): RouterStreamTelemetry;
}

interface StreamLike<T = unknown> extends AsyncIterable<T> {
  result?: () => Promise<unknown>;
}

/**
 * Wraps an `AssistantMessageEventStream` (or any async iterable stream) so each
 * event is observed synchronously right before being yielded to `pi-durable`.
 */
export function tapAssistantMessageEventStream<T extends StreamLike>(
  rawStream: T,
  onEvent: (event: unknown) => void,
): T {
  const tapIterator = async function* () {
    for await (const event of rawStream) {
      try {
        onEvent(event);
      } catch (error) {
        console.warn("[router:streamTap] 观察事件回调失败", error);
      }
      yield event;
    }
  };

  return new Proxy(rawStream, {
    get(target, prop, receiver) {
      if (prop === Symbol.asyncIterator) {
        return tapIterator;
      }
      const value: unknown = Reflect.get(target, prop, receiver);
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
}

export function createRouterStreamTracker(
  sink: RouterStreamSink,
  now: () => number = Date.now,
): RouterStreamTracker {
  let calls = 0;
  let firstApiWaitMs: number | null = null;
  let thinkingDurationMs = 0;
  let firstTextAt: number | null = null;
  let lastTextAt: number | null = null;
  let textChunks = 0;
  let textChars = 0;
  let maxChunkGapMs = 0;
  let activeCallHadText = false;

  const resetTurn = (): void => {
    calls = 0;
    firstApiWaitMs = null;
    thinkingDurationMs = 0;
    firstTextAt = null;
    lastTextAt = null;
    textChunks = 0;
    textChars = 0;
    maxChunkGapMs = 0;
    activeCallHadText = false;
  };

  const beginCall = (): ((event: unknown) => void) => {
    calls += 1;
    if (activeCallHadText) {
      activeCallHadText = false;
      try {
        sink.onReset?.();
      } catch (error) {
        console.warn("[router:streamTap] 重置流式回复失败", error);
      }
    }

    const callStartedAt = now();
    let firstSignalRecorded = false;
    let thinkingStartedAt: number | null = null;
    let sawToolCall = false;
    let lastTextChunkAt: number | null = null;

    const recordFirstSignal = (timestamp: number): void => {
      if (firstSignalRecorded) return;
      firstSignalRecorded = true;
      if (firstApiWaitMs === null) {
        firstApiWaitMs = Math.max(0, timestamp - callStartedAt);
      }
    };

    const closeThinking = (timestamp: number): void => {
      if (thinkingStartedAt === null) return;
      thinkingDurationMs += Math.max(0, timestamp - thinkingStartedAt);
      thinkingStartedAt = null;
    };

    return (event: unknown): void => {
      if (!event || typeof event !== "object") return;
      const type = (event as { type?: unknown }).type;
      if (typeof type !== "string") return;

      const timestamp = now();
      switch (type) {
        case "thinking_start":
        case "thinking_delta": {
          recordFirstSignal(timestamp);
          if (thinkingStartedAt === null) {
            thinkingStartedAt = timestamp;
          }
          return;
        }
        case "thinking_end": {
          closeThinking(timestamp);
          return;
        }
        case "text_start": {
          closeThinking(timestamp);
          recordFirstSignal(timestamp);
          return;
        }
        case "text_delta": {
          closeThinking(timestamp);
          recordFirstSignal(timestamp);
          if (sawToolCall) return;
          const delta = (event as { delta?: unknown }).delta;
          if (typeof delta !== "string" || delta.length === 0) return;
          if (firstTextAt === null) firstTextAt = timestamp;
          if (lastTextChunkAt !== null) {
            const gap = Math.max(0, timestamp - lastTextChunkAt);
            if (gap > maxChunkGapMs) maxChunkGapMs = gap;
          }
          lastTextAt = timestamp;
          lastTextChunkAt = timestamp;
          textChunks += 1;
          textChars += delta.length;
          activeCallHadText = true;
          try {
            sink.onTextDelta?.(delta);
          } catch (error) {
            console.warn("[router:streamTap] 推送流式增量失败", error);
          }
          return;
        }
        case "toolcall_start":
        case "toolcall_delta": {
          closeThinking(timestamp);
          recordFirstSignal(timestamp);
          if (!sawToolCall) {
            sawToolCall = true;
            activeCallHadText = false;
            try {
              sink.onToolRound?.();
            } catch (error) {
              console.warn("[router:streamTap] 工具阶段清理流式回复失败", error);
            }
          }
          return;
        }
        case "done":
        case "error": {
          closeThinking(timestamp);
          return;
        }
        default:
          return;
      }
    };
  };

  const getTelemetry = (): RouterStreamTelemetry => ({
    calls,
    firstApiWaitMs,
    thinkingDurationMs,
    firstTextAt,
    lastTextAt,
    textChunks,
    textChars,
    maxChunkGapMs,
  });

  return { resetTurn, beginCall, getTelemetry };
}

/**
 * Returns a `() => Models` resolver that transparently taps `streamSimple()`
 * while leaving `completeSimple()` (used by background compaction) untouched.
 */
export function wrapModelsForRouterStream<T extends object>(
  source: T | (() => T),
  tracker: RouterStreamTracker,
): () => T {
  const cache = new WeakMap<object, T>();
  return () => {
    const base = typeof source === "function" ? (source as () => T)() : source;
    const cached = cache.get(base);
    if (cached) return cached;

    const wrapped = new Proxy(base, {
      get(target, prop, receiver) {
        if (prop === "streamSimple") {
          const original = Reflect.get(target, prop, receiver);
          if (typeof original !== "function") return original;
          return (...args: unknown[]) => {
            const onEvent = tracker.beginCall();
            const rawStream = (original as (...callArgs: unknown[]) => unknown).apply(
              target,
              args,
            );
            if (
              rawStream &&
              typeof rawStream === "object" &&
              Symbol.asyncIterator in rawStream
            ) {
              return tapAssistantMessageEventStream(rawStream as StreamLike, onEvent);
            }
            return rawStream;
          };
        }
        const value: unknown = Reflect.get(target, prop, receiver);
        return typeof value === "function" ? value.bind(target) : value;
      },
    });
    cache.set(base, wrapped);
    return wrapped;
  };
}

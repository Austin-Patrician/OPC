import type { DueScheduleResult } from '../data/routerScheduleRepository';

export type ScheduleReconcileReason =
  | 'startup'
  | 'timer'
  | 'mutation'
  | 'system-resume'
  | 'unlock-screen'
  | 'manual';

export interface ScheduleEngineRepository {
  peekNextRunAt(): number | null;
  enqueueDue(): DueScheduleResult;
  subscribe(listener: () => void): () => void;
}

export interface ScheduleEngineOptions {
  schedules: ScheduleEngineRepository;
  onDue: (result: DueScheduleResult, reason: ScheduleReconcileReason) => void;
  onError?: (error: unknown, reason: ScheduleReconcileReason) => void;
  now?: () => number;
  /** Maximum single `setTimeout` duration; prevents 32-bit int overflow (>24.8d) and catches clock jumps. */
  maxSleepSliceMs?: number;
  /** Exponential retry delays used when `enqueueDue()` throws or leaves an overdue row unresolved. */
  errorBackoffMs?: readonly number[];
}

export interface ScheduleEngineStatus {
  running: boolean;
  armedNextRunAt: number | null;
  armedDelayMs: number | null;
  lastReconcileAt: number | null;
  lastReconcileReason: ScheduleReconcileReason | null;
  lastTriggerAt: number | null;
  consecutiveErrors: number;
}

export const DEFAULT_MAX_SLEEP_SLICE_MS = 15 * 60_000;
const MAX_SAFE_TIMEOUT_MS = 2_147_483_647;
const DEFAULT_ERROR_BACKOFF_MS: readonly number[] = [1_000, 2_000, 5_000, 15_000, 60_000];

/**
 * Event-driven, single-timer scheduler for persistent Router schedules.
 *
 * - Idle when no active schedules exist (zero timers, zero SQLite queries).
 * - Arms a single `setTimeout` directly to the earliest `next_run_at`, capped at
 *   `maxSleepSliceMs` so long horizons never overflow 32-bit timer limits and
 *   intermediate slices verify wall-clock time purely in memory.
 * - Reactively re-arms on repository mutations and reconciles immediately on
 *   OS sleep/resume or screen unlock.
 */
export class ScheduleEngine {
  private readonly schedules: ScheduleEngineRepository;
  private readonly onDue: (result: DueScheduleResult, reason: ScheduleReconcileReason) => void;
  private readonly onError?: (error: unknown, reason: ScheduleReconcileReason) => void;
  private readonly now: () => number;
  private readonly maxSleepSliceMs: number;
  private readonly errorBackoffMs: readonly number[];

  private running = false;
  private dispatching = false;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private unsubscribe: (() => void) | null = null;
  private armedNextRunAt: number | null = null;
  private armedDelayMs: number | null = null;
  private lastReconcileAt: number | null = null;
  private lastReconcileReason: ScheduleReconcileReason | null = null;
  private lastTriggerAt: number | null = null;
  private consecutiveErrors = 0;

  constructor(options: ScheduleEngineOptions) {
    this.schedules = options.schedules;
    this.onDue = options.onDue;
    this.onError = options.onError;
    this.now = options.now ?? Date.now;
    this.maxSleepSliceMs = Math.max(
      1_000,
      Math.min(MAX_SAFE_TIMEOUT_MS, options.maxSleepSliceMs ?? DEFAULT_MAX_SLEEP_SLICE_MS),
    );
    this.errorBackoffMs =
      options.errorBackoffMs && options.errorBackoffMs.length > 0
        ? options.errorBackoffMs
        : DEFAULT_ERROR_BACKOFF_MS;
  }

  start(): void {
    if (this.running) return;
    this.running = true;
    this.unsubscribe = this.schedules.subscribe(() => {
      if (!this.running || this.dispatching) return;
      this.reconcile('mutation');
    });
    this.reconcile('startup');
  }

  stop(): void {
    if (!this.running && !this.timer && !this.unsubscribe) return;
    this.running = false;
    this.clearTimer();
    this.unsubscribe?.();
    this.unsubscribe = null;
    this.armedNextRunAt = null;
    this.armedDelayMs = null;
    this.consecutiveErrors = 0;
  }

  getStatus(): ScheduleEngineStatus {
    return {
      running: this.running,
      armedNextRunAt: this.armedNextRunAt,
      armedDelayMs: this.armedDelayMs,
      lastReconcileAt: this.lastReconcileAt,
      lastReconcileReason: this.lastReconcileReason,
      lastTriggerAt: this.lastTriggerAt,
      consecutiveErrors: this.consecutiveErrors,
    };
  }

  reconcile(reason: ScheduleReconcileReason = 'manual'): void {
    if (!this.running || this.dispatching) return;
    const currentNow = this.now();
    this.lastReconcileAt = currentNow;
    this.lastReconcileReason = reason;

    // Fast path: timer wakeup (early OS slack or intermediate 15m slice) or screen unlock
    // while our cached deadline is still in the future — zero SQLite queries needed.
    if ((reason === 'timer' || reason === 'unlock-screen') && this.consecutiveErrors === 0) {
      if (this.armedNextRunAt === null) {
        this.clearTimer();
        return;
      }
      const remaining = this.armedNextRunAt - currentNow;
      if (remaining > 0) {
        this.armForTarget(this.armedNextRunAt, currentNow);
        return;
      }
    }

    let dueResult: DueScheduleResult | null = null;
    this.clearTimer();
    this.dispatching = true;
    try {
      const nextBefore = this.schedules.peekNextRunAt();
      if (nextBefore === null) {
        this.armedNextRunAt = null;
        this.armedDelayMs = null;
        this.consecutiveErrors = 0;
        return;
      }

      if (nextBefore > currentNow) {
        this.consecutiveErrors = 0;
        this.armForTarget(nextBefore, currentNow);
        return;
      }

      const result = this.schedules.enqueueDue();
      const postNow = this.now();
      const nextAfter = this.schedules.peekNextRunAt();

      if (result.due.length > 0) {
        this.lastTriggerAt = postNow;
        dueResult = result;
      }

      const stuckOverdue = nextAfter !== null && nextAfter <= postNow;
      if (result.failed > 0 || stuckOverdue) {
        this.consecutiveErrors += 1;
        this.armBackoff(nextAfter);
      } else {
        this.consecutiveErrors = 0;
        if (nextAfter === null) {
          this.armedNextRunAt = null;
          this.armedDelayMs = null;
        } else {
          this.armForTarget(nextAfter, postNow);
        }
      }
    } catch (error) {
      this.consecutiveErrors += 1;
      this.onError?.(error, reason);
      this.armBackoff(this.armedNextRunAt);
    } finally {
      this.dispatching = false;
    }

    if (dueResult && this.running) {
      try {
        this.onDue(dueResult, reason);
      } catch (error) {
        this.onError?.(error, reason);
      }
    }
  }

  private armForTarget(targetAt: number, currentNow: number): void {
    this.clearTimer();
    if (!this.running) return;
    const remaining = Math.max(1, targetAt - currentNow);
    const delay = Math.min(remaining, this.maxSleepSliceMs);
    this.armedNextRunAt = targetAt;
    this.armedDelayMs = delay;
    this.timer = setTimeout(() => {
      this.timer = null;
      this.reconcile('timer');
    }, delay);
    this.timer.unref?.();
  }

  private armBackoff(targetAt: number | null): void {
    this.clearTimer();
    if (!this.running) return;
    const idx = Math.min(Math.max(0, this.consecutiveErrors - 1), this.errorBackoffMs.length - 1);
    const delay = this.errorBackoffMs[idx] ?? 5_000;
    this.armedNextRunAt = targetAt;
    this.armedDelayMs = delay;
    this.timer = setTimeout(() => {
      this.timer = null;
      this.reconcile('timer');
    }, delay);
    this.timer.unref?.();
  }

  private clearTimer(): void {
    if (this.timer !== null) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    this.armedDelayMs = null;
  }
}

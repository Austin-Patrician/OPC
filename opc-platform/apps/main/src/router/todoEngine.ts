import type { TodoItem } from '@opc/shared/domain';
import {
  DEFAULT_TODO_CHECKIN_LIMIT,
  DEFAULT_TODO_COOLDOWN_MS,
  DEFAULT_TODO_MAX_MENTIONS,
  type DueTodoRemindersResult,
  type TodoCheckinQueryOptions,
} from '../data/todoRepository';

export type TodoReconcileReason =
  | 'startup'
  | 'timer'
  | 'mutation'
  | 'window-focus'
  | 'system-resume'
  | 'unlock-screen'
  | 'manual';

export interface TodoEngineRepository {
  peekNextRemindAt(): number | null;
  enqueueDueReminders(): DueTodoRemindersResult;
  pickCheckinCandidates(nowMs?: number, options?: TodoCheckinQueryOptions): TodoItem[];
  enqueueCheckinBatch(
    todoIds: readonly string[],
    dayKey: string,
    nowMs?: number,
  ): { eventId: string; items: TodoItem[] } | null;
  getLastCheckinDay(): string | null;
  subscribe(listener: () => void): () => void;
}

export interface TodoEngineOptions {
  todos: TodoEngineRepository;
  /** Returns true only when the user is actively present (e.g. window visible & unminimized). */
  isUserPresent: () => boolean;
  /** Returns true when Router is currently mid-turn so check-ins never collide with live chat. */
  isRouterBusy?: () => boolean;
  onTriggered: (kind: 'due' | 'checkin', count: number, reason: TodoReconcileReason) => void;
  onError?: (error: unknown, reason: TodoReconcileReason) => void;
  now?: () => number;
  /** Per-todo minimum cooldown since creation/last mention before a gentle check-in. Default 24h. */
  cooldownMs?: number;
  /** Maximum proactive check-in mentions per todo before it stays quiet. Default 3. */
  maxMentions?: number;
  /** Maximum items bundled per daily check-in. Default 2. */
  maxBatchSize?: number;
  maxSleepSliceMs?: number;
}

const DEFAULT_MAX_SLEEP_SLICE_MS = 15 * 60_000;
const MAX_SAFE_TIMEOUT_MS = 2_147_483_647;
const DEFAULT_ERROR_BACKOFF_MS: readonly number[] = [2_000, 10_000, 30_000, 60_000];

/** Local calendar day key (`YYYY-MM-DD`) used for the simple once-per-day check-in cap. */
export function localDayKey(tsMs: number): string {
  const d = new Date(tsMs);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

/**
 * Dual-track, zero-polling engine for stateful Todos & Follow-ups:
 *
 * - **Track A (Exact Reminders)**: Arms at most one `setTimeout` to the earliest
 *   `remind_at` (capped at 15-minute slices), zero timers when no reminders exist.
 * - **Track B (Presence-Gated Check-in)**: Zero background timers! Evaluates only
 *   when the user returns (`window-focus` / `unlock-screen` / `system-resume`) and
 *   only under two simple rules:
 *     1) User is actively present and Router is idle (0 tokens wasted while away).
 *     2) At most 1 proactive check-in per local calendar day, and each todo waits
 *        at least 24h between mentions (capped at 3 proactive mentions).
 */
export class TodoEngine {
  private readonly todos: TodoEngineRepository;
  private readonly isUserPresent: () => boolean;
  private readonly isRouterBusy: () => boolean;
  private readonly onTriggered: TodoEngineOptions['onTriggered'];
  private readonly onError?: TodoEngineOptions['onError'];
  private readonly now: () => number;
  private readonly cooldownMs: number;
  private readonly maxMentions: number;
  private readonly maxBatchSize: number;
  private readonly maxSleepSliceMs: number;

  private running = false;
  private dispatching = false;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private unsubscribe: (() => void) | null = null;
  private armedNextRemindAt: number | null = null;
  private lastCheckinDayKey: string | null = null;
  private consecutiveErrors = 0;

  constructor(options: TodoEngineOptions) {
    this.todos = options.todos;
    this.isUserPresent = options.isUserPresent;
    this.isRouterBusy = options.isRouterBusy ?? (() => false);
    this.onTriggered = options.onTriggered;
    this.onError = options.onError;
    this.now = options.now ?? Date.now;
    this.cooldownMs = Math.max(0, options.cooldownMs ?? DEFAULT_TODO_COOLDOWN_MS);
    this.maxMentions = Math.max(1, options.maxMentions ?? DEFAULT_TODO_MAX_MENTIONS);
    this.maxBatchSize = Math.max(1, options.maxBatchSize ?? DEFAULT_TODO_CHECKIN_LIMIT);
    this.maxSleepSliceMs = Math.max(
      1_000,
      Math.min(MAX_SAFE_TIMEOUT_MS, options.maxSleepSliceMs ?? DEFAULT_MAX_SLEEP_SLICE_MS),
    );
  }

  start(): void {
    if (this.running) return;
    this.running = true;
    this.lastCheckinDayKey = this.todos.getLastCheckinDay();
    this.unsubscribe = this.todos.subscribe(() => {
      if (!this.running || this.dispatching) return;
      this.reconcileReminders('mutation');
    });
    this.reconcileReminders('startup');
  }

  stop(): void {
    if (!this.running && !this.timer && !this.unsubscribe) return;
    this.running = false;
    this.clearTimer();
    this.unsubscribe?.();
    this.unsubscribe = null;
    this.armedNextRemindAt = null;
    this.consecutiveErrors = 0;
  }

  /**
   * Called on user return signals (`window-focus`, `unlock-screen`, `system-resume`).
   * Reconciles any overdue exact reminders first, then runs the 0-token Track B check-in gate.
   */
  onPresenceEvent(
    reason: Extract<TodoReconcileReason, 'window-focus' | 'unlock-screen' | 'system-resume'>,
  ): void {
    if (!this.running) return;
    this.reconcileReminders(reason);
    this.maybeEnqueueCheckin(reason);
  }

  /** Track A: Reconciles due exact reminders and re-arms the single timer. */
  reconcileReminders(reason: TodoReconcileReason = 'manual'): void {
    if (!this.running || this.dispatching) return;
    const currentNow = this.now();

    if ((reason === 'timer' || reason === 'unlock-screen') && this.consecutiveErrors === 0) {
      if (this.armedNextRemindAt === null) {
        this.clearTimer();
        return;
      }
      if (this.armedNextRemindAt > currentNow) {
        this.armForTarget(this.armedNextRemindAt, currentNow);
        return;
      }
    }

    let firedCount = 0;
    this.clearTimer();
    this.dispatching = true;
    try {
      const nextBefore = this.todos.peekNextRemindAt();
      if (nextBefore === null) {
        this.armedNextRemindAt = null;
        this.consecutiveErrors = 0;
        return;
      }
      if (nextBefore > currentNow) {
        this.consecutiveErrors = 0;
        this.armForTarget(nextBefore, currentNow);
        return;
      }

      const result = this.todos.enqueueDueReminders();
      firedCount = result.due.length;
      const postNow = this.now();
      const nextAfter = this.todos.peekNextRemindAt();
      const stuck = nextAfter !== null && nextAfter <= postNow;

      if (result.failed > 0 || stuck) {
        this.consecutiveErrors += 1;
        this.armBackoff(nextAfter);
      } else {
        this.consecutiveErrors = 0;
        if (nextAfter === null) {
          this.armedNextRemindAt = null;
        } else {
          this.armForTarget(nextAfter, postNow);
        }
      }
    } catch (error) {
      this.consecutiveErrors += 1;
      this.onError?.(error, reason);
      this.armBackoff(null);
    } finally {
      this.dispatching = false;
    }

    if (firedCount > 0) {
      try {
        this.onTriggered('due', firedCount, reason);
      } catch (error) {
        this.onError?.(error, reason);
      }
    }
  }

  /** Track B: Zero-token presence gate + simple once-per-day / 24h-per-todo check-in. */
  maybeEnqueueCheckin(reason: TodoReconcileReason = 'window-focus'): boolean {
    if (!this.running || this.dispatching) return false;
    if (!this.isUserPresent() || this.isRouterBusy()) return false;

    const currentNow = this.now();
    const today = localDayKey(currentNow);
    const persistedDay = this.lastCheckinDayKey ?? this.todos.getLastCheckinDay();
    if (persistedDay === today) {
      this.lastCheckinDayKey = persistedDay;
      return false;
    }

    let triggeredCount: number;
    this.dispatching = true;
    try {
      const candidates = this.todos.pickCheckinCandidates(currentNow, {
        cooldownMs: this.cooldownMs,
        maxMentions: this.maxMentions,
        limit: this.maxBatchSize,
      });
      if (candidates.length === 0) return false;

      const batch = this.todos.enqueueCheckinBatch(
        candidates.map((item) => item.id),
        today,
        currentNow,
      );
      if (!batch) return false;
      this.lastCheckinDayKey = today;
      triggeredCount = batch.items.length;
    } catch (error) {
      this.onError?.(error, reason);
      return false;
    } finally {
      this.dispatching = false;
    }

    if (triggeredCount > 0) {
      try {
        this.onTriggered('checkin', triggeredCount, reason);
      } catch (error) {
        this.onError?.(error, reason);
      }
      return true;
    }
    return false;
  }

  private armForTarget(targetAt: number, currentNow: number): void {
    this.clearTimer();
    this.armedNextRemindAt = targetAt;
    const delayMs = Math.max(0, Math.min(targetAt - currentNow, this.maxSleepSliceMs));
    const timer = setTimeout(() => {
      this.timer = null;
      this.reconcileReminders('timer');
    }, delayMs);
    timer.unref?.();
    this.timer = timer;
  }

  private armBackoff(targetAt: number | null): void {
    this.clearTimer();
    this.armedNextRemindAt = targetAt;
    const idx = Math.min(Math.max(0, this.consecutiveErrors - 1), DEFAULT_ERROR_BACKOFF_MS.length - 1);
    const delayMs = DEFAULT_ERROR_BACKOFF_MS[idx] ?? 60_000;
    const timer = setTimeout(() => {
      this.timer = null;
      this.reconcileReminders('timer');
    }, delayMs);
    timer.unref?.();
    this.timer = timer;
  }

  private clearTimer(): void {
    if (this.timer !== null) {
      clearTimeout(this.timer);
      this.timer = null;
    }
  }
}

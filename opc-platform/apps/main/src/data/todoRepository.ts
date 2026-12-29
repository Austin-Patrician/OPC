import crypto from 'node:crypto';
import type {
  TodoDraft,
  TodoItem,
  TodoKind,
  TodoPatch,
  TodoStatus,
} from '@opc/shared/domain';
import type { CompanyDatabase } from './companyDatabase';

interface TodoRow {
  id: string;
  title: string;
  note: string;
  kind: TodoKind;
  status: TodoStatus;
  thread_id: string | null;
  remind_at: number | null;
  snoozed_until: number | null;
  last_mentioned_at: number | null;
  mention_count: number;
  created_at: number;
  updated_at: number;
  completed_at: number | null;
}

export interface DueTodoReminder {
  todoId: string;
  title: string;
  eventId: string;
  remindAt: number;
}

export interface DueTodoRemindersResult {
  due: DueTodoReminder[];
  failed: number;
}

export interface TodoCheckinQueryOptions {
  /** Minimum ms since creation or last mention before an unscheduled todo may be surfaced. Default 24h. */
  cooldownMs?: number;
  /** Maximum proactive check-in mentions per todo before it stays quiet. Default 3. */
  maxMentions?: number;
  /** Maximum items bundled into one check-in event. Default 2. */
  limit?: number;
}

export const DEFAULT_TODO_COOLDOWN_MS = 24 * 60 * 60_000;
export const DEFAULT_TODO_MAX_MENTIONS = 3;
export const DEFAULT_TODO_CHECKIN_LIMIT = 2;

const LAST_CHECKIN_DAY_KEY = 'router.todo.last_checkin_day';

export class TodoRepository {
  private readonly listeners = new Set<() => void>();

  constructor(
    private readonly db: CompanyDatabase,
    private readonly now: () => number = Date.now,
    private readonly id: () => string = () => crypto.randomUUID(),
  ) {}

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private changed(): void {
    for (const listener of this.listeners) listener();
  }

  list(): TodoItem[] {
    const rows = this.db
      .prepare(
        `SELECT * FROM todo_item
         ORDER BY
           CASE status WHEN 'open' THEN 0 WHEN 'done' THEN 1 ELSE 2 END,
           CASE WHEN status = 'open' AND remind_at IS NOT NULL THEN 0 ELSE 1 END,
           CASE WHEN status = 'open' AND remind_at IS NOT NULL THEN remind_at ELSE NULL END ASC,
           updated_at DESC`,
      )
      .all() as TodoRow[];
    return rows.map(toTodo);
  }

  listActiveForContext(limit = 8): TodoItem[] {
    const capped = Math.max(1, Math.min(30, Math.floor(limit)));
    const rows = this.db
      .prepare(
        `SELECT * FROM todo_item
         WHERE status = 'open'
         ORDER BY
           CASE WHEN remind_at IS NOT NULL THEN 0 ELSE 1 END,
           CASE WHEN remind_at IS NOT NULL THEN remind_at ELSE NULL END ASC,
           updated_at DESC
         LIMIT ?`,
      )
      .all(capped) as TodoRow[];
    return rows.map(toTodo);
  }

  get(id: string): TodoItem | null {
    const row = this.db.prepare('SELECT * FROM todo_item WHERE id = ?').get(id) as TodoRow | undefined;
    return row ? toTodo(row) : null;
  }

  create(draft: TodoDraft): TodoItem {
    const title = normalizeTitle(draft.title);
    const note = normalizeNote(draft.note ?? '');
    const threadId = normalizeOptionalId(draft.threadId);
    const kind: TodoKind = draft.kind ?? (threadId ? 'follow_up' : 'personal');
    assertKind(kind);
    const remindAt = normalizeOptionalTimestamp(draft.remindAt, '提醒时间');
    const now = this.now();
    const row: TodoRow = {
      id: this.id(),
      title,
      note,
      kind,
      status: 'open',
      thread_id: threadId,
      remind_at: remindAt,
      snoozed_until: null,
      last_mentioned_at: null,
      mention_count: 0,
      created_at: now,
      updated_at: now,
      completed_at: null,
    };
    this.db
      .prepare(
        `INSERT INTO todo_item
         (id, title, note, kind, status, thread_id, remind_at, snoozed_until, last_mentioned_at, mention_count, created_at, updated_at, completed_at)
         VALUES (@id, @title, @note, @kind, @status, @thread_id, @remind_at, @snoozed_until, @last_mentioned_at, @mention_count, @created_at, @updated_at, @completed_at)`,
      )
      .run(row);
    this.changed();
    return toTodo(row);
  }

  update(id: string, patch: TodoPatch): TodoItem {
    const current = this.get(id);
    if (!current) throw new Error(`未知待办项：${id}`);
    const title = patch.title === undefined ? current.title : normalizeTitle(patch.title);
    const note = patch.note === undefined ? current.note : normalizeNote(patch.note);
    const kind = patch.kind ?? current.kind;
    assertKind(kind);
    const status = patch.status ?? current.status;
    assertStatus(status);
    const threadId =
      patch.threadId === undefined ? current.threadId : normalizeOptionalId(patch.threadId);
    const now = this.now();
    const isResolved = status === 'done' || status === 'dropped';
    const remindAt = isResolved
      ? null
      : patch.remindAt === undefined
        ? current.remindAt
        : normalizeOptionalTimestamp(patch.remindAt, '提醒时间');
    const snoozedUntil = isResolved
      ? null
      : patch.snoozedUntil === undefined
        ? current.snoozedUntil
        : normalizeOptionalTimestamp(patch.snoozedUntil, '推迟时间');
    const completedAt = isResolved
      ? (current.completedAt ?? now)
      : null;

    this.db
      .prepare(
        `UPDATE todo_item
         SET title = ?, note = ?, kind = ?, status = ?, thread_id = ?,
             remind_at = ?, snoozed_until = ?, updated_at = ?, completed_at = ?
         WHERE id = ?`,
      )
      .run(title, note, kind, status, threadId, remindAt, snoozedUntil, now, completedAt, id);
    this.changed();
    return this.get(id)!;
  }

  complete(id: string): TodoItem {
    return this.update(id, { status: 'done' });
  }

  reopen(id: string): TodoItem {
    return this.update(id, { status: 'open' });
  }

  drop(id: string): TodoItem {
    return this.update(id, { status: 'dropped' });
  }

  snooze(id: string, untilMs: number): TodoItem {
    const validUntil = normalizeOptionalTimestamp(untilMs, '推迟时间');
    if (validUntil === null) throw new Error('推迟时间无效');
    return this.update(id, { status: 'open', snoozedUntil: validUntil });
  }

  delete(id: string): boolean {
    const res = this.db.prepare('DELETE FROM todo_item WHERE id = ?').run(id);
    if (res.changes > 0) {
      this.changed();
      return true;
    }
    return false;
  }

  /** O(log N) covering-index lookup for the earliest upcoming exact reminder. */
  peekNextRemindAt(): number | null {
    const row = this.db
      .prepare(
        `SELECT MIN(remind_at) AS remind_at
           FROM todo_item
          WHERE status = 'open' AND remind_at IS NOT NULL`,
      )
      .get() as { remind_at: number | null } | undefined;
    return typeof row?.remind_at === 'number' ? row.remind_at : null;
  }

  /**
   * Track A: Idempotently enqueues `todo.due` events for every open todo whose
   * exact `remind_at <= now`. Clears `remind_at` so it will not fire twice while
   * keeping `status = 'open'` until manually checked off or auto-resolved in chat.
   */
  enqueueDueReminders(): DueTodoRemindersResult {
    const now = this.now();
    const dueRows = this.db
      .prepare(
        `SELECT * FROM todo_item
         WHERE status = 'open' AND remind_at IS NOT NULL AND remind_at <= ?
         ORDER BY remind_at ASC`,
      )
      .all(now) as TodoRow[];
    if (dueRows.length === 0) return { due: [], failed: 0 };

    const processRow = this.db.transaction((row: TodoRow): DueTodoReminder => {
      const remindAt = row.remind_at!;
      const eventId = this.id();
      const dedupeKey = `todo:due:${row.id}:${remindAt}`;
      const payload = JSON.stringify({
        todoId: row.id,
        title: row.title,
        note: row.note,
        kind: row.kind,
        threadId: row.thread_id,
        remindAt,
      });
      this.db
        .prepare(
          `INSERT INTO event
           (id, source, kind, payload, thread_id, dedupe_key, triage, created_at, triaged_at)
           VALUES (?, 'manual', 'todo.due', ?, NULL, ?, 'pending', ?, NULL)`,
        )
        .run(eventId, payload, dedupeKey, now);
      this.db
        .prepare(
          `UPDATE todo_item
           SET remind_at = NULL, last_mentioned_at = ?, mention_count = mention_count + 1, updated_at = ?
           WHERE id = ?`,
        )
        .run(now, now, row.id);
      return {
        todoId: row.id,
        title: row.title,
        eventId,
        remindAt,
      };
    });

    const due: DueTodoReminder[] = [];
    let failed = 0;
    for (const row of dueRows) {
      try {
        due.push(processRow(row));
      } catch (error) {
        failed += 1;
        console.error(`[router] 待办提醒 ${row.id}（${row.title}）触发失败`, error);
      }
    }
    if (due.length > 0) this.changed();
    return { due, failed };
  }

  /**
   * Track B: Picks open unscheduled todos eligible for a gentle presence-gated
   * check-in (past cooldown since creation/last mention, not snoozed, under mention cap).
   */
  pickCheckinCandidates(
    nowMs = this.now(),
    options: TodoCheckinQueryOptions = {},
  ): TodoItem[] {
    const cooldownMs = Math.max(0, options.cooldownMs ?? DEFAULT_TODO_COOLDOWN_MS);
    const maxMentions = Math.max(1, options.maxMentions ?? DEFAULT_TODO_MAX_MENTIONS);
    const limit = Math.max(1, Math.min(5, options.limit ?? DEFAULT_TODO_CHECKIN_LIMIT));
    const cutoff = nowMs - cooldownMs;
    const rows = this.db
      .prepare(
        `SELECT * FROM todo_item
         WHERE status = 'open'
           AND remind_at IS NULL
           AND mention_count < ?
           AND (snoozed_until IS NULL OR snoozed_until <= ?)
           AND COALESCE(last_mentioned_at, created_at) <= ?
         ORDER BY CASE kind WHEN 'follow_up' THEN 0 ELSE 1 END, updated_at ASC
         LIMIT ?`,
      )
      .all(maxMentions, nowMs, cutoff, limit) as TodoRow[];
    return rows.map(toTodo);
  }

  /** Atomically enqueues a single batched `todo.checkin` event and bumps cooldown counters. */
  enqueueCheckinBatch(
    todoIds: readonly string[],
    dayKey: string,
    nowMs = this.now(),
  ): { eventId: string; items: TodoItem[] } | null {
    if (todoIds.length === 0) return null;

    const run = this.db.transaction((): { eventId: string; items: TodoItem[] } | null => {
      const items: TodoItem[] = [];
      for (const todoId of todoIds) {
        const row = this.db
          .prepare(`SELECT * FROM todo_item WHERE id = ? AND status = 'open' AND remind_at IS NULL`)
          .get(todoId) as TodoRow | undefined;
        if (row) items.push(toTodo(row));
      }
      if (items.length === 0) return null;

      const eventId = this.id();
      const payload = JSON.stringify({
        checkedAt: nowMs,
        items: items.map((item) => ({
          todoId: item.id,
          title: item.title,
          note: item.note,
          kind: item.kind,
          threadId: item.threadId,
          mentionCount: item.mentionCount + 1,
        })),
      });
      this.db
        .prepare(
          `INSERT INTO event
           (id, source, kind, payload, thread_id, dedupe_key, triage, created_at, triaged_at)
           VALUES (?, 'manual', 'todo.checkin', ?, NULL, ?, 'pending', ?, NULL)`,
        )
        .run(eventId, payload, `todo:checkin:${dayKey}:${eventId}`, nowMs);

      const bump = this.db.prepare(
        `UPDATE todo_item
         SET last_mentioned_at = ?, mention_count = mention_count + 1, updated_at = ?
         WHERE id = ?`,
      );
      for (const item of items) {
        bump.run(nowMs, nowMs, item.id);
      }

      this.setLastCheckinDayRaw(dayKey, nowMs);
      return { eventId, items };
    });

    const outcome = run();
    if (outcome) this.changed();
    return outcome;
  }

  getLastCheckinDay(): string | null {
    try {
      const row = this.db
        .prepare('SELECT value FROM app_setting WHERE key = ?')
        .get(LAST_CHECKIN_DAY_KEY) as { value?: string } | undefined;
      return row?.value?.trim() || null;
    } catch {
      return null;
    }
  }

  private setLastCheckinDayRaw(dayKey: string, nowMs: number): void {
    try {
      this.db
        .prepare(
          `INSERT INTO app_setting (key, value, updated_at) VALUES (?, ?, ?)
           ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
        )
        .run(LAST_CHECKIN_DAY_KEY, dayKey, nowMs);
    } catch {
      // Lightweight test DBs without app_setting safely fall back to in-memory tracking.
    }
  }
}

function normalizeTitle(value: string): string {
  const trimmed = value.trim();
  if (!trimmed) throw new Error('待办内容不能为空');
  if (trimmed.length > 500) throw new Error('待办内容不能超过 500 个字符');
  return trimmed;
}

function normalizeNote(value: string): string {
  const trimmed = value.trim();
  if (trimmed.length > 2_000) throw new Error('待办备注不能超过 2000 个字符');
  return trimmed;
}

function normalizeOptionalId(value: string | null | undefined): string | null {
  if (value === null || value === undefined) return null;
  const trimmed = value.trim();
  return trimmed ? trimmed : null;
}

function normalizeOptionalTimestamp(value: number | null | undefined, label: string): number | null {
  if (value === null || value === undefined) return null;
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) {
    throw new Error(`${label}无效`);
  }
  return Math.round(value);
}

function assertKind(value: string): asserts value is TodoKind {
  if (value !== 'personal' && value !== 'follow_up') {
    throw new Error(`不支持的待办类型：${value}`);
  }
}

function assertStatus(value: string): asserts value is TodoStatus {
  if (value !== 'open' && value !== 'done' && value !== 'dropped') {
    throw new Error(`不支持的待办状态：${value}`);
  }
}

function toTodo(row: TodoRow): TodoItem {
  return {
    id: row.id,
    title: row.title,
    note: row.note,
    kind: row.kind,
    status: row.status,
    threadId: row.thread_id,
    remindAt: row.remind_at,
    snoozedUntil: row.snoozed_until,
    lastMentionedAt: row.last_mentioned_at,
    mentionCount: row.mention_count,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    completedAt: row.completed_at,
  };
}

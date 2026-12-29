import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { openCompanyDatabase, type CompanyDatabase } from './companyDatabase';
import { DEFAULT_TODO_COOLDOWN_MS, TodoRepository } from './todoRepository';

let dir: string;
let db: CompanyDatabase;
let now: number;
let todos: TodoRepository;

beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), 'opc-todos-'));
  db = openCompanyDatabase(path.join(dir, 'company.db'));
  now = Date.parse('2026-06-01T10:00:00Z');
  let seq = 0;
  todos = new TodoRepository(db, () => now, () => `todo-${++seq}`);
});

afterEach(() => {
  db.close();
  rmSync(dir, { recursive: true, force: true });
});

describe('TodoRepository', () => {
  it('supports CRUD, auto-infers follow_up when threadId is linked, and tracks open/done/dropped transitions', () => {
    const personal = todos.create({ title: '挑一台焊台', note: '预算 300 左右' });
    expect(personal.kind).toBe('personal');
    expect(personal.status).toBe('open');

    const followUp = todos.create({ title: '继续推进监控项目', threadId: 'th-esp32' });
    expect(followUp.kind).toBe('follow_up');
    expect(followUp.threadId).toBe('th-esp32');

    const completed = todos.complete(personal.id);
    expect(completed.status).toBe('done');
    expect(completed.completedAt).toBe(now);

    const reopened = todos.reopen(personal.id);
    expect(reopened.status).toBe('open');
    expect(reopened.completedAt).toBeNull();

    const dropped = todos.drop(followUp.id);
    expect(dropped.status).toBe('dropped');
    expect(todos.listActiveForContext(8).map((item) => item.id)).toEqual([personal.id]);

    expect(todos.delete(followUp.id)).toBe(true);
    expect(todos.get(followUp.id)).toBeNull();
  });

  it('Track A: enqueues exact todo.due once, clears remindAt to stay idempotent, and keeps status open', () => {
    const remindAt = now + 60_000;
    const item = todos.create({ title: '给房东转账', remindAt });
    expect(todos.peekNextRemindAt()).toBe(remindAt);
    expect(todos.enqueueDueReminders().due).toHaveLength(0);

    now = remindAt;
    const first = todos.enqueueDueReminders();
    expect(first.due).toHaveLength(1);
    expect(first.due[0]!.todoId).toBe(item.id);
    expect(todos.peekNextRemindAt()).toBeNull();

    // Still open so user can check it off or Router can auto-resolve it later in chat.
    const after = todos.get(item.id)!;
    expect(after.status).toBe('open');
    expect(after.remindAt).toBeNull();
    expect(after.mentionCount).toBe(1);
    expect(after.lastMentionedAt).toBe(now);

    const eventRow = db
      .prepare('SELECT source, kind, payload FROM event WHERE id = ?')
      .get(first.due[0]!.eventId) as { source: string; kind: string; payload: string } | undefined;
    expect(eventRow?.source).toBe('manual');
    expect(eventRow?.kind).toBe('todo.due');
    expect(JSON.parse(eventRow!.payload).title).toBe('给房东转账');

    // Idempotent: second call produces nothing.
    expect(todos.enqueueDueReminders().due).toHaveLength(0);
  });

  it('Track B: enforces 24h cooldown, snooze window, 3-mention cap, and follow_up priority', () => {
    const personal = todos.create({ title: '买助焊剂' });
    const followUp = todos.create({ title: '跟进 ESP32 采购', threadId: 'th-1' });
    todos.create({ title: '带闹钟的待办', remindAt: now + 3_600_000 });

    // Too fresh (< 24h) -> 0 candidates
    expect(todos.pickCheckinCandidates(now)).toHaveLength(0);

    // After 24h -> both eligible, follow_up ordered first
    now += DEFAULT_TODO_COOLDOWN_MS;
    const ready = todos.pickCheckinCandidates(now);
    expect(ready.map((item) => item.id)).toEqual([followUp.id, personal.id]);

    // Snooze followUp for 48h -> excluded until snooze expires
    todos.snooze(followUp.id, now + 48 * 3_600_000);
    expect(todos.pickCheckinCandidates(now).map((item) => item.id)).toEqual([personal.id]);

    // Enqueue check-in batch atomically updates mention_count, last_mentioned_at, and last_checkin_day
    const batch = todos.enqueueCheckinBatch([personal.id], '2026-06-02', now);
    expect(batch?.items).toHaveLength(1);
    expect(todos.getLastCheckinDay()).toBe('2026-06-02');
    expect(todos.get(personal.id)?.mentionCount).toBe(1);
    // Immediately cooled down for next 24h
    expect(todos.pickCheckinCandidates(now)).toHaveLength(0);

    // Exhaust 3-mention cap -> stays open in list but never picked for proactive check-in again
    now += DEFAULT_TODO_COOLDOWN_MS;
    todos.enqueueCheckinBatch([personal.id], '2026-06-03', now);
    now += DEFAULT_TODO_COOLDOWN_MS;
    todos.enqueueCheckinBatch([personal.id], '2026-06-04', now);
    now += DEFAULT_TODO_COOLDOWN_MS;
    expect(todos.get(personal.id)?.mentionCount).toBe(3);
    expect(todos.pickCheckinCandidates(now).some((item) => item.id === personal.id)).toBe(false);
  });
});

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { openCompanyDatabase, type CompanyDatabase } from '../data/companyDatabase';
import { DEFAULT_TODO_COOLDOWN_MS, TodoRepository } from '../data/todoRepository';
import { TodoEngine } from './todoEngine';

let dir: string;
let db: CompanyDatabase;
let now: number;
let todos: TodoRepository;

beforeEach(() => {
  vi.useFakeTimers();
  dir = mkdtempSync(path.join(tmpdir(), 'opc-todo-engine-'));
  db = openCompanyDatabase(path.join(dir, 'company.db'));
  now = Date.parse('2026-06-01T10:00:00Z');
  let seq = 0;
  todos = new TodoRepository(db, () => now, () => `te-${++seq}`);
});

afterEach(() => {
  vi.useRealTimers();
  db.close();
  rmSync(dir, { recursive: true, force: true });
});

describe('TodoEngine (dual-track zero-polling)', () => {
  it('Track A: stays idle with zero timers when no reminders exist, then fires exact reminder on time', () => {
    const fired: Array<{ kind: string; count: number; reason: string }> = [];
    const engine = new TodoEngine({
      todos,
      isUserPresent: () => false,
      onTriggered: (kind, count, reason) => fired.push({ kind, count, reason }),
      now: () => now,
    });
    engine.start();
    expect(vi.getTimerCount()).toBe(0);

    todos.create({ title: '喝水', remindAt: now + 30_000 });
    expect(vi.getTimerCount()).toBe(1);

    now += 30_000;
    vi.advanceTimersByTime(30_000);
    expect(fired).toEqual([{ kind: 'due', count: 1, reason: 'timer' }]);
    expect(vi.getTimerCount()).toBe(0);
    engine.stop();
  });

  it('Track B: never triggers while user is away or Router is busy, and triggers at most once per calendar day on return', () => {
    let present = false;
    let routerBusy = false;
    const fired: Array<{ kind: string; count: number; reason: string }> = [];
    const engine = new TodoEngine({
      todos,
      isUserPresent: () => present,
      isRouterBusy: () => routerBusy,
      onTriggered: (kind, count, reason) => fired.push({ kind, count, reason }),
      now: () => now,
    });
    engine.start();

    todos.create({ title: '挑焊台' });
    // Advance past 24h cooldown
    now += DEFAULT_TODO_COOLDOWN_MS + 60_000;

    // Away -> 0 triggers, 0 timers
    engine.onPresenceEvent('window-focus');
    expect(fired).toHaveLength(0);
    expect(vi.getTimerCount()).toBe(0);

    // Present but Router busy -> still 0 triggers
    present = true;
    routerBusy = true;
    engine.onPresenceEvent('window-focus');
    expect(fired).toHaveLength(0);

    // Present and Router idle -> triggers once
    routerBusy = false;
    engine.onPresenceEvent('window-focus');
    expect(fired).toEqual([{ kind: 'checkin', count: 1, reason: 'window-focus' }]);

    // Repeated focus events on the same local day -> strictly 0 additional triggers
    todos.create({ title: '另一件事' });
    engine.onPresenceEvent('window-focus');
    engine.onPresenceEvent('unlock-screen');
    expect(fired).toHaveLength(1);

    // Next day (>24h later) -> allowed once again
    now += DEFAULT_TODO_COOLDOWN_MS + 60_000;
    engine.onPresenceEvent('window-focus');
    expect(fired).toHaveLength(2);
    expect(fired[1]!.kind).toBe('checkin');

    engine.stop();
  });
});

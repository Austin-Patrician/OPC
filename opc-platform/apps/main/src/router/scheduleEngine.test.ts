import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { openCompanyDatabase, type CompanyDatabase } from '../data/companyDatabase';
import {
  RouterScheduleRepository,
  type DueScheduleResult,
} from '../data/routerScheduleRepository';
import {
  DEFAULT_MAX_SLEEP_SLICE_MS,
  ScheduleEngine,
  type ScheduleEngineRepository,
} from './scheduleEngine';

let dir: string;
let db: CompanyDatabase;
let now: number;
let schedules: RouterScheduleRepository;

beforeEach(() => {
  vi.useFakeTimers();
  dir = mkdtempSync(path.join(tmpdir(), 'opc-schedule-engine-'));
  db = openCompanyDatabase(path.join(dir, 'company.db'));
  now = Date.parse('2026-06-01T08:00:00Z');
  vi.setSystemTime(now);
  schedules = new RouterScheduleRepository(
    db,
    () => now,
    (() => {
      let seq = 0;
      return () => `eng-${++seq}`;
    })(),
  );
});

afterEach(() => {
  vi.useRealTimers();
  db.close();
  rmSync(dir, { recursive: true, force: true });
});

describe('ScheduleEngine', () => {
  it('stays completely idle with zero timers when no schedules exist, then arms exact delay on create', () => {
    const dueCalls: DueScheduleResult[] = [];
    const engine = new ScheduleEngine({
      schedules,
      now: () => now,
      onDue: (result) => dueCalls.push(result),
    });

    engine.start();
    expect(engine.getStatus().armedNextRunAt).toBeNull();
    expect(vi.getTimerCount()).toBe(0);

    const runAt = now + 45_000;
    schedules.create({
      title: '精准提醒',
      instruction: '45 秒后执行',
      timezone: 'UTC',
      rule: { kind: 'once', at: runAt },
    });

    expect(vi.getTimerCount()).toBe(1);
    expect(engine.getStatus().armedNextRunAt).toBe(runAt);
    expect(engine.getStatus().armedDelayMs).toBe(45_000);

    now += 44_999;
    vi.advanceTimersByTime(44_999);
    expect(dueCalls).toHaveLength(0);

    now += 1;
    vi.advanceTimersByTime(1);
    expect(dueCalls).toHaveLength(1);
    expect(dueCalls[0]?.due).toHaveLength(1);
    expect(engine.getStatus().armedNextRunAt).toBeNull();
    expect(vi.getTimerCount()).toBe(0);

    engine.stop();
  });

  it('re-arms dynamically when an earlier schedule is added, edited, paused, or cancelled', () => {
    const dueCalls: DueScheduleResult[] = [];
    const engine = new ScheduleEngine({
      schedules,
      now: () => now,
      onDue: (result) => dueCalls.push(result),
    });
    engine.start();

    const later = schedules.create({
      title: '两小时后',
      instruction: '晚一点',
      timezone: 'UTC',
      rule: { kind: 'once', at: now + 2 * 60 * 60_000 },
    });
    expect(engine.getStatus().armedNextRunAt).toBe(now + 2 * 60 * 60_000);
    expect(engine.getStatus().armedDelayMs).toBe(DEFAULT_MAX_SLEEP_SLICE_MS);

    const sooner = schedules.create({
      title: '一分钟后',
      instruction: '早一点',
      timezone: 'UTC',
      rule: { kind: 'once', at: now + 60_000 },
    });
    expect(engine.getStatus().armedNextRunAt).toBe(now + 60_000);
    expect(engine.getStatus().armedDelayMs).toBe(60_000);

    // Pausing the sooner one falls back to the later one.
    schedules.update(sooner.id, { status: 'paused' });
    expect(engine.getStatus().armedNextRunAt).toBe(now + 2 * 60 * 60_000);

    // Cancelling the later one clears timers completely.
    schedules.cancel(later.id);
    expect(engine.getStatus().armedNextRunAt).toBeNull();
    expect(vi.getTimerCount()).toBe(0);
    expect(dueCalls).toHaveLength(0);

    engine.stop();
  });

  it('caps long-horizon timers to sleep slices (>25d safe) with zero DB queries during intermediate slices', () => {
    const peekSpy = vi.spyOn(schedules, 'peekNextRunAt');
    const enqueueSpy = vi.spyOn(schedules, 'enqueueDue');
    const dueCalls: DueScheduleResult[] = [];

    const engine = new ScheduleEngine({
      schedules,
      now: () => now,
      maxSleepSliceMs: 15 * 60_000,
      onDue: (result) => dueCalls.push(result),
    });
    engine.start();

    // 30 days ahead — would overflow Node's 32-bit setTimeout (~24.85d) if uncapped.
    const targetAt = now + 30 * 24 * 60 * 60_000;
    schedules.create({
      title: '30 天后复盘',
      instruction: '月度检查',
      timezone: 'UTC',
      rule: { kind: 'once', at: targetAt },
    });
    expect(engine.getStatus().armedDelayMs).toBe(15 * 60_000);

    const peekCountAfterCreate = peekSpy.mock.calls.length;
    const enqueueCountAfterCreate = enqueueSpy.mock.calls.length;

    // Advance two 15-minute slices: engine wakes in memory only, zero DB queries, zero premature fire.
    now += 15 * 60_000;
    vi.advanceTimersByTime(15 * 60_000);
    now += 15 * 60_000;
    vi.advanceTimersByTime(15 * 60_000);

    expect(dueCalls).toHaveLength(0);
    expect(peekSpy.mock.calls.length).toBe(peekCountAfterCreate);
    expect(enqueueSpy.mock.calls.length).toBe(enqueueCountAfterCreate);

    engine.stop();
  });

  it('handles early OS timer slack without querying SQLite prematurely and fires right on time', () => {
    const peekSpy = vi.spyOn(schedules, 'peekNextRunAt');
    const enqueueSpy = vi.spyOn(schedules, 'enqueueDue');
    const dueCalls: DueScheduleResult[] = [];

    const engine = new ScheduleEngine({
      schedules,
      now: () => now,
      onDue: (result) => dueCalls.push(result),
    });
    engine.start();

    const targetAt = now + 10_000;
    schedules.create({
      title: '准点',
      instruction: '10 秒后',
      timezone: 'UTC',
      rule: { kind: 'once', at: targetAt },
    });

    const peeksBefore = peekSpy.mock.calls.length;
    const enqueuesBefore = enqueueSpy.mock.calls.length;

    // Simulate OS firing the 10_000ms timer 5ms early (wall clock only moved 9_995ms).
    now += 9_995;
    vi.advanceTimersByTime(10_000);
    expect(dueCalls).toHaveLength(0);
    expect(peekSpy.mock.calls.length).toBe(peeksBefore);
    expect(enqueueSpy.mock.calls.length).toBe(enqueuesBefore);
    expect(engine.getStatus().armedDelayMs).toBe(5);

    // 5ms later wall clock reaches exact target and triggers cleanly.
    now += 5;
    vi.advanceTimersByTime(5);
    expect(dueCalls).toHaveLength(1);
    expect(dueCalls[0]?.due).toHaveLength(1);

    engine.stop();
  });

  it('immediately catches up missed occurrences on system-resume and advances to the next future run', () => {
    const dueCalls: DueScheduleResult[] = [];
    const engine = new ScheduleEngine({
      schedules,
      now: () => now,
      onDue: (result) => dueCalls.push(result),
    });
    engine.start();

    schedules.create({
      title: '每日晨报',
      instruction: '整理新闻',
      timezone: 'UTC',
      rule: { kind: 'daily', time: '09:00' },
    });
    expect(engine.getStatus().armedNextRunAt).toBe(Date.parse('2026-06-01T09:00:00Z'));

    // Laptop sleeps for 3 days without advancing JS timers, then resumes at 10:30 on June 4.
    now = Date.parse('2026-06-04T10:30:00Z');
    engine.reconcile('system-resume');

    expect(dueCalls).toHaveLength(1);
    expect(dueCalls[0]?.due).toHaveLength(1);
    expect(dueCalls[0]?.skipped).toBe(3);
    expect(engine.getStatus().armedNextRunAt).toBe(Date.parse('2026-06-05T09:00:00Z'));

    engine.stop();
  });

  it('backs off exponentially on transient errors instead of spinning at 0ms, then resets on recovery', () => {
    let failTimes = 2;
    let nextAt: number | null = now;
    const errors: unknown[] = [];
    const dueCalls: DueScheduleResult[] = [];

    const flakyRepo: ScheduleEngineRepository = {
      peekNextRunAt: () => nextAt,
      enqueueDue: () => {
        if (failTimes > 0) {
          failTimes -= 1;
          throw new Error('SQLITE_BUSY');
        }
        nextAt = null;
        return {
          due: [
            {
              id: 'occ-1',
              scheduleId: 'sched-1',
              scheduledFor: now,
              enqueuedAt: now,
              eventId: 'evt-1',
              missedCount: 0,
              triage: 'pending',
            },
          ],
          skipped: 0,
          failed: 0,
        };
      },
      subscribe: () => () => undefined,
    };

    const engine = new ScheduleEngine({
      schedules: flakyRepo,
      now: () => now,
      errorBackoffMs: [1_000, 2_000, 5_000],
      onDue: (result) => dueCalls.push(result),
      onError: (err) => errors.push(err),
    });

    engine.start();
    expect(errors).toHaveLength(1);
    expect(engine.getStatus().consecutiveErrors).toBe(1);
    expect(engine.getStatus().armedDelayMs).toBe(1_000);

    now += 1_000;
    vi.advanceTimersByTime(1_000);
    expect(errors).toHaveLength(2);
    expect(engine.getStatus().consecutiveErrors).toBe(2);
    expect(engine.getStatus().armedDelayMs).toBe(2_000);

    now += 2_000;
    vi.advanceTimersByTime(2_000);
    expect(dueCalls).toHaveLength(1);
    expect(engine.getStatus().consecutiveErrors).toBe(0);
    expect(engine.getStatus().armedNextRunAt).toBeNull();
    expect(vi.getTimerCount()).toBe(0);

    engine.stop();
  });
});

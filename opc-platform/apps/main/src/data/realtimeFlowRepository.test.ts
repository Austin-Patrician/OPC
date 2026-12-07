import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { RealtimeFlowDraft } from '@opc/shared/domain';
import { openCompanyDatabase, type CompanyDatabase } from './companyDatabase';
import { RealtimeFlowRepository } from './realtimeFlowRepository';
import { SCHEMA_VERSION } from './schema';

let db: CompanyDatabase;
let now = 1_700_000_000_000;
let seq = 0;

function sampleDraft(title = 'Generic Flow'): RealtimeFlowDraft {
  return {
    title,
    spec: {
      source: { kind: 'http', url: 'https://example.com/metric', intervalMs: 5_000 },
      extract: { fields: [{ name: 'val', kind: 'json_path', path: '$.val', coerce: 'number' }] },
      evaluate: { op: 'gt', field: 'val', value: 10 },
      reaction: { mode: 'router_analyze', urgency: 'high' },
    },
  };
}

beforeEach(() => {
  now = 1_700_000_000_000;
  seq = 0;
  db = openCompanyDatabase(':memory:');
});

afterEach(() => {
  db.close();
});

describe('RealtimeFlowRepository & additive schema', () => {
  it('creates realtime_flow tables idempotently without bumping SCHEMA_VERSION or running V59', () => {
    expect(Number(db.pragma('user_version', { simple: true }))).toBe(SCHEMA_VERSION);
    const tables = (
      db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as { name: string }[]
    ).map((r) => r.name);
    expect(tables).toContain('realtime_flow');
    expect(tables).toContain('realtime_flow_state');
    expect(tables).toContain('realtime_flow_trigger');
  });

  it('supports CRUD, pause/resume, state tracking, active-flow cap, and transactional trigger events', () => {
    const repo = new RealtimeFlowRepository(db, {
      now: () => ++now,
      id: () => `id-${++seq}`,
      maxActiveFlows: 2,
    });

    const f1 = repo.create(sampleDraft('Flow 1'));
    const f2 = repo.create(sampleDraft('Flow 2'));
    expect(f1.status).toBe('active');
    expect(repo.list()).toHaveLength(2);
    expect(() => repo.create(sampleDraft('Flow 3'))).toThrow(/已达上限/);

    repo.pause(f2.id);
    expect(repo.get(f2.id)?.status).toBe('paused');
    const f3 = repo.create(sampleDraft('Flow 3'));
    expect(repo.listActive().map((f) => f.id)).toContain(f3.id);

    const recorded = repo.recordTrigger({
      flowId: f1.id,
      triggeredAt: 1_700_000_050_000,
      summary: 'val > 10',
      sample: { val: 15 },
      prevSample: { val: 8 },
      matchedReasons: ['val = 15 > 10'],
      deliveredFast: true,
      maxTriggers: 1,
      state: {
        lastSample: { val: 15 },
        prevSample: { val: 8 },
        isConditionMet: true,
        consecutiveMatches: 1,
        lastCheckedAt: 1_700_000_050_000,
        lastTriggeredAt: 1_700_000_050_000,
        consecutiveErrors: 0,
        lastError: null,
      },
      eventPayload: { flowId: f1.id, title: f1.title, instruction: 'Analyze spike' },
    });

    expect(recorded?.completedByMaxTriggers).toBe(true);
    expect(recorded?.eventId).toBeTruthy();
    expect(repo.get(f1.id)?.status).toBe('completed');
    expect(repo.get(f1.id)?.triggerCount).toBe(1);

    const triggers = repo.listTriggers(f1.id);
    expect(triggers).toHaveLength(1);
    expect(triggers[0]!.triage).toBe('pending');
    expect(triggers[0]!.sample).toEqual({ val: 15 });

    const eventRow = db.prepare('SELECT source, kind FROM event WHERE id = ?').get(recorded!.eventId!) as {
      source: string;
      kind: string;
    };
    expect(eventRow).toEqual({ source: 'realtime', kind: 'realtime.triggered' });

    expect(repo.delete(f1.id)).toBe(true);
    expect(repo.get(f1.id)).toBeNull();
  });
});

import crypto from 'node:crypto';
import type {
  RealtimeFlow,
  RealtimeFlowDraft,
  RealtimeFlowPatch,
  RealtimeFlowSpec,
  RealtimeFlowState,
  RealtimeFlowStatus,
  RealtimeFlowTriggerRecord,
  RealtimeSample,
  TriageState,
} from '@opc/shared/domain';
import type { CompanyDatabase } from './companyDatabase';
import {
  DEFAULT_MAX_ACTIVE_FLOWS,
  MAX_ACTIVE_BROWSER_CDP_FLOWS,
  validateRealtimeFlowSpec,
} from '../realtime/validation';

interface FlowJoinedRow {
  id: string;
  title: string;
  description: string | null;
  status: RealtimeFlowStatus;
  spec_json: string;
  trigger_count: number;
  created_at: number;
  updated_at: number;
  last_sample_json: string | null;
  prev_sample_json: string | null;
  is_condition_met: number | null;
  consecutive_matches: number | null;
  last_checked_at: number | null;
  last_triggered_at: number | null;
  consecutive_errors: number | null;
  last_error: string | null;
}

interface TriggerJoinedRow {
  id: string;
  flow_id: string;
  triggered_at: number;
  event_id: string | null;
  summary: string;
  sample_json: string | null;
  prev_sample_json: string | null;
  matched_reasons_json: string;
  delivered_fast: number;
  triage: TriageState | null;
}

export interface RecordRealtimeTriggerInput {
  flowId: string;
  triggeredAt: number;
  summary: string;
  sample: RealtimeSample | null;
  prevSample: RealtimeSample | null;
  matchedReasons: readonly string[];
  deliveredFast: boolean;
  state: RealtimeFlowState;
  maxTriggers?: number;
  eventPayload?: Record<string, unknown>;
  dedupeKey?: string;
}

export interface RecordRealtimeTriggerResult {
  record: RealtimeFlowTriggerRecord;
  eventId: string | null;
  completedByMaxTriggers: boolean;
}

export interface RealtimeFlowRepositoryOptions {
  now?: () => number;
  id?: () => string;
  maxActiveFlows?: number;
  maxActiveBrowserCdpFlows?: number;
}

function emptyState(): RealtimeFlowState {
  return {
    lastSample: null,
    prevSample: null,
    isConditionMet: false,
    consecutiveMatches: 0,
    lastCheckedAt: null,
    lastTriggeredAt: null,
    consecutiveErrors: 0,
    lastError: null,
  };
}

function safeParseJson<T>(raw: string | null): T | null {
  if (!raw) return null;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

function toFlow(row: FlowJoinedRow): RealtimeFlow {
  return {
    id: row.id,
    title: row.title,
    ...(row.description ? { description: row.description } : {}),
    status: row.status,
    spec: JSON.parse(row.spec_json) as RealtimeFlowSpec,
    state: {
      lastSample: safeParseJson<RealtimeSample>(row.last_sample_json),
      prevSample: safeParseJson<RealtimeSample>(row.prev_sample_json),
      isConditionMet: Boolean(row.is_condition_met),
      consecutiveMatches: row.consecutive_matches ?? 0,
      lastCheckedAt: row.last_checked_at ?? null,
      lastTriggeredAt: row.last_triggered_at ?? null,
      consecutiveErrors: row.consecutive_errors ?? 0,
      lastError: row.last_error ?? null,
    },
    triggerCount: row.trigger_count,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function toTriggerRecord(row: TriggerJoinedRow): RealtimeFlowTriggerRecord {
  return {
    id: row.id,
    flowId: row.flow_id,
    triggeredAt: row.triggered_at,
    eventId: row.event_id,
    summary: row.summary,
    sample: safeParseJson<RealtimeSample>(row.sample_json),
    prevSample: safeParseJson<RealtimeSample>(row.prev_sample_json),
    matchedReasons: safeParseJson<string[]>(row.matched_reasons_json) ?? [],
    deliveredFast: Boolean(row.delivered_fast),
    triage: row.triage ?? null,
  };
}

function requiredTitle(value: string): string {
  const normalized = value.trim();
  if (!normalized) throw new Error('实时工作流名称不能为空');
  if (normalized.length > 200) throw new Error('实时工作流名称不能超过 200 个字符');
  return normalized;
}

const FLOW_SELECT_SQL = `
  SELECT f.*,
         s.last_sample_json,
         s.prev_sample_json,
         s.is_condition_met,
         s.consecutive_matches,
         s.last_checked_at,
         s.last_triggered_at,
         s.consecutive_errors,
         s.last_error
    FROM realtime_flow f
    LEFT JOIN realtime_flow_state s ON s.flow_id = f.id
`;

export class RealtimeFlowRepository {
  private readonly listeners = new Set<() => void>();
  private readonly now: () => number;
  private readonly id: () => string;
  private readonly maxActiveFlows: number;
  private readonly maxActiveBrowserCdpFlows: number;

  constructor(
    private readonly db: CompanyDatabase,
    options: RealtimeFlowRepositoryOptions = {},
  ) {
    this.now = options.now ?? Date.now;
    this.id = options.id ?? (() => crypto.randomUUID());
    this.maxActiveFlows = options.maxActiveFlows ?? DEFAULT_MAX_ACTIVE_FLOWS;
    this.maxActiveBrowserCdpFlows =
      options.maxActiveBrowserCdpFlows ?? MAX_ACTIVE_BROWSER_CDP_FLOWS;
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private changed(): void {
    for (const listener of this.listeners) listener();
  }

  list(): RealtimeFlow[] {
    const rows = this.db
      .prepare(
        `${FLOW_SELECT_SQL}
         ORDER BY CASE f.status
                    WHEN 'active' THEN 0
                    WHEN 'needs_attention' THEN 1
                    WHEN 'paused' THEN 2
                    WHEN 'error' THEN 3
                    ELSE 4
                  END,
                  f.updated_at DESC`,
      )
      .all() as FlowJoinedRow[];
    return rows.map(toFlow);
  }

  listActive(): RealtimeFlow[] {
    const rows = this.db
      .prepare(`${FLOW_SELECT_SQL} WHERE f.status = 'active' ORDER BY f.updated_at DESC`)
      .all() as FlowJoinedRow[];
    return rows.map(toFlow);
  }

  get(id: string): RealtimeFlow | null {
    const row = this.db.prepare(`${FLOW_SELECT_SQL} WHERE f.id = ?`).get(id) as
      | FlowJoinedRow
      | undefined;
    return row ? toFlow(row) : null;
  }

  countActive(): number {
    const row = this.db
      .prepare("SELECT COUNT(*) AS cnt FROM realtime_flow WHERE status = 'active'")
      .get() as { cnt: number };
    return row.cnt;
  }

  private assertActivationConstraints(spec: RealtimeFlowSpec, excludeFlowId?: string): void {
    const activeFlows = this.listActive().filter((f) => f.id !== excludeFlowId);
    if (activeFlows.length >= this.maxActiveFlows) {
      throw new Error(
        `活跃实时工作流已达上限（最多 ${this.maxActiveFlows} 个），请先暂停或删除不再需要的监控。`,
      );
    }
    if (spec.source.kind === 'browser_cdp') {
      const browserCount = activeFlows.filter((f) => f.spec.source.kind === 'browser_cdp').length;
      if (browserCount >= this.maxActiveBrowserCdpFlows) {
        throw new Error(
          `同时运行的浏览器页面观测（browser_cdp）已达上限（最多 ${this.maxActiveBrowserCdpFlows} 个），避免干扰日常浏览器性能。`,
        );
      }
    }
    if (spec.source.kind === 'webhook') {
      const targetKey = spec.source.pathKey;
      const conflict = activeFlows.find(
        (f) => f.spec.source.kind === 'webhook' && f.spec.source.pathKey === targetKey,
      );
      if (conflict) {
        throw new Error(
          `Webhook 路径 "${targetKey}" 已被活跃实时流「${conflict.title}」占用，请更换 pathKey。`,
        );
      }
    }
  }

  create(draft: RealtimeFlowDraft): RealtimeFlow {
    const title = requiredTitle(draft.title);
    const description = draft.description?.trim() || undefined;
    validateRealtimeFlowSpec(draft.spec);

    this.assertActivationConstraints(draft.spec);

    const now = this.now();
    const id = this.id();
    const specJson = JSON.stringify(draft.spec);

    const tx = this.db.transaction(() => {
      this.db
        .prepare(
          `INSERT INTO realtime_flow (id, title, description, status, spec_json, trigger_count, created_at, updated_at)
           VALUES (?, ?, ?, 'active', ?, 0, ?, ?)`,
        )
        .run(id, title, description ?? null, specJson, now, now);
      this.db
        .prepare(
          `INSERT INTO realtime_flow_state (
             flow_id, last_sample_json, prev_sample_json, is_condition_met,
             consecutive_matches, last_checked_at, last_triggered_at, consecutive_errors, last_error
           ) VALUES (?, NULL, NULL, 0, 0, NULL, NULL, 0, NULL)`,
        )
        .run(id);
    });
    tx();
    this.changed();
    return this.get(id)!;
  }

  update(id: string, patch: RealtimeFlowPatch): RealtimeFlow {
    const current = this.get(id);
    if (!current) throw new Error(`未知实时工作流：${id}`);

    const title = patch.title === undefined ? current.title : requiredTitle(patch.title);
    const description =
      patch.description === undefined
        ? current.description
        : patch.description.trim() || undefined;
    const spec = patch.spec ?? current.spec;
    validateRealtimeFlowSpec(spec);

    const nextStatus = patch.status ?? current.status;
    if (nextStatus === 'active') {
      this.assertActivationConstraints(spec, id);
    }

    const updatedAt = this.now();
    const resetErrors = nextStatus === 'active' && (current.status === 'needs_attention' || current.status === 'error');
    const resetCondition = patch.spec !== undefined;

    const tx = this.db.transaction(() => {
      this.db
        .prepare(
          `UPDATE realtime_flow
              SET title = ?, description = ?, status = ?, spec_json = ?, updated_at = ?
            WHERE id = ?`,
        )
        .run(title, description ?? null, nextStatus, JSON.stringify(spec), updatedAt, id);

      if (resetErrors || resetCondition) {
        this.db
          .prepare(
            `UPDATE realtime_flow_state
                SET is_condition_met = CASE WHEN ? THEN 0 ELSE is_condition_met END,
                    consecutive_matches = CASE WHEN ? THEN 0 ELSE consecutive_matches END,
                    consecutive_errors = CASE WHEN ? THEN 0 ELSE consecutive_errors END,
                    last_error = CASE WHEN ? THEN NULL ELSE last_error END
              WHERE flow_id = ?`,
          )
          .run(resetCondition ? 1 : 0, resetCondition ? 1 : 0, resetErrors ? 1 : 0, resetErrors ? 1 : 0, id);
      }
    });
    tx();
    this.changed();
    return this.get(id)!;
  }

  pause(id: string): RealtimeFlow {
    return this.update(id, { status: 'paused' });
  }

  resume(id: string): RealtimeFlow {
    return this.update(id, { status: 'active' });
  }

  delete(id: string): boolean {
    const existing = this.get(id);
    if (!existing) return false;
    const tx = this.db.transaction(() => {
      this.db.prepare('DELETE FROM realtime_flow_trigger WHERE flow_id = ?').run(id);
      this.db.prepare('DELETE FROM realtime_flow_state WHERE flow_id = ?').run(id);
      this.db.prepare('DELETE FROM realtime_flow WHERE id = ?').run(id);
    });
    tx();
    this.changed();
    return true;
  }

  saveState(flowId: string, state: RealtimeFlowState, emitChange = false): void {
    this.db
      .prepare(
        `INSERT INTO realtime_flow_state (
           flow_id, last_sample_json, prev_sample_json, is_condition_met,
           consecutive_matches, last_checked_at, last_triggered_at, consecutive_errors, last_error
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(flow_id) DO UPDATE SET
           last_sample_json = excluded.last_sample_json,
           prev_sample_json = excluded.prev_sample_json,
           is_condition_met = excluded.is_condition_met,
           consecutive_matches = excluded.consecutive_matches,
           last_checked_at = excluded.last_checked_at,
           last_triggered_at = excluded.last_triggered_at,
           consecutive_errors = excluded.consecutive_errors,
           last_error = excluded.last_error`,
      )
      .run(
        flowId,
        state.lastSample ? JSON.stringify(state.lastSample) : null,
        state.prevSample ? JSON.stringify(state.prevSample) : null,
        state.isConditionMet ? 1 : 0,
        state.consecutiveMatches,
        state.lastCheckedAt,
        state.lastTriggeredAt,
        state.consecutiveErrors,
        state.lastError,
      );
    if (emitChange) this.changed();
  }

  markStatus(
    id: string,
    status: RealtimeFlowStatus,
    stateOverride?: Partial<Pick<RealtimeFlowState, 'consecutiveErrors' | 'lastError' | 'lastCheckedAt'>>,
  ): void {
    const current = this.get(id);
    if (!current) return;
    const nextState: RealtimeFlowState = {
      ...current.state,
      ...(stateOverride ?? {}),
    };
    const now = this.now();
    const tx = this.db.transaction(() => {
      this.db
        .prepare('UPDATE realtime_flow SET status = ?, updated_at = ? WHERE id = ?')
        .run(status, now, id);
      this.saveState(id, nextState, false);
    });
    tx();
    this.changed();
  }

  recordTrigger(input: RecordRealtimeTriggerInput): RecordRealtimeTriggerResult | null {
    const current = this.get(input.flowId);
    if (!current) return null;

    const triggerId = this.id();
    const nextCount = current.triggerCount + 1;
    const completedByMaxTriggers =
      input.maxTriggers !== undefined && nextCount >= input.maxTriggers;
    const nextStatus: RealtimeFlowStatus = completedByMaxTriggers ? 'completed' : current.status;
    let eventId: string | null = null;

    const tx = this.db.transaction(() => {
      if (input.eventPayload) {
        const dedupeKey = input.dedupeKey?.trim() || `realtime:${input.flowId}:${triggerId}`;
        const existingEvent = this.db
          .prepare('SELECT id FROM event WHERE dedupe_key = ?')
          .get(dedupeKey) as { id: string } | undefined;
        if (existingEvent) {
          eventId = existingEvent.id;
        } else {
          eventId = this.id();
          this.db
            .prepare(
              `INSERT INTO event (id, source, kind, payload, thread_id, dedupe_key, triage, created_at, triaged_at)
               VALUES (?, 'realtime', 'realtime.triggered', ?, NULL, ?, 'pending', ?, NULL)`,
            )
            .run(eventId, JSON.stringify(input.eventPayload), dedupeKey, input.triggeredAt);
        }
      }

      this.db
        .prepare(
          `INSERT INTO realtime_flow_trigger (
             id, flow_id, triggered_at, event_id, summary, sample_json, prev_sample_json, matched_reasons_json, delivered_fast
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          triggerId,
          input.flowId,
          input.triggeredAt,
          eventId,
          input.summary,
          input.sample ? JSON.stringify(input.sample) : null,
          input.prevSample ? JSON.stringify(input.prevSample) : null,
          JSON.stringify(input.matchedReasons),
          input.deliveredFast ? 1 : 0,
        );

      this.saveState(input.flowId, input.state, false);

      this.db
        .prepare('UPDATE realtime_flow SET trigger_count = ?, status = ?, updated_at = ? WHERE id = ?')
        .run(nextCount, nextStatus, input.triggeredAt, input.flowId);
    });
    tx();
    this.changed();

    const rows = this.db
      .prepare(
        `SELECT t.*, e.triage
           FROM realtime_flow_trigger t
           LEFT JOIN event e ON e.id = t.event_id
          WHERE t.id = ?`,
      )
      .get(triggerId) as TriggerJoinedRow | undefined;

    return {
      record: rows
        ? toTriggerRecord(rows)
        : {
            id: triggerId,
            flowId: input.flowId,
            triggeredAt: input.triggeredAt,
            eventId,
            summary: input.summary,
            sample: input.sample,
            prevSample: input.prevSample,
            matchedReasons: [...input.matchedReasons],
            deliveredFast: input.deliveredFast,
            triage: eventId ? 'pending' : null,
          },
      eventId,
      completedByMaxTriggers,
    };
  }

  listTriggers(flowId: string, limit = 20): RealtimeFlowTriggerRecord[] {
    const safeLimit = Math.max(1, Math.min(200, Math.trunc(limit)));
    const rows = this.db
      .prepare(
        `SELECT t.*, e.triage
           FROM realtime_flow_trigger t
           LEFT JOIN event e ON e.id = t.event_id
          WHERE t.flow_id = ?
          ORDER BY t.triggered_at DESC
          LIMIT ?`,
      )
      .all(flowId, safeLimit) as TriggerJoinedRow[];
    return rows.map(toTriggerRecord);
  }
}

export { emptyState as emptyRealtimeFlowState };

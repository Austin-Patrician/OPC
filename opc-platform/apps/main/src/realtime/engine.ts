import crypto from 'node:crypto';
import type {
  RealtimeFlow,
  RealtimeFlowCheckRecord,
  RealtimeFlowSpec,
  RealtimeUrgency,
} from '@opc/shared/domain';
import type { FaultSink } from '../data/systemEventRepository';
import type { RealtimeFlowRepository } from '../data/realtimeFlowRepository';
import type { NetworkClient } from '../network/networkClient';
import { isFlowExpired, isWithinActiveWindow, msUntilNextWindowChange } from './activeWindow';
import {
  type BrowserCdpObserverBridge,
  RealtimeGateBlockedError,
  startBrowserCdpAdapter,
} from './adapters/browserCdpAdapter';
import { startFsAdapter } from './adapters/fsAdapter';
import { startHttpAdapter } from './adapters/httpAdapter';
import { startSseAdapter } from './adapters/sseAdapter';
import type { RealtimeAdapterCallbacks, RealtimeAdapterHandle } from './adapters/types';
import type { RealtimeWebhookServer } from './adapters/webhookServer';
import { startWsAdapter } from './adapters/wsAdapter';
import {
  hasSilenceCondition,
  RealtimeEvaluator,
  type EvaluationOutcome,
} from './evaluator';
import { extractSample, type RawObservation } from './extractor';
import { renderRealtimeTemplate } from './validation';

const MAX_SLEEP_SLICE_MS = 15 * 60_000;
const DEFAULT_MAX_CONSECUTIVE_ERRORS = 5;
const DEFAULT_MAX_CHECK_HISTORY = 100;
const DEFAULT_ACTIVITY_THROTTLE_MS = 3_000;

export interface RealtimeEngineDeps {
  repo: RealtimeFlowRepository;
  network: NetworkClient;
  browserBridge?: BrowserCdpObserverBridge;
  webhookServer?: RealtimeWebhookServer;
  faults?: FaultSink;
  onEventEnqueued?: () => void;
  notifyDesktop?: (input: {
    triggerId: string;
    flowId: string;
    title: string;
    body: string;
    urgency: RealtimeUrgency;
  }) => boolean | void;
  sendChannelMessage?: (input: {
    address: string;
    text: string;
  }) => Promise<{ ok: boolean; error?: string }>;
  activityThrottleMs?: number;
  maxCheckHistory?: number;
  now?: () => number;
}

interface FlowRunner {
  flow: RealtimeFlow;
  configSignature: string;
  evaluator: RealtimeEvaluator;
  adapter: (RealtimeAdapterHandle & { getTargetId?: () => string | null }) | null;
  windowTimer: ReturnType<typeof setTimeout> | null;
  silenceTimer: ReturnType<typeof setInterval> | null;
  queue: Promise<void>;
  stopped: boolean;
}

function startWebhookAdapter(
  source: Extract<RealtimeFlowSpec['source'], { kind: 'webhook' }>,
  webhookServer: RealtimeWebhookServer,
  callbacks: RealtimeAdapterCallbacks,
): RealtimeAdapterHandle {
  let stopped = false;
  let unregisterFn: (() => Promise<void>) | null = null;
  const registration = webhookServer
    .register(source.pathKey, source.secret, callbacks)
    .then(async (handle) => {
      if (stopped) {
        await handle.unregister().catch(() => undefined);
        return;
      }
      unregisterFn = handle.unregister;
    })
    .catch((err: unknown) => {
      if (!stopped) {
        void callbacks.onError(err instanceof Error ? err : new Error(String(err)));
      }
    });

  return {
    stop: async () => {
      stopped = true;
      await registration;
      if (unregisterFn) {
        await unregisterFn().catch(() => undefined);
        unregisterFn = null;
      }
    },
  };
}

function configSignatureOf(flow: RealtimeFlow): string {
  return JSON.stringify({ title: flow.title, spec: flow.spec });
}

function extractsHttpStatus(spec: RealtimeFlowSpec): boolean {
  return spec.extract.fields.some((f) => f.kind === 'meta' && f.prop === 'status');
}

function silenceTimeoutOf(spec: RealtimeFlowSpec): number {
  let min = Number.POSITIVE_INFINITY;
  const walk = (expr: RealtimeFlowSpec['evaluate']): void => {
    if (expr.op === 'silence') {
      min = Math.min(min, expr.timeoutMs);
    } else if (expr.op === 'all' || expr.op === 'any') {
      expr.conditions.forEach(walk);
    } else if (expr.op === 'not') {
      walk(expr.condition);
    }
  };
  walk(spec.evaluate);
  return Number.isFinite(min) ? min : 60_000;
}

function buildTriggerCopy(
  flow: RealtimeFlow,
  outcome: EvaluationOutcome,
): { title: string; body: string; summary: string } {
  const sample = outcome.nextState.lastSample ?? {};
  const ctx = {
    flowTitle: flow.title,
    sample,
    prevSample: outcome.nextState.prevSample,
    reasons: outcome.reasons,
  };
  const title = flow.spec.reaction.notifyTitleTemplate?.trim()
    ? renderRealtimeTemplate(flow.spec.reaction.notifyTitleTemplate, ctx)
    : `实时触发：${flow.title}`;
  const defaultBody =
    outcome.reasons.length > 0
      ? outcome.reasons.join('；')
      : JSON.stringify(sample);
  const body = flow.spec.reaction.notifyBodyTemplate?.trim()
    ? renderRealtimeTemplate(flow.spec.reaction.notifyBodyTemplate, ctx)
    : defaultBody;
  const summary =
    outcome.reasons.length > 0
      ? outcome.reasons.join('；')
      : `${flow.title} 条件命中`;
  return { title, body, summary };
}

export class RealtimeEngine {
  private readonly now: () => number;
  private readonly maxCheckHistory: number;
  private readonly runners = new Map<string, FlowRunner>();
  private readonly checkHistory = new Map<string, RealtimeFlowCheckRecord[]>();
  private readonly checkCounts = new Map<string, number>();
  private readonly activityListeners = new Set<() => void>();
  private readonly lastActivityEmitAt = new Map<string, number>();
  private readonly pendingActivityTimers = new Map<string, ReturnType<typeof setTimeout>>();
  private unsubscribeRepo: (() => void) | null = null;
  private started = false;
  private reconciling = false;

  constructor(private readonly deps: RealtimeEngineDeps) {
    this.now = deps.now ?? Date.now;
    this.maxCheckHistory = Math.max(
      1,
      Math.floor(deps.maxCheckHistory ?? DEFAULT_MAX_CHECK_HISTORY),
    );
  }

  subscribeActivity(listener: () => void): () => void {
    this.activityListeners.add(listener);
    return () => {
      this.activityListeners.delete(listener);
    };
  }

  listChecks(flowId: string, limit = this.maxCheckHistory): RealtimeFlowCheckRecord[] {
    const records = this.checkHistory.get(flowId);
    if (!records || records.length === 0) return [];
    const bounded = Number.isFinite(limit)
      ? Math.min(Math.max(1, Math.floor(limit)), this.maxCheckHistory)
      : this.maxCheckHistory;
    return records.slice(0, bounded);
  }

  getCheckCount(flowId: string): number {
    return this.checkCounts.get(flowId) ?? 0;
  }

  clearCheckHistory(flowId: string): void {
    this.checkHistory.delete(flowId);
    this.checkCounts.delete(flowId);
    this.lastActivityEmitAt.delete(flowId);
    const pending = this.pendingActivityTimers.get(flowId);
    if (pending) {
      clearTimeout(pending);
      this.pendingActivityTimers.delete(flowId);
    }
  }

  start(): void {
    if (this.started) return;
    this.started = true;
    this.unsubscribeRepo = this.deps.repo.subscribe(() => {
      if (this.started && !this.reconciling) {
        this.sync();
      }
    });
    this.sync();
  }

  async stop(): Promise<void> {
    if (!this.started) return;
    this.started = false;
    this.unsubscribeRepo?.();
    this.unsubscribeRepo = null;
    for (const timer of this.pendingActivityTimers.values()) {
      clearTimeout(timer);
    }
    this.pendingActivityTimers.clear();
    const allRunners = [...this.runners.values()];
    this.runners.clear();
    await Promise.allSettled(allRunners.map((runner) => this.stopRunner(runner)));
    await this.deps.webhookServer?.stop();
  }

  reconcile(_reason = 'manual'): void {
    if (!this.started) return;
    this.reconciling = true;
    try {
      const existing = [...this.runners.values()];
      this.runners.clear();
      for (const runner of existing) {
        void this.stopRunner(runner);
      }
    } finally {
      this.reconciling = false;
    }
    this.sync();
  }

  activeRunnerCount(): number {
    return [...this.runners.values()].filter((r) => r.adapter !== null).length;
  }

  private sync(): void {
    if (!this.started) return;
    const activeFlows = this.deps.repo.listActive();
    const activeIds = new Set(activeFlows.map((flow) => flow.id));

    for (const [id, runner] of [...this.runners.entries()]) {
      if (!activeIds.has(id)) {
        this.runners.delete(id);
        void this.stopRunner(runner);
      }
    }

    for (const flow of activeFlows) {
      const sig = configSignatureOf(flow);
      const existing = this.runners.get(flow.id);
      if (existing) {
        if (existing.configSignature === sig) {
          existing.flow = flow;
          continue;
        }
        this.runners.delete(flow.id);
        void this.stopRunner(existing);
      }
      const runner = this.createRunner(flow, sig);
      this.runners.set(flow.id, runner);
      this.refreshScheduling(runner);
    }
  }

  private createRunner(flow: RealtimeFlow, configSignature: string): FlowRunner {
    return {
      flow,
      configSignature,
      evaluator: new RealtimeEvaluator(flow.spec, flow.state),
      adapter: null,
      windowTimer: null,
      silenceTimer: null,
      queue: Promise.resolve(),
      stopped: false,
    };
  }

  private async stopRunner(runner: FlowRunner): Promise<void> {
    runner.stopped = true;
    if (runner.windowTimer) {
      clearTimeout(runner.windowTimer);
      runner.windowTimer = null;
    }
    if (runner.silenceTimer) {
      clearInterval(runner.silenceTimer);
      runner.silenceTimer = null;
    }
    const adapter = runner.adapter;
    runner.adapter = null;
    if (adapter) {
      try {
        await adapter.stop();
      } catch {
        // Ignore teardown errors.
      }
    }
    await runner.queue.catch(() => undefined);
  }

  private enqueueRunnerTask(runner: FlowRunner, task: () => Promise<void> | void): void {
    runner.queue = runner.queue
      .then(async () => {
        if (runner.stopped || !this.started) return;
        await task();
      })
      .catch((error: unknown) => {
        console.error(`[realtime] 流 ${runner.flow.id} 任务处理异常`, error);
      });
  }

  private refreshScheduling(runner: FlowRunner): void {
    if (runner.stopped || !this.started) return;
    if (runner.windowTimer) {
      clearTimeout(runner.windowTimer);
      runner.windowTimer = null;
    }

    const now = this.now();
    const policy = runner.flow.spec.policy;

    if (isFlowExpired(policy, now)) {
      this.runners.delete(runner.flow.id);
      void this.stopRunner(runner);
      this.deps.repo.markStatus(runner.flow.id, 'completed');
      return;
    }

    const inWindow = isWithinActiveWindow(policy, now);
    if (inWindow && !runner.adapter) {
      runner.adapter = this.startAdapterFor(runner);
    } else if (!inWindow && runner.adapter) {
      const adapter = runner.adapter;
      runner.adapter = null;
      void Promise.resolve(adapter.stop()).catch(() => undefined);
    }

    if (inWindow && hasSilenceCondition(runner.flow.spec.evaluate)) {
      if (!runner.silenceTimer) {
        const checkMs = Math.max(1_000, Math.min(Math.floor(silenceTimeoutOf(runner.flow.spec) / 2), 15_000));
        runner.silenceTimer = setInterval(() => {
          this.enqueueRunnerTask(runner, () => this.handleSilenceCheck(runner));
        }, checkMs);
        runner.silenceTimer.unref?.();
      }
    } else if (runner.silenceTimer) {
      clearInterval(runner.silenceTimer);
      runner.silenceTimer = null;
    }

    const nextChangeMs = msUntilNextWindowChange(policy, now);
    if (nextChangeMs !== null) {
      const delay = Math.min(Math.max(100, nextChangeMs), MAX_SLEEP_SLICE_MS);
      runner.windowTimer = setTimeout(() => {
        this.refreshScheduling(runner);
      }, delay);
      runner.windowTimer.unref?.();
    }
  }

  private appendCheckRecord(entry: Omit<RealtimeFlowCheckRecord, 'id'>): void {
    const nextCount = (this.checkCounts.get(entry.flowId) ?? 0) + 1;
    this.checkCounts.set(entry.flowId, nextCount);
    const existing = this.checkHistory.get(entry.flowId) ?? [];
    const next = [{ id: crypto.randomUUID(), ...entry }, ...existing].slice(
      0,
      this.maxCheckHistory,
    );
    this.checkHistory.set(entry.flowId, next);
  }

  private emitActivityNow(): void {
    for (const listener of this.activityListeners) {
      listener();
    }
  }

  private markActivityNotified(flowId: string, at: number): void {
    const pending = this.pendingActivityTimers.get(flowId);
    if (pending) {
      clearTimeout(pending);
      this.pendingActivityTimers.delete(flowId);
    }
    this.lastActivityEmitAt.set(flowId, at);
  }

  private notifyActivity(flowId: string, immediate = false): void {
    const now = this.now();
    const throttleMs = this.deps.activityThrottleMs ?? DEFAULT_ACTIVITY_THROTTLE_MS;
    const last = this.lastActivityEmitAt.get(flowId) ?? 0;

    if (immediate || throttleMs <= 0 || now - last >= throttleMs) {
      this.markActivityNotified(flowId, now);
      this.emitActivityNow();
      return;
    }

    if (this.pendingActivityTimers.has(flowId)) {
      return;
    }

    const delayMs = Math.max(10, throttleMs - (now - last));
    const timer = setTimeout(() => {
      this.pendingActivityTimers.delete(flowId);
      if (!this.started) return;
      this.lastActivityEmitAt.set(flowId, this.now());
      this.emitActivityNow();
    }, delayMs);
    timer.unref?.();
    this.pendingActivityTimers.set(flowId, timer);
  }

  private startAdapterFor(
    runner: FlowRunner,
  ): RealtimeAdapterHandle & { getTargetId?: () => string | null } {
    const callbacks: RealtimeAdapterCallbacks = {
      onObservation: (obs) => {
        this.enqueueRunnerTask(runner, () => this.handleObservation(runner, obs));
      },
      onNotModified: (info) => {
        this.enqueueRunnerTask(runner, () => this.handleNotModified(runner, info));
      },
      onError: (err) => {
        this.enqueueRunnerTask(runner, () => this.handleError(runner, err));
      },
    };

    const source = runner.flow.spec.source;
    if (source.kind === 'http') {
      return startHttpAdapter(
        source,
        {
          network: this.deps.network,
          enableConditionalGet: !extractsHttpStatus(runner.flow.spec),
        },
        callbacks,
      );
    }
    if (source.kind === 'websocket') {
      return startWsAdapter(source, callbacks);
    }
    if (source.kind === 'sse') {
      return startSseAdapter(source, { network: this.deps.network }, callbacks);
    }
    if (source.kind === 'webhook') {
      if (!this.deps.webhookServer) {
        queueMicrotask(() => {
          void callbacks.onError(new Error('当前运行时未启用 Webhook 接收服务'));
        });
        return { stop: () => undefined };
      }
      return startWebhookAdapter(source, this.deps.webhookServer, callbacks);
    }
    if (source.kind === 'browser_cdp') {
      if (!this.deps.browserBridge) {
        queueMicrotask(() => {
          void callbacks.onError(new Error('当前运行时未挂载受控浏览器观测桥接'));
        });
        return { stop: () => undefined };
      }
      return startBrowserCdpAdapter(
        runner.flow.id,
        source,
        runner.flow.spec.extract,
        this.deps.browserBridge,
        callbacks,
      );
    }
    return startFsAdapter(source, callbacks);
  }

  private handleObservation(runner: FlowRunner, obs: RawObservation): void {
    if (runner.stopped || !this.started) return;
    const flow = runner.flow;
    const prevWasNull = runner.evaluator.snapshotState().lastSample === null;
    const { sample } = extractSample(obs, flow.spec.extract);
    const outcome = runner.evaluator.evaluateSample(sample, obs.observedAt);
    const rawLatency = obs.meta.latencyMs;
    const latencyMs =
      typeof rawLatency === 'number' && Number.isFinite(rawLatency) ? rawLatency : undefined;

    if (outcome.shouldTrigger) {
      this.appendCheckRecord({
        flowId: flow.id,
        checkedAt: obs.observedAt,
        outcome: 'triggered',
        ...(latencyMs !== undefined ? { latencyMs } : {}),
        sample: outcome.nextState.lastSample,
        matched: outcome.matched,
        ...(outcome.reasons.length > 0 ? { reasons: outcome.reasons } : {}),
      });
      this.emitTrigger(runner, outcome);
      this.markActivityNotified(flow.id, this.now());
      return;
    }

    this.appendCheckRecord({
      flowId: flow.id,
      checkedAt: obs.observedAt,
      outcome: 'sampled',
      ...(latencyMs !== undefined ? { latencyMs } : {}),
      sample: outcome.nextState.lastSample,
      matched: outcome.matched,
      ...(outcome.reasons.length > 0 ? { reasons: outcome.reasons } : {}),
    });
    this.deps.repo.saveState(flow.id, outcome.nextState, false);
    this.notifyActivity(flow.id, prevWasNull);
  }

  private handleNotModified(
    runner: FlowRunner,
    info: { checkedAt: number; latencyMs: number },
  ): void {
    if (runner.stopped || !this.started) return;
    const flow = runner.flow;
    const nextState = runner.evaluator.recordNotModified(info.checkedAt);
    this.appendCheckRecord({
      flowId: flow.id,
      checkedAt: info.checkedAt,
      outcome: 'not_modified',
      latencyMs: info.latencyMs,
      sample: nextState.lastSample,
      matched: nextState.isConditionMet,
    });
    this.deps.repo.saveState(flow.id, nextState, false);
    this.notifyActivity(flow.id, false);
  }

  private handleSilenceCheck(runner: FlowRunner): void {
    if (runner.stopped || !this.started) return;
    const outcome = runner.evaluator.evaluateSilence(this.now());
    if (!outcome) return;

    if (outcome.shouldTrigger) {
      this.appendCheckRecord({
        flowId: runner.flow.id,
        checkedAt: outcome.nextState.lastTriggeredAt ?? this.now(),
        outcome: 'triggered',
        sample: outcome.nextState.lastSample,
        matched: outcome.matched,
        ...(outcome.reasons.length > 0 ? { reasons: outcome.reasons } : {}),
      });
      this.emitTrigger(runner, outcome);
      this.markActivityNotified(runner.flow.id, this.now());
      return;
    }
    this.deps.repo.saveState(runner.flow.id, outcome.nextState, false);
  }

  private handleError(runner: FlowRunner, err: Error): void {
    if (runner.stopped || !this.started) return;
    const flow = runner.flow;
    const at = this.now();
    const nextState = runner.evaluator.recordError(err.message, at);
    const maxErrors = flow.spec.policy?.maxConsecutiveErrors ?? DEFAULT_MAX_CONSECUTIVE_ERRORS;

    this.appendCheckRecord({
      flowId: flow.id,
      checkedAt: at,
      outcome: 'error',
      sample: null,
      matched: false,
      error: err.message,
    });

    if (err instanceof RealtimeGateBlockedError) {
      this.runners.delete(flow.id);
      void this.stopRunner(runner);
      this.markActivityNotified(flow.id, at);
      this.deps.repo.markStatus(flow.id, 'needs_attention', {
        consecutiveErrors: nextState.consecutiveErrors,
        lastError: err.message,
        lastCheckedAt: at,
      });
      this.deps.faults?.recordSafely({
        kind: 'realtime.flow_attention',
        severity: 'warning',
        subjectType: 'process',
        subjectId: flow.id,
        summary: `实时工作流「${flow.title}」遇到${err.gateKind === 'captcha' ? '人机验证' : '登录门控'}，已暂停并等待人工接管。`,
        detail: { flowId: flow.id, gateKind: err.gateKind, url: err.url, reason: err.reason },
      });
      this.deps.notifyDesktop?.({
        triggerId: `gate-${flow.id}-${at}`,
        flowId: flow.id,
        title: `需要人工接管：${flow.title}`,
        body: err.message,
        urgency: 'high',
      });
      return;
    }

    if (nextState.consecutiveErrors >= maxErrors) {
      this.runners.delete(flow.id);
      void this.stopRunner(runner);
      this.markActivityNotified(flow.id, at);
      this.deps.repo.markStatus(flow.id, 'needs_attention', {
        consecutiveErrors: nextState.consecutiveErrors,
        lastError: err.message,
        lastCheckedAt: at,
      });
      this.deps.faults?.recordSafely({
        kind: 'realtime.flow_attention',
        severity: 'warning',
        subjectType: 'process',
        subjectId: flow.id,
        summary: `实时工作流「${flow.title}」连续失败 ${nextState.consecutiveErrors} 次，已自动暂停。`,
        detail: { flowId: flow.id, error: err.message },
      });
      this.deps.notifyDesktop?.({
        triggerId: `err-${flow.id}-${at}`,
        flowId: flow.id,
        title: `监控已暂停：${flow.title}`,
        body: `连续失败 ${nextState.consecutiveErrors} 次：${err.message}`,
        urgency: 'high',
      });
      return;
    }

    this.deps.repo.saveState(flow.id, nextState, false);
    this.notifyActivity(flow.id, true);
  }

  private emitTrigger(runner: FlowRunner, outcome: EvaluationOutcome): void {
    const flow = runner.flow;
    const reaction = flow.spec.reaction;
    const urgency: RealtimeUrgency = reaction.urgency ?? 'normal';
    const triggeredAt = outcome.nextState.lastTriggeredAt ?? this.now();
    const { title, body, summary } = buildTriggerCopy(flow, outcome);

    const wantsFast = reaction.mode === 'notify_direct' || reaction.mode === 'notify_and_analyze';
    const wantsRouter = reaction.mode === 'router_analyze' || reaction.mode === 'notify_and_analyze';

    let deliveredFast = false;
    if (wantsFast) {
      const notifyKey = `${flow.id}:${triggeredAt}`;
      const sent = this.deps.notifyDesktop?.({
        triggerId: notifyKey,
        flowId: flow.id,
        title,
        body,
        urgency,
      });
      if (sent !== false && this.deps.notifyDesktop) {
        deliveredFast = true;
      }
      if (reaction.channelAddress && this.deps.sendChannelMessage) {
        deliveredFast = true;
        void this.deps
          .sendChannelMessage({
            address: reaction.channelAddress,
            text: `${title}\n${body}`,
          })
          .catch((error: unknown) => {
            console.warn('[realtime] 外部渠道直推失败', error);
          });
      }
    }

    if (reaction.focusBrowserOnTrigger && this.deps.browserBridge) {
      const targetId = runner.adapter?.getTargetId?.() ?? null;
      if (targetId) {
        deliveredFast = true;
        void this.deps.browserBridge.focusCdpPageTarget(targetId).catch(() => false);
      }
    }

    const eventPayload = wantsRouter
      ? {
          flowId: flow.id,
          title: flow.title,
          urgency,
          triggeredAt,
          reasons: outcome.reasons,
          sample: outcome.nextState.lastSample,
          prevSample: outcome.nextState.prevSample,
          instruction:
            reaction.callbackInstruction?.trim() ||
            `实时工作流「${flow.title}」条件已触发，请结合当前上下文进行分析并决定下一步动作或通知用户。`,
          summary,
          ...(reaction.threadKey?.trim() ? { threadKey: reaction.threadKey.trim() } : {}),
        }
      : undefined;

    const result = this.deps.repo.recordTrigger({
      flowId: flow.id,
      triggeredAt,
      summary,
      sample: outcome.nextState.lastSample,
      prevSample: outcome.nextState.prevSample,
      matchedReasons: outcome.reasons,
      deliveredFast,
      state: outcome.nextState,
      ...(flow.spec.policy?.maxTriggers !== undefined
        ? { maxTriggers: flow.spec.policy.maxTriggers }
        : {}),
      ...(eventPayload ? { eventPayload } : {}),
    });

    if (result?.completedByMaxTriggers) {
      this.runners.delete(flow.id);
      void this.stopRunner(runner);
    }

    if (result?.eventId) {
      this.deps.onEventEnqueued?.();
    }
  }
}

import type {
  RealtimeFlow,
  RealtimeFlowCheckRecord,
  RealtimeFlowDraft,
  RealtimeFlowDryRunResult,
  RealtimeFlowPatch,
  RealtimeFlowSpec,
  RealtimeFlowTriggerRecord,
} from '@opc/shared/domain';
import type { RealtimeFlowRepository } from '../data/realtimeFlowRepository';
import type { NetworkClient } from '../network/networkClient';
import type { BrowserCdpObserverBridge } from './adapters/browserCdpAdapter';
import type { RealtimeWebhookServer } from './adapters/webhookServer';
import { dryRunRealtimeFlow } from './dryRun';
import type { RealtimeEngine } from './engine';

export interface RealtimeFlowServiceDeps {
  repo: RealtimeFlowRepository;
  engine: RealtimeEngine;
  network: NetworkClient;
  browserBridge?: BrowserCdpObserverBridge;
  webhookServer?: RealtimeWebhookServer;
}

export class RealtimeFlowService {
  constructor(private readonly deps: RealtimeFlowServiceDeps) {}

  start(): void {
    this.deps.engine.start();
  }

  stop(): Promise<void> {
    return this.deps.engine.stop();
  }

  reconcile(reason?: string): void {
    this.deps.engine.reconcile(reason);
  }

  subscribe(listener: () => void): () => void {
    const unsubRepo = this.deps.repo.subscribe(listener);
    const unsubActivity = this.deps.engine.subscribeActivity(listener);
    return () => {
      unsubRepo();
      unsubActivity();
    };
  }

  private withCheckCount(flow: RealtimeFlow): RealtimeFlow {
    return {
      ...flow,
      checkCount: this.deps.engine.getCheckCount(flow.id),
    };
  }

  list(): RealtimeFlow[] {
    return this.deps.repo.list().map((flow) => this.withCheckCount(flow));
  }

  get(id: string): RealtimeFlow | null {
    const flow = this.deps.repo.get(id);
    return flow ? this.withCheckCount(flow) : null;
  }

  getWebhookBaseUrl(): string | null {
    return this.deps.webhookServer?.getBaseUrl() ?? null;
  }

  test(spec: RealtimeFlowSpec): Promise<RealtimeFlowDryRunResult> {
    return dryRunRealtimeFlow(spec, {
      network: this.deps.network,
      browserBridge: this.deps.browserBridge,
      webhookServer: this.deps.webhookServer,
    });
  }

  create(draft: RealtimeFlowDraft): RealtimeFlow {
    return this.withCheckCount(this.deps.repo.create(draft));
  }

  update(id: string, patch: RealtimeFlowPatch): RealtimeFlow {
    return this.withCheckCount(this.deps.repo.update(id, patch));
  }

  pause(id: string): RealtimeFlow {
    return this.withCheckCount(this.deps.repo.pause(id));
  }

  resume(id: string): RealtimeFlow {
    return this.withCheckCount(this.deps.repo.resume(id));
  }

  delete(id: string): boolean {
    const deleted = this.deps.repo.delete(id);
    if (deleted) {
      this.deps.engine.clearCheckHistory(id);
    }
    return deleted;
  }

  listTriggers(id: string, limit?: number): RealtimeFlowTriggerRecord[] {
    return this.deps.repo.listTriggers(id, limit);
  }

  listChecks(id: string, limit?: number): RealtimeFlowCheckRecord[] {
    return this.deps.engine.listChecks(id, limit);
  }
}

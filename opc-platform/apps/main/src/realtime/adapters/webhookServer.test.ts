import { afterEach, describe, expect, it, vi } from 'vitest';
import { openCompanyDatabase, type CompanyDatabase } from '../../data/companyDatabase';
import { RealtimeFlowRepository } from '../../data/realtimeFlowRepository';
import { ThreadRepository } from '../../data/threadRepository';
import { defaultNetworkClient } from '../../network/networkClient';
import { Router } from '../../router/router';
import { dryRunRealtimeFlow } from '../dryRun';
import { RealtimeEngine } from '../engine';
import { RealtimeWebhookServer } from './webhookServer';

const cleanups: Array<() => Promise<void> | void> = [];

afterEach(async () => {
  while (cleanups.length > 0) {
    const fn = cleanups.pop()!;
    await fn();
  }
});

function openTestDb(): CompanyDatabase {
  const db = openCompanyDatabase(':memory:');
  cleanups.push(() => {
    db.close();
  });
  return db;
}

describe('RealtimeWebhookServer', () => {
  it('starts lazily on first registration, validates tokens/size, and shuts down when empty', async () => {
    const webhookServer = new RealtimeWebhookServer({ preferredPort: 0 });
    cleanups.push(() => webhookServer.stop());

    expect(webhookServer.getBaseUrl()).toBeNull();

    const received: unknown[] = [];
    const reg = await webhookServer.register('signal-a', 'top-secret', {
      onObservation: (obs) => {
        received.push(obs.json);
      },
      onError: () => undefined,
    });

    expect(webhookServer.getBaseUrl()).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/);
    expect(reg.endpointUrl).toContain('/hooks/signal-a');

    // Missing/wrong secret returns 401
    const unauth = await fetch(reg.endpointUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ level: 'critical' }),
    });
    expect(unauth.status).toBe(401);
    expect(received).toHaveLength(0);

    // Valid token accepted with 202
    const ok = await fetch(reg.endpointUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Buddy-Token': 'top-secret',
      },
      body: JSON.stringify({ level: 'critical', metric: 95 }),
    });
    expect(ok.status).toBe(202);
    expect(received).toEqual([{ level: 'critical', metric: 95 }]);

    // Closing last registration automatically stops HTTP listener
    await reg.unregister();
    expect(webhookServer.getBaseUrl()).toBeNull();
  });

  it('integrates webhook dry-run, unique active pathKey guard, and Router trigger delivery', async () => {
    const db = openTestDb();
    const repo = new RealtimeFlowRepository(db);
    const threads = new ThreadRepository(db);
    const webhookServer = new RealtimeWebhookServer({ preferredPort: 0 });
    const delivered: string[] = [];

    const router = new Router({
      threads,
      deliver: (text) => {
        delivered.push(text);
      },
    });

    let enqueued = false;
    const engine = new RealtimeEngine({
      repo,
      network: defaultNetworkClient,
      webhookServer,
      onEventEnqueued: () => {
        enqueued = true;
      },
    });
    cleanups.push(() => engine.stop());

    const spec = {
      source: { kind: 'webhook' as const, pathKey: 'deploy-hook', secret: 's3cr3t' },
      extract: { fields: [{ name: 'event', kind: 'json_path' as const, path: '$.event', coerce: 'string' as const }] },
      evaluate: { op: 'eq' as const, field: 'event', value: 'alert' },
      reaction: {
        mode: 'router_analyze' as const,
        urgency: 'high' as const,
        callbackInstruction: 'Inspect webhook payload and advise.',
      },
    };

    const dry = await dryRunRealtimeFlow(spec, { network: defaultNetworkClient, webhookServer });
    expect(dry.ok).toBe(true);
    expect(dry.webhookEndpointUrl).toContain('/hooks/deploy-hook');

    const flow = repo.create({ title: 'Webhook Flow', spec });
    // Duplicate active pathKey rejected by repository
    expect(() => repo.create({ title: 'Duplicate Webhook', spec })).toThrow(/已被.*占用/);

    engine.start();
    await vi.waitFor(() => {
      expect(webhookServer.endpointUrlFor('deploy-hook')).not.toBeNull();
    });

    const endpoint = webhookServer.endpointUrlFor('deploy-hook')!;
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer s3cr3t',
      },
      body: JSON.stringify({ event: 'alert' }),
    });
    expect(res.status).toBe(202);

    await vi.waitFor(() => {
      expect(enqueued).toBe(true);
    });
    await engine.stop();

    expect(repo.get(flow.id)?.triggerCount).toBe(1);
    const report = await router.tick();
    expect(report.routed).toBe(1);
    expect(delivered[0]).toContain('Inspect webhook payload and advise.');
  });
});

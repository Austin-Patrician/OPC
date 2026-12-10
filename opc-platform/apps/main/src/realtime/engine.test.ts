import fs from 'node:fs';
import http from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type WebSocket from 'ws';
import { WebSocketServer } from 'ws';
import type { RealtimeFlowSpec } from '@opc/shared/domain';
import { openCompanyDatabase, type CompanyDatabase } from '../data/companyDatabase';
import { RealtimeFlowRepository } from '../data/realtimeFlowRepository';
import { SystemEventRepository } from '../data/systemEventRepository';
import { ThreadRepository } from '../data/threadRepository';
import { createNetworkClient, defaultNetworkClient } from '../network/networkClient';
import { Router } from '../router/router';
import { startHttpAdapter } from './adapters/httpAdapter';
import { dryRunRealtimeFlow } from './dryRun';
import { RealtimeEngine } from './engine';
import { RealtimeFlowService } from './service';

const cleanups: Array<() => Promise<void> | void> = [];

afterEach(async () => {
  while (cleanups.length > 0) {
    const fn = cleanups.pop()!;
    await fn();
  }
});

async function startLocalHttpServer(
  handler: http.RequestListener,
): Promise<{ url: string; close: () => Promise<void> }> {
  const server = http.createServer(handler);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const address = server.address();
  if (!address || typeof address === 'string') {
    throw new Error('Failed to bind local HTTP server');
  }
  const close = () =>
    new Promise<void>((resolve) => {
      server.close(() => resolve());
    });
  cleanups.push(close);
  return { url: `http://127.0.0.1:${address.port}`, close };
}

async function startLocalWsServer(
  onConnection: (ws: WebSocket) => void,
): Promise<{ url: string; close: () => Promise<void> }> {
  const wss = new WebSocketServer({ host: '127.0.0.1', port: 0 });
  await new Promise<void>((resolve) => wss.once('listening', () => resolve()));
  const address = wss.address();
  if (!address || typeof address === 'string') {
    throw new Error('Failed to bind local WS server');
  }
  wss.on('connection', onConnection);
  const close = () =>
    new Promise<void>((resolve) => {
      for (const client of wss.clients) client.terminate();
      wss.close(() => resolve());
    });
  cleanups.push(close);
  return { url: `ws://127.0.0.1:${address.port}`, close };
}

function makeTempDir(): string {
  const dir = fs.mkdtempSync(path.join(tmpdir(), 'opc-realtime-'));
  cleanups.push(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function openTestDb(): CompanyDatabase {
  const db = openCompanyDatabase(':memory:');
  cleanups.push(() => {
    db.close();
  });
  return db;
}

describe('RealtimeEngine, Adapters & DryRun', () => {
  it('dryRunRealtimeFlow validates live HTTP probes and handles error status correctly', async () => {
    const server = await startLocalHttpServer((req, res) => {
      if (req.url === '/ok') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ data: { price: 88.5, status: 'available' } }));
        return;
      }
      res.writeHead(503, { 'Content-Type': 'text/html' });
      res.end('<html><body>Service Unavailable</body></html>');
    });

    const okResult = await dryRunRealtimeFlow(
      {
        source: { kind: 'http', url: `${server.url}/ok`, intervalMs: 5_000 },
        extract: {
          fields: [
            { name: 'price', kind: 'json_path', path: '$.data.price', coerce: 'number' },
            { name: 'status', kind: 'json_path', path: '$.data.status', coerce: 'string' },
          ],
        },
        evaluate: { op: 'lt', field: 'price', value: 90 },
        reaction: { mode: 'router_analyze' },
      },
      { network: defaultNetworkClient },
    );
    expect(okResult.ok).toBe(true);
    expect(okResult.sample).toEqual({ price: 88.5, status: 'available' });
    expect(okResult.matched).toBe(true);

    // Expecting JSON field against 503 HTML must fail dry-run cleanly
    const badJsonProbe = await dryRunRealtimeFlow(
      {
        source: { kind: 'http', url: `${server.url}/down`, intervalMs: 5_000 },
        extract: { fields: [{ name: 'price', kind: 'json_path', path: '$.price', coerce: 'number' }] },
        evaluate: { op: 'lt', field: 'price', value: 90 },
        reaction: { mode: 'notify_direct' },
      },
      { network: defaultNetworkClient },
    );
    expect(badJsonProbe.ok).toBe(false);
    expect(badJsonProbe.error).toContain('503');

    // Explicit HTTP status monitor succeeds against 503!
    const healthProbe = await dryRunRealtimeFlow(
      {
        source: { kind: 'http', url: `${server.url}/down`, intervalMs: 5_000 },
        extract: { fields: [{ name: 'code', kind: 'meta', prop: 'status' }] },
        evaluate: { op: 'neq', field: 'code', value: 200 },
        reaction: { mode: 'notify_direct' },
      },
      { network: defaultNetworkClient },
    );
    expect(healthProbe.ok).toBe(true);
    expect(healthProbe.sample).toEqual({ code: 503 });
    expect(healthProbe.matched).toBe(true);
  });

  it('httpAdapter sends conditional If-None-Match headers and skips HTTP 304 cleanly', async () => {
    let calls = 0;
    const seenIfNoneMatch: Array<string | null> = [];
    const observations: number[] = [];
    const notModifiedEvents: Array<{ checkedAt: number; latencyMs: number }> = [];

    const mockNet = createNetworkClient({
      fetch: async (_input, init) => {
        calls += 1;
        const headers = new Headers(init?.headers);
        seenIfNoneMatch.push(headers.get('if-none-match'));
        if (calls === 1) {
          return new Response(JSON.stringify({ val: 1 }), {
            status: 200,
            headers: { 'Content-Type': 'application/json', ETag: '"v1"' },
          });
        }
        return new Response(null, { status: 304, headers: { ETag: '"v1"' } });
      },
    });

    const handle = startHttpAdapter(
      { kind: 'http', url: 'https://local.test/data', intervalMs: 25 },
      { network: mockNet, enableConditionalGet: true },
      {
        onObservation: (obs) => {
          observations.push(obs.observedAt);
        },
        onNotModified: (info) => {
          notModifiedEvents.push(info);
        },
        onError: () => {
          throw new Error('Unexpected adapter error on 304');
        },
      },
    );
    cleanups.push(() => handle.stop());

    await vi.waitFor(() => {
      expect(calls).toBeGreaterThanOrEqual(2);
    });
    await handle.stop();

    expect(seenIfNoneMatch[0]).toBeNull();
    expect(seenIfNoneMatch[1]).toBe('"v1"');
    expect(observations).toHaveLength(1);
    expect(notModifiedEvents.length).toBeGreaterThanOrEqual(1);
    expect(notModifiedEvents[0]!.latencyMs).toBeGreaterThanOrEqual(0);
  });

  it('wires RealtimeEngine HTTP trigger -> Fast Hook -> ThreadRepository -> Router.tick() end-to-end', async () => {
    const db = openTestDb();
    const repo = new RealtimeFlowRepository(db);
    const threads = new ThreadRepository(db);
    const desktopAlerts: Array<{ title: string; body: string; urgency: string }> = [];
    const channelMessages: Array<{ address: string; text: string }> = [];
    const deliveredToRouter: string[] = [];

    const server = await startLocalHttpServer((_req, res) => {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ metric: 42.5, state: 'ALERT' }));
    });

    const router = new Router({
      threads,
      deliver: (text) => {
        deliveredToRouter.push(text);
      },
    });

    let enqueuedResolve!: () => void;
    const enqueuedPromise = new Promise<void>((resolve) => {
      enqueuedResolve = resolve;
    });

    const engine = new RealtimeEngine({
      repo,
      network: defaultNetworkClient,
      notifyDesktop: (input) => {
        desktopAlerts.push({ title: input.title, body: input.body, urgency: input.urgency });
        return true;
      },
      sendChannelMessage: async (input) => {
        channelMessages.push(input);
        return { ok: true };
      },
      onEventEnqueued: () => {
        enqueuedResolve();
      },
    });
    cleanups.push(() => engine.stop());

    const flow = repo.create({
      title: 'Metric Spike Watch',
      spec: {
        source: { kind: 'http', url: `${server.url}/status`, intervalMs: 10_000 },
        extract: {
          fields: [
            { name: 'metric', kind: 'json_path', path: '$.metric', coerce: 'number' },
            { name: 'state', kind: 'json_path', path: '$.state', coerce: 'string' },
          ],
        },
        evaluate: { op: 'gte', field: 'metric', value: 40 },
        policy: { maxTriggers: 1 },
        reaction: {
          mode: 'notify_and_analyze',
          urgency: 'high',
          notifyTitleTemplate: 'Alert: {{flow.title}}',
          notifyBodyTemplate: 'value={{sample.metric}} ({{sample.state}})',
          callbackInstruction: 'Analyze spike root cause immediately.',
          channelAddress: 'feishu:chat:oc_test',
        },
      },
    });

    engine.start();
    await enqueuedPromise;
    await engine.stop();

    expect(desktopAlerts).toEqual([
      { title: 'Alert: Metric Spike Watch', body: 'value=42.5 (ALERT)', urgency: 'high' },
    ]);
    expect(channelMessages).toEqual([
      { address: 'feishu:chat:oc_test', text: 'Alert: Metric Spike Watch\nvalue=42.5 (ALERT)' },
    ]);

    const updated = repo.get(flow.id)!;
    expect(updated.status).toBe('completed');
    expect(updated.triggerCount).toBe(1);

    const tickReport = await router.tick();
    expect(tickReport.routed).toBe(1);
    expect(deliveredToRouter).toHaveLength(1);
    expect(deliveredToRouter[0]).toContain('Metric Spike Watch');
    expect(deliveredToRouter[0]).toContain('Analyze spike root cause immediately.');
    expect(deliveredToRouter[0]).toContain('"metric":42.5');
  });

  it('trips circuit breaker on consecutive HTTP errors and records FaultSink warning', async () => {
    const db = openTestDb();
    const repo = new RealtimeFlowRepository(db);
    const faults = new SystemEventRepository(db);
    const alerts: string[] = [];

    const failingNet = createNetworkClient({
      fetch: async () => {
        throw new Error('ECONNREFUSED local test');
      },
    });

    const engine = new RealtimeEngine({
      repo,
      network: failingNet,
      faults,
      notifyDesktop: (input) => {
        alerts.push(input.title);
        return true;
      },
    });
    cleanups.push(() => engine.stop());

    const flow = repo.create({
      title: 'Broken Source',
      spec: {
        source: { kind: 'http', url: 'https://broken.invalid/api', intervalMs: 10_000 },
        extract: { fields: [{ name: 'v', kind: 'json_path', path: '$.v' }] },
        evaluate: { op: 'gt', field: 'v', value: 1 },
        policy: { maxConsecutiveErrors: 1 },
        reaction: { mode: 'notify_direct' },
      },
    });

    engine.start();
    await vi.waitFor(() => {
      expect(repo.get(flow.id)?.status).toBe('needs_attention');
    });
    await engine.stop();

    expect(repo.get(flow.id)?.state.lastError).toContain('ECONNREFUSED');
    expect(alerts[0]).toContain('Broken Source');
    const recentFaults = faults.listRecent(10);
    expect(recentFaults.some((f) => f.kind === 'realtime.flow_attention' && f.severity === 'warning')).toBe(true);
  });

  it('streams WebSocket subscriptions and detects cross_below thresholds in real time', async () => {
    const receivedSubscribes: string[] = [];
    const wss = await startLocalWsServer((socket) => {
      socket.on('message', (data) => {
        receivedSubscribes.push(data.toString());
        if (receivedSubscribes.length === 1) {
          socket.send(JSON.stringify({ symbol: 'GENERIC', price: 105 }));
          setTimeout(() => {
            if (socket.readyState === socket.OPEN) {
              socket.send(JSON.stringify({ symbol: 'GENERIC', price: 98.5 }));
            }
          }, 25);
        }
      });
    });

    const spec: RealtimeFlowSpec = {
      source: {
        kind: 'websocket',
        url: wss.url,
        subscribeMessages: ['{"op":"sub","topic":"ticker"}'],
      },
      extract: {
        fields: [{ name: 'price', kind: 'json_path', path: '$.price', coerce: 'number' }],
      },
      evaluate: { op: 'cross_below', field: 'price', threshold: 100 },
      reaction: { mode: 'router_analyze', urgency: 'high', callbackInstruction: 'Handle drop' },
    };

    const probe = await dryRunRealtimeFlow(spec, { network: defaultNetworkClient });
    expect(probe.ok).toBe(true);
    expect(probe.sample).toEqual({ price: 105 });

    receivedSubscribes.length = 0;
    const db = openTestDb();
    const repo = new RealtimeFlowRepository(db);
    let triggered = false;
    const engine = new RealtimeEngine({
      repo,
      network: defaultNetworkClient,
      onEventEnqueued: () => {
        triggered = true;
      },
    });
    cleanups.push(() => engine.stop());

    const flow = repo.create({ title: 'WS Stream', spec });
    engine.start();

    await vi.waitFor(() => {
      expect(triggered).toBe(true);
    });
    await engine.stop();

    expect(receivedSubscribes).toContain('{"op":"sub","topic":"ticker"}');
    expect(repo.get(flow.id)?.triggerCount).toBe(1);
    expect(repo.get(flow.id)?.state.lastSample).toEqual({ price: 98.5 });
  });

  it('watches local files via fs file_tail and dir_watch modes', async () => {
    const dir = makeTempDir();
    const logFile = path.join(dir, 'app.log');
    fs.writeFileSync(logFile, '2026-12-07 INFO startup ok\n', 'utf8');

    const db = openTestDb();
    const repo = new RealtimeFlowRepository(db);
    const alerts: string[] = [];

    const engine = new RealtimeEngine({
      repo,
      network: defaultNetworkClient,
      notifyDesktop: (input) => {
        alerts.push(input.body);
        return true;
      },
    });
    cleanups.push(() => engine.stop());

    const tailFlow = repo.create({
      title: 'Log Fatal Tail',
      spec: {
        source: { kind: 'fs', path: logFile, mode: 'file_tail' },
        extract: { fields: [{ name: 'line', kind: 'meta', prop: 'line' }] },
        evaluate: { op: 'contains', field: 'line', needle: 'FATAL' },
        reaction: { mode: 'notify_direct', notifyBodyTemplate: '{{sample.line}}' },
      },
    });

    const dropDir = path.join(dir, 'drops');
    fs.mkdirSync(dropDir);
    const dirFlow = repo.create({
      title: 'Drop Dir Watch',
      spec: {
        source: { kind: 'fs', path: dropDir, mode: 'dir_watch', glob: '*.json' },
        extract: {
          fields: [
            { name: 'status', kind: 'json_path', path: '$.status', coerce: 'string' },
            { name: 'file', kind: 'meta', prop: 'filename' },
          ],
        },
        evaluate: { op: 'eq', field: 'status', value: 'ready' },
        reaction: { mode: 'notify_direct', notifyBodyTemplate: '{{sample.file}}:{{sample.status}}' },
      },
    });

    engine.start();
    // Wait briefly for initial fs baseline snapshots before writing updates
    await new Promise((resolve) => setTimeout(resolve, 60));

    fs.appendFileSync(logFile, '2026-12-07 FATAL db pool exhausted\n', 'utf8');
    fs.writeFileSync(path.join(dropDir, 'job-1.json'), JSON.stringify({ status: 'ready' }), 'utf8');

    await vi.waitFor(() => {
      expect(repo.get(tailFlow.id)?.triggerCount).toBe(1);
      expect(repo.get(dirFlow.id)?.triggerCount).toBe(1);
    });
    await engine.stop();

    expect(alerts.some((msg) => msg.includes('FATAL db pool exhausted'))).toBe(true);
    expect(alerts.some((msg) => msg === 'job-1.json:ready')).toBe(true);
  });

  it('records bounded check history across sampled, 304, error, and triggered cycles with throttled live notifications', async () => {
    vi.useFakeTimers({ now: 1_700_000_000_000 });
    cleanups.push(() => {
      vi.useRealTimers();
    });

    const db = openTestDb();
    const repo = new RealtimeFlowRepository(db);
    let calls = 0;

    const mockNet = createNetworkClient({
      fetch: async () => {
        calls += 1;
        if (calls <= 32) {
          return new Response(JSON.stringify({ price: 110 + calls }), {
            status: 200,
            headers: {
              'Content-Type': 'application/json',
              ...(calls === 32 ? { ETag: '"v32"' } : {}),
            },
          });
        }
        if (calls === 33) {
          return new Response(null, { status: 304, headers: { ETag: '"v32"' } });
        }
        if (calls === 34) {
          throw new Error('transient probe failure');
        }
        return new Response(JSON.stringify({ price: 85 }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      },
    });

    const engine = new RealtimeEngine({
      repo,
      network: mockNet,
      activityThrottleMs: 10_000,
      maxCheckHistory: 30,
    });
    cleanups.push(() => engine.stop());

    const service = new RealtimeFlowService({
      repo,
      engine,
      network: mockNet,
    });

    const flow = service.create({
      title: 'Bounded Check History',
      spec: {
        source: { kind: 'http', url: 'https://local.test/price', intervalMs: 3_000 },
        extract: { fields: [{ name: 'price', kind: 'json_path', path: '$.price', coerce: 'number' }] },
        evaluate: { op: 'lt', field: 'price', value: 100 },
        policy: { maxConsecutiveErrors: 5, maxTriggers: 1 },
        reaction: { mode: 'notify_direct' },
      },
    });

    let activityEvents = 0;
    const unsub = service.subscribe(() => {
      activityEvents += 1;
    });
    cleanups.push(unsub);

    engine.start();
    // Poll 1 runs immediately at t=0; step through 34 more cycles (including 6s backoff after call 34 error).
    await vi.advanceTimersByTimeAsync(0);
    for (let i = 0; i < 36; i++) {
      if (service.get(flow.id)?.status === 'completed') break;
      await vi.advanceTimersByTimeAsync(3_000);
    }
    await engine.stop();

    const completed = service.get(flow.id)!;
    expect(completed.status).toBe('completed');
    expect(completed.checkCount).toBe(35);
    expect(service.list()[0]?.checkCount).toBe(35);
    expect(completed.triggerCount).toBe(1);
    expect(completed.state.lastSample).toEqual({ price: 85 });

    const checks = service.listChecks(flow.id, 50);
    expect(checks).toHaveLength(30);
    expect(checks[0]!.outcome).toBe('triggered');
    expect(checks[0]!.sample).toEqual({ price: 85 });
    expect(checks[0]!.matched).toBe(true);
    expect(checks[1]!.outcome).toBe('error');
    expect(checks[1]!.error).toBe('transient probe failure');
    expect(checks[2]!.outcome).toBe('not_modified');
    expect(checks[2]!.sample).toEqual({ price: 142 });
    expect(checks[3]!.outcome).toBe('sampled');

    // Notifications must have been coalesced well below all 35 polls while emitting updates.
    expect(activityEvents).toBeGreaterThanOrEqual(4);
    expect(activityEvents).toBeLessThan(20);

    expect(service.delete(flow.id)).toBe(true);
    expect(service.listChecks(flow.id)).toEqual([]);
  });
});

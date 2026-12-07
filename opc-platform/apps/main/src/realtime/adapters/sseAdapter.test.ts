import http from 'node:http';
import type { Socket } from 'node:net';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { RealtimeSourceSpec } from '@opc/shared/domain';
import { openCompanyDatabase, type CompanyDatabase } from '../../data/companyDatabase';
import { RealtimeFlowRepository } from '../../data/realtimeFlowRepository';
import { defaultNetworkClient } from '../../network/networkClient';
import { dryRunRealtimeFlow } from '../dryRun';
import { RealtimeEngine } from '../engine';
import { probeSseOnce, startSseAdapter } from './sseAdapter';

type SseSourceSpec = Extract<RealtimeSourceSpec, { kind: 'sse' }>;

const cleanups: Array<() => Promise<void> | void> = [];

afterEach(async () => {
  while (cleanups.length > 0) {
    const fn = cleanups.pop()!;
    await fn();
  }
});

async function startSseServer(
  handler: http.RequestListener,
): Promise<{ url: string; close: () => Promise<void> }> {
  const server = http.createServer(handler);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const address = server.address();
  if (!address || typeof address === 'string') {
    throw new Error('Failed to bind SSE test server');
  }
  const sockets = new Set<Socket>();
  server.on('connection', (sock) => {
    sockets.add(sock);
    sock.once('close', () => sockets.delete(sock));
  });
  const close = async () => {
    for (const sock of sockets) sock.destroy();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  };
  cleanups.push(close);
  return { url: `http://127.0.0.1:${address.port}`, close };
}

function openTestDb(): CompanyDatabase {
  const db = openCompanyDatabase(':memory:');
  cleanups.push(() => {
    db.close();
  });
  return db;
}

describe('SSE Adapter', () => {
  it('filters by eventTypes, joins multi-line data, and supports dryRun', async () => {
    const server = await startSseServer((_req, res) => {
      res.writeHead(200, {
        'Content-Type': 'text/event-stream',
        'Cache-Control': 'no-cache',
      });
      res.write(': heartbeat\n\n');
      res.write('event: ping\ndata: {"ignore":true}\n\n');
      res.write('id: evt-42\nevent: metric\ndata: {"status":"UP",\ndata: "score":99}\n\n');
    });

    const source: SseSourceSpec = {
      kind: 'sse',
      url: server.url,
      eventTypes: ['metric'],
    };

    const probed = await probeSseOnce(source, defaultNetworkClient, 3_000);
    expect(probed.raw.meta.filename).toBe('metric');
    expect(probed.raw.meta.line).toBe('evt-42');
    expect(probed.raw.json).toEqual({ status: 'UP', score: 99 });

    const dry = await dryRunRealtimeFlow(
      {
        source,
        extract: {
          fields: [
            { name: 'score', kind: 'json_path', path: '$.score', coerce: 'number' },
            { name: 'eventName', kind: 'meta', prop: 'filename' },
          ],
        },
        evaluate: { op: 'gte', field: 'score', value: 90 },
        reaction: { mode: 'notify_direct' },
      },
      { network: defaultNetworkClient },
    );
    expect(dry.ok).toBe(true);
    expect(dry.sample).toEqual({ score: 99, eventName: 'metric' });
    expect(dry.matched).toBe(true);
  });

  it('reconnects with Last-Event-ID and drives RealtimeEngine end-to-end', async () => {
    let connections = 0;
    const seenLastEventIds: Array<string | undefined> = [];

    const server = await startSseServer((req, res) => {
      connections += 1;
      seenLastEventIds.push(
        typeof req.headers['last-event-id'] === 'string'
          ? req.headers['last-event-id']
          : undefined,
      );
      res.writeHead(200, { 'Content-Type': 'text/event-stream' });
      if (connections === 1) {
        res.write('id: seq-1\nevent: tick\ndata: {"val":10}\n\n');
        setTimeout(() => res.end(), 15);
      } else {
        res.write('id: seq-2\nevent: tick\ndata: {"val":25}\n\n');
      }
    });

    const received: unknown[] = [];
    const handle = startSseAdapter(
      { kind: 'sse', url: server.url, reconnectBaseMs: 500, reconnectMaxMs: 500 },
      { network: defaultNetworkClient },
      {
        onObservation: (obs) => {
          received.push(obs.json);
        },
        onError: () => undefined,
      },
    );
    cleanups.push(() => handle.stop());

    await vi.waitFor(() => {
      expect(received).toHaveLength(2);
    });
    await handle.stop();

    expect(received).toEqual([{ val: 10 }, { val: 25 }]);
    expect(seenLastEventIds).toEqual([undefined, 'seq-1']);

    // Verify RealtimeEngine also consumes SSE flows cleanly
    const db = openTestDb();
    const repo = new RealtimeFlowRepository(db);
    let enqueued = false;
    const engine = new RealtimeEngine({
      repo,
      network: defaultNetworkClient,
      onEventEnqueued: () => {
        enqueued = true;
      },
    });
    cleanups.push(() => engine.stop());

    const server2 = await startSseServer((_req, res) => {
      res.writeHead(200, { 'Content-Type': 'text/event-stream' });
      res.write('event: alert\ndata: {"state":"TRIGGER"}\n\n');
    });

    repo.create({
      title: 'SSE Trigger Flow',
      spec: {
        source: { kind: 'sse', url: server2.url, eventTypes: ['alert'] },
        extract: { fields: [{ name: 'state', kind: 'json_path', path: '$.state', coerce: 'string' }] },
        evaluate: { op: 'eq', field: 'state', value: 'TRIGGER' },
        policy: { maxTriggers: 1 },
        reaction: { mode: 'router_analyze', urgency: 'high' },
      },
    });
    engine.start();

    await vi.waitFor(() => {
      expect(enqueued).toBe(true);
    });
    await engine.stop();
  });
});

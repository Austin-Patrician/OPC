import { afterEach, describe, expect, it, vi } from 'vitest';
import type WebSocket from 'ws';
import { WebSocketServer } from 'ws';
import type { RealtimeFlowSpec } from '@opc/shared/domain';
import { openCompanyDatabase, type CompanyDatabase } from '../../data/companyDatabase';
import { RealtimeFlowRepository } from '../../data/realtimeFlowRepository';
import { SystemEventRepository } from '../../data/systemEventRepository';
import { defaultNetworkClient } from '../../network/networkClient';
import { dryRunRealtimeFlow } from '../dryRun';
import { RealtimeEngine } from '../engine';
import type { BrowserCdpObserverBridge } from './browserCdpAdapter';

const cleanups: Array<() => Promise<void> | void> = [];

afterEach(async () => {
  while (cleanups.length > 0) {
    const fn = cleanups.pop()!;
    await fn();
  }
});

interface MockPageState {
  url: string;
  title: string;
  bodyText: string;
  gateSnapshot: string;
  selectors: Record<string, string | number | boolean | null>;
}

async function createMockCdpServer(getState: () => MockPageState): Promise<{
  wsUrlFor: (targetId: string) => string;
  close: () => Promise<void>;
}> {
  const wss = new WebSocketServer({ host: '127.0.0.1', port: 0 });
  await new Promise<void>((resolve) => wss.once('listening', () => resolve()));
  const address = wss.address();
  if (!address || typeof address === 'string') {
    throw new Error('Failed to bind mock CDP WS server');
  }

  wss.on('connection', (socket: WebSocket) => {
    socket.on('message', (rawData) => {
      const msg = JSON.parse(String(rawData)) as {
        id: number;
        method: string;
        params?: { expression?: string };
      };
      if (msg.method === 'Page.enable' || msg.method === 'Runtime.enable' || msg.method === 'Page.reload') {
        socket.send(JSON.stringify({ id: msg.id, result: {} }));
        if (msg.method === 'Page.reload') {
          socket.send(JSON.stringify({ method: 'Page.loadEventFired', params: {} }));
        }
        return;
      }
      if (msg.method === 'Runtime.evaluate') {
        const expr = msg.params?.expression ?? '';
        if (expr === 'document.readyState') {
          socket.send(JSON.stringify({ id: msg.id, result: { result: { value: 'complete' } } }));
          return;
        }
        socket.send(
          JSON.stringify({
            id: msg.id,
            result: { result: { value: getState() } },
          }),
        );
      }
    });
  });

  const close = async () => {
    for (const client of wss.clients) client.terminate();
    await new Promise<void>((resolve) => wss.close(() => resolve()));
  };
  cleanups.push(close);
  return {
    wsUrlFor: (targetId: string) => `ws://127.0.0.1:${address.port}/devtools/page/${targetId}`,
    close,
  };
}

function makeMockBridge(wsUrlFor: (id: string) => string) {
  const leases = new Set<string>();
  const opened: string[] = [];
  const closed: string[] = [];
  const focused: string[] = [];
  let seq = 0;

  const bridge: BrowserCdpObserverBridge = {
    isEnabled: () => true,
    isUrlBlocked: () => false,
    acquireObserverLease: (id) => leases.add(id),
    releaseObserverLease: (id) => leases.delete(id),
    openCdpPageTarget: async (url) => {
      const id = `tab-${++seq}`;
      opened.push(id);
      return {
        id,
        title: 'Mock Page',
        url,
        webSocketDebuggerUrl: wsUrlFor(id),
      };
    },
    closeCdpPageTarget: async (targetId) => {
      closed.push(targetId);
      return true;
    },
    focusCdpPageTarget: async (targetId) => {
      focused.push(targetId);
      return true;
    },
  };

  return { bridge, leases, opened, closed, focused };
}

function openTestDb(): CompanyDatabase {
  const db = openCompanyDatabase(':memory:');
  cleanups.push(() => {
    db.close();
  });
  return db;
}

describe('Browser CDP Observer Adapter', () => {
  it('extracts css_selector scalars, holds observer lease, focuses target on trigger, and closes tab on stop', async () => {
    const state: MockPageState = {
      url: 'https://shop.example/item/1',
      title: 'Item Page',
      bodyText: 'Status: In Stock',
      gateSnapshot: 'button "Add to cart"',
      selectors: { availability: 'In Stock', count: 3, inStockBtn: true },
    };
    const mockCdp = await createMockCdpServer(() => state);
    const { bridge, leases, opened, closed, focused } = makeMockBridge(mockCdp.wsUrlFor);

    const spec: RealtimeFlowSpec = {
      source: {
        kind: 'browser_cdp',
        url: 'https://shop.example/item/1',
        intervalMs: 15_000,
        waitAfterLoadMs: 0,
      },
      extract: {
        fields: [
          { name: 'availability', kind: 'css_selector', selector: '.status', mode: 'text', coerce: 'string' },
          { name: 'count', kind: 'css_selector', selector: '.badge', mode: 'count', coerce: 'number' },
          { name: 'inStockBtn', kind: 'css_selector', selector: '#buy', mode: 'exists', coerce: 'boolean' },
        ],
      },
      evaluate: { op: 'eq', field: 'availability', value: 'In Stock' },
      reaction: {
        mode: 'notify_direct',
        urgency: 'high',
        focusBrowserOnTrigger: true,
      },
    };

    const dry = await dryRunRealtimeFlow(spec, { network: defaultNetworkClient, browserBridge: bridge });
    expect(dry.ok).toBe(true);
    expect(dry.sample).toEqual({ availability: 'In Stock', count: 3, inStockBtn: true });
    expect(dry.matched).toBe(true);
    expect(leases.size).toBe(0);
    expect(closed).toHaveLength(1);

    const db = openTestDb();
    const repo = new RealtimeFlowRepository(db);
    const alerts: string[] = [];
    const engine = new RealtimeEngine({
      repo,
      network: defaultNetworkClient,
      browserBridge: bridge,
      notifyDesktop: (input) => {
        alerts.push(input.title);
        return true;
      },
    });
    cleanups.push(() => engine.stop());

    const flow = repo.create({ title: 'Page Restock Watch', spec });
    engine.start();

    await vi.waitFor(() => {
      expect(repo.get(flow.id)?.triggerCount).toBe(1);
    });
    expect(focused).toEqual([opened[1]!]);
    expect(alerts[0]).toContain('Page Restock Watch');
    expect(leases.size).toBe(1);

    await engine.stop();
    expect(leases.size).toBe(0);
    expect(closed).toContain(opened[1]!);
  });

  it('immediately pauses flow into needs_attention when detecting login or captcha gate', async () => {
    const state: MockPageState = {
      url: 'https://shop.example/item/1',
      title: 'Security Check',
      bodyText: '请完成安全验证后继续',
      gateSnapshot: '请完成安全验证 拖动滑块',
      selectors: { status: null },
    };
    const mockCdp = await createMockCdpServer(() => state);
    const { bridge, leases } = makeMockBridge(mockCdp.wsUrlFor);

    const spec: RealtimeFlowSpec = {
      source: {
        kind: 'browser_cdp',
        url: 'https://shop.example/item/1',
        intervalMs: 15_000,
        waitAfterLoadMs: 0,
      },
      extract: {
        fields: [{ name: 'status', kind: 'css_selector', selector: '.status', mode: 'text' }],
      },
      evaluate: { op: 'changed', field: 'status' },
      policy: { maxConsecutiveErrors: 5 },
      reaction: { mode: 'notify_direct', urgency: 'high' },
    };

    const dry = await dryRunRealtimeFlow(spec, { network: defaultNetworkClient, browserBridge: bridge });
    expect(dry.ok).toBe(false);
    expect(dry.error).toContain('人工接管');

    const db = openTestDb();
    const repo = new RealtimeFlowRepository(db);
    const faults = new SystemEventRepository(db);
    const alerts: Array<{ title: string; body: string }> = [];

    const engine = new RealtimeEngine({
      repo,
      network: defaultNetworkClient,
      browserBridge: bridge,
      faults,
      notifyDesktop: (input) => {
        alerts.push({ title: input.title, body: input.body });
        return true;
      },
    });
    cleanups.push(() => engine.stop());

    const flow = repo.create({ title: 'Gate Guarded Flow', spec });
    engine.start();

    await vi.waitFor(() => {
      expect(repo.get(flow.id)?.status).toBe('needs_attention');
    });
    await engine.stop();

    // Immediate halt after single error (did not wait for 5 retries)
    expect(repo.get(flow.id)?.state.consecutiveErrors).toBe(1);
    expect(leases.size).toBe(0);
    expect(alerts[0]?.title).toContain('需要人工接管');
    expect(faults.listRecent(10).some((f) => f.kind === 'realtime.flow_attention')).toBe(true);
  });

  it('enforces max active browser_cdp limit of 2 in repository', () => {
    const db = openTestDb();
    const repo = new RealtimeFlowRepository(db);
    const makeSpec = (url: string): RealtimeFlowSpec => ({
      source: { kind: 'browser_cdp', url, intervalMs: 20_000 },
      extract: { fields: [{ name: 'x', kind: 'css_selector', selector: '.x', mode: 'exists' }] },
      evaluate: { op: 'eq', field: 'x', value: true },
      reaction: { mode: 'notify_direct' },
    });

    repo.create({ title: 'Tab 1', spec: makeSpec('https://a.example') });
    repo.create({ title: 'Tab 2', spec: makeSpec('https://b.example') });
    expect(() =>
      repo.create({ title: 'Tab 3', spec: makeSpec('https://c.example') }),
    ).toThrow(/最多 2 个/);
  });
});

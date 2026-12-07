import WebSocket from 'ws';
import type {
  RealtimeExtractSpec,
  RealtimeSampleValue,
  RealtimeSourceSpec,
} from '@opc/shared/domain';
import {
  detectLoginGate,
  type BrowserBroker,
  type BrowserCdpPageTarget,
} from '../../browser/broker';
import type { RawObservation } from '../extractor';
import {
  createShortHash,
  type RealtimeAdapterCallbacks,
  type RealtimeAdapterHandle,
} from './types';

export type BrowserCdpSourceSpec = Extract<RealtimeSourceSpec, { kind: 'browser_cdp' }>;
export type CssSelectorExtractField = Extract<
  RealtimeExtractSpec['fields'][number],
  { kind: 'css_selector' }
>;

export class RealtimeGateBlockedError extends Error {
  constructor(
    public readonly gateKind: 'login' | 'captcha',
    public readonly reason: string,
    public readonly url?: string,
    public readonly targetId?: string,
  ) {
    super(
      gateKind === 'captcha'
        ? `检测到页面人机/安全验证（${reason}），已暂停观测并等待人工处理。`
        : `检测到页面需要登录（${reason}），已暂停观测并等待人工处理。`,
    );
    this.name = 'RealtimeGateBlockedError';
  }
}

export interface BrowserCdpObserverBridge {
  isEnabled(): boolean;
  isUrlBlocked(url: string): boolean;
  acquireObserverLease(leaseId: string): void;
  releaseObserverLease(leaseId: string): void;
  openCdpPageTarget(
    url: string,
    options?: { launchManagedIfStopped?: boolean },
  ): Promise<BrowserCdpPageTarget | null>;
  closeCdpPageTarget(targetId: string): Promise<boolean>;
  focusCdpPageTarget(targetId: string): Promise<boolean>;
}

/** Narrow adapter wiring `BrowserBroker` into read-only real-time page observation. */
export function createBrowserCdpObserverBridge(broker: BrowserBroker): BrowserCdpObserverBridge {
  return {
    isEnabled: () => broker.settings().enabled,
    isUrlBlocked: (url) =>
      broker.settings().blockedDomains.some((rule) => {
        try {
          const host = new URL(url).hostname.toLowerCase();
          const normalized = rule.toLowerCase().replace(/^https?:\/\//, '').split('/')[0] ?? '';
          return normalized.startsWith('*.')
            ? host === normalized.slice(2) || host.endsWith(`.${normalized.slice(2)}`)
            : host === normalized;
        } catch {
          return true;
        }
      }),
    acquireObserverLease: (leaseId) => broker.acquireObserverLease(leaseId),
    releaseObserverLease: (leaseId) => broker.releaseObserverLease(leaseId),
    openCdpPageTarget: (url, options) => broker.openCdpPageTarget(url, options),
    closeCdpPageTarget: (targetId) => broker.closeCdpPageTarget(targetId),
    focusCdpPageTarget: (targetId) => broker.focusCdpPageTarget(targetId),
  };
}

class CdpSession {
  private readonly ws: WebSocket;
  private nextId = 1;
  private readonly pending = new Map<
    number,
    { resolve: (value: unknown) => void; reject: (err: Error) => void; timer: ReturnType<typeof setTimeout> }
  >();
  private readonly eventListeners = new Set<(method: string, params: Record<string, unknown>) => void>();
  private closed = false;

  private constructor(ws: WebSocket) {
    this.ws = ws;
    ws.on('message', (data) => {
      let msg: { id?: number; method?: string; params?: Record<string, unknown>; result?: unknown; error?: { message?: string } };
      try {
        msg = JSON.parse(String(data)) as typeof msg;
      } catch {
        return;
      }
      if (typeof msg.id === 'number') {
        const entry = this.pending.get(msg.id);
        if (!entry) return;
        this.pending.delete(msg.id);
        clearTimeout(entry.timer);
        if (msg.error) {
          entry.reject(new Error(msg.error.message || 'CDP 调用失败'));
        } else {
          entry.resolve(msg.result);
        }
      } else if (typeof msg.method === 'string') {
        for (const listener of this.eventListeners) {
          listener(msg.method, msg.params ?? {});
        }
      }
    });

    const rejectAll = (err: Error) => {
      if (this.closed) return;
      this.closed = true;
      for (const [id, entry] of this.pending) {
        clearTimeout(entry.timer);
        entry.reject(err);
        this.pending.delete(id);
      }
    };

    ws.on('close', () => rejectAll(new Error('CDP 连接已关闭')));
    ws.on('error', (err) => rejectAll(err instanceof Error ? err : new Error(String(err))));
  }

  static connect(wsUrl: string, timeoutMs = 8_000): Promise<CdpSession> {
    return new Promise((resolve, reject) => {
      const ws = new WebSocket(wsUrl, { handshakeTimeout: timeoutMs });
      const timer = setTimeout(() => {
        ws.terminate();
        reject(new Error(`连接 CDP 页面超时（${timeoutMs}ms）`));
      }, timeoutMs);
      timer.unref?.();

      ws.once('open', () => {
        clearTimeout(timer);
        resolve(new CdpSession(ws));
      });
      ws.once('error', (err) => {
        clearTimeout(timer);
        reject(err instanceof Error ? err : new Error(String(err)));
      });
    });
  }

  send<T = unknown>(
    method: string,
    params: Record<string, unknown> = {},
    timeoutMs = 15_000,
  ): Promise<T> {
    if (this.closed || this.ws.readyState !== WebSocket.OPEN) {
      return Promise.reject(new Error('CDP 会话未连接'));
    }
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`CDP 命令 ${method} 超时（${timeoutMs}ms）`));
      }, timeoutMs);
      timer.unref?.();
      this.pending.set(id, {
        resolve: resolve as (v: unknown) => void,
        reject,
        timer,
      });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }

  waitForEvent(method: string, timeoutMs = 12_000): Promise<Record<string, unknown>> {
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        this.eventListeners.delete(handler);
        resolve({});
      }, timeoutMs);
      timer.unref?.();
      const handler = (evtMethod: string, params: Record<string, unknown>) => {
        if (evtMethod !== method) return;
        clearTimeout(timer);
        this.eventListeners.delete(handler);
        resolve(params);
      };
      this.eventListeners.add(handler);
    });
  }

  close(): void {
    this.closed = true;
    for (const [id, entry] of this.pending) {
      clearTimeout(entry.timer);
      entry.reject(new Error('CDP 会话关闭'));
      this.pending.delete(id);
    }
    this.eventListeners.clear();
    try {
      if (this.ws.readyState === WebSocket.CONNECTING) {
        this.ws.terminate();
      } else if (this.ws.readyState === WebSocket.OPEN) {
        this.ws.close();
      }
    } catch {
      // Ignore close errors.
    }
  }
}

interface PageInspectPayload {
  url: string;
  title: string;
  bodyText: string;
  gateSnapshot: string;
  selectors: Record<string, RealtimeSampleValue>;
}

/** Strictly read-only browser DOM probe: extracts configured selectors + gate hints without interacting with forms. */
function buildReadOnlyInspectExpression(selectorFields: readonly CssSelectorExtractField[]): string {
  const specs = selectorFields.map((f) => ({
    name: f.name,
    selector: f.selector,
    attr: f.attr ?? null,
    mode: f.mode ?? 'text',
  }));
  return `(() => {
    const specs = ${JSON.stringify(specs)};
    const selectors = {};
    for (const spec of specs) {
      try {
        if (spec.mode === 'exists') {
          selectors[spec.name] = Boolean(document.querySelector(spec.selector));
        } else if (spec.mode === 'count') {
          selectors[spec.name] = document.querySelectorAll(spec.selector).length;
        } else {
          const el = document.querySelector(spec.selector);
          if (!el) {
            selectors[spec.name] = null;
          } else {
            const raw = spec.attr ? el.getAttribute(spec.attr) : (el.textContent || '');
            selectors[spec.name] = typeof raw === 'string' ? raw.trim() : null;
          }
        }
      } catch {
        selectors[spec.name] = null;
      }
    }
    const gateLines = [];
    const controls = document.querySelectorAll('input, button, h1, h2, [role="button"], img');
    let count = 0;
    for (const el of controls) {
      if (count >= 80) break;
      const rect = el.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) continue;
      count += 1;
      const tag = el.tagName.toLowerCase();
      if (tag === 'input') {
        const type = (el.getAttribute('type') || 'text').toLowerCase();
        const role = type === 'password' ? 'password' : 'textbox';
        const label = el.getAttribute('placeholder') || el.getAttribute('aria-label') || el.getAttribute('name') || '';
        gateLines.push(role + ' "' + label.slice(0, 60) + '"');
      } else if (tag === 'img') {
        const alt = el.getAttribute('alt') || el.getAttribute('src') || '';
        if (alt) gateLines.push('img "' + alt.slice(0, 80) + '"');
      } else {
        const txt = (el.textContent || '').replace(/\\s+/g, ' ').trim();
        if (txt) gateLines.push('button "' + txt.slice(0, 60) + '"');
      }
    }
    const bodyText = (document.body && document.body.innerText ? document.body.innerText : '').slice(0, 65536);
    const gateSnapshot = [document.title || '', gateLines.join('\\n'), bodyText.slice(0, 2500)].filter(Boolean).join('\\n');
    return {
      url: location.href,
      title: document.title || '',
      bodyText,
      gateSnapshot,
      selectors,
    };
  })()`;
}

async function inspectCdpPage(
  session: CdpSession,
  selectorFields: readonly CssSelectorExtractField[],
  targetId: string,
  startedAt: number,
): Promise<{ raw: RawObservation; preview: string }> {
  const evalRes = await session.send<{
    result?: { value?: PageInspectPayload };
    exceptionDetails?: { text?: string };
  }>('Runtime.evaluate', {
    expression: buildReadOnlyInspectExpression(selectorFields),
    returnByValue: true,
    awaitPromise: true,
  });

  if (evalRes.exceptionDetails) {
    throw new Error(`页面只读提取脚本异常：${evalRes.exceptionDetails.text ?? '未知错误'}`);
  }

  const payload = evalRes.result?.value;
  if (!payload) {
    throw new Error('页面只读提取未返回结果');
  }

  const gate = detectLoginGate({
    url: payload.url,
    snapshotText: payload.gateSnapshot,
  });
  if (gate.detected) {
    throw new RealtimeGateBlockedError(gate.kind, gate.reason, payload.url, targetId);
  }

  const bodyText = payload.bodyText ?? '';
  const raw: RawObservation = {
    text: bodyText,
    selectors: payload.selectors,
    meta: {
      status: 200,
      latencyMs: Math.max(0, Date.now() - startedAt),
      length: Buffer.byteLength(bodyText, 'utf8'),
      hash: createShortHash(bodyText),
      filename: payload.url,
      line: payload.title,
    },
    observedAt: Date.now(),
  };

  return {
    raw,
    preview: `${payload.title} (${payload.url})\n${bodyText.slice(0, 500)}`.trim(),
  };
}

function selectorFieldsOf(extract: RealtimeExtractSpec): CssSelectorExtractField[] {
  return extract.fields.filter((f): f is CssSelectorExtractField => f.kind === 'css_selector');
}

async function delayMs(ms: number): Promise<void> {
  if (ms <= 0) return;
  await new Promise<void>((resolve) => {
    const t = setTimeout(resolve, ms);
    t.unref?.();
  });
}

async function waitForPageReady(
  session: CdpSession,
  waitAfterLoadMs: number,
  maxWaitMs = 6_000,
): Promise<void> {
  const readyRes = await session
    .send<{ result?: { value?: string } }>('Runtime.evaluate', {
      expression: 'document.readyState',
      returnByValue: true,
    })
    .catch(() => undefined);
  if (readyRes?.result?.value !== 'complete') {
    await session.waitForEvent('Page.loadEventFired', maxWaitMs);
  }
  await delayMs(waitAfterLoadMs);
}

/** Opens a temporary CDP tab, waits for initial settle, inspects once, checks gates, and closes cleanly. */
export async function probeBrowserCdpOnce(
  source: BrowserCdpSourceSpec,
  extract: RealtimeExtractSpec,
  bridge: BrowserCdpObserverBridge,
  signal?: AbortSignal,
): Promise<{ raw: RawObservation; preview: string }> {
  if (!bridge.isEnabled()) {
    throw new Error('请先在设置中启用浏览器能力，并选择「托管浏览器」或「接管日常 Chrome (CDP)」模式');
  }
  if (bridge.isUrlBlocked(source.url)) {
    throw new Error(`目标网址在浏览器黑名单内：${source.url}`);
  }
  if (signal?.aborted) throw new Error('浏览器观测探测已取消');

  const leaseId = `probe-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  bridge.acquireObserverLease(leaseId);
  let target: BrowserCdpPageTarget | null = null;
  let session: CdpSession | null = null;

  try {
    target = await bridge.openCdpPageTarget(source.url, { launchManagedIfStopped: true });
    if (!target) {
      throw new Error(
        '无法打开受控浏览器观测标签页，请确认已启用「托管浏览器」或运行着开启 CDP 的 Chrome。',
      );
    }

    const startedAt = Date.now();
    session = await CdpSession.connect(target.webSocketDebuggerUrl, 8_000);
    await session.send('Page.enable');
    await session.send('Runtime.enable');

    await waitForPageReady(session, source.waitAfterLoadMs ?? 1_000, 6_000);
    if (signal?.aborted) throw new Error('浏览器观测探测已取消');

    return await inspectCdpPage(session, selectorFieldsOf(extract), target.id, startedAt);
  } finally {
    session?.close();
    if (target) {
      await bridge.closeCdpPageTarget(target.id).catch(() => false);
    }
    bridge.releaseObserverLease(leaseId);
  }
}

export interface BrowserCdpAdapterHandle extends RealtimeAdapterHandle {
  getTargetId: () => string | null;
}

/** Maintains a read-only dedicated CDP tab observer without contending for `agent-browser` worker locks. */
export function startBrowserCdpAdapter(
  flowId: string,
  source: BrowserCdpSourceSpec,
  extract: RealtimeExtractSpec,
  bridge: BrowserCdpObserverBridge,
  callbacks: RealtimeAdapterCallbacks,
): BrowserCdpAdapterHandle {
  const leaseId = `flow-${flowId}`;
  const selectorFields = selectorFieldsOf(extract);
  let stopped = false;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let target: BrowserCdpPageTarget | null = null;
  let session: CdpSession | null = null;
  let initialized = false;
  let consecutiveErrors = 0;

  bridge.acquireObserverLease(leaseId);

  const teardownConnection = async (closeTab: boolean) => {
    const s = session;
    session = null;
    s?.close();
    if (closeTab && target) {
      const id = target.id;
      target = null;
      await bridge.closeCdpPageTarget(id).catch(() => false);
    }
  };

  const scheduleNext = (ms: number) => {
    if (stopped) return;
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => {
      void pollOnce();
    }, ms);
    timer.unref?.();
  };

  const ensureSession = async (): Promise<BrowserCdpPageTarget> => {
    if (target && session) return target;
    if (!bridge.isEnabled()) {
      throw new Error('浏览器能力已禁用');
    }
    if (bridge.isUrlBlocked(source.url)) {
      throw new Error(`目标网址在浏览器黑名单内：${source.url}`);
    }

    const opened = await bridge.openCdpPageTarget(source.url, { launchManagedIfStopped: true });
    if (!opened) {
      throw new Error('无法连接托管 Chrome 或接管浏览器 CDP 端口');
    }
    target = opened;
    session = await CdpSession.connect(opened.webSocketDebuggerUrl, 8_000);
    await session.send('Page.enable');
    await session.send('Runtime.enable');
    await waitForPageReady(session, source.waitAfterLoadMs ?? 1_000, 6_000);
    initialized = true;
    return opened;
  };

  const pollOnce = async (): Promise<void> => {
    if (stopped) return;
    const startedAt = Date.now();
    try {
      const firstOpen = !target || !session;
      const activeTarget = await ensureSession();
      if (stopped) return;

      if (!firstOpen && initialized && source.reloadOnPoll !== false) {
        const loaded = session!.waitForEvent('Page.loadEventFired', 10_000);
        await session!.send('Page.reload', { ignoreCache: false });
        await loaded;
        await delayMs(source.waitAfterLoadMs ?? 800);
      }
      if (stopped) return;

      const { raw } = await inspectCdpPage(session!, selectorFields, activeTarget.id, startedAt);
      if (stopped) return;
      consecutiveErrors = 0;
      await callbacks.onObservation(raw);
      scheduleNext(source.intervalMs);
    } catch (err) {
      if (stopped) return;
      const error = err instanceof Error ? err : new Error(String(err));
      if (err instanceof RealtimeGateBlockedError) {
        await callbacks.onError(error);
        return;
      }
      await teardownConnection(true);
      consecutiveErrors += 1;
      await callbacks.onError(error);
      const backoffMs = Math.min(source.intervalMs * 2 ** Math.min(consecutiveErrors, 3), 5 * 60_000);
      scheduleNext(backoffMs);
    }
  };

  scheduleNext(0);

  return {
    getTargetId: () => target?.id ?? null,
    stop: async () => {
      stopped = true;
      if (timer) {
        clearTimeout(timer);
        timer = null;
      }
      await teardownConnection(true);
      bridge.releaseObserverLease(leaseId);
    },
  };
}

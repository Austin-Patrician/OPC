import type {
  RealtimeConditionExpr,
  RealtimeFlow,
  RealtimeFlowSpec,
  RealtimeSampleValue,
  RealtimeSourceSpec,
} from '@opc/shared/domain';

export type RealtimeFilter = 'all' | 'active' | 'attention' | 'paused' | 'finished';

export interface RealtimePresetTemplate {
  id: string;
  sourceKind: RealtimeSourceSpec['kind'];
  titleZh: string;
  titleEn: string;
  spec: RealtimeFlowSpec;
}

export const REALTIME_PRESETS: readonly RealtimePresetTemplate[] = [
  {
    id: 'http',
    sourceKind: 'http',
    titleZh: 'HTTP JSON 监控',
    titleEn: 'HTTP JSON',
    spec: {
      source: {
        kind: 'http',
        url: 'https://api.example.com/status',
        method: 'GET',
        intervalMs: 10_000,
      },
      extract: {
        fields: [
          { name: 'value', kind: 'json_path', path: '$.value', coerce: 'number' },
          { name: 'status', kind: 'meta', prop: 'status' },
        ],
      },
      evaluate: { op: 'gte', field: 'value', value: 100 },
      policy: { triggerMode: 'edge', cooldownMs: 60_000 },
      reaction: {
        mode: 'notify_and_analyze',
        urgency: 'normal',
        callbackInstruction: '结合当前采样说明触发原因与建议下一步。',
      },
    },
  },
  {
    id: 'websocket',
    sourceKind: 'websocket',
    titleZh: 'WebSocket 推流',
    titleEn: 'WebSocket',
    spec: {
      source: {
        kind: 'websocket',
        url: 'wss://stream.example.com/ws',
        subscribeMessages: ['{"type":"subscribe","channel":"ticker"}'],
      },
      extract: {
        fields: [{ name: 'price', kind: 'json_path', path: '$.price', coerce: 'number' }],
      },
      evaluate: { op: 'cross_below', field: 'price', threshold: 100, hysteresis: 1 },
      policy: { triggerMode: 'edge', cooldownMs: 60_000 },
      reaction: {
        mode: 'notify_and_analyze',
        urgency: 'high',
        callbackInstruction: '分析当前数值穿越阈值的上下文变化。',
      },
    },
  },
  {
    id: 'sse',
    sourceKind: 'sse',
    titleZh: 'SSE 事件流',
    titleEn: 'SSE Stream',
    spec: {
      source: {
        kind: 'sse',
        url: 'https://events.example.com/stream',
      },
      extract: {
        fields: [{ name: 'level', kind: 'json_path', path: '$.level', coerce: 'string' }],
      },
      evaluate: { op: 'eq', field: 'level', value: 'critical' },
      policy: { triggerMode: 'every_change' },
      reaction: {
        mode: 'notify_and_analyze',
        urgency: 'high',
        callbackInstruction: '评估严重事件载荷并归纳处置重点。',
      },
    },
  },
  {
    id: 'webhook',
    sourceKind: 'webhook',
    titleZh: 'Webhook 接收',
    titleEn: 'Webhook',
    spec: {
      source: {
        kind: 'webhook',
        pathKey: 'custom-signal',
      },
      extract: {
        fields: [{ name: 'message', kind: 'json_path', path: '$.message', coerce: 'string' }],
      },
      evaluate: { op: 'contains', field: 'message', needle: 'alert', caseSensitive: false },
      policy: { triggerMode: 'every_change' },
      reaction: {
        mode: 'notify_and_analyze',
        urgency: 'normal',
        callbackInstruction: '分析外部 Webhook 推入事件并整理行动建议。',
      },
    },
  },
  {
    id: 'fs',
    sourceKind: 'fs',
    titleZh: '本地日志增量',
    titleEn: 'Log Tail',
    spec: {
      source: {
        kind: 'fs',
        path: '/tmp/app.log',
        mode: 'file_tail',
      },
      extract: {
        fields: [{ name: 'line', kind: 'meta', prop: 'line' }],
      },
      evaluate: { op: 'contains', field: 'line', needle: 'ERROR', caseSensitive: false },
      policy: { triggerMode: 'every_change', cooldownMs: 30_000 },
      reaction: {
        mode: 'router_analyze',
        urgency: 'high',
        callbackInstruction: '分析新增日志异常并必要时派发排查任务。',
      },
    },
  },
  {
    id: 'browser_cdp',
    sourceKind: 'browser_cdp',
    titleZh: '受控网页观测',
    titleEn: 'Browser Page',
    spec: {
      source: {
        kind: 'browser_cdp',
        url: 'https://example.com',
        intervalMs: 30_000,
        reloadOnPoll: true,
      },
      extract: {
        fields: [{ name: 'statusText', kind: 'css_selector', selector: '.status-badge', mode: 'text', coerce: 'string' }],
      },
      evaluate: { op: 'changed', field: 'statusText' },
      policy: { triggerMode: 'every_change', cooldownMs: 15_000 },
      reaction: {
        mode: 'notify_and_analyze',
        urgency: 'high',
        focusBrowserOnTrigger: true,
        callbackInstruction: '页面关键状态已变更，请提醒用户接管查看。',
      },
    },
  },
];

export const POLL_INTERVAL_PRESETS_MS: Record<'http' | 'browser_cdp', readonly number[]> = {
  http: [5_000, 10_000, 30_000, 60_000, 300_000],
  browser_cdp: [15_000, 30_000, 60_000, 300_000],
};

export function formatIntervalShort(ms: number, locale: string): string {
  const isZh = locale.startsWith('zh');
  const sec = Math.max(1, Math.round(ms / 1000));
  if (sec < 60) return isZh ? `${sec}秒` : `${sec}s`;
  if (sec % 3600 === 0) {
    const hr = sec / 3600;
    return isZh ? `${hr}小时` : `${hr}h`;
  }
  if (sec % 60 === 0) {
    const min = sec / 60;
    return isZh ? `${min}分钟` : `${min}m`;
  }
  const min = (sec / 60).toFixed(1).replace(/\.0$/, '');
  return isZh ? `${min}分钟` : `${min}m`;
}

export function formatSourceCadence(source: RealtimeSourceSpec, locale: string): string {
  const isZh = locale.startsWith('zh');
  switch (source.kind) {
    case 'http':
    case 'browser_cdp': {
      const short = formatIntervalShort(source.intervalMs, locale);
      return isZh ? `每${short}` : `Every ${short}`;
    }
    case 'websocket':
    case 'sse':
      return isZh ? '实时推流' : 'Live stream';
    case 'webhook':
      return isZh ? '被动接收' : 'Inbound push';
    case 'fs':
      return isZh ? '文件监听' : 'File watch';
  }
}

export function formatSourceTarget(source: RealtimeSourceSpec): string {
  switch (source.kind) {
    case 'http':
    case 'websocket':
    case 'sse':
    case 'browser_cdp':
      return source.url;
    case 'fs':
      return source.path;
    case 'webhook':
      return `/hooks/${source.pathKey}`;
  }
}

export function formatSampleValue(
  val: RealtimeSampleValue,
  options: { compact?: boolean } = {},
): string {
  if (val === null) return '—';
  if (typeof val === 'boolean') return val ? 'true' : 'false';
  if (typeof val === 'number') {
    if (!Number.isFinite(val)) return '—';
    if (val === 0) return '0';
    const clean =
      Number.isInteger(val) || Math.abs(val) >= 1e12 ? val : Number(val.toPrecision(12));
    if (!options.compact || Number.isInteger(clean)) {
      return String(clean);
    }
    const abs = Math.abs(clean);
    if (abs >= 1) {
      return String(Number(clean.toFixed(4)));
    }
    if (abs >= 1e-4) {
      return String(Number(clean.toPrecision(4)));
    }
    return clean.toExponential(2);
  }
  if (options.compact && val.length > 40) {
    return `${val.slice(0, 39)}…`;
  }
  return val;
}

export function summarizeConditionExpr(expr: RealtimeConditionExpr): string {
  switch (expr.op) {
    case 'all':
      return `(${expr.conditions.map(summarizeConditionExpr).join(' AND ')})`;
    case 'any':
      return `(${expr.conditions.map(summarizeConditionExpr).join(' OR ')})`;
    case 'not':
      return `NOT (${summarizeConditionExpr(expr.condition)})`;
    case 'between':
      return `${expr.field} ∈ [${expr.min}, ${expr.max}]`;
    case 'cross_above':
      return `${expr.field} ↑ ${expr.threshold}`;
    case 'cross_below':
      return `${expr.field} ↓ ${expr.threshold}`;
    case 'window_delta':
      return `Δ${expr.field}(${Math.round(expr.windowMs / 1000)}s) ${expr.direction} ≥ ${expr.threshold}`;
    case 'window_pct_change':
      return `Δ%${expr.field}(${Math.round(expr.windowMs / 1000)}s) ${expr.direction} ≥ ${expr.threshold}%`;
    case 'changed':
      return `${expr.field} changed`;
    case 'transition':
      return `${expr.field}: ${expr.from === undefined ? '*' : String(expr.from)} → ${String(expr.to)}`;
    case 'contains':
      return `${expr.field} contains "${expr.needle}"`;
    case 'not_contains':
      return `${expr.field} !contains "${expr.needle}"`;
    case 'matches':
      return `${expr.field} ~ /${expr.pattern}/`;
    case 'silence':
      return `silence ≥ ${Math.round(expr.timeoutMs / 1000)}s`;
    default:
      return `${expr.field} ${expr.op} ${String(expr.value)}`;
  }
}

export function isAttentionOrErrorFlow(flow: Pick<RealtimeFlow, 'status'>): boolean {
  return flow.status === 'needs_attention' || flow.status === 'error';
}

export function isFinishedFlow(flow: Pick<RealtimeFlow, 'status'>): boolean {
  return flow.status === 'completed';
}

export function formatRelativeCheckedAt(at: number | null, nowMs: number, locale: string): string {
  if (!at) return '—';
  const diffSec = Math.max(0, Math.floor((nowMs - at) / 1000));
  const isZh = locale.startsWith('zh');
  if (diffSec < 10) return isZh ? '刚刚' : 'just now';
  if (diffSec < 60) return isZh ? `${diffSec} 秒前` : `${diffSec}s ago`;
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return isZh ? `${diffMin} 分钟前` : `${diffMin}m ago`;
  return new Date(at).toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' });
}

export function filterRealtimeFlows(
  flows: readonly RealtimeFlow[],
  filter: RealtimeFilter,
  query: string,
): RealtimeFlow[] {
  const q = query.trim().toLowerCase();
  return flows.filter((flow) => {
    if (filter === 'active' && flow.status !== 'active') return false;
    if (filter === 'attention' && !isAttentionOrErrorFlow(flow)) return false;
    if (filter === 'paused' && flow.status !== 'paused') return false;
    if (filter === 'finished' && !isFinishedFlow(flow)) return false;
    if (!q) return true;
    const haystack = [
      flow.title,
      flow.description ?? '',
      formatSourceTarget(flow.spec.source),
      summarizeConditionExpr(flow.spec.evaluate),
    ]
      .join(' ')
      .toLowerCase();
    return haystack.includes(q);
  });
}

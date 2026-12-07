import type {
  RealtimeActiveWindow,
  RealtimeConditionExpr,
  RealtimeFlowSpec,
  RealtimeSample,
} from '@opc/shared/domain';
import { isValidJsonPath, parseDerivedExpr } from './extractor';

export const MIN_HTTP_INTERVAL_MS = 3_000;
export const MIN_BROWSER_CDP_INTERVAL_MS = 15_000;
export const MAX_HTTP_INTERVAL_MS = 24 * 60 * 60_000;
export const MIN_HEARTBEAT_INTERVAL_MS = 5_000;
export const DEFAULT_MAX_ACTIVE_FLOWS = 20;
export const MAX_ACTIVE_BROWSER_CDP_FLOWS = 2;
export const MAX_HTTP_RESPONSE_BYTES = 1_048_576;
export const MAX_CONDITION_DEPTH = 8;
export const MAX_EXTRACT_FIELDS = 32;
export const MAX_WINDOW_MS = 7 * 24 * 60 * 60_000;

const IDENT_RE = /^[a-zA-Z_][a-zA-Z0-9_]*$/;
const WEBHOOK_PATH_KEY_RE = /^[a-zA-Z0-9][a-zA-Z0-9_-]{1,63}$/;
const RESERVED_FIELD_NAMES = new Set(['sample', 'prev', 'abs', 'min', 'max', 'round', 'pctDiff']);
const TIME_RE = /^(?:[01]\d|2[0-3]):[0-5]\d$/;

function assertValidUrl(raw: string, protocols: readonly string[], label: string): void {
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    throw new Error(`${label}不是合法 URL`);
  }
  if (!protocols.includes(parsed.protocol)) {
    throw new Error(`${label}仅支持 ${protocols.join(' / ')} 协议`);
  }
}

function assertValidFieldName(name: string, seen: Set<string>): void {
  if (!name || !IDENT_RE.test(name)) {
    throw new Error(`提取字段名 "${name}" 必须是字母或下划线开头的标识符`);
  }
  if (RESERVED_FIELD_NAMES.has(name)) {
    throw new Error(`提取字段名不能使用保留词 "${name}"`);
  }
  if (seen.has(name)) {
    throw new Error(`提取字段名重复："${name}"`);
  }
  seen.add(name);
}

function validateCondition(expr: RealtimeConditionExpr, depth: number): void {
  if (!expr || typeof expr !== 'object') throw new Error('评估条件无效');
  if (depth > MAX_CONDITION_DEPTH) {
    throw new Error(`条件嵌套层数超过上限（最多 ${MAX_CONDITION_DEPTH} 层）`);
  }

  switch (expr.op) {
    case 'all':
    case 'any':
      if (!Array.isArray(expr.conditions) || expr.conditions.length === 0) {
        throw new Error(`${expr.op} 组合条件至少需要一条子条件`);
      }
      for (const child of expr.conditions) validateCondition(child, depth + 1);
      return;
    case 'not':
      validateCondition(expr.condition, depth + 1);
      return;
    case 'eq':
    case 'neq':
    case 'gt':
    case 'gte':
    case 'lt':
    case 'lte':
      if (!expr.field.trim()) throw new Error('比较条件缺少 field');
      if (expr.op !== 'eq' && expr.op !== 'neq' && typeof expr.value === 'number' && !Number.isFinite(expr.value)) {
        throw new Error('比较条件的数值必须为有限数字');
      }
      return;
    case 'between':
      if (!expr.field.trim()) throw new Error('between 条件缺少 field');
      if (!Number.isFinite(expr.min) || !Number.isFinite(expr.max) || expr.min > expr.max) {
        throw new Error('between 条件的 min/max 范围无效');
      }
      return;
    case 'cross_above':
    case 'cross_below':
      if (!expr.field.trim()) throw new Error(`${expr.op} 条件缺少 field`);
      if (!Number.isFinite(expr.threshold)) throw new Error(`${expr.op} 阈值必须为有限数字`);
      if (expr.hysteresis !== undefined && (!Number.isFinite(expr.hysteresis) || expr.hysteresis < 0)) {
        throw new Error('hysteresis 滞回带宽不能为负数');
      }
      return;
    case 'window_delta':
    case 'window_pct_change':
      if (!expr.field.trim()) throw new Error(`${expr.op} 条件缺少 field`);
      if (!Number.isFinite(expr.windowMs) || expr.windowMs < 100 || expr.windowMs > MAX_WINDOW_MS) {
        throw new Error('时间窗口 windowMs 必须在 100ms 到 7 天之间');
      }
      if (!Number.isFinite(expr.threshold) || expr.threshold < 0) {
        throw new Error('窗口变化阈值 threshold 必须为非负有限数字');
      }
      if (!['up', 'down', 'either'].includes(expr.direction)) {
        throw new Error('窗口方向 direction 必须是 up / down / either');
      }
      return;
    case 'changed':
      if (!expr.field.trim()) throw new Error('changed 条件缺少 field');
      return;
    case 'transition':
      if (!expr.field.trim()) throw new Error('transition 条件缺少 field');
      if (expr.to === undefined) throw new Error('transition 条件缺少目标值 to');
      return;
    case 'contains':
    case 'not_contains':
      if (!expr.field.trim()) throw new Error(`${expr.op} 条件缺少 field`);
      if (typeof expr.needle !== 'string' || expr.needle.length === 0) {
        throw new Error(`${expr.op} 的匹配串 needle 不能为空`);
      }
      return;
    case 'matches':
      if (!expr.field.trim()) throw new Error('matches 条件缺少 field');
      try {
        new RegExp(expr.pattern, expr.flags);
      } catch (err) {
        throw new Error(`matches 正则无效：${err instanceof Error ? err.message : String(err)}`, {
          cause: err,
        });
      }
      return;
    case 'silence':
      if (!Number.isFinite(expr.timeoutMs) || expr.timeoutMs < 1_000 || expr.timeoutMs > MAX_WINDOW_MS) {
        throw new Error('silence 超时 timeoutMs 必须在 1000ms 到 7 天之间');
      }
      return;
    default:
      throw new Error(`不支持的条件操作符：${String((expr as { op?: unknown }).op)}`);
  }
}

function validateActiveWindow(win: RealtimeActiveWindow): void {
  if (!TIME_RE.test(win.start) || !TIME_RE.test(win.end)) {
    throw new Error('活跃时间窗口 start/end 必须使用 HH:mm 格式');
  }
  if (win.start === win.end) {
    throw new Error('活跃时间窗口 start 与 end 不能相同');
  }
  if (win.daysOfWeek) {
    if (
      !Array.isArray(win.daysOfWeek) ||
      win.daysOfWeek.length === 0 ||
      win.daysOfWeek.some((day) => !Number.isInteger(day) || day < 1 || day > 7)
    ) {
      throw new Error('活跃时间窗口 daysOfWeek 必须是 1 到 7 的整数数组');
    }
  }
}

/** Validates a generic `RealtimeFlowSpec` (guardrails, AST syntax, schedules, and reaction contract). */
export function validateRealtimeFlowSpec(spec: RealtimeFlowSpec): void {
  if (!spec || typeof spec !== 'object') throw new Error('实时工作流配置无效');
  const { source, extract, evaluate, policy, reaction } = spec;

  if (!source || typeof source !== 'object') throw new Error('缺少 source 数据源配置');
  if (source.kind === 'http') {
    assertValidUrl(source.url, ['http:', 'https:'], 'HTTP 数据源');
    if (
      !Number.isFinite(source.intervalMs) ||
      source.intervalMs < MIN_HTTP_INTERVAL_MS ||
      source.intervalMs > MAX_HTTP_INTERVAL_MS
    ) {
      throw new Error(`HTTP 轮询间隔必须在 ${MIN_HTTP_INTERVAL_MS}ms 到 ${MAX_HTTP_INTERVAL_MS}ms 之间`);
    }
    if (source.timeoutMs !== undefined && (!Number.isFinite(source.timeoutMs) || source.timeoutMs < 500 || source.timeoutMs > 60_000)) {
      throw new Error('HTTP 超时时间必须在 500ms 到 60000ms 之间');
    }
  } else if (source.kind === 'websocket') {
    assertValidUrl(source.url, ['ws:', 'wss:'], 'WebSocket 数据源');
    if (
      source.heartbeatIntervalMs !== undefined &&
      (!Number.isFinite(source.heartbeatIntervalMs) || source.heartbeatIntervalMs < MIN_HEARTBEAT_INTERVAL_MS)
    ) {
      throw new Error(`WebSocket 心跳间隔不能低于 ${MIN_HEARTBEAT_INTERVAL_MS}ms`);
    }
    if (source.reconnectBaseMs !== undefined && (!Number.isFinite(source.reconnectBaseMs) || source.reconnectBaseMs < 500)) {
      throw new Error('WebSocket 重连基数 reconnectBaseMs 不能低于 500ms');
    }
    if (
      source.reconnectMaxMs !== undefined &&
      (!Number.isFinite(source.reconnectMaxMs) || source.reconnectMaxMs < (source.reconnectBaseMs ?? 2_000))
    ) {
      throw new Error('WebSocket 最大重连间隔不能小于基数间隔');
    }
  } else if (source.kind === 'fs') {
    if (!source.path?.trim()) throw new Error('文件系统监听路径不能为空');
    if (source.mode !== 'dir_watch' && source.mode !== 'file_tail') {
      throw new Error('文件系统监听 mode 必须是 dir_watch 或 file_tail');
    }
  } else if (source.kind === 'sse') {
    assertValidUrl(source.url, ['http:', 'https:'], 'SSE 数据源');
    if (source.reconnectBaseMs !== undefined && (!Number.isFinite(source.reconnectBaseMs) || source.reconnectBaseMs < 500)) {
      throw new Error('SSE 重连基数 reconnectBaseMs 不能低于 500ms');
    }
    if (
      source.reconnectMaxMs !== undefined &&
      (!Number.isFinite(source.reconnectMaxMs) || source.reconnectMaxMs < (source.reconnectBaseMs ?? 2_000))
    ) {
      throw new Error('SSE 最大重连间隔不能小于基数间隔');
    }
  } else if (source.kind === 'webhook') {
    if (!WEBHOOK_PATH_KEY_RE.test(source.pathKey ?? '')) {
      throw new Error('Webhook pathKey 必须是 2–64 位字母、数字、下划线或连字符（且以字母/数字开头）');
    }
    if (source.secret !== undefined && source.secret.length > 256) {
      throw new Error('Webhook secret 长度不能超过 256 字符');
    }
  } else if (source.kind === 'browser_cdp') {
    assertValidUrl(source.url, ['http:', 'https:'], '浏览器观测目标');
    if (
      !Number.isFinite(source.intervalMs) ||
      source.intervalMs < MIN_BROWSER_CDP_INTERVAL_MS ||
      source.intervalMs > MAX_HTTP_INTERVAL_MS
    ) {
      throw new Error(
        `浏览器观测间隔必须在 ${MIN_BROWSER_CDP_INTERVAL_MS}ms 到 ${MAX_HTTP_INTERVAL_MS}ms 之间`,
      );
    }
    if (
      source.waitAfterLoadMs !== undefined &&
      (!Number.isFinite(source.waitAfterLoadMs) || source.waitAfterLoadMs < 0 || source.waitAfterLoadMs > 10_000)
    ) {
      throw new Error('browser_cdp waitAfterLoadMs 必须在 0ms 到 10000ms 之间');
    }
  } else {
    throw new Error(`不支持的数据源类型：${String((source as { kind?: unknown }).kind)}`);
  }

  if (!extract || !Array.isArray(extract.fields) || extract.fields.length === 0) {
    throw new Error('extract.fields 至少需要定义一个提取字段');
  }
  if (extract.fields.length + (extract.derived?.length ?? 0) > MAX_EXTRACT_FIELDS) {
    throw new Error(`提取字段与派生字段总数不能超过 ${MAX_EXTRACT_FIELDS} 个`);
  }

  const seenFields = new Set<string>();
  for (const field of extract.fields) {
    assertValidFieldName(field.name, seenFields);
    if (field.kind === 'json_path') {
      if (!isValidJsonPath(field.path)) {
        throw new Error(`字段 ${field.name} 的 JSONPath 无效：${field.path}`);
      }
    } else if (field.kind === 'regex') {
      try {
        new RegExp(field.pattern, field.flags);
      } catch (err) {
        throw new Error(
          `字段 ${field.name} 正则无效：${err instanceof Error ? err.message : String(err)}`,
          { cause: err },
        );
      }
    } else if (field.kind === 'css_selector') {
      if (!field.selector?.trim()) {
        throw new Error(`字段 ${field.name} 缺少 CSS 选择器`);
      }
      if (field.mode !== undefined && !['text', 'exists', 'count'].includes(field.mode)) {
        throw new Error(`字段 ${field.name} 的 selector mode 必须是 text / exists / count`);
      }
    } else if (field.kind === 'meta') {
      if (!['status', 'latencyMs', 'length', 'hash', 'filename', 'line'].includes(field.prop)) {
        throw new Error(`字段 ${field.name} 不支持的元数据属性：${String(field.prop)}`);
      }
    } else {
      throw new Error(`不支持的字段提取类型：${String((field as { kind?: unknown }).kind)}`);
    }
  }

  for (const derived of extract.derived ?? []) {
    assertValidFieldName(derived.name, seenFields);
    parseDerivedExpr(derived.expr);
  }

  validateCondition(evaluate, 1);

  if (policy) {
    if (policy.timezone) {
      try {
        new Intl.DateTimeFormat('en-US', { timeZone: policy.timezone });
      } catch {
        throw new Error(`无效的时区：${policy.timezone}`);
      }
    }
    for (const win of policy.activeWindows ?? []) {
      validateActiveWindow(win);
    }
    if (policy.startsAt !== undefined && (!Number.isSafeInteger(policy.startsAt) || policy.startsAt <= 0)) {
      throw new Error('startsAt 必须为正整数毫秒时间戳');
    }
    if (policy.expiresAt !== undefined && (!Number.isSafeInteger(policy.expiresAt) || policy.expiresAt <= 0)) {
      throw new Error('expiresAt 必须为正整数毫秒时间戳');
    }
    if (policy.startsAt !== undefined && policy.expiresAt !== undefined && policy.expiresAt <= policy.startsAt) {
      throw new Error('expiresAt 必须晚于 startsAt');
    }
    if (
      policy.consecutiveMatches !== undefined &&
      (!Number.isInteger(policy.consecutiveMatches) || policy.consecutiveMatches < 1 || policy.consecutiveMatches > 100)
    ) {
      throw new Error('consecutiveMatches 必须在 1 到 100 之间');
    }
    if (policy.cooldownMs !== undefined && (!Number.isInteger(policy.cooldownMs) || policy.cooldownMs < 0)) {
      throw new Error('cooldownMs 不能为负数');
    }
    if (policy.maxTriggers !== undefined && (!Number.isInteger(policy.maxTriggers) || policy.maxTriggers < 1)) {
      throw new Error('maxTriggers 必须为正整数');
    }
    if (
      policy.maxConsecutiveErrors !== undefined &&
      (!Number.isInteger(policy.maxConsecutiveErrors) || policy.maxConsecutiveErrors < 1 || policy.maxConsecutiveErrors > 100)
    ) {
      throw new Error('maxConsecutiveErrors 必须在 1 到 100 之间');
    }
  }

  if (!reaction || !['notify_direct', 'router_analyze', 'notify_and_analyze'].includes(reaction.mode)) {
    throw new Error('reaction.mode 必须是 notify_direct / router_analyze / notify_and_analyze');
  }
  if (reaction.urgency !== undefined && reaction.urgency !== 'normal' && reaction.urgency !== 'high') {
    throw new Error('reaction.urgency 必须是 normal 或 high');
  }
}

/** Formats safe template placeholders like `{{sample.price}}`, `{{prev.price}}`, `{{flow.title}}`, `{{reasons}}`. */
export function renderRealtimeTemplate(
  template: string,
  ctx: {
    flowTitle: string;
    sample: RealtimeSample;
    prevSample: RealtimeSample | null;
    reasons: readonly string[];
  },
): string {
  return template.replace(/\{\{\s*([a-zA-Z0-9_.]+)\s*\}\}/g, (_whole, token: string) => {
    if (token === 'flow.title') return ctx.flowTitle;
    if (token === 'reasons') return ctx.reasons.join('；');
    if (token.startsWith('sample.')) {
      const key = token.slice('sample.'.length);
      const val = ctx.sample[key];
      return val === undefined || val === null ? '-' : String(val);
    }
    if (token.startsWith('prev.')) {
      const key = token.slice('prev.'.length);
      const val = ctx.prevSample?.[key];
      return val === undefined || val === null ? '-' : String(val);
    }
    return '-';
  });
}

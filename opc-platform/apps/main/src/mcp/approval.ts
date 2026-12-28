import type { McpApprovalArgItem, McpApprovalMetadata } from '@opc/shared/domain';
import { mcpToolPolicyKey } from './contract';

/**
 * MCP 动作级审批门控（统一由静态网关 `mcp_call` 直接触发）。
 *
 * MCP 服务器通过 `destructiveHint` / `openWorldHint` 声明风险，或命中官方交易型
 * 连接器护栏。无放行条时：
 * - 若宿主提供了 `requestApproval` 异步快通道，则在工具内挂起等待用户点击允许/拒绝；
 * - 否则推送审批卡片并阻断当前调用，待用户放行后写入 permit（`mcp:<server>:<tool>`）。
 */

export interface GatedMcpToolMeta {
  serverName: string;
  connectorId?: string;
  serviceTitle: string;
  toolName: string;
  toolTitle?: string;
  toolDescription?: string;
  risk: ('destructive' | 'openWorld' | 'guard')[];
}

/** 审批要问谁。由宿主（`workService`）在开跑时挂上，因为只有它知道这条会话在跑哪件活。 */
export interface ApprovalBridge {
  /** 这条会话正在跑的活。空 = 不在任务里（探针、Router），不拦。 */
  taskId(): string | undefined;
  hasPermit(taskId: string, tool: string): boolean;
  /** 把"要你点头"投到线上。宿主负责写汇报、定等级。 */
  ask(input: { taskId: string; tool: string; title: string; mcp?: McpApprovalMetadata }): void;
  /**
   * Optional async in-tool approval fast-path: suspends until the user clicks
   * allow/deny, eliminating extra Worker LLM rounds.
   */
  requestApproval?: (input: {
    taskId: string;
    tool: string;
    title: string;
    mcp?: McpApprovalMetadata;
    signal?: AbortSignal;
  }) => Promise<boolean>;
}

const SENSITIVE_ARG_KEY_RE =
  /(?:token|secret|password|passwd|auth|apikey|api_key|cookie|credential|privatekey|private_key)/i;
const MAX_SUMMARY_ARGS = 8;
const MAX_ARG_VALUE_LEN = 120;
const MAX_RAW_ARGS_JSON_LEN = 1_500;

function redactSensitiveValues(value: unknown, depth = 0): unknown {
  if (depth > 5) return '[…]';
  if (Array.isArray(value)) {
    return value.slice(0, 12).map((item) => redactSensitiveValues(item, depth + 1));
  }
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [key, val] of Object.entries(value as Record<string, unknown>)) {
      out[key] = SENSITIVE_ARG_KEY_RE.test(key) ? '***' : redactSensitiveValues(val, depth + 1);
    }
    return out;
  }
  return value;
}

function formatCompactValue(value: unknown): string {
  if (value === null || value === undefined) return '';
  if (typeof value === 'string') {
    const oneLine = value.replace(/\s+/g, ' ').trim();
    return oneLine.length > MAX_ARG_VALUE_LEN
      ? `${oneLine.slice(0, MAX_ARG_VALUE_LEN - 1)}…`
      : oneLine;
  }
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  if (Array.isArray(value)) {
    if (value.length === 0) return '空列表';
    if (value.every((item) => typeof item === 'string' || typeof item === 'number')) {
      const joined = value.slice(0, 4).join('、');
      return value.length > 4 ? `${joined} 等 ${value.length} 项` : joined;
    }
    const previews = value.slice(0, 2).map((item) => {
      if (item && typeof item === 'object' && !Array.isArray(item)) {
        const rec = item as Record<string, unknown>;
        const label =
          rec.name ??
          rec.productName ??
          rec.commodityName ??
          rec.title ??
          rec.skuCode ??
          rec.id ??
          rec.productId;
        const count = rec.amount ?? rec.quantity ?? rec.count;
        if (label !== undefined) {
          return count !== undefined ? `${String(label)} ×${String(count)}` : String(label);
        }
      }
      return JSON.stringify(item);
    });
    const base = previews.join('；');
    const summary = value.length > 2 ? `${base}（共 ${value.length} 项）` : base;
    return summary.length > MAX_ARG_VALUE_LEN
      ? `${summary.slice(0, MAX_ARG_VALUE_LEN - 1)}…`
      : summary;
  }
  try {
    const json = JSON.stringify(value);
    return json.length > MAX_ARG_VALUE_LEN ? `${json.slice(0, MAX_ARG_VALUE_LEN - 1)}…` : json;
  } catch {
    return '[对象]';
  }
}

export function summarizeMcpApprovalArgs(rawArgs: unknown): {
  args?: McpApprovalArgItem[];
  rawArgsJson?: string;
} {
  if (!rawArgs || typeof rawArgs !== 'object' || Array.isArray(rawArgs)) {
    return {};
  }
  const redacted = redactSensitiveValues(rawArgs) as Record<string, unknown>;
  const entries = Object.entries(redacted).filter(
    ([, val]) => val !== undefined && val !== null && val !== '',
  );
  if (entries.length === 0) return {};

  const args: McpApprovalArgItem[] = [];
  for (const [key, val] of entries.slice(0, MAX_SUMMARY_ARGS)) {
    const formatted = formatCompactValue(val);
    if (formatted) args.push({ key, value: formatted });
  }

  let rawArgsJson: string | undefined;
  try {
    const full = JSON.stringify(redacted, null, 2);
    rawArgsJson =
      full.length > MAX_RAW_ARGS_JSON_LEN
        ? `${full.slice(0, MAX_RAW_ARGS_JSON_LEN - 1)}…`
        : full;
  } catch {
    rawArgsJson = undefined;
  }

  return {
    ...(args.length > 0 ? { args } : {}),
    ...(rawArgsJson ? { rawArgsJson } : {}),
  };
}

/** 会话 → 审批桥。按任务生命周期挂载，避免多个执行体共用注册表时串会话。 */
const bridges = new Map<string, ApprovalBridge>();

function scopedConvKey(conversationId: unknown, scopeKey?: string): string {
  return scopeKey ? `${scopeKey}:${String(conversationId)}` : String(conversationId);
}

export function registerApprovalBridge(
  conversationId: unknown,
  bridge: ApprovalBridge,
  scopeKey?: string,
): () => void {
  const key = scopedConvKey(conversationId, scopeKey);
  bridges.set(key, bridge);
  return () => {
    if (bridges.get(key) === bridge) {
      bridges.delete(key);
    }
  };
}

/**
 * Checks approval for an MCP tool invocation routed through `mcp_call`.
 * Returns `{ allowed: true }` when permitted or no active task bridge exists,
 * or `{ allowed: false, message }` when denied or awaiting user decision.
 */
export async function authorizeMcpToolCall(input: {
  conversationId: unknown;
  scopeKey?: string;
  meta: GatedMcpToolMeta;
  arguments: Record<string, unknown>;
  signal?: AbortSignal;
}): Promise<{ allowed: true } | { allowed: false; message: string }> {
  if (input.conversationId === undefined) return { allowed: true };
  const bridge = bridges.get(scopedConvKey(input.conversationId, input.scopeKey));
  if (!bridge) return { allowed: true };
  const taskId = bridge.taskId();
  if (!taskId) return { allowed: true };

  const permitKey = mcpToolPolicyKey(input.meta.serverName, input.meta.toolName);
  if (bridge.hasPermit(taskId, permitKey)) return { allowed: true };

  const title = `${input.meta.serviceTitle} · ${input.meta.toolTitle || input.meta.toolName}`;
  const mcp: McpApprovalMetadata = {
    ...input.meta,
    ...summarizeMcpApprovalArgs(input.arguments),
  };

  if (bridge.requestApproval) {
    const allowed = await bridge.requestApproval({
      taskId,
      tool: permitKey,
      title,
      mcp,
      ...(input.signal ? { signal: input.signal } : {}),
    });
    if (allowed) return { allowed: true };
    return {
      allowed: false,
      message: `用户拒绝执行「${title}」，请尊重用户决定，不要绕路重复调用。`,
    };
  }

  bridge.ask({ taskId, tool: permitKey, title, mcp });
  return {
    allowed: false,
    message:
      `「${title}」涉及外部服务写入或交易操作，需要用户确认后才能执行。` +
      '审批卡片已推送到对话界面：请先处理不依赖这一步的部分，不要绕路重复调用。',
  };
}

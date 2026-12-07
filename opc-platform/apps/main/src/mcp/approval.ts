import {
  hook,
  ToolTask,
  type HookApi,
  type HookRegistration,
  type ToolHookCall,
} from '@earendil-works/pi-durable';
import type { McpApprovalArgItem, McpApprovalMetadata } from '@opc/shared/domain';

/**
 * 动作级审批（M3）。
 *
 * 前面几件都不是"要不要拦"的问题：MCP 服务器会自己声明 `destructiveHint` /
 * `openWorldHint`——**这是它说的话，不是我们猜的**。缺的是"停下来等人点头"那条路。
 *
 * 形状定下来是这样：
 *
 * ```
 * beforeTool 看到要审批的工具、没有放行条
 *   → 写一条 approval 审计记录，并推送 Router 聊天卡片
 *   → 这次调用被拦，模型收到一句"已经问到队列里了"
 * 你在聊天卡片上按「允许」
 *   → 落一张放行条（这件活 × 这个工具）
 *   → 回答也插进它正在跑的会话："他批准了，你可以重试"
 * 它重试 → 放行条在 → 通过
 * ```
 *
 * 一个判断：**拦住之后必须由系统去问，不能指望模型记得请示。** 模型被拦之后最常见的
 * 反应是换个做法继续，而不是回头报告"我被拦了"——那条"我卡住了"的话如果只写在工具
 * 返回里，你就永远看不到。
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
   * Optional async in-tool approval fast-path: suspends the `beforeTool` hook
   * until the user clicks allow/deny, eliminating extra Worker LLM rounds.
   */
  requestApproval?: (input: {
    taskId: string;
    tool: string;
    title: string;
    mcp?: McpApprovalMetadata;
    signal?: AbortSignal;
  }) => Promise<boolean>;
}

const SENSITIVE_ARG_KEY_RE = /(?:token|secret|password|passwd|auth|apikey|api_key|cookie|credential|privatekey|private_key)/i;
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
    return oneLine.length > MAX_ARG_VALUE_LEN ? `${oneLine.slice(0, MAX_ARG_VALUE_LEN - 1)}…` : oneLine;
  }
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  if (Array.isArray(value)) {
    if (value.length === 0) return '空列表';
    if (value.every((item) => typeof item === 'string' || typeof item === 'number')) {
      const joined = value.slice(0, 4).join('、');
      return value.length > 4 ? `${joined} 等 ${value.length} 项` : joined;
    }
    // Summarize structured arrays (e.g. productList items with name/skuCode/amount).
    const previews = value.slice(0, 2).map((item) => {
      if (item && typeof item === 'object' && !Array.isArray(item)) {
        const rec = item as Record<string, unknown>;
        const label = rec.name ?? rec.productName ?? rec.commodityName ?? rec.title ?? rec.skuCode ?? rec.id ?? rec.productId;
        const count = rec.amount ?? rec.quantity ?? rec.count;
        if (label !== undefined) {
          return count !== undefined ? `${String(label)} ×${String(count)}` : String(label);
        }
      }
      return JSON.stringify(item);
    });
    const base = previews.join('；');
    const summary = value.length > 2 ? `${base}（共 ${value.length} 项）` : base;
    return summary.length > MAX_ARG_VALUE_LEN ? `${summary.slice(0, MAX_ARG_VALUE_LEN - 1)}…` : summary;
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

/**
 * 会话 → 桥。和 `opc.trace` 是同一个理由：hook 是按扩展装的，桥是**按任务**的。
 */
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
 * 造那条 hook。
 *
 * `gated` 是「工具名 → 结构化元数据或人类可读标题」，只在需要审批的工具上出现。空表就不装 hook
 * ——没有要拦的东西时，多一个每次调用都跑的监听没有意义。
 */
export function approvalHook(
  gated: ReadonlyMap<string, GatedMcpToolMeta | string>,
  scopeKey?: string,
): HookRegistration | null {
  if (gated.size === 0) return null;

  return hook(ToolTask, {
    beforeTool: (call: ToolHookCall, api: HookApi, context) => {
      const entry = gated.get(call.name);
      if (!entry) return undefined;

      const bridge = bridges.get(scopedConvKey(api.conversationId, scopeKey));
      if (!bridge) return undefined;
      const taskId = bridge.taskId();
      if (!taskId) return undefined;
      if (bridge.hasPermit(taskId, call.name)) return undefined;

      const title =
        typeof entry === 'string'
          ? entry
          : `${entry.serviceTitle} · ${entry.toolTitle || entry.toolName}`;

      const mcp: McpApprovalMetadata | undefined =
        typeof entry === 'string'
          ? undefined
          : {
              ...entry,
              ...summarizeMcpApprovalArgs(call.arguments),
            };

      if (bridge.requestApproval) {
        const signal = (context as { abortSignal?: AbortSignal } | undefined)?.abortSignal;
        return bridge
          .requestApproval({
            taskId,
            tool: call.name,
            title,
            ...(mcp ? { mcp } : {}),
            ...(signal ? { signal } : {}),
          })
          .then((allowed) =>
            allowed
              ? undefined
              : {
                  block:
                    `用户拒绝执行「${title}」，请尊重用户决定，不要绕路重复调用。`,
                },
          );
      }

      bridge.ask({ taskId, tool: call.name, title, ...(mcp ? { mcp } : {}) });
      return {
        block:
          `「${title}」涉及外部服务写入或交易操作，需要用户确认后才能执行。` +
          '审批卡片已推送到对话界面：请先处理不依赖这一步的部分，不要绕路重复调用。',
      };
    },
  }) as HookRegistration;
}

/** 用例用：把 hook 当普通函数驱动，不必开一个真 harness。 */
export function driveApproval(
  registration: HookRegistration,
  call: ToolHookCall,
  conversationId: string,
): { block?: string } | undefined {
  const handlers = registration.handlers as {
    beforeTool?: (call: ToolHookCall, api: HookApi) => { block?: string } | undefined;
  };
  return handlers.beforeTool?.(call, { conversationId } as unknown as HookApi);
}

/** 用例用：驱动异步工具内审批快速通道。 */
export async function driveApprovalAsync(
  registration: HookRegistration,
  call: ToolHookCall,
  conversationId: string,
): Promise<{ block?: string } | undefined> {
  const handlers = registration.handlers as {
    beforeTool?: (
      call: ToolHookCall,
      api: HookApi,
    ) => { block?: string } | undefined | Promise<{ block?: string } | undefined>;
  };
  return handlers.beforeTool?.(call, { conversationId } as unknown as HookApi);
}

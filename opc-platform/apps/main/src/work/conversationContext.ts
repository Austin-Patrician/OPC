import type { UsageState } from '@earendil-works/pi-durable';

/**
 * Active task metadata bound to one `(scopeKey, conversationId)` execution slot.
 *
 * Inside a shared pooled Worker Harness, multiple independent threads run
 * concurrently on distinct conversations within the same SQLite/Registry
 * instance. Every tool and hook resolves its owning task, thread, worker, and
 * workspace strictly from `api.conversationId` through this registry instead
 * of a single per-worker mutable slot.
 */
export interface ActiveConversationContext {
  taskId: string;
  threadId?: string;
  workerId: string;
  ownerId: string;
  workspaceDir: string;
  isSubagent?: boolean;
}

const activeContexts = new Map<string, ActiveConversationContext>();
const subagentUsageByTask = new Map<string, UsageState[]>();

function scopedConvKey(scopeKey: string | undefined, conversationId: unknown): string {
  const id = String(conversationId);
  return scopeKey ? `${scopeKey}:${id}` : id;
}

/** Binds a live conversation (or subagent conversation) to its owning task context. */
export function registerConversationContext(
  scopeKey: string | undefined,
  conversationId: unknown,
  ctx: ActiveConversationContext,
): () => void {
  const key = scopedConvKey(scopeKey, conversationId);
  activeContexts.set(key, ctx);
  return () => {
    if (activeContexts.get(key) === ctx) {
      activeContexts.delete(key);
    }
  };
}

/** Looks up the active task metadata for `(scopeKey, conversationId)`. */
export function getConversationContext(
  scopeKey: string | undefined,
  conversationId: unknown,
): ActiveConversationContext | undefined {
  if (conversationId === undefined || conversationId === null) return undefined;
  return activeContexts.get(scopedConvKey(scopeKey, conversationId));
}

/**
 * Resolves the owning taskId for a tool/hook invocation.
 * Prefers `(scopeKey, conversationId)` when present; falls back to `fallback()`
 * only for unit tests or legacy single-task invocations that omit `conversationId`.
 */
export function resolveTaskIdForConversation(
  scopeKey: string | undefined,
  conversationId: unknown,
  fallback?: () => string | undefined,
): string | undefined {
  const bound = getConversationContext(scopeKey, conversationId);
  if (bound) return bound.taskId;
  return fallback?.();
}

/** Records a completed child subagent's own `UsageDoc` snapshot against its parent task. */
export function recordSubagentUsage(taskId: string, usage: UsageState): void {
  const list = subagentUsageByTask.get(taskId);
  if (list) list.push(usage);
  else subagentUsageByTask.set(taskId, [usage]);
}

/** Drains and returns all recorded subagent usage snapshots for `taskId`. */
export function consumeSubagentUsage(taskId: string): UsageState[] {
  const list = subagentUsageByTask.get(taskId);
  if (!list) return [];
  subagentUsageByTask.delete(taskId);
  return list;
}

/** Clears any pending subagent usage snapshots for `taskId` (e.g. on error/abort). */
export function clearSubagentUsage(taskId: string): void {
  subagentUsageByTask.delete(taskId);
}

/** Resets all in-memory mappings (unit tests only). */
export function resetConversationContextState(): void {
  activeContexts.clear();
  subagentUsageByTask.clear();
}

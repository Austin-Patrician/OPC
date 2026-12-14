import { defineExtension, GenerationTask, hook, type Extension } from '@earendil-works/pi-durable';
import type { AssistantMessage } from '@earendil-works/pi-ai';

/**
 * Normalizes non-compliant OpenAI-compatible provider responses where the stream
 * emitted valid `tool_calls` blocks yet closed with `finish_reason: "stop"`
 * instead of `"tool_calls"`.
 *
 * Without this correction, `pi-durable`'s generation loop requires
 * `message.stopReason === "toolUse"` before entering `startToolRound`, so valid
 * tool calls (including Router's `reply_to_user`) would be silently skipped.
 *
 * Intentionally leaves `length` (potentially truncated JSON args), `error`, and
 * `aborted` untouched.
 */
export function normalizeToolCallStopReason(message: AssistantMessage): boolean {
  if (message.stopReason !== 'stop') return false;
  if (!Array.isArray(message.content)) return false;

  const toolNames: string[] = [];
  for (const block of message.content) {
    if (
      block &&
      typeof block === 'object' &&
      block.type === 'toolCall' &&
      typeof block.id === 'string' &&
      block.id.trim().length > 0 &&
      typeof block.name === 'string' &&
      block.name.trim().length > 0
    ) {
      toolNames.push(block.name);
    }
  }
  if (toolNames.length === 0) return false;

  message.stopReason = 'toolUse';
  return true;
}

const COMPAT_WARN_SUMMARY_INTERVAL = 25;
const compatHitCounts = new Map<string, number>();

/** Resets per-model log throttling counters (for unit tests). */
export function resetToolCallCompatLogState(): void {
  compatHitCounts.clear();
}

/**
 * `GenerationTask.afterResponse` hook (runs right before `pi-durable` classifies
 * tool rounds vs final answers) that recovers from providers emitting
 * `finish_reason: "stop"` alongside `tool_calls`.
 *
 * Logs once on first occurrence per `provider/model` and periodically summarizes
 * every 25 occurrences so persistently non-compliant upstream gateways do not
 * flood backend logs.
 */
export function toolCallStopReasonCompatHook() {
  return hook(GenerationTask, {
    afterResponse: (message: AssistantMessage) => {
      if (!normalizeToolCallStopReason(message)) return;
      const modelKey = `${message.provider}/${message.model}`;
      const count = (compatHitCounts.get(modelKey) ?? 0) + 1;
      compatHitCounts.set(modelKey, count);

      const names = message.content
        .filter((block) => block.type === 'toolCall')
        .map((block) => block.name)
        .join(', ');

      if (count === 1) {
        console.warn(
          `[model-compat] ${modelKey} 返回 finish_reason="stop" 但包含 toolCall(${names})，已修正 stopReason 为 toolUse（上游协议不规范；后续同模型修正将每 ${COMPAT_WARN_SUMMARY_INTERVAL} 次汇总记录）`,
        );
      } else if (count % COMPAT_WARN_SUMMARY_INTERVAL === 0) {
        console.warn(
          `[model-compat] ${modelKey} 累计已修正 ${count} 次 finish_reason="stop" 附带 toolCall 的上游协议异常（最近一次：${names}）`,
        );
      }
    },
  });
}

/**
 * Installs `toolCallStopReasonCompatHook()` as a standalone extension for harnesses
 * like Router that do not mount `opc.work`.
 */
export function createToolCallStopReasonCompatExtension(): Extension {
  return defineExtension({
    name: 'opc.tool-call-stop-reason-compat',
    hooks: [toolCallStopReasonCompatHook()],
  });
}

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

/**
 * `GenerationTask.afterResponse` hook (runs right before `pi-durable` classifies
 * tool rounds vs final answers) that recovers from providers emitting
 * `finish_reason: "stop"` alongside `tool_calls`.
 */
export function toolCallStopReasonCompatHook() {
  return hook(GenerationTask, {
    afterResponse: (message: AssistantMessage) => {
      if (!normalizeToolCallStopReason(message)) return;
      const names = message.content
        .filter((block) => block.type === 'toolCall')
        .map((block) => block.name)
        .join(', ');
      console.warn(
        `[model-compat] ${message.provider}/${message.model} 返回 finish_reason="stop" 但包含 toolCall(${names})，已修正 stopReason 为 toolUse`,
      );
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

import { defineExtension, defineTool } from '@earendil-works/pi-durable';
import { Type } from 'typebox';
import type { SubtaskDraft, TaskError, WorkTask } from '@opc/shared/domain';

export interface DecomposeToolDeps {
  requesterId: string | ((conversationId?: unknown) => string);
  /** Resolved per call: the harness is cached per executor, tasks are not. */
  parentTaskId: (conversationId?: unknown) => string | undefined;
  decompose: (
    parentTaskId: string,
    requesterId: string,
    subtasks: readonly SubtaskDraft[],
  ) => { ok: true; created: WorkTask[] } | { ok: false; error: TaskError };
}

/**
 * `decompose_task`: how one executor hands part of the work to another.
 *
 * The tool only proposes; the host enforces depth, fan-out, budget conservation
 * and "not yourself", then creates ordinary child tasks (same loop, acceptance
 * and budget as user-dispatched work).
 */
export function createDecomposeToolExtension(deps: DecomposeToolDeps) {
  return defineExtension({
    name: 'opc.decompose',
    tools: [
      defineTool({
        name: 'decompose_task',
        description:
          'Split your task into subtasks assigned to other executors in this company. Each subtask specifies its objective, optional delivery mode ("text" by default or "files"), and an estimated token budget that fits inside your task.',
        parameters: Type.Object({
          subtasks: Type.Array(
            Type.Object({
              title: Type.String(),
              objective: Type.String({ description: 'Subtask goal and requirements.' }),
              delivery: Type.Optional(
                Type.Union([Type.Literal('text'), Type.Literal('files')], {
                  description: 'Delivery form: "text" (default) or "files".',
                }),
              ),
              expected_files: Type.Optional(
                Type.Array(Type.String(), {
                  minItems: 1,
                  description: 'Optional expected deliverable descriptions/names when delivery="files".',
                }),
              ),
              acceptance: Type.Optional(
                Type.Object({
                  command: Type.Array(Type.String(), { minItems: 1 }),
                  template: Type.Optional(
                    Type.Union([
                      Type.Literal('http-ok'),
                      Type.Literal('node-test'),
                      Type.Literal('image-200'),
                      Type.Literal('review-verdict'),
                    ]),
                  ),
                }),
              ),
              assigneeId: Type.String({ description: 'id of a direct report' }),
              estTokens: Type.Number({ minimum: 100 }),
              acceptanceTemplate: Type.Optional(
                Type.Union([Type.Literal('http-ok'), Type.Literal('node-test'), Type.Literal('image-200'), Type.Literal('review-verdict')]),
              ),
            }),
            { minItems: 1, maxItems: 8 },
          ),
        }),
        execute: async (args, api) => {
          const convId = api?.conversationId;
          const parentTaskId = convId !== undefined ? deps.parentTaskId(convId) : deps.parentTaskId();
          if (!parentTaskId) {
            return {
              isError: true,
              output: [{ type: 'text' as const, text: '当前没有可拆解的任务' }],
            };
          }
          const requesterId =
            typeof deps.requesterId === 'function'
              ? (convId !== undefined ? deps.requesterId(convId) : deps.requesterId())
              : deps.requesterId;
          const drafts: SubtaskDraft[] = args.subtasks.map((item) => ({
            title: item.title,
            contract: {
              objective: item.objective,
              delivery: item.delivery ?? 'text',
              ...(item.expected_files?.length ? { expectedFiles: item.expected_files } : {}),
              ...(item.acceptance ? { acceptance: item.acceptance } : {}),
            },
            assigneeId: item.assigneeId,
            estTokens: item.estTokens,
            ...(item.acceptanceTemplate ? { acceptanceTemplate: item.acceptanceTemplate } : {}),
          }));
          const result = deps.decompose(parentTaskId, requesterId, drafts);
          if (!result.ok) {
            return {
              isError: true,
              output: [{ type: 'text' as const, text: `拆解被拒绝：${result.error.message}` }],
            };
          }

          const list = result.created.map((task) => `${task.assigneeName}: ${task.title}`).join('\n');
          return {
            output: [
              {
                type: 'text' as const,
                text: `已创建 ${result.created.length} 个子任务：\n${list}`,
              },
            ],
            details: { ids: result.created.map((task) => task.id) },
          };
        },
      }),
    ],
  });
}

import fs from 'node:fs';
import { Type } from 'typebox';
import { defineExtension, defineTool, type ToolExecutionResult } from '@earendil-works/pi-durable';
import { normalizeWorkspaceRelPath, resolveWithin, WORKSPACE_INPUTS_DIR } from './workspace';

export interface PublishArtifactEntry {
  relPath: string;
  absolutePath: string;
  bytes: number;
  title?: string;
}

export interface PublishArtifactToolDeps {
  taskId: (conversationId?: unknown) => string | undefined;
  workspaceDir: (conversationId?: unknown) => string | undefined;
  publish: (
    taskId: string,
    files: readonly PublishArtifactEntry[],
    options?: { replace?: boolean },
  ) => void | Promise<void>;
}

function fail(text: string): ToolExecutionResult {
  return { isError: true, output: [{ type: 'text', text }] };
}

/**
 * `publish_artifact`: the Worker's explicit deliverable publication protocol.
 *
 * Workspace files created via `write` / `bash` / `browser` stay private by default.
 * Only files explicitly published via `publish_artifact` (or dedicated media tools
 * with `publish !== false`) enter `task.artifacts`, Router reports, chat cards, and
 * the Library.
 */
export function createPublishArtifactToolExtension(deps: PublishArtifactToolDeps) {
  return defineExtension({
    name: 'opc.publish-artifact',
    tools: [
      defineTool({
        name: 'publish_artifact',
        description:
          'Publish one or more finished deliverable files from your workspace to the user and the Library. ' +
          'Workspace scripts, intermediate data, and drafts stay private unless published here. ' +
          'Only publish final user-facing files (e.g. PPTX, PDF, DOCX, XLSX, CSV, HTML, images, code, or a requested Markdown document). ' +
          'Set replace=true when replacing earlier published assets (for example, publishing only the final compiled PPTX instead of intermediate slide images).',
        parameters: Type.Object({
          files: Type.Array(
            Type.Object({
              path: Type.String({
                description: 'Workspace-relative POSIX path to an existing non-empty deliverable file (e.g. output/deck.pptx).',
              }),
              title: Type.Optional(
                Type.String({
                  description: 'Optional short human-readable title for the published file.',
                }),
              ),
            }),
            { minItems: 1, description: 'List of final deliverable files to publish.' },
          ),
          replace: Type.Optional(
            Type.Boolean({
              description: 'When true, replaces any previously published artifacts on this task with this list.',
            }),
          ),
        }),
        execute: async (args, api): Promise<ToolExecutionResult> => {
          const convId = api?.conversationId;
          const taskId = deps.taskId(convId);
          if (!taskId) return fail('当前没有可发布交付物的活动任务');
          const workspaceDir = deps.workspaceDir(convId);
          if (!workspaceDir) return fail('当前任务工作区不可用，无法发布交付物');

          const validated: PublishArtifactEntry[] = [];
          const seen = new Set<string>();

          for (const item of args.files) {
            const relPath = normalizeWorkspaceRelPath(item.path);
            if (!relPath) return fail('交付文件路径不能为空');
            const firstSeg = relPath.split('/')[0]?.toLowerCase() ?? '';
            if (firstSeg === WORKSPACE_INPUTS_DIR) {
              return fail(`不能将用户上传的原始输入文件作为交付物发布：${relPath}`);
            }

            let absolutePath: string;
            try {
              absolutePath = resolveWithin(workspaceDir, relPath);
            } catch (error) {
              return fail(error instanceof Error ? error.message : `路径非法：${item.path}`);
            }

            const stat = fs.statSync(absolutePath, { throwIfNoEntry: false });
            if (!stat || !stat.isFile()) {
              return fail(`找不到待发布的交付文件：${relPath}（请先确认文件已写入工作区）`);
            }
            if (stat.size <= 0) {
              return fail(`交付文件为空（0 字节），无法发布：${relPath}`);
            }

            const key = process.platform === 'win32' ? relPath.toLowerCase() : relPath;
            if (seen.has(key)) continue;
            seen.add(key);

            const title = item.title?.trim();
            validated.push({
              relPath,
              absolutePath,
              bytes: stat.size,
              ...(title ? { title } : {}),
            });
          }

          await deps.publish(taskId, validated, { replace: Boolean(args.replace) });

          const summary = validated
            .map((entry) => `${entry.relPath} (${entry.bytes} B)`)
            .join('、');
          return {
            output: [
              {
                type: 'text',
                text: `已发布 ${validated.length} 个交付物：${summary}`,
              },
            ],
            details: {
              published: validated.map((entry) => entry.relPath),
              replace: Boolean(args.replace),
            },
          };
        },
      }),
    ],
  });
}

import path from 'node:path';
import { Type } from 'typebox';
import {
  defineExtension,
  defineTool,
  section,
  type ToolExecutionResult,
} from '@earendil-works/pi-durable';
import type { DouyinApprovalMetadata } from '@opc/shared/domain';
import type { DouyinBroker, DouyinCliRunResult } from '../douyin/broker';

const VIDEO_EXTS = new Set(['.mp4', '.mov', '.webm', '.mkv', '.avi', '.m4v']);
const IMAGE_EXTS = new Set(['.png', '.jpg', '.jpeg', '.webp', '.gif', '.bmp']);

export interface DouyinTakeoverRequest {
  taskId: string;
  title: string;
  instructions: string;
  qrImage?: { taskId: string; relPath: string };
  verificationUrl?: string;
  expiresAt?: string;
  retryAfterSeconds?: number;
  signal?: AbortSignal;
  autoComplete?: (signal: AbortSignal) => Promise<{ completed: boolean; note?: string } | null>;
}

export interface DouyinToolDeps {
  broker: DouyinBroker;
  taskId: (conversationId?: unknown) => string | undefined;
  threadId?: (conversationId?: unknown) => string | undefined;
  workerId: string | ((conversationId?: unknown) => string);
  userId?: string;
  workspace?: (conversationId?: unknown) => string | undefined;
  authorize?: (
    tool: string,
    title: string,
    metadata?: DouyinApprovalMetadata,
    signal?: AbortSignal,
    conversationId?: unknown,
  ) => boolean | Promise<boolean>;
  requestTakeover?: (req: DouyinTakeoverRequest) => Promise<{ completed: boolean; note?: string }>;
}

function fail(message: string): ToolExecutionResult {
  return { output: [{ type: 'text', text: message }], isError: true };
}

function sleepAbortable(ms: number, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) return Promise.resolve();
  return new Promise((resolve) => {
    const onAbort = () => {
      clearTimeout(timer);
      resolve();
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

function formatCliFailure(res: DouyinCliRunResult, actionLabel: string): ToolExecutionResult {
  if (res.authRequired) {
    return fail(
      `${actionLabel}失败：当前尚未登录抖音账号或授权已过期（AUTH_REQUIRED）。请先调用 douyin_auth_login 完成扫码登录。\n\n原始输出：\n${res.text}`,
    );
  }
  if (res.writeOutcomeUnknown) {
    return fail(
      `${actionLabel}返回 WRITE_OUTCOME_UNKNOWN（写入结果不确定）。禁止自动重试，请先使用 douyin_query 查询确认是否已经生效：\n${res.text}`,
    );
  }
  return fail(res.text);
}

function detectWriteKind(argv: readonly string[]): NonNullable<DouyinApprovalMetadata['kind']> {
  const joined = argv.filter((item) => !item.startsWith('-')).join(' ').toLowerCase();
  if (/comment|reply/.test(joined)) return 'comment';
  if (/delete|remove|\bdel\b/.test(joined)) return 'delete';
  if (/update|edit|modify|\bset\b/.test(joined)) return 'update';
  if (/publish|create|upload|post/.test(joined)) return 'publish';
  return 'other';
}

function inferMediaPreview(
  taskId: string | undefined,
  mediaFiles: readonly string[] | undefined,
): DouyinApprovalMetadata['mediaPreview'] | undefined {
  if (!taskId || !mediaFiles?.length) return undefined;
  for (const relPath of mediaFiles) {
    const ext = path.extname(relPath).toLowerCase();
    if (VIDEO_EXTS.has(ext)) return { taskId, relPath, kind: 'video' };
    if (IMAGE_EXTS.has(ext)) return { taskId, relPath, kind: 'image' };
  }
  return undefined;
}

function formatDryRunPreview(input: {
  summary: string;
  commandPreview: string;
  dryRunSupported: boolean;
  result: DouyinCliRunResult;
  payload?: Record<string, unknown>;
  mediaFiles?: readonly string[];
}): string {
  const lines: string[] = [];
  if (input.summary) lines.push(`操作摘要：${input.summary}`);
  lines.push(`拟执行命令：${input.commandPreview}`);
  if (input.mediaFiles?.length) {
    lines.push(`涉及本地文件：${input.mediaFiles.join(', ')}`);
  }
  if (input.payload) {
    const serialized = JSON.stringify(input.payload, null, 2);
    lines.push(
      `请求载荷：\n${serialized.length > 1500 ? `${serialized.slice(0, 1500)}\n…（已截断）` : serialized}`,
    );
  }
  if (input.dryRunSupported) {
    lines.push(`--dry-run 预检输出：\n${input.result.text}`);
  } else {
    lines.push('--dry-run 预检说明：该子命令暂不支持 --dry-run，请仔细核对上方命令与参数。');
  }
  return lines.join('\n\n');
}

/**
 * Curated `opc.douyin` extension: controlled bridge to the Buddy-managed `douyin-open-cli`.
 *
 * Read operations stay fast, write operations always preview via `--dry-run` before requesting
 * single-use human approval, and authentication opens an inline QR takeover card in chat.
 */
export function createDouyinToolExtension(deps: DouyinToolDeps) {
  const resolveTaskId = (conversationId?: unknown): string | undefined =>
    conversationId !== undefined ? deps.taskId(conversationId) : deps.taskId();
  const resolveWorkspace = (conversationId?: unknown): string | undefined =>
    conversationId !== undefined ? deps.workspace?.(conversationId) : deps.workspace?.();

  return defineExtension({
    name: 'opc.douyin',
    sections: [
      section('douyin-guidance', () =>
        [
          '## 抖音开放 CLI 专有边界',
          '- 涉及抖音账号授权、作品查询、文案提取或发布时，请通过 `tool_search` 加载 `douyin_*` 工具（配合 `read_skill("douyin-open-cli")`），不要在 `bash` 里执行外部 CLI。',
          '- **严禁擅自回退 `browser_*` / `desktop_*` 启动浏览器 CDP**：若 `douyin_query` / `douyin_help` 确认开放接口不返回播放量、粉丝数、完播率等创作者后台字段，直接如实写明“官方 CLI 开放接口暂不提供该项”，禁止自行打开网页抓取补数，除非用户明确指令要求访问网页端。',
        ].join('\n'),
      ),
    ],
    tools: [
      defineTool({
        name: 'douyin_auth_login',
        description:
          '检查抖音 Open CLI 登录状态；未登录或需要切换/重新授权时，在对话中弹出二维码接管卡片引导用户在手机抖音 App 扫码登录并等待授权完成。',
        deferred: true,
        parameters: Type.Object({
          reason: Type.Optional(
            Type.String({ description: '向用户说明为什么需要扫码授权抖音账号' }),
          ),
          force: Type.Optional(
            Type.Boolean({ description: '是否强制重新生成新的二维码以覆盖现有会话（默认 false）' }),
          ),
        }),
        execute: async (args, api, context): Promise<ToolExecutionResult> => {
          const convId = api?.conversationId;
          try {
            if (!args.force) {
              const current = await deps.broker.refreshAuthStatus().catch(() => deps.broker.status());
              if (current.authState === 'authenticated') {
                return {
                  output: [
                    {
                      type: 'text',
                      text: JSON.stringify({
                        authenticated: true,
                        accountLabel: current.accountLabel,
                        message: '抖音账号已处于有效登录状态，无需重复扫码。',
                      }),
                    },
                  ],
                };
              }
            }

            const begun = await deps.broker.beginLogin(Boolean(args.force));
            if (begun.status === 'authenticated') {
              return {
                output: [
                  {
                    type: 'text',
                    text: JSON.stringify({
                      authenticated: true,
                      accountLabel: begun.accountLabel,
                      message: '抖音账号已登录。',
                    }),
                  },
                ],
              };
            }
            if (begun.status === 'error') {
              return fail(begun.message ?? '发起抖音扫码登录失败');
            }

            const tid = resolveTaskId(convId);
            if (!tid || !deps.requestTakeover) {
              return fail('当前会话不支持对话内扫码接管，请引导用户在「设置 → 技能与工具 → 技能」完成抖音扫码登录。');
            }

            let qrImage: { taskId: string; relPath: string } | undefined;
            if (begun.qrImagePath) {
              try {
                const staged = deps.broker.stageQrIntoTaskWorkspace(tid, begun.qrImagePath);
                qrImage = { taskId: tid, relPath: staged.relPath };
              } catch {
                // Fall back to verificationUrl instructions if QR staging fails.
              }
            }

            const reason = args.reason?.trim() || '需要授权登录抖音开放平台账号以继续执行任务';
            let retryMs = Math.max(1000, (begun.retryAfterSeconds ?? 2) * 1000);
            const autoComplete = async (
              signal: AbortSignal,
            ): Promise<{ completed: boolean; note?: string } | null> => {
              const deadline = Date.now() + 180_000;
              while (!signal.aborted && Date.now() < deadline) {
                await sleepAbortable(retryMs, signal);
                if (signal.aborted) return null;
                const check = await deps.broker.completeLogin().catch(() => null);
                if (!check || signal.aborted) return null;
                if (check.status === 'authenticated') {
                  return {
                    completed: true,
                    note: check.accountLabel
                      ? `已检测到抖音账号「${check.accountLabel}」扫码授权成功`
                      : '已检测到抖音扫码授权成功',
                  };
                }
                if (check.status === 'pending') {
                  retryMs = Math.max(1000, (check.retryAfterSeconds ?? 2) * 1000);
                  continue;
                }
                // Stop auto-polling on terminal error/expiry so user can refresh QR or cancel.
                return null;
              }
              return null;
            };

            const takeover = await deps.requestTakeover({
              taskId: tid,
              title: '请使用抖音 App 扫码登录',
              instructions: `${reason}\n\n请打开手机抖音 App 扫描二维码并在手机上确认授权。确认后将自动完成登录，若未自动跳转也可点击「我已完成，继续执行」。`,
              ...(qrImage ? { qrImage } : {}),
              ...(begun.verificationUrl ? { verificationUrl: begun.verificationUrl } : {}),
              ...(begun.expiresAt ? { expiresAt: begun.expiresAt } : {}),
              ...(begun.retryAfterSeconds ? { retryAfterSeconds: begun.retryAfterSeconds } : {}),
              ...(context?.abortSignal ? { signal: context.abortSignal } : {}),
              autoComplete,
            });

            if (!takeover.completed) {
              return fail('用户取消了抖音扫码登录，请停止继续请求需要授权的抖音接口。');
            }

            const afterTakeover = deps.broker.status();
            if (afterTakeover.authState === 'authenticated') {
              return {
                output: [
                  {
                    type: 'text',
                    text: JSON.stringify({
                      authenticated: true,
                      accountLabel: afterTakeover.accountLabel,
                      note: takeover.note,
                    }),
                  },
                ],
              };
            }

            let finalized = await deps.broker.completeLogin();
            if (finalized.status === 'pending') {
              const waitMs = Math.max(1000, (finalized.retryAfterSeconds ?? 2) * 1000);
              await sleepAbortable(waitMs, context?.abortSignal);
              finalized = await deps.broker.completeLogin();
            }

            if (finalized.status === 'authenticated') {
              return {
                output: [
                  {
                    type: 'text',
                    text: JSON.stringify({
                      authenticated: true,
                      accountLabel: finalized.accountLabel,
                      note: takeover.note,
                    }),
                  },
                ],
              };
            }

            return fail(
              finalized.message ??
                '尚未确认抖音扫码授权完成，请重新调用 douyin_auth_login 生成新二维码并完成手机确认。',
            );
          } catch (error) {
            return fail(error instanceof Error ? error.message : String(error));
          }
        },
      }),

      defineTool({
        name: 'douyin_help',
        description:
          '查看 douyin-open-cli 命令帮助（`-h`）或安全读取 Buddy 托管的 `douyin-open-cli` 技能参考文档（如 SKILL.md、references/video/read.md）。不触发写操作，不会访问用户系统外部目录。',
        deferred: true,
        parameters: Type.Object({
          subcommands: Type.Optional(
            Type.Array(Type.String(), {
              description: '要查询 `-h` 的子命令路径，例如 ["video"] 或 ["video", "list"]',
            }),
          ),
          referencePath: Type.Optional(
            Type.String({
              description: '相对于 douyin-open-cli 技能目录的参考文档路径，例如 "SKILL.md" 或 "references/video/read.md"',
            }),
          ),
        }),
        execute: async (args): Promise<ToolExecutionResult> => {
          try {
            const res = await deps.broker.help({
              ...(args.subcommands ? { subcommands: args.subcommands } : {}),
              ...(args.referencePath ? { referencePath: args.referencePath } : {}),
            });
            return res.ok ? { output: [{ type: 'text', text: res.text }] } : fail(res.text);
          } catch (error) {
            return fail(error instanceof Error ? error.message : String(error));
          }
        },
      }),

      defineTool({
        name: 'douyin_query',
        description:
          '执行抖音 Open CLI 只读查询命令（例如视频列表 `["video", "list", "--count", "10"]`、视频文案、账号收藏等）。自动锁定 Buddy 独立配置目录与 `--output json`，禁止任何写入、认证或 `-y/--yes` 标志。',
        deferred: true,
        parameters: Type.Object({
          argv: Type.Array(Type.String(), {
            description: 'CLI 参数数组（不含二进制名），例如 ["video", "list", "--count", "10"]',
          }),
          payload: Type.Optional(
            Type.Record(Type.String(), Type.Unknown(), {
              description: '可选：POST 查询所需 JSON 请求体，由宿主以 UTF-8 无 BOM 临时文件通过 `--data @file` 传入',
            }),
          ),
        }),
        execute: async (args, api): Promise<ToolExecutionResult> => {
          try {
            const workspaceDir = resolveWorkspace(api?.conversationId);
            const res = await deps.broker.query({
              argv: args.argv,
              ...(args.payload ? { payload: args.payload } : {}),
              ...(workspaceDir ? { workspaceDir } : {}),
            });
            return res.ok
              ? { output: [{ type: 'text', text: res.text }] }
              : formatCliFailure(res, '抖音只读查询');
          } catch (error) {
            return fail(error instanceof Error ? error.message : String(error));
          }
        },
      }),

      defineTool({
        name: 'douyin_write',
        description:
          '执行抖音 Open CLI 写入操作（发布视频/图文、回复评论、编辑或删除内容等）。宿主会先强制执行 `--dry-run` 预检并将预检结果呈现在单次确认审批卡中，用户批准后才注入 `--yes` 正式执行；永远不会自动重试 WRITE_OUTCOME_UNKNOWN。',
        deferred: true,
        parameters: Type.Object({
          argv: Type.Array(Type.String(), {
            description: '写入命令参数数组（禁止自行包含 --yes/-y/--dry-run/--debug-unsafe）',
          }),
          summary: Type.String({
            description: '向用户清晰说明本次将执行的写入动作，例如：向已登录抖音账号发布视频《新品测评》',
          }),
          payload: Type.Optional(
            Type.Record(Type.String(), Type.Unknown(), {
              description: '可选：写入所需 JSON 请求体，宿主自动以 UTF-8 无 BOM 临时文件通过 `--data @file` 传入',
            }),
          ),
          mediaFiles: Type.Optional(
            Type.Array(Type.String(), {
              description: '可选：命令引用的工作区相对媒体文件路径（用于在审批卡展示预览并校验工作区边界）',
            }),
          ),
        }),
        execute: async (args, api, context): Promise<ToolExecutionResult> => {
          const convId = api?.conversationId;
          try {
            const workspaceDir = resolveWorkspace(convId);
            const dry = await deps.broker.dryRunWrite({
              argv: args.argv,
              ...(args.payload ? { payload: args.payload } : {}),
              ...(args.mediaFiles ? { mediaFiles: args.mediaFiles } : {}),
              ...(workspaceDir ? { workspaceDir } : {}),
            });

            if (dry.result.authRequired) {
              return formatCliFailure(dry.result, '抖音写入预检');
            }
            if (dry.dryRunSupported && !dry.result.ok) {
              return fail(
                `抖音写入 --dry-run 预检未通过（未执行任何真实写入）：\n${dry.result.text}`,
              );
            }

            const summary = args.summary.trim() || '执行抖音写入操作';
            const previewText = formatDryRunPreview({
              summary,
              commandPreview: dry.commandPreview,
              dryRunSupported: dry.dryRunSupported,
              result: dry.result,
              ...(args.payload ? { payload: args.payload } : {}),
              ...(args.mediaFiles ? { mediaFiles: args.mediaFiles } : {}),
            });

            if (deps.broker.settings().requireApprovalForWrites) {
              if (!deps.authorize) {
                return fail('抖音写入审批闸门未就绪，已拒绝绕过人工确认直接写入。');
              }
              const mediaPreview = inferMediaPreview(resolveTaskId(convId), args.mediaFiles);
              const currentStatus = deps.broker.status();
              const meta: DouyinApprovalMetadata = {
                action: 'write',
                kind: detectWriteKind(args.argv),
                ...(currentStatus.accountLabel ? { accountLabel: currentStatus.accountLabel } : {}),
                commandPreview: dry.commandPreview,
                dryRunOutput: previewText,
                ...(mediaPreview ? { mediaPreview } : {}),
              };
              const allowed = await (convId !== undefined
                ? deps.authorize('douyin_write', summary, meta, context?.abortSignal, convId)
                : deps.authorize('douyin_write', summary, meta, context?.abortSignal));
              if (!allowed) {
                return fail('用户取消或拒绝了此次抖音写入操作，未产生任何外部变更。');
              }
            }

            const execRes = await deps.broker.executeWrite({
              argv: args.argv,
              ...(args.payload ? { payload: args.payload } : {}),
              ...(args.mediaFiles ? { mediaFiles: args.mediaFiles } : {}),
              ...(workspaceDir ? { workspaceDir } : {}),
            });
            return execRes.ok
              ? { output: [{ type: 'text', text: execRes.text }] }
              : formatCliFailure(execRes, '抖音写入操作');
          } catch (error) {
            return fail(error instanceof Error ? error.message : String(error));
          }
        },
      }),
    ],
  });
}

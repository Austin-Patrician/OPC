import path from 'node:path';
import { defineExtension, defineTool, section } from '@earendil-works/pi-durable';
import type { ToolExecutionApi } from '@earendil-works/pi-durable';
import { Type } from 'typebox';
import { skillSummary, type PiSkillHost } from './host';
import type { SkillInstallerService } from './installer';
import { workspaceOf } from '../sandbox/workspaces';
import type { ScannedSkill } from './scanner';

/**
 * Skills as a runtime extension: one prompt section plus one tool.
 *
 * Progressive disclosure, the same shape Anthropic's Agent Skills use:
 *   - the section lists `name — one-line description` for every enabled skill,
 *     which is all a model needs to decide "this one is relevant";
 *   - `read_skill` returns the full SKILL.md (and the bundled files) only when
 *     the model asks, so the token cost is paid per use, not per request.
 *
 * The body is returned as text, not executed: a skill that says "run
 * scripts/x.py" still goes through `bash`, with the sandbox policy in
 * the way.
 */

export interface SkillsExtensionOptions {
  /** Enabled skills, read at render time so a toggle applies to the next request. */
  skills: () => readonly ScannedSkill[];
  /** Per-skill body cap; the rest is left on disk for the `read` tool. */
  bodyLimit?: number;
  /** Whether the current agent has `generate_image` active (configured image model + policy). */
  hasImageTool?: () => boolean;
  /** Whether the current agent has `text_to_speech` active (configured TTS model + policy). */
  hasTtsTool?: () => boolean;
  stageCustom?: (conversationId: unknown, name: string) => string;
}

const DEFAULT_BODY_LIMIT = 24_000;
export const SKILL_CREATOR = 'skill-creator';
export const SKILL_INSTALLER = 'skill-installer';

function skillError(error: unknown) {
  return {
    isError: true,
    output: [{ type: 'text' as const, text: error instanceof Error ? error.message : String(error) }],
  };
}

export function createSkillAuthoringExtension(host: PiSkillHost, scopeKey: string) {
  const workspaceFor = (api: ToolExecutionApi) => {
    if (!host.enabled().some((skill) => skill.scope === 'bundled' && skill.name === SKILL_CREATOR)) {
      throw new Error('请先在技能列表启用 skill-creator。');
    }
    const workspace = workspaceOf(api.conversationId, scopeKey);
    if (!workspace) throw new Error('当前会话没有登记工作区。');
    return workspace;
  };
  return defineExtension({
    name: 'opc.skill-authoring',
    tools: [
      defineTool({
        name: 'save_skill',
        deferred: true,
        description: '将当前会话工作区内已完成的技能保存到 Buddy 技能列表。仅在用户要求创建或更新时使用。',
        parameters: Type.Object({
          name: Type.String(),
          sourceDir: Type.String({ description: '相对于当前会话工作区的技能目录，内含 SKILL.md。' }),
          mode: Type.Union([Type.Literal('create'), Type.Literal('update')]),
          baseRevision: Type.Optional(Type.String({ description: '更新时传入 prepare_skill_update 返回的 baseRevision。' })),
        }),
        async execute(args, api) {
          try {
            const skill = host.saveCustom(workspaceFor(api), args);
            return {
              output: [{ type: 'text' as const, text: `已保存到 Buddy 技能列表：${skill.name}（${skill.enabled ? '已启用' : '已关闭'}）。` }],
              details: { id: skill.id, name: skill.name, enabled: skill.enabled },
            };
          } catch (error) {
            return skillError(error);
          }
        },
      }),
      defineTool({
        name: 'prepare_skill_update',
        deferred: true,
        description: '将指定自定义技能复制到当前会话工作区，并取得用于更新的版本标识。',
        parameters: Type.Object({ name: Type.String() }),
        async execute({ name }, api) {
          try {
            const draft = host.stageCustom(workspaceFor(api), name);
            return {
              output: [{ type: 'text' as const, text: JSON.stringify(draft) }],
              details: draft,
            };
          } catch (error) {
            return skillError(error);
          }
        },
      }),
    ],
  });
}

export function createSkillInstallerExtension(
  host: PiSkillHost,
  installer: SkillInstallerService,
  scopeKey: string,
) {
  const ensureEnabled = () => {
    if (!host.enabled().some((skill) => skill.scope === 'bundled' && skill.name === SKILL_INSTALLER)) {
      throw new Error('请先在技能列表启用 skill-installer（技能安装器）。');
    }
  };

  return defineExtension({
    name: 'opc.skill-installer',
    tools: [
      defineTool({
        name: 'list_installable_skills',
        deferred: true,
        description:
          '浏览可安装到 Buddy 技能列表的精选或远端技能目录（默认浏览 openai/skills 精选集与 anthropics/skills，也支持任意 GitHub 仓库或 skills.sh 链接）。',
        parameters: Type.Object({
          source: Type.Optional(
            Type.String({
              description:
                '可选：curated（默认）、openai、anthropic、netease（网易云音乐官方技能），或 GitHub 仓库（owner/repo、GitHub URL、skills.sh URL）。',
            }),
          ),
          path: Type.Optional(Type.String({ description: '可选：仓库内子目录路径。' })),
          ref: Type.Optional(Type.String({ description: '可选：Git 分支或标签名。' })),
          query: Type.Optional(Type.String({ description: '可选：按名称或描述过滤关键字。' })),
        }),
        async execute(args) {
          try {
            ensureEnabled();
            const result = await installer.listInstallable(args);
            const lines: string[] = [];
            if (result.skills.length === 0) {
              lines.push(`在 ${result.sources.join('、')} 中未找到匹配的技能。`);
            } else {
              lines.push(`发现 ${result.skills.length} 个可安装技能（来源：${result.sources.join('、')}）：`);
              for (const item of result.skills) {
                const status = item.installed
                  ? item.enabled
                    ? ' [已安装·已启用]'
                    : ' [已安装·已关闭]'
                  : '';
                const summary = item.description.length > 140
                  ? `${item.description.slice(0, 139)}…`
                  : item.description;
                lines.push(`- ${item.name}${status}（${item.source} · ${item.repoPath}）— ${summary}`);
              }
            }
            if (result.warnings && result.warnings.length > 0) {
              lines.push('', `提示：${result.warnings.join('；')}`);
            }
            return {
              output: [{ type: 'text' as const, text: lines.join('\n') }],
              details: {
                sources: result.sources,
                count: result.skills.length,
                skills: result.skills.map((item) => ({
                  name: item.name,
                  repoPath: item.repoPath,
                  source: item.source,
                  installed: item.installed,
                  ...(item.enabled !== undefined ? { enabled: item.enabled } : {}),
                })),
                ...(result.warnings ? { warnings: result.warnings } : {}),
              },
            };
          } catch (error) {
            return skillError(error);
          }
        },
      }),
      defineTool({
        name: 'install_skill',
        deferred: true,
        description:
          '从 GitHub 仓库/目录链接、skills.sh 链接、SKILL.md 直链、远程或工作区压缩包/目录安装技能到 Buddy 技能列表，安装后自动出现在技能列表并默认启用。',
        parameters: Type.Object({
          source: Type.String({
            description:
              '技能来源：GitHub URL、owner/repo、owner/repo@skill、skills.sh URL、SKILL.md URL、或工作区相对路径（目录 / .zip / .tar.gz）。',
          }),
          skill: Type.Optional(
            Type.String({ description: '多技能仓库中要安装的技能名或目录名。' }),
          ),
          path: Type.Optional(
            Type.String({ description: '仓库内技能子目录相对路径，例如 skills/frontend-design。' }),
          ),
          name: Type.Optional(
            Type.String({ description: '可选：自定义保存到 Buddy 时的技能名（小写字母、数字和连字符）。' }),
          ),
          ref: Type.Optional(Type.String({ description: '可选：Git 分支或标签名。' })),
          overwrite: Type.Optional(
            Type.Boolean({ description: '同名自定义技能已存在时是否覆盖更新，默认 false。' }),
          ),
        }),
        async execute(args, api) {
          try {
            ensureEnabled();
            const workspace = workspaceOf(api.conversationId, scopeKey);
            const result = await installer.install({
              ...args,
              ...(workspace ? { workspace } : {}),
            });
            if (result.status === 'multiple') {
              const lines = [
                `来源 ${result.source} 包含多个技能，请指定 skill 或 path 参数选择要安装的技能：`,
                ...result.candidates.map((item) => {
                  const status = item.installed ? ' [已安装]' : '';
                  const summary = item.description.length > 120
                    ? `${item.description.slice(0, 119)}…`
                    : item.description;
                  return `- ${item.name}${status}（path: ${item.repoPath}）— ${summary}`;
                }),
              ];
              const details: Record<
                string,
                string | number | boolean | Array<Record<string, string | boolean>>
              > = {
                status: result.status,
                source: result.source,
                candidates: result.candidates.map((item) => ({
                  name: item.name,
                  repoPath: item.repoPath,
                  installed: item.installed,
                })),
              };
              return {
                output: [{ type: 'text' as const, text: lines.join('\n') }],
                details,
              };
            }
            const verb = result.status === 'updated' ? '已覆盖更新并启用' : '已安装到 Buddy 技能列表并默认启用';
            const details: Record<string, string | number | boolean> = {
              status: result.status,
              id: result.skill.id,
              name: result.skill.name,
              enabled: result.skill.enabled,
              files: result.skill.files,
              source: result.source,
            };
            if (result.repoPath) details.repoPath = result.repoPath;
            return {
              output: [
                {
                  type: 'text' as const,
                  text: `${verb}：${result.skill.name}（id: ${result.skill.id}，包含 ${result.skill.files} 个附属文件，当前状态：${result.skill.enabled ? '已启用' : '已关闭'}）。现在即可直接通过 read_skill 使用，无需重启。`,
                },
              ],
              details,
            };
          } catch (error) {
            return skillError(error);
          }
        },
      }),
    ],
  });
}

function isPptMasterSkill(skill: ScannedSkill): boolean {
  return skill.scope !== 'custom' &&
    (skill.name.toLowerCase() === 'ppt-master' || path.basename(skill.dir).toLowerCase() === 'office-ppt');
}

function pptMasterRuntimeBridge(
  skill: ScannedSkill,
  caps: { hasImageTool: boolean; hasTtsTool: boolean },
): string {
  const imageBridge = caps.hasImageTool
    ? [
        '- **AI 配图通道（强制走 Path B `host-native`）**：当前已配置内置 `generate_image` 工具。**严禁运行 `image_gen.py --manifest`**（未安装 `google-genai` 且未配置 `IMAGE_BACKEND`），严格按 `references/image-generator.md` §7 的 **Path B（`host-native`）** 执行：',
        '  1. 按规范写入 `./work/ppt/<项目名>/images/image_prompts.json`（可选运行 `"$OPC_OFFICE_PYTHON" "${SKILL_DIR}/scripts/image_gen.py" --render-md "./work/ppt/<项目名>/images/image_prompts.json"` 生成 sidecar）。',
        '  2. 按 `items[].prompt` 调用内置 `generate_image`，直接将 `filename` 设为 `work/ppt/<项目名>/images/<目标filename>` 并传入当前模型支持的尺寸/比例参数，生成后会直接写入目标目录；随后将 `image_prompts.json` 对应项 `status` 标为 `"Generated"`。',
        '  3. 全部配图就位后运行 `"$OPC_OFFICE_PYTHON" "${SKILL_DIR}/scripts/analyze_images.py" "./work/ppt/<项目名>/images"` 回填真实像素尺寸，再在 SVG 中引用 `../images/<filename>`。',
      ]
    : [
        '- **AI 配图降级（当前未配置图像模型）**：当前工作台未配置可用图像生成模型（无 `generate_image` 工具）。**严禁调用 `image_gen.py --manifest`，也不要进入 `Offline Manual / Needs-Manual` 阻塞等待**；除非用户已上传本地图片，否则全程使用纯原生 SVG 矢量布局、`${SKILL_DIR}/templates/icons/` 内置矢量图标库与原生可编辑图表完成视觉设计。',
      ];

  const speechBridge = caps.hasTtsTool
    ? '- **旁白配音**：需要配音旁白时调用内置 `text_to_speech`（生成在工作区根目录后按需移入工程目录）。'
    : '- **旁白配音**：当前未配置语音合成模型，专注交付高质量原生可编辑 `.pptx`，不生成旁白音频。';

  return [
    '## OPC 运行时桥接指令（优先级高于默认环境假设）',
    `- **SKILL_DIR 固定只读路径**：\`${skill.dir}\`（禁止向 \`SKILL_DIR\` 写入或修改任何文件）。`,
    '- **Python 解释器**：所有 `${SKILL_DIR}/scripts/*.py` 命令一律优先用 `"$OPC_OFFICE_PYTHON"` 执行（`attribution_guard.py`、质量检查与 `svg_to_pptx.py` 均同），避免触发 Windows `WindowsApps\\python3.exe` 占位符。',
    '- **工作区与交付物路径**：PPT 工程目录请建在当前任务工作区的相对路径 `./work/ppt/<项目名>/` 下；完成 `svg_quality_checker.py` 视觉质检并运行 `svg_to_pptx.py` 导出后，务必将终稿复制到 `./output/<语义化文件名>.pptx`，任务结束时 OPC 会自动登记为交付物并用内置 PPTX 预览器逐页展示。',
    '- **批量并发执行（大幅提速）**：多张配图优先同回合并发调用 `generate_image`；撰写多页 SVG 时在同一回合并发 `write`（或用单段 Python 脚本一次落盘全部页面），把质量检查、`svg_to_pptx.py` 导出与预览图渲染合并进尽量少的 `bash` 命令，避免逐页、逐文件串行空转。',
    '- **低开销视觉自检（单张拼图原则）**：若需要导出预览图检查版式，先用 Pillow 把所有页面拼成 **1 张 1600px 宽的 JPEG 拼图**（如 `work/ppt/<项目名>/preview_grid.jpg`，质量 80），仅调用 **1 次** `read` 整体验收；仅对确有遮挡/溢出嫌疑的个别页面才定向查看单页，严禁逐页多次 `read` 全分辨率 PNG 或修改后全量重读。',
    '- **交互节奏（干练直出 / Chat & Delegated 分支）**：遵循 `references/confirm-surface.md` §1 的 Chat / Delegated 模式，**严禁启动本地 Flask `confirm_ui` Web 服务器**。只要用户的主题和目标基本明确，直接端到端完成大纲规划 → 16:9 SVG 绘制 → 质量检查 → 原生 `.pptx` 导出并交付初稿（后续用户提出修改意见时可用 `--roundtrip` 增量精修）；仅在主题、核心内容或受众完全缺失时才通过 `ask_user` 提 1 次简短澄清。',
    '- **PDF 参考解析**：解析参考 PDF 文档优先调用内置 `office-pdf`（运行环境未安装 AGPL 协议的 `PyMuPDF`）。',
    ...imageBridge,
    speechBridge,
    '',
  ].join('\n');
}

function isDouyinSkill(skill: ScannedSkill): boolean {
  return skill.scope !== 'custom' && skill.name.toLowerCase() === 'douyin-open-cli';
}

function douyinRuntimeBridge(): string {
  return [
    '[Buddy 运行时桥接 — 请务必遵循以下调用方式，不要在 bash 沙箱中直接执行 douyin-open-cli]',
    '- Buddy 的 bash 沙箱禁止出网与访问外部凭证目录；因此当下方文档出现 `douyin-open-cli ...` 终端命令示例时，请改用内置工具 `douyin_auth_login`、`douyin_help`、`douyin_query`、`douyin_write`。',
    '- 查询登录或发起扫码授权：调用 `douyin_auth_login`（会在聊天内直接展示二维码，无需在沙箱运行 auth login）。',
    '- 查看帮助或下方 references 参考文档：调用 `douyin_help`（传入 `subcommands` 或 `referencePath`，例如 `references/video/read.md`），不要用 `read_file`/`bash` 跨出工作区。',
    '- 只读查询（如 `video list`、`video text`、`video parse`、`user favorites`）：调用 `douyin_query`，宿主自动追加 `--output json` 并锁定 Buddy 独立配置目录。',
    '- **禁止擅自回退浏览器 CDP**：开放接口不返回每条作品的播放量、账号粉丝数、总获赞数或完播率等网页端指标；查不到就直接注明“官方 CLI 开放接口暂不提供该指标”，严禁自行调用 `browser_*` 或 `desktop_*` 去网页版抖音/创作者后台抓数，除非用户明确要求打开浏览器查看。',
    '- 任何写入操作（发布、回复评论、编辑、删除等）：调用 `douyin_write`，并传入简明中文 `summary` 与 JSON `payload` 对象；宿主会先自动执行 `--dry-run` 预检并弹出单次人工确认审批卡，切勿自己拼接 `--yes` 或在返回 `WRITE_OUTCOME_UNKNOWN` 后自动重试。',
  ].join('\n');
}

export function createSkillsExtension(options: SkillsExtensionOptions) {
  const bodyLimit = options.bodyLimit ?? DEFAULT_BODY_LIMIT;

  return defineExtension({
    name: 'opc.skills',
    sections: [
      section('skills', () => {
        const skills = options.skills();
        if (skills.length === 0) return undefined;
        const hasManaged = skills.some((skill) => skill.scope === 'managed');
        return [
          'Buddy 工作台已启用以下技能：',
          '需要时先用 read_skill 读出全文，再按里面的步骤做；不要凭名字猜步骤。',
          ...(hasManaged
            ? [
                '执行内置办公技能脚本时优先使用 "$OPC_OFFICE_PYTHON" 运行其 scripts/ 下的脚本；产物请写入当前任务工作区的相对路径（如 ./output/），任务结束会自动登记为交付文件。',
              ]
            : []),
          '',
          ...skills.map((skill) => `- ${skill.name} — ${skillSummary(skill)}`),
        ].join('\n');
      }),
    ],
    tools: [
      defineTool({
        name: 'read_skill',
        description:
          '读取一个技能的完整说明（SKILL.md 正文）以及它自带的文件清单。技能名来自系统提示里的 skills 列表。',
        parameters: Type.Object({
          name: Type.String({ description: '技能名，例如 pdf、xlsx、ppt-master' }),
        }),
        async execute(args, api: ToolExecutionApi) {
          const skills = options.skills();
          const wanted = args.name.trim().toLowerCase();
          const skill =
            skills.find((entry) => entry.name.toLowerCase() === wanted) ??
            skills.find((entry) => entry.name.toLowerCase().includes(wanted));

          if (!skill) {
            const available = skills.map((entry) => entry.name).join('、') || '（没有启用的技能）';
            api.diagnostic({
              severity: 'warn',
              message: `read_skill 找不到「${args.name}」，可用：${available}`,
            });
            return {
              output: [{ type: 'text' as const, text: `找不到技能「${args.name}」。可用：${available}` }],
              isError: true,
            };
          }

          let dir = skill.dir;
          let file = skill.file;
          if (skill.scope === 'custom' && (skill.files.length > 0 || skill.body.length > bodyLimit)) {
            try {
              if (!options.stageCustom) throw new Error('当前会话无法读取技能配套文件。');
              dir = options.stageCustom(api.conversationId, skill.name);
              file = dir + '/SKILL.md';
            } catch (error) {
              return skillError(error);
            }
          }
          const body =
            skill.body.length > bodyLimit
              ? `${skill.body.slice(0, bodyLimit)}\n\n……（正文过长已截断，完整内容在 ${file}，可用 read 工具读取）`
              : skill.body;

          const bridge = isPptMasterSkill(skill)
            ? `${pptMasterRuntimeBridge(skill, {
                hasImageTool: options.hasImageTool?.() ?? false,
                hasTtsTool: options.hasTtsTool?.() ?? false,
              })}\n`
            : isDouyinSkill(skill)
              ? `${douyinRuntimeBridge()}\n`
              : '';

          const files =
            skill.files.length > 0
              ? `\n\n自带文件（相对 ${dir}）：\n${skill.files.map((file) => `- ${file}`).join('\n')}`
              : '';

          return {
            output: [
              {
                type: 'text' as const,
                text: `# 技能：${skill.name}\n${skill.description}\n\n${bridge}${body}${files}`,
              },
            ],
            details: { name: skill.name, dir, files: skill.files.length },
          };
        },
      }),
    ],
  });
}

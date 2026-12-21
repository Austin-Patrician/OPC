import type { WorkerTemplate } from '@opc/shared/domain';

export interface RouterMcpServerCapability {
  /** Server name configured in `mcp.json` (e.g. `mcdonalds`, `amap`). */
  name: string;
  /** Human-readable name (e.g. `麦当劳中国`, `高德地图`, or `name`). */
  title: string;
  /** Short description for intent matching. */
  summary?: string;
  /** Live tool count when connected. */
  tools?: number;
  /** Readiness state so Router knows whether to dispatch or guide authorization. */
  status: 'ready' | 'needs-auth' | 'needs-secret' | 'error';
  /** Concise error message if unreachable. */
  error?: string;
}

/** Metadata the Router may use when choosing whether to delegate work. */
export interface RouterWorkerCapability {
  name: string;
  template: WorkerTemplate;
  tools: string[];
  desktop?: boolean;
  omittedTools?: number;
  skills?: Array<{ name: string; summary: string }>;
  mcpServers?: RouterMcpServerCapability[];
}

/** Keep the Router's directory useful without copying every internal tool. */
const ROUTER_VISIBLE_TOOLS = new Set([
  'bash',
  'read',
  'write',
  'edit',
  'browser_open',
  'browser_snapshot',
  'browser_read',
  'browser_click',
  'browser_tabs',
  'browser_screenshot',
  'browser_request_takeover',
  'desktop_list',
  'desktop_observe',
  'desktop_screenshot',
  'desktop_act',
  'desktop_type',
  'desktop_hotkey',
  'desktop_visual_act',
  'desktop_batch',
  'desktop_app',
  'desktop_request_takeover',
  'desktop_list_apps',
  'desktop_list_windows',
  'desktop_snapshot',
  'desktop_find',
  'desktop_get',
  'desktop_click',
  'desktop_scroll',
  'ocr_image',
  'douyin_auth_login',
  'douyin_help',
  'douyin_query',
  'douyin_write',
  'generate_image',
  'generate_video',
  'transcribe_audio',
  'text_to_speech',
]);

const ROUTER_TOOL_LIMIT = 16;
const ROUTER_DESKTOP_TOOL_LIMIT = 4;
const ROUTER_TOOL_PRIORITY = [
  'browser_open',
  'browser_snapshot',
  'browser_read',
  'browser_click',
  'browser_tabs',
  'browser_screenshot',
  'browser_request_takeover',
  'douyin_auth_login',
  'douyin_query',
  'douyin_write',
  'douyin_help',
  'desktop_list',
  'desktop_observe',
  'desktop_act',
  'desktop_visual_act',
  'desktop_batch',
  'desktop_app',
  'desktop_list_apps',
  'desktop_list_windows',
  'desktop_snapshot',
  'desktop_find',
  'desktop_get',
  'desktop_click',
  'desktop_scroll',
  'desktop_screenshot',
  'read',
  'write',
  'edit',
  'bash',
  'ocr_image',
  'generate_image',
  'generate_video',
  'transcribe_audio',
  'text_to_speech',
] as const;
const ROUTER_TOOL_RANK: ReadonlyMap<string, number> = new Map(ROUTER_TOOL_PRIORITY.map((name, index) => [name, index]));

export function summarizeWorkerTools(toolNames: readonly string[]): Pick<RouterWorkerCapability, 'tools' | 'omittedTools'> {
  const unique = [...new Set(toolNames)];
  const legacyDesktopMcp = unique.filter((name) => name.startsWith('mcp__agent_desktop_'));
  const tools = unique
    .filter((name) => ROUTER_VISIBLE_TOOLS.has(name))
    .concat(legacyDesktopMcp.slice(0, ROUTER_DESKTOP_TOOL_LIMIT))
    .sort((left, right) =>
      (ROUTER_TOOL_RANK.get(left) ?? (left.startsWith('mcp__agent_desktop_') ? ROUTER_TOOL_PRIORITY.length - 1 : ROUTER_TOOL_PRIORITY.length)) -
      (ROUTER_TOOL_RANK.get(right) ?? (right.startsWith('mcp__agent_desktop_') ? ROUTER_TOOL_PRIORITY.length - 1 : ROUTER_TOOL_PRIORITY.length)),
    );
  const visible = tools.slice(0, ROUTER_TOOL_LIMIT);
  const omitted = tools.length - visible.length + Math.max(0, legacyDesktopMcp.length - ROUTER_DESKTOP_TOOL_LIMIT);
  return omitted > 0 ? { tools: visible, omittedTools: omitted } : { tools: visible };
}

export function renderRouterWorkerCapabilities(capabilities: readonly RouterWorkerCapability[]): string {
  if (capabilities.length === 0) {
    return [
      '当前没有可展示的 Worker 工具目录。',
      '不要把 Router 自己没有的工具误判为整个系统都没有；如需执行任务，先尝试派给 Worker，再依据实际汇报说明结果。',
    ].join('\n');
  }

  const lines = [
    '当前可派发的 Worker 能力（动态只读目录；Router 不能直接调用这些工具）：',
  ];
  for (const capability of capabilities) {
    const tools = capability.tools.length > 0 ? capability.tools.join('、') : '无可展示工具';
    const suffix = capability.omittedTools ? `（另有 ${capability.omittedTools} 个工具未列出）` : '';
    const desktop = capability.desktop || capability.tools.some((tool) => tool.startsWith('mcp__agent_desktop_'));
    lines.push(`- ${capability.name} · ${capability.template}${desktop ? '（含桌面应用控制能力）' : ''}：${tools}${suffix}`);
    if (capability.skills && capability.skills.length > 0) {
      const skillLabels = capability.skills.map((skill) => skill.name).join('、');
      lines.push(`  已启用技能（可通过 read_skill 读取说明）：${skillLabels}`);
    }
    if (capability.mcpServers && capability.mcpServers.length > 0) {
      const readyMcpNames = capability.mcpServers
        .filter((server) => server.status === 'ready')
        .map((server) => server.name);
      if (readyMcpNames.length > 0) {
        lines.push(`  可调用 MCP 服务（通过 tool_search 按需发现）：${readyMcpNames.join('、')}`);
      }
    }
  }

  // Deduplicated MCP directory across workers so Router can match user intent to connected services.
  const mcpByName = new Map<string, RouterMcpServerCapability>();
  for (const capability of capabilities) {
    for (const server of capability.mcpServers ?? []) {
      const existing = mcpByName.get(server.name);
      if (!existing || (existing.status !== 'ready' && server.status === 'ready')) {
        mcpByName.set(server.name, server);
      }
    }
  }
  if (mcpByName.size > 0) {
    lines.push('已接入的外部服务（MCP，仅 Worker 可调用；Router 匹配意图后通过 open_line_of_work 派给具备该 MCP 的 Worker）：');
    for (const server of mcpByName.values()) {
      const titlePart = server.title && server.title !== server.name ? `${server.title} · ` : '';
      const statusPart =
        server.status === 'ready'
          ? '就绪'
          : server.status === 'needs-auth'
            ? '待授权（需用户到「设置 → 技能与工具 → MCP」完成 OAuth 授权）'
            : server.status === 'needs-secret'
              ? '缺少密钥（需用户到「设置 → 技能与工具 → MCP」配置 Key）'
              : `暂不可用${server.error ? `：${server.error}` : ''}`;
      const summaryPart = server.summary ? `：${server.summary}` : '';
      lines.push(`- ${server.name}（${titlePart}${statusPart}）${summaryPart}`);
    }
    lines.push(
      '当用户请求涉及以上已就绪的外部服务（例如查餐品/优惠券/点餐、地图搜店/路线、酒店比价、待办/笔记等）时，应调用 open_line_of_work 派给 Worker 执行，并在任务说明中明确指明使用对应 MCP 服务；若对应服务待授权或缺少密钥，直接简明告知用户先到「设置 → 技能与工具 → MCP」完成配置。',
    );
  }
  if (capabilities.some((capability) => capability.skills?.some((skill) => skill.name === 'skill-creator'))) {
    lines.push('用户要求创建或更新 Buddy 技能时，交给具备 skill-creator 的 Worker，并在任务里保留用户对草稿或安装的要求。收到保存成功的执行结果后再向用户确认已加入技能列表。');
  }
  if (capabilities.some((capability) => capability.skills?.some((skill) => skill.name === 'skill-installer'))) {
    lines.push('用户要求浏览、搜索或安装外部技能到 Buddy 时，交给具备 skill-installer 的 Worker，并完整传递技能链接、仓库或名称；严禁通过外部 CLI 装到 ~/.agents 或 ~/.claude。收到安装成功的执行结果后再向用户确认已加入技能列表并默认启用。');
  }
  if (
    capabilities.some((capability) =>
      capability.skills?.some((skill) => skill.name === 'storage-analyzer' || skill.name === 'file-organizer'),
    )
  ) {
    lines.push(
      '用户要求分析或清理 C 盘/磁盘空间、或整理桌面与下载文件夹时，交给具备对应技能的 Worker 先执行只读扫描并产出报告/整理清单；未经用户在对话里点名确认，严禁要求 Worker 直接删除、覆盖或移动工作区外本机文件。',
    );
  }
  if (
    capabilities.some(
      (capability) =>
        capability.tools.some((tool) => tool.startsWith('douyin_')) ||
        capability.skills?.some((skill) => skill.name === 'douyin-open-cli'),
    )
  ) {
    lines.push(
      '处理抖音账号授权、作品查询、文稿提取或发布操作时，默认只走 douyin_* / douyin-open-cli 官方 CLI 能力；其开放接口仅覆盖作品列表、文本提取、收藏与发布等字段，不含播放量、粉丝数或完播率等网页端数据。派活时以 CLI 支持范围为准，不要顺带要求或回退到浏览器抓网页，除非用户明确指定打开网页后台。',
    );
  }
  lines.push(
    '职责边界：简单的时间、天气、单次联网检索、计算或 GitHub 快速查询若 Router 自身已配好对应工具可直接答复；文档/表格读写优先用办公技能或 bash；抖音操作只用 douyin_*（默认不开浏览器抓网页）；其他网页自动化用 browser_*；仅本机桌面软件操作用 desktop_*。',
    '涉及文件读写、脚本执行、办公技能、浏览器/桌面自动化、生图视频或外部 MCP 时，应调用 open_line_of_work 交给 Worker（可按需传 contract.tool_hints 预激活工具家族）；能力目录不授予 Router 本身执行权限。',
  );
  return lines.join('\n');
}

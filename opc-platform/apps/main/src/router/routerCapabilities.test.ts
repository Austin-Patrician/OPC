import { describe, expect, it } from 'vitest';
import { renderRouterWorkerCapabilities, summarizeWorkerTools } from './routerCapabilities';

describe('Router Worker capability directory', () => {
  it('keeps only useful task tools and caps the list', () => {
    const result = summarizeWorkerTools([
      'recall',
      'bash',
      ...Array.from({ length: 20 }, () => 'desktop_snapshot'),
      ...Array.from({ length: 20 }, () => 'desktop_click'),
      'browser_open',
    ]);

    expect(result.tools).toEqual(['browser_open', 'desktop_snapshot', 'desktop_click', 'bash']);
    expect(result.omittedTools).toBeUndefined();

    const capped = summarizeWorkerTools([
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
      'desktop_list_apps',
      'desktop_list_windows',
      'desktop_snapshot',
      'desktop_find',
      'desktop_get',
      'desktop_click',
      'desktop_scroll',
      'desktop_screenshot',
    ]);
    expect(capped.tools).toEqual([
      'browser_open',
      'browser_snapshot',
      'browser_read',
      'browser_click',
      'browser_tabs',
      'browser_screenshot',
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
    ]);
    expect(capped.omittedTools).toBe(2);
  });

  it('renders metadata without granting Router execution access', () => {
    const text = renderRouterWorkerCapabilities([
      { name: '小助手', template: 'research', tools: ['desktop_list_apps', 'desktop_snapshot'] },
    ]);

    expect(text).toContain('小助手 · research：desktop_list_apps、desktop_snapshot');
    expect(text).toContain('Router 不能直接调用这些工具');
    expect(text).toContain('open_line_of_work');
    expect(text).not.toContain('desktop_snapshot(');
  });

  it('includes first-class opc.desktop and legacy agent-desktop tools in the directory', () => {
    const legacyTool = 'mcp__agent_desktop_opc_task_abc123__screenshot';
    const result = summarizeWorkerTools(['internal_tool', 'desktop_observe', 'desktop_visual_act', legacyTool]);
    expect(result.tools).toEqual(['desktop_observe', 'desktop_visual_act', legacyTool]);
    const text = renderRouterWorkerCapabilities([
      { name: '桌面助手', template: 'code', tools: result.tools, desktop: true },
    ]);
    expect(text).toContain('桌面应用控制能力');
    expect(text).toContain('desktop_observe');
  });

  it('renders enabled office productivity skills in the directory', () => {
    const text = renderRouterWorkerCapabilities([
      {
        name: '小助手',
        template: 'research',
        tools: ['read', 'write', 'bash'],
        skills: [
          { name: 'PDF 工具箱', summary: 'PDF 处理' },
          { name: '表格工具箱', summary: 'Excel 处理' },
        ],
      },
    ]);

    expect(text).toContain('已启用技能');
    expect(text).toContain('PDF 工具箱、表格工具箱');
  });

  it('exposes browser_request_takeover in Router capability summary', () => {
    const result = summarizeWorkerTools(['browser_open', 'browser_request_takeover', 'bash']);
    expect(result.tools).toEqual(['browser_open', 'browser_request_takeover', 'bash']);
  });

  it('adds skill-installer delegation guidance when a worker has skill-installer enabled', () => {
    const text = renderRouterWorkerCapabilities([
      {
        name: '小助手',
        template: 'research',
        tools: ['read', 'write', 'bash'],
        skills: [{ name: 'skill-installer', summary: '安装外部技能' }],
      },
    ]);
    expect(text).toContain('skill-installer');
    expect(text).toContain('默认启用');
    expect(text).toContain('~/.agents');
  });

  it('adds read-only first safety guidance for storage-analyzer and file-organizer', () => {
    const text = renderRouterWorkerCapabilities([
      {
        name: '日常助手',
        template: 'research',
        tools: ['read', 'write', 'bash'],
        skills: [
          { name: 'storage-analyzer', summary: 'C盘扫描分析' },
          { name: 'file-organizer', summary: '桌面整理' },
        ],
      },
    ]);
    expect(text).toContain('先执行只读扫描并产出报告/整理清单');
    expect(text).toContain('严禁要求 Worker 直接删除、覆盖或移动工作区外本机文件');
  });

  it('renders connected MCP servers and routing guidance for Router without duplicating across workers', () => {
    const text = renderRouterWorkerCapabilities([
      {
        name: '通用助手',
        template: 'research',
        tools: ['read', 'bash'],
        mcpServers: [
          {
            name: 'mcdonalds',
            title: '麦当劳中国',
            summary: '麦当劳中国官方服务：查询活动日历、餐品与营养信息、领券及辅助点餐',
            tools: 8,
            status: 'ready',
          },
          {
            name: 'notion',
            title: 'Notion',
            summary: 'Notion 官方服务：检索、读取与更新个人笔记',
            status: 'needs-auth',
          },
        ],
      },
      {
        name: '研发助手',
        template: 'code',
        tools: ['read', 'write', 'bash'],
        mcpServers: [
          {
            name: 'mcdonalds',
            title: '麦当劳中国',
            summary: '麦当劳中国官方服务：查询活动日历、餐品与营养信息、领券及辅助点餐',
            tools: 8,
            status: 'ready',
          },
          {
            name: 'amap',
            title: '高德地图',
            summary: '高德地图官方服务：地点搜索、周边推荐、路径规划',
            status: 'needs-secret',
          },
        ],
      },
    ]);

    expect(text).toContain('可调用 MCP 服务（通过 tool_search 按需发现）：mcdonalds');
    expect(text).toContain('已接入的外部服务（MCP');
    // Ready MCP servers intentionally omit dynamic tool counts to keep Router's system-prompt KV cache stable.
    expect(text).toContain('mcdonalds（麦当劳中国 · 就绪）');
    expect(text).toContain('notion（Notion · 待授权');
    expect(text).toContain('amap（高德地图 · 缺少密钥');
    expect(text).toContain('明确指明使用对应 MCP 服务');
    // Deduplicated in the summary directory: `mcdonalds（麦当劳中国` appears only once.
    expect(text.match(/mcdonalds（麦当劳中国/g)).toHaveLength(1);
  });

  it('keeps douyin_* tools inside Router tool limit ahead of legacy desktop tools and omits Douyin guidance when inactive', () => {
    const withoutDouyin = renderRouterWorkerCapabilities([
      { name: '助手', template: 'research', tools: ['browser_open', 'read', 'write', 'bash'] },
    ]);
    expect(withoutDouyin).not.toContain('douyin-open-cli');
    expect(withoutDouyin).not.toContain('回退到浏览器抓网页');

    const withAllCaps = summarizeWorkerTools([
      'browser_open',
      'browser_snapshot',
      'browser_read',
      'browser_click',
      'browser_tabs',
      'browser_screenshot',
      'browser_request_takeover',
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
      'douyin_auth_login',
      'douyin_query',
      'douyin_write',
      'douyin_help',
    ]);
    expect(withAllCaps.tools).toEqual(
      expect.arrayContaining(['douyin_auth_login', 'douyin_query', 'douyin_write', 'douyin_help']),
    );

    const withDouyinText = renderRouterWorkerCapabilities([
      {
        name: '运营',
        template: 'ops',
        tools: withAllCaps.tools,
        skills: [{ name: 'douyin-open-cli', summary: '抖音开放 CLI' }],
      },
    ]);
    expect(withDouyinText).toContain('douyin-open-cli');
    expect(withDouyinText).toContain('默认只走 douyin_* / douyin-open-cli 官方 CLI 能力');
    expect(withDouyinText).toContain('不要顺带要求或回退到浏览器抓网页');
  });
});

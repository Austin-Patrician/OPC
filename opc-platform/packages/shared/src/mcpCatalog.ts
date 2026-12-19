/**
 * Curated MCP Connector Catalog shared across main process and renderer.
 *
 * Admission rules:
 * 1. Free for personal use (zero subscription/per-call paywall) and low setup friction.
 * 2. Official connectors (`source: 'official'`, default) use first-party official Streamable HTTP
 *    endpoints with zero-key public access, personal OAuth 2.1 + DCR, or encrypted user-owned keys
 *    in `mcp-secrets.json`.
 * 3. Community open-source connectors (`source: 'community'`) use zero-key local `stdio` packages
 *    with permissive licenses and are clearly labeled in the UI.
 */

export type McpConnectorSource = 'official' | 'community';

export interface McpConnectorStdioSpec {
  command: string;
  args: readonly string[];
  env?: Record<string, string>;
  /** Optional higher timeout for first-run cold start (e.g. `npx -y` package download). */
  timeoutSeconds?: number;
}

export type McpConnectorCategory =
  | 'tasks'
  | 'notes'
  | 'design'
  | 'lifestyle'
  | 'storage'
  | 'productivity';

export const MCP_CONNECTOR_CATEGORIES: readonly McpConnectorCategory[] = [
  'lifestyle',
  'tasks',
  'notes',
  'design',
  'storage',
  'productivity',
] as const;

export type McpConnectorAuthSpec =
  | {
      kind: 'oauth';
      /** Verified dynamic client registration (`dcr`) or automatic discovery (`auto`). */
      registration: 'dcr' | 'auto';
      scope?: string;
    }
  | {
      kind: 'secret';
      /** Placeholder key inside `mcp-secrets.json` (e.g. `AMAP_KEY`). */
      secretKey: string;
      /** Where the secret is injected when connecting. */
      placement: 'query' | 'header';
      /** Query parameter name (`key`, `ak`) or HTTP header (`Authorization`, `X-API-Key`). */
      targetName: string;
      /** Optional value prefix such as `'Bearer '`. */
      valuePrefix?: string;
      /** Official vendor console URL where the user creates their own personal key. */
      consoleUrl: string;
      secretLabelZh: string;
      secretLabelEn: string;
      secretPlaceholder: string;
      guideStepsZh: readonly string[];
      guideStepsEn: readonly string[];
    }
  | {
      kind: 'none';
    };

export interface McpConnectorPreset {
  id: string;
  /** Default server name written to `mcp.json` (`[A-Za-z0-9_-]+`). */
  serverName: string;
  category: McpConnectorCategory;
  /** Official first-party connector (`official`, default) vs open-source community connector (`community`). */
  source?: McpConnectorSource;
  nameZh: string;
  nameEn: string;
  summaryZh: string;
  summaryEn: string;
  /** Concise prompt description for `tool_search` discovery. */
  agentDescription: string;
  /** Official Streamable HTTP URL (or template with `${SECRET_KEY}` placeholder for query auth). */
  url?: string;
  /** Local stdio launch specification for zero-key open-source community connectors. */
  stdio?: McpConnectorStdioSpec;
  homepageUrl: string;
  docsUrl: string;
  auth: McpConnectorAuthSpec;
  /** Local vector icon identifier rendered by `McpConnectorIcon`. */
  iconId: string;
  exposure?: 'deferred' | 'direct';
  region: 'cn' | 'global';
  /**
   * Fallback case-insensitive regex patterns for tools that MUST require human approval
   * even if the remote MCP server omitted `destructiveHint` / `openWorldHint` annotations.
   */
  approvalToolPatterns?: readonly string[];
}

const TRANSACTION_APPROVAL_PATTERNS = [
  'order',
  'create_order',
  'submit',
  'checkout',
  'pay',
  'purchase',
  'book',
  'reserve',
  'ride',
  'taxi',
  'call_car',
  'dispatch',
  'cancel',
  'redeem',
  'claim',
  'coupon',
  'delete',
  'remove',
] as const;

export const MCP_CONNECTOR_CATALOG: readonly McpConnectorPreset[] = [
  // ── Verified Official OAuth 2.1 + DCR Personal Connectors ───────────────
  {
    id: 'dida365',
    serverName: 'dida365',
    category: 'tasks',
    nameZh: '滴答清单（中国版）',
    nameEn: 'Dida365 (China)',
    summaryZh: '管理你的日常待办、日程提醒、清单与打卡习惯，个人账号一键授权。',
    summaryEn: 'Manage your personal tasks, schedules, checklists, and habits via official OAuth.',
    agentDescription: '滴答清单（中国版）：查询、创建和更新个人待办事项、清单与日程安排',
    url: 'https://mcp.dida365.com/mcp',
    homepageUrl: 'https://dida365.com',
    docsUrl: 'https://dida365.com',
    auth: { kind: 'oauth', registration: 'dcr' },
    iconId: 'dida365',
    region: 'cn',
  },
  {
    id: 'variflight',
    serverName: 'variflight',
    category: 'lifestyle',
    nameZh: '飞常准 VariFlight',
    nameEn: 'VariFlight Aviation',
    summaryZh: '查询实时航班动态、机场天气、票价趋势与行程方案，原生支持 OAuth 授权。',
    summaryEn: 'Track live flights, airport weather, fares, and travel itineraries via official OAuth.',
    agentDescription: '飞常准官方航空服务：查询航班动态、延误预测、机场天气与出行方案',
    url: 'https://ai.variflight.com/servers/aviation/mcp',
    homepageUrl: 'https://ai.variflight.com',
    docsUrl: 'https://ai.variflight.com',
    auth: { kind: 'oauth', registration: 'dcr' },
    iconId: 'variflight',
    region: 'cn',
  },
  {
    id: 'notion',
    serverName: 'notion',
    category: 'notes',
    nameZh: 'Notion',
    nameEn: 'Notion',
    summaryZh: '读写个人笔记、生活知识库、页面与数据库，授权后按空间权限安全访问。',
    summaryEn: 'Search, read, and update your personal Notion pages, wikis, and databases.',
    agentDescription: 'Notion 官方服务：检索、读取与更新个人笔记、文档页面和数据库',
    url: 'https://mcp.notion.com/mcp',
    homepageUrl: 'https://www.notion.so',
    docsUrl: 'https://developers.notion.com/docs/mcp',
    auth: { kind: 'oauth', registration: 'dcr' },
    iconId: 'notion',
    region: 'global',
  },
  {
    id: 'todoist',
    serverName: 'todoist',
    category: 'tasks',
    nameZh: 'Todoist',
    nameEn: 'Todoist',
    summaryZh: '跨平台个人任务清单与日常提醒，一句话新增、拆解或勾选完成事项。',
    summaryEn: 'Capture, organize, and complete personal tasks and reminders in Todoist.',
    agentDescription: 'Todoist 官方服务：查询、创建、安排与完成个人待办任务和项目',
    url: 'https://ai.todoist.net/mcp',
    homepageUrl: 'https://todoist.com',
    docsUrl: 'https://todoist.com/help',
    auth: { kind: 'oauth', registration: 'dcr' },
    iconId: 'todoist',
    region: 'global',
  },
  {
    id: 'canva',
    serverName: 'canva',
    category: 'design',
    nameZh: 'Canva 可画',
    nameEn: 'Canva',
    summaryZh: '检索和管理你的海报、演示文稿、社媒配图与设计模板，个人账号直连。',
    summaryEn: 'Browse, create, and manage your Canva designs, templates, and brand assets.',
    agentDescription: 'Canva 可画官方服务：搜索、读取、生成与管理个人设计作品与素材',
    url: 'https://mcp.canva.com/mcp',
    homepageUrl: 'https://www.canva.com',
    docsUrl: 'https://www.canva.dev/docs/connect/',
    auth: { kind: 'oauth', registration: 'dcr' },
    iconId: 'canva',
    region: 'global',
  },
  {
    id: 'dropbox',
    serverName: 'dropbox',
    category: 'storage',
    nameZh: 'Dropbox',
    nameEn: 'Dropbox',
    summaryZh: '搜索、读取与整理个人 Dropbox 云盘中的文档和共享文件。',
    summaryEn: 'Search, inspect, and organize files stored in your personal Dropbox.',
    agentDescription: 'Dropbox 官方云盘服务：搜索、读取与管理个人云端文件与目录',
    url: 'https://mcp.dropbox.com/mcp',
    homepageUrl: 'https://www.dropbox.com',
    docsUrl: 'https://www.dropbox.com/developers',
    auth: { kind: 'oauth', registration: 'dcr' },
    iconId: 'dropbox',
    region: 'global',
  },
  {
    id: 'miro',
    serverName: 'miro',
    category: 'design',
    nameZh: 'Miro',
    nameEn: 'Miro',
    summaryZh: '读写个人白板、思维导图与流程图，把脑暴内容直接整理成结构化方案。',
    summaryEn: 'Read and collaborate on Miro whiteboards, mind maps, and visual diagrams.',
    agentDescription: 'Miro 官方白板服务：检索、读取与编辑白板卡片、思维导图和流程图',
    url: 'https://mcp.miro.com/',
    homepageUrl: 'https://miro.com',
    docsUrl: 'https://developers.miro.com',
    auth: { kind: 'oauth', registration: 'dcr' },
    iconId: 'miro',
    region: 'global',
  },
  {
    id: 'readwise',
    serverName: 'readwise',
    category: 'notes',
    nameZh: 'Readwise / Reader',
    nameEn: 'Readwise / Reader',
    summaryZh: '检索你收藏的文章、书籍划线与阅读笔记，方便写作和复盘时随手引用。',
    summaryEn: 'Search your personal reading library, article highlights, and book notes.',
    agentDescription: 'Readwise 官方阅读服务：检索个人书摘、文章高亮与 Reader 稍后读库',
    url: 'https://mcp2.readwise.io/mcp',
    homepageUrl: 'https://readwise.io',
    docsUrl: 'https://readwise.io/mcp',
    auth: { kind: 'oauth', registration: 'dcr' },
    iconId: 'readwise',
    region: 'global',
  },
  {
    id: 'airtable',
    serverName: 'airtable',
    category: 'storage',
    nameZh: 'Airtable',
    nameEn: 'Airtable',
    summaryZh: '查询和更新个人结构化数据表、记账清单、旅行表与轻量项目库。',
    summaryEn: 'Query and update structured bases, trackers, and tables in Airtable.',
    agentDescription: 'Airtable 官方服务：查询、筛选与更新个人结构化数据表和记录',
    url: 'https://mcp.airtable.com/mcp',
    homepageUrl: 'https://airtable.com',
    docsUrl: 'https://airtable.com/developers',
    auth: { kind: 'oauth', registration: 'dcr' },
    iconId: 'airtable',
    region: 'global',
  },
  {
    id: 'ticktick',
    serverName: 'ticktick',
    category: 'tasks',
    nameZh: 'TickTick（国际版）',
    nameEn: 'TickTick (Global)',
    summaryZh: '国际版 TickTick 账号官方直连，管理任务清单、日程与番茄专注记录。',
    summaryEn: 'Official TickTick global account connector for tasks, calendars, and lists.',
    agentDescription: 'TickTick（国际版）官方服务：管理个人任务、日程与项目清单',
    url: 'https://mcp.ticktick.com/mcp',
    homepageUrl: 'https://ticktick.com',
    docsUrl: 'https://ticktick.com',
    auth: { kind: 'oauth', registration: 'dcr' },
    iconId: 'ticktick',
    region: 'global',
  },
  {
    id: 'linear',
    serverName: 'linear',
    category: 'productivity',
    nameZh: 'Linear',
    nameEn: 'Linear',
    summaryZh: '查询、创建和推进个人与小团队项目 Issue、周期与文档。',
    summaryEn: 'Search, create, and track issues, cycles, and project docs in Linear.',
    agentDescription: 'Linear 官方服务：查询、新建和更新项目 Issue、周期和任务状态',
    url: 'https://mcp.linear.app/mcp',
    homepageUrl: 'https://linear.app',
    docsUrl: 'https://linear.app/docs/mcp',
    auth: { kind: 'oauth', registration: 'dcr' },
    iconId: 'linear',
    region: 'global',
  },
  {
    id: 'huggingface',
    serverName: 'huggingface',
    category: 'productivity',
    nameZh: 'Hugging Face',
    nameEn: 'Hugging Face',
    summaryZh: '检索开源模型、数据集、论文与 Spaces 应用，个人账号免费授权。',
    summaryEn: 'Explore open models, datasets, papers, and Spaces with your Hugging Face account.',
    agentDescription: 'Hugging Face 官方服务：检索开源 AI 模型、论文、数据集和 Spaces',
    url: 'https://huggingface.co/mcp',
    homepageUrl: 'https://huggingface.co',
    docsUrl: 'https://huggingface.co/docs',
    auth: { kind: 'oauth', registration: 'dcr' },
    iconId: 'huggingface',
    region: 'global',
  },

  // ── Verified Official Streamable HTTP + Personal Encrypted Key/Token ────
  {
    id: 'amap',
    serverName: 'amap',
    category: 'lifestyle',
    nameZh: '高德地图',
    nameEn: 'Amap (Gaode Maps)',
    summaryZh: '官方地图与出行服务：搜周边餐厅景点、驾车/公交/步行路线规划与天气。',
    summaryEn: 'Official Amap LBS: POI search, driving/transit/walking routes, geocoding, and weather.',
    agentDescription: '高德地图官方服务：地点搜索、周边推荐、路径规划、距离测算与城市天气',
    url: 'https://mcp.amap.com/mcp?key=${AMAP_KEY}',
    homepageUrl: 'https://lbs.amap.com',
    docsUrl: 'https://lbs.amap.com/api/mcp-server/summary',
    auth: {
      kind: 'secret',
      secretKey: 'AMAP_KEY',
      placement: 'query',
      targetName: 'key',
      consoleUrl: 'https://console.amap.com/dev/key/app',
      secretLabelZh: '高德 Web 服务 Key',
      secretLabelEn: 'Amap Web Service Key',
      secretPlaceholder: '粘贴高德 Web 服务 Key',
      guideStepsZh: [
        '打开高德开放平台控制台并登录个人账号',
        '创建应用后点击「添加 Key」，服务平台务必勾选「Web 服务」',
        '复制生成的 Key 粘贴到上方，保存后会自动加密存储在本地',
      ],
      guideStepsEn: [
        'Sign in to the Amap Open Platform console with your personal account.',
        'Create an app, click Add Key, and choose "Web Service" as the platform.',
        'Paste the Key above; Buddy encrypts it locally and injects it only at runtime.',
      ],
    },
    iconId: 'amap',
    region: 'cn',
  },
  {
    id: 'baidu-maps',
    serverName: 'baidu_maps',
    category: 'lifestyle',
    nameZh: '百度地图',
    nameEn: 'Baidu Maps',
    summaryZh: '官方地图与路况服务：POI 检索、多方式路线规划、实时路况与天气。',
    summaryEn: 'Official Baidu Maps MCP: place search, navigation routing, traffic, and weather.',
    agentDescription: '百度地图官方服务：地点检索、地理编码、路线规划、实时路况与天气查询',
    url: 'https://mcp.map.baidu.com/mcp?ak=${BAIDU_AK}',
    homepageUrl: 'https://lbsyun.baidu.com',
    docsUrl: 'https://lbsyun.baidu.com/faq/api?title=mcpserver/base',
    auth: {
      kind: 'secret',
      secretKey: 'BAIDU_AK',
      placement: 'query',
      targetName: 'ak',
      consoleUrl: 'https://lbsyun.baidu.com/apiconsole/key',
      secretLabelZh: '百度地图服务端 AK',
      secretLabelEn: 'Baidu Maps Server AK',
      secretPlaceholder: '粘贴百度地图服务端 AK',
      guideStepsZh: [
        '打开百度地图开放平台控制台登录个人账号',
        '点击「创建应用」，应用类型选择「服务端」并保留基础检索与路线服务',
        '复制访问应用（AK）粘贴到上方，系统会加密保存',
      ],
      guideStepsEn: [
        'Open the Baidu Maps console and sign in.',
        'Create a "Server" type application with search and routing APIs enabled.',
        'Paste your AK above; Buddy stores it encrypted on this device.',
      ],
    },
    iconId: 'baidu-maps',
    region: 'cn',
  },
  {
    id: 'tencent-lbs',
    serverName: 'tencent_lbs',
    category: 'lifestyle',
    nameZh: '腾讯位置服务',
    nameEn: 'Tencent Location Service',
    summaryZh: '腾讯地图官方 LBS 能力：周边探店检索、路径规划与精准地理编码。',
    summaryEn: 'Official Tencent Map LBS: nearby place search, routing, and geocoding.',
    agentDescription: '腾讯位置服务官方地图：周边 POI 搜索、路径规划与地址解析',
    url: 'https://mcp.map.qq.com/mcp?key=${TENCENT_LBS_KEY}&format=0',
    homepageUrl: 'https://lbs.qq.com',
    docsUrl: 'https://lbs.qq.com/service/MCPServer/MCPServerGuide/overview',
    auth: {
      kind: 'secret',
      secretKey: 'TENCENT_LBS_KEY',
      placement: 'query',
      targetName: 'key',
      consoleUrl: 'https://lbs.qq.com/dev/console/application/mine',
      secretLabelZh: '腾讯位置服务 WebService Key',
      secretLabelEn: 'Tencent LBS WebService Key',
      secretPlaceholder: '粘贴腾讯位置服务 Key',
      guideStepsZh: [
        '登录腾讯位置服务控制台并新建个人应用',
        '添加 Key 时勾选启用「WebServiceAPI」权限',
        '复制 Key 粘贴到上方并测试连通',
      ],
      guideStepsEn: [
        'Sign in to Tencent Location Service console and create an app.',
        'Add a Key with WebServiceAPI enabled.',
        'Paste the Key above and test the connection.',
      ],
    },
    iconId: 'tencent-lbs',
    region: 'cn',
  },
  {
    id: 'mcdonalds',
    serverName: 'mcdonalds',
    category: 'lifestyle',
    nameZh: '麦当劳中国',
    nameEn: "McDonald's China",
    summaryZh: '官方餐饮服务：查近期活动日历、营养信息、领优惠券与辅助点餐（下单强制确认）。',
    summaryEn: "Official McDonald's China MCP: campaigns, coupons, menu info, and guided ordering.",
    agentDescription: '麦当劳中国官方服务：查询活动日历、餐品与营养信息、领券及辅助点餐',
    url: 'https://mcp.mcd.cn',
    homepageUrl: 'https://open.mcd.cn/mcp',
    docsUrl: 'https://open.mcd.cn/mcp',
    auth: {
      kind: 'secret',
      secretKey: 'MCD_TOKEN',
      placement: 'header',
      targetName: 'Authorization',
      valuePrefix: 'Bearer ',
      consoleUrl: 'https://open.mcd.cn/mcp',
      secretLabelZh: '麦当劳官方 MCP Token',
      secretLabelEn: "McDonald's Official MCP Token",
      secretPlaceholder: '粘贴麦当劳控制台生成的 MCP Token',
      guideStepsZh: [
        '打开 open.mcd.cn/mcp，使用个人手机号验证码登录',
        '进入控制台激活并免费生成你的专属 MCP Token',
        '粘贴到上方；涉及领券或下单的动作 Buddy 会先弹窗请你确认，付款仍由你本人完成',
      ],
      guideStepsEn: [
        'Visit open.mcd.cn/mcp and sign in with your mobile number.',
        'Activate and copy your personal MCP Token from the console.',
        'Paste above; Buddy requires your approval before claiming coupons or placing orders.',
      ],
    },
    iconId: 'mcdonalds',
    region: 'cn',
    approvalToolPatterns: TRANSACTION_APPROVAL_PATTERNS,
  },
  {
    id: 'didi',
    serverName: 'didi',
    category: 'lifestyle',
    nameZh: '滴滴出行',
    nameEn: 'DiDi Mobility',
    summaryZh: '官方出行叫车服务：预估价格、查询行程订单与辅助叫车（发单前强制人工确认）。',
    summaryEn: 'Official DiDi MCP: ride estimates, trip status, and approval-gated ride booking.',
    agentDescription: '滴滴出行官方服务：预估打车费用、查询行程与在用户确认后叫车',
    url: 'https://mcp.didichuxing.com/mcp-servers?key=${DIDI_KEY}',
    homepageUrl: 'https://mcp.didichuxing.com',
    docsUrl: 'https://mcp.didichuxing.com',
    auth: {
      kind: 'secret',
      secretKey: 'DIDI_KEY',
      placement: 'query',
      targetName: 'key',
      consoleUrl: 'https://mcp.didichuxing.com',
      secretLabelZh: '滴滴官方 MCP Key',
      secretLabelEn: 'DiDi Official MCP Key',
      secretPlaceholder: '粘贴滴滴个人 MCP Key',
      guideStepsZh: [
        '打开滴滴出行官方 MCP 平台并登录你的个人滴滴账号',
        '在控制台激活并复制个人专属 MCP Key',
        '粘贴到上方；叫车、预约或取消订单前 Buddy 均会先请求你的明确确认',
      ],
      guideStepsEn: [
        'Visit the DiDi official MCP portal and sign in with your DiDi account.',
        'Activate and copy your personal MCP Key.',
        'Paste above; Buddy asks for explicit approval before booking or canceling rides.',
      ],
    },
    iconId: 'didi',
    region: 'cn',
    approvalToolPatterns: TRANSACTION_APPROVAL_PATTERNS,
  },
  {
    id: 'fliggy',
    serverName: 'fliggy',
    category: 'lifestyle',
    nameZh: '飞猪 FlyAI',
    nameEn: 'Fliggy FlyAI',
    summaryZh: '官方差旅与旅行服务：机票、酒店、门票与目的地行程规划查询。',
    summaryEn: 'Official Fliggy travel MCP: flights, hotels, attraction tickets, and trip planning.',
    agentDescription: '飞猪 FlyAI 官方差旅服务：查询机票、酒店、门票与定制旅行攻略',
    url: 'https://flyai.open.fliggy.com/mcp',
    homepageUrl: 'https://flyai.open.fliggy.com',
    docsUrl: 'https://flyai.open.fliggy.com',
    auth: {
      kind: 'secret',
      secretKey: 'FLIGGY_KEY',
      placement: 'header',
      targetName: 'Authorization',
      valuePrefix: 'Bearer ',
      consoleUrl: 'https://flyai.open.fliggy.com',
      secretLabelZh: '飞猪 FlyAI API Key',
      secretLabelEn: 'Fliggy FlyAI API Key',
      secretPlaceholder: '粘贴飞猪 FlyAI API Key',
      guideStepsZh: [
        '打开飞猪 FlyAI 开放平台并登录淘宝/飞猪个人账号',
        '在控制台申请并复制 API Key',
        '粘贴到上方并测试连通',
      ],
      guideStepsEn: [
        'Open the Fliggy FlyAI portal and sign in with your account.',
        'Generate and copy your API Key in the console.',
        'Paste above and test the connection.',
      ],
    },
    iconId: 'fliggy',
    region: 'cn',
    approvalToolPatterns: TRANSACTION_APPROVAL_PATTERNS,
  },
  {
    id: 'rollinggo',
    serverName: 'rollinggo',
    category: 'lifestyle',
    nameZh: 'RollingGo 酒店',
    nameEn: 'RollingGo Hotels',
    summaryZh: '官方全球酒店查询服务：直连全球酒店实时房型、价格与筛选对比。',
    summaryEn: 'Official global hotel MCP for live room availability, rates, and comparisons.',
    agentDescription: 'RollingGo 官方酒店服务：查询全球酒店实时房态、价格与房型对比',
    url: 'https://mcp.rollinggo.ai/mcp',
    homepageUrl: 'https://mcp.rollinggo.ai',
    docsUrl: 'https://mcp.rollinggo.ai',
    auth: {
      kind: 'secret',
      secretKey: 'ROLLINGGO_KEY',
      placement: 'header',
      targetName: 'Authorization',
      valuePrefix: 'Bearer ',
      consoleUrl: 'https://mcp.rollinggo.ai',
      secretLabelZh: 'RollingGo API Key',
      secretLabelEn: 'RollingGo API Key',
      secretPlaceholder: '粘贴 RollingGo API Key',
      guideStepsZh: [
        '前往 RollingGo 开放平台或魔搭广场申请免费个人 API Key',
        '将 API Key 粘贴到上方并测试连通',
      ],
      guideStepsEn: [
        'Request a free personal API Key from RollingGo.',
        'Paste the API Key above and test the connection.',
      ],
    },
    iconId: 'rollinggo',
    region: 'cn',
    approvalToolPatterns: TRANSACTION_APPROVAL_PATTERNS,
  },
  {
    id: 'luckin',
    serverName: 'luckin',
    category: 'lifestyle',
    source: 'official',
    nameZh: '瑞幸咖啡',
    nameEn: 'Luckin Coffee',
    summaryZh: '官方咖啡点单服务：查附近门店、浏览菜单、看券算价与生成待支付订单（下单前强制人工确认）。',
    summaryEn: 'Official Luckin Coffee MCP: nearby stores, menu browsing, pricing, and approval-gated ordering.',
    agentDescription: '瑞幸咖啡官方服务：查询附近门店与饮品菜单、核对优惠价，并在用户确认后生成待支付点单',
    url: 'https://gwmcp.lkcoffee.com/order/user/mcp',
    homepageUrl: 'https://open.lkcoffee.com/mcp',
    docsUrl: 'https://open.lkcoffee.com/mcp',
    auth: {
      kind: 'secret',
      secretKey: 'LUCKIN_TOKEN',
      placement: 'header',
      targetName: 'Authorization',
      valuePrefix: 'Bearer ',
      consoleUrl: 'https://open.lkcoffee.com/mcp',
      secretLabelZh: '瑞幸咖啡官方 MCP Token',
      secretLabelEn: 'Luckin Coffee Official MCP Token',
      secretPlaceholder: '粘贴瑞幸开放平台生成的 MCP Token',
      guideStepsZh: [
        '打开 open.lkcoffee.com/mcp，使用个人瑞幸账号登录',
        '在控制台免费申请并复制你的专属 MCP Token',
        '粘贴到上方；涉及领券或生成订单的动作 Buddy 会先弹窗请你确认，付款仍由你本人完成',
      ],
      guideStepsEn: [
        'Visit open.lkcoffee.com/mcp and sign in with your personal Luckin account.',
        'Generate and copy your free personal MCP Token from the console.',
        'Paste above; Buddy asks for approval before claiming coupons or placing orders.',
      ],
    },
    iconId: 'luckin',
    region: 'cn',
    approvalToolPatterns: TRANSACTION_APPROVAL_PATTERNS,
  },
  // ── Verified Official Free Zero-Key Streamable HTTP Connectors ──────────
  {
    id: 'context7',
    serverName: 'context7',
    category: 'productivity',
    source: 'official',
    nameZh: 'Context7 技术文档',
    nameEn: 'Context7 Docs',
    summaryZh: '官方开源文档检索服务：查询各类框架与库的最新官方 API 文档与代码示例，免 Key 一键直连。',
    summaryEn: 'Official up-to-date library documentation and code examples with zero API key.',
    agentDescription: 'Context7 官方技术文档服务：解析开源库与框架 ID 并检索最新版官方文档与代码示例',
    url: 'https://mcp.context7.com/mcp',
    homepageUrl: 'https://context7.com',
    docsUrl: 'https://github.com/upstash/context7',
    auth: { kind: 'none' },
    iconId: 'context7',
    region: 'global',
  },
  {
    id: 'deepwiki',
    serverName: 'deepwiki',
    category: 'productivity',
    source: 'official',
    nameZh: 'DeepWiki 开源源码库',
    nameEn: 'DeepWiki',
    summaryZh: '官方 GitHub 开源仓库架构百科：免克隆直接阅读任意公开项目结构、文档并深度问答，免 Key 直连。',
    summaryEn: 'Official GitHub repository wiki: browse project structure, docs, and ask codebase questions with zero API key.',
    agentDescription: 'DeepWiki 官方开源源码百科：查看 GitHub 公开仓库文档目录、读取源码解析并直接提问架构细节',
    url: 'https://mcp.deepwiki.com/mcp',
    homepageUrl: 'https://deepwiki.com',
    docsUrl: 'https://docs.devin.ai/work-with-devin/deepwiki-mcp',
    auth: { kind: 'none' },
    iconId: 'deepwiki',
    region: 'global',
  },
  {
    id: 'health-vietnam',
    serverName: 'health_vietnam',
    category: 'lifestyle',
    source: 'official',
    nameZh: 'Health Vietnam 循证医学与健康计算',
    nameEn: 'Health Vietnam Medical MCP',
    summaryZh: '免 Key 直连公共健康知识图谱：检索 41 项 WHO 亚太/临床计算器、双语医学指南与越南医疗名录（仅公开只读工具，非诊疗用途）。',
    summaryEn: 'Zero-key read-only public health knowledge server: query WHO Asia-Pacific clinical calculators, medical guides, and bilingual directory data.',
    agentDescription: 'Health Vietnam 公共健康知识 MCP：检索医学指南、WHO 亚太临床指标计算、越南医保/个税估算与医疗目录（仅只读公开信息）',
    url: 'https://healthvietnam.com/mcp',
    homepageUrl: 'https://healthvietnam.com',
    docsUrl: 'https://github.com/healthvietnam/healthvietnam.com',
    auth: { kind: 'none' },
    iconId: 'health-vietnam',
    region: 'global',
  },
  // ── Curated Free Zero-Key Open-Source Community MCP Connectors ──────────
  {
    id: 'trends-hub',
    serverName: 'trends_hub',
    category: 'lifestyle',
    source: 'community',
    nameZh: 'Trends Hub 全网热榜',
    nameEn: 'Trends Hub',
    summaryZh: '开源免费全网热点聚合：一站查看 36氪、B站、豆瓣、抖音、掘金、InfoQ、BBC 等 20+ 平台实时榜单，免 Key 一键启用。',
    summaryEn: 'Free open-source trending aggregator across 20+ news, tech, and social platforms with zero API key.',
    agentDescription: 'Trends Hub 开源全网热榜服务：抓取 36氪、B站、豆瓣、抖音、掘金、InfoQ、BBC 等多平台实时热门榜单与资讯',
    stdio: {
      command: 'npx',
      args: ['-y', 'mcp-trends-hub'],
      timeoutSeconds: 90,
    },
    homepageUrl: 'https://github.com/baranwang/mcp-trends-hub',
    docsUrl: 'https://github.com/baranwang/mcp-trends-hub',
    auth: { kind: 'none' },
    iconId: 'trends-hub',
    region: 'cn',
  },
  {
    id: 'howtocook',
    serverName: 'howtocook',
    category: 'lifestyle',
    source: 'community',
    nameZh: 'HowToCook 食谱',
    nameEn: 'HowToCook Recipes',
    summaryZh: '开源免费家常菜谱助手：按人数、忌口与预算推荐今日菜单、规划一周食谱与买菜清单，免 Key 一键启用。',
    summaryEn: 'Free open-source Chinese recipe planner: daily dish ideas, weekly meal plans, and shopping lists with zero API key.',
    agentDescription: 'HowToCook 开源食谱服务：按分类查菜谱做法、按人数和忌口推荐搭配与一周膳食清单',
    stdio: {
      command: 'npx',
      args: ['-y', 'howtocook-mcp'],
      timeoutSeconds: 90,
    },
    homepageUrl: 'https://github.com/worryzyy/howtocook-mcp',
    docsUrl: 'https://github.com/worryzyy/howtocook-mcp',
    auth: { kind: 'none' },
    iconId: 'howtocook',
    region: 'cn',
  },
  {
    id: '12306',
    serverName: '12306',
    category: 'lifestyle',
    source: 'community',
    nameZh: '12306 火车票',
    nameEn: '12306 Train Tickets',
    summaryZh: '开源免费铁路查询工具：实时查全国高铁/火车余票、时刻表、经停站与中转换乘方案，免 Key 一键启用。',
    summaryEn: 'Free open-source China Railway 12306 search: live ticket availability, schedules, stops, and transfers with zero API key.',
    agentDescription: '12306 开源铁路查询服务：查询全国高铁动车余票、车次时刻、停靠站与中转换乘方案',
    stdio: {
      command: 'npx',
      args: ['-y', '12306-mcp'],
      timeoutSeconds: 90,
    },
    homepageUrl: 'https://github.com/Joooook/12306-mcp',
    docsUrl: 'https://github.com/Joooook/12306-mcp',
    auth: { kind: 'none' },
    iconId: '12306',
    region: 'cn',
  },
] as const;

export function getPresetTransport(preset: McpConnectorPreset | undefined): 'http' | 'stdio' {
  return preset?.stdio ? 'stdio' : 'http';
}

export function getPresetTarget(preset: McpConnectorPreset | undefined): string | undefined {
  if (!preset) return undefined;
  if (preset.stdio) {
    return [preset.stdio.command, ...preset.stdio.args].join(' ');
  }
  return preset.url;
}

export function isCommunityPreset(preset: McpConnectorPreset | undefined): boolean {
  return preset?.source === 'community';
}

export function findMcpConnectorById(id: string | undefined): McpConnectorPreset | undefined {
  if (!id) return undefined;
  return MCP_CONNECTOR_CATALOG.find((entry) => entry.id === id);
}

export function findMcpConnectorByServerName(name: string | undefined): McpConnectorPreset | undefined {
  if (!name) return undefined;
  return MCP_CONNECTOR_CATALOG.find((entry) => entry.serverName === name || entry.id === name);
}

function normalizeEndpointIdentity(rawUrl: string): string | null {
  try {
    const parsed = new URL(rawUrl.replace(/\$\{[A-Za-z0-9_]+\}/g, 'placeholder'));
    const pathname = parsed.pathname.replace(/\/+$/, '') || '/';
    return `${parsed.origin.toLowerCase()}${pathname}`;
  } catch {
    return null;
  }
}

export function findMcpConnectorByUrl(url: string | undefined): McpConnectorPreset | undefined {
  if (!url) return undefined;
  const target = normalizeEndpointIdentity(url);
  if (!target) return undefined;
  return MCP_CONNECTOR_CATALOG.find(
    (entry) => typeof entry.url === 'string' && normalizeEndpointIdentity(entry.url) === target,
  );
}

/**
 * Curated lifestyle & everyday MCP connector presets featured in first-run onboarding.
 *
 * - `quick`: zero-key community stdio tools and personal OAuth 2.1 services (low friction).
 * - `key`: high-frequency lifestyle services requiring a personal vendor API key/token.
 */
export const ONBOARDING_LIFESTYLE_PRESET_IDS = {
  zh: {
    quick: ['trends-hub', 'howtocook', '12306', 'variflight', 'dida365', 'notion'],
    key: ['amap', 'mcdonalds', 'luckin', 'didi', 'fliggy'],
  },
  global: {
    quick: ['todoist', 'ticktick', 'notion', 'readwise', 'trends-hub', 'variflight'],
    key: [] as readonly string[],
  },
} as const;

/** Returns ordered onboarding lifestyle presets tailored to the active UI locale. */
export function getOnboardingLifestylePresets(locale: string): {
  quickPresets: McpConnectorPreset[];
  keyPresets: McpConnectorPreset[];
} {
  const isZh = locale.toLowerCase().startsWith('zh');
  const bucket = isZh ? ONBOARDING_LIFESTYLE_PRESET_IDS.zh : ONBOARDING_LIFESTYLE_PRESET_IDS.global;
  const pick = (ids: readonly string[]) =>
    ids
      .map((id) => findMcpConnectorById(id))
      .filter((entry): entry is McpConnectorPreset => entry !== undefined);
  return {
    quickPresets: pick(bucket.quick),
    keyPresets: pick(bucket.key),
  };
}

const READ_ONLY_TOOL_PREFIX_RE =
  /^(?:get|list|query|search|find|fetch|read|show|view|check|preview|estimate|calc|calculate|describe|inspect|browse)(?:[_-]|[A-Z]|$)/;

const EXPLICIT_WRITE_OR_TRANSACTION_RE =
  /(?:^|[_-])(?:create|submit|place|confirm|checkout|pay|purchase|book|reserve|call_car|dispatch|cancel|redeem|claim|delete|remove|update|modify|refund|void)(?:[_-]|$)|(?:create|submit|place|confirm|checkout|pay|purchase|book|reserve|dispatch|cancel|redeem|claim|delete|remove|update|modify|refund|void)[A-Z]/i;

/**
 * Checks whether a connector defines a fallback approval guardrail matching `toolName`.
 * Used in addition to server-declared `destructiveHint` / `openWorldHint` annotations.
 *
 * Read-only lookup/preview tools (e.g. `previewOrder`, `queryOrderDetailInfo`, `list_orders`,
 * `estimate_price`) are explicitly exempted unless they also contain a write/transaction verb.
 */
export function matchesConnectorApprovalGuard(
  connectorIdOrName: string | undefined,
  toolName: string,
): boolean {
  const preset =
    findMcpConnectorById(connectorIdOrName) ?? findMcpConnectorByServerName(connectorIdOrName);
  const patterns = preset?.approvalToolPatterns;
  if (!patterns || patterns.length === 0) return false;

  const trimmed = toolName.trim();
  if (
    READ_ONLY_TOOL_PREFIX_RE.test(trimmed) &&
    !EXPLICIT_WRITE_OR_TRANSACTION_RE.test(trimmed)
  ) {
    return false;
  }

  const normalized = trimmed.toLowerCase();
  return patterns.some((pattern) => normalized.includes(pattern.toLowerCase()));
}

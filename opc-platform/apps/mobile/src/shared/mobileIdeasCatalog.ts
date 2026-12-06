export type IdeaIconName =
  | 'wand'
  | 'download'
  | 'scissors'
  | 'wifi'
  | 'newspaper'
  | 'tag'
  | 'shopping'
  | 'plane'
  | 'layout'
  | 'link'
  | 'search'
  | 'folder'
  | 'calendar'
  | 'heart'
  | 'sparkles';

export type IdeaCategoryId = 'featured' | 'finance' | 'shopping' | 'productivity' | 'daily';

export interface MobileIdeaInclude {
  labelZh: string;
  labelEn: string;
  detailZh: string;
  detailEn: string;
}

export interface MobileIdeaItem {
  id: string;
  category: IdeaCategoryId;
  iconName: IdeaIconName;
  tintBg: string;
  tintColor: string;
  titleZh: string;
  titleEn: string;
  descZh: string;
  descEn: string;
  includes: readonly MobileIdeaInclude[];
  promptZh: string;
  promptEn: string;
}

export interface MobileIdeaSection {
  id: IdeaCategoryId;
  titleZh: string;
  titleEn: string;
  items: readonly MobileIdeaItem[];
}

export const MOBILE_IDEA_SECTIONS: readonly MobileIdeaSection[] = [
  {
    id: 'featured',
    titleZh: '灵感',
    titleEn: 'Ideas',
    items: [
      {
        id: 'tour',
        category: 'featured',
        iconName: 'wand',
        tintBg: '#F4ECFF',
        tintColor: '#6D35D8',
        titleZh: '第一次用 Buddy？让我带你快速上手手机远程办公。',
        titleEn: 'New to Buddy? Try this guided tour of what I can do.',
        descZh:
          '只需手机发一句话，我就能帮你检索电脑文件、整理网页资料、输出报告或设置定时早报，成果直接回传手机。',
        descEn:
          'From searching desktop files and browsing tabs to running scheduled briefings—everything syncs right back to your phone.',
        includes: [
          {
            labelZh: '能力清单与快捷指令',
            labelEn: 'Capability guide',
            detailZh: '按场景梳理最实用的手机远程交互方式与示例指令，可直接保存至产出库。',
            detailEn: 'Your personal starter guide saved cleanly in your Library.',
          },
          {
            labelZh: '首条工作区速览',
            labelEn: 'Quick workspace check',
            detailZh: '自动概览当前桌面工作区最近更新的目录与可用工具。',
            detailEn: 'Checks recently updated desktop files and connected capabilities.',
          },
        ],
        promptZh:
          '你好，我是第一次在手机端使用 Buddy，请根据你目前能访问的电脑工作区和工具能力，给我一份简明的手机端实用场景导览，并顺便帮我概览桌面工作区最近的动态。',
        promptEn:
          'Hi! I am new to Buddy Mobile. Give me a concise tour of the best workflows we can run with your desktop tools, plus a quick overview of recent workspace files.',
      },
      {
        id: 'migrate-memory',
        category: 'featured',
        iconName: 'download',
        tintBg: '#E6F7FF',
        tintColor: '#0284C7',
        titleZh: '把我在别的 AI 里积累的偏好和长期记忆迁过来。',
        titleEn: 'Copy over what your other AI already knows about you.',
        descZh:
          '给你一段可直接复制的提示词，贴到原来的 AI 里运行后把结果发给我，我们一起挑选要保留的习惯。',
        descEn:
          'Run one prompt there, paste the answer here, and we will choose together what I should remember.',
        includes: [
          {
            labelZh: '一键导出提示词',
            labelEn: 'Ready-to-copy export prompt',
            detailZh: '生成结构化的记忆提取提示词，快速导出项目背景、写作偏好与禁忌项。',
            detailEn: 'Structured prompt to pull your projects, preferences, and formatting style.',
          },
          {
            labelZh: '精选偏好档案',
            labelEn: 'Curated memory summary',
            detailZh: '帮你分门别类整理保留项，确认后沉淀为后续长期默契。',
            detailEn: 'Organizes imported habits neatly so Buddy knows your style immediately.',
          },
        ],
        promptZh:
          '我想把在其他 AI 工具里长期积累的个人背景和工作偏好迁移过来，请先给我一段可直接复制使用的“记忆导出提示词”，收到我粘贴的内容后帮我整理归档。',
        promptEn:
          'I want to copy over what another AI already knows about me. Give me one prompt I can run there, then help me organize and pick what to keep once I paste it back.',
      },
    ],
  },
  {
    id: 'finance',
    titleZh: '财务与账单',
    titleEn: 'Finance',
    items: [
      {
        id: 'cancel-subscriptions',
        category: 'finance',
        iconName: 'scissors',
        tintBg: '#FFF1EC',
        tintColor: '#D9482B',
        titleZh: '排查手机与邮箱账单，揪出忘记关闭的自动续费订阅。',
        titleEn: 'I can find and help cancel random subscriptions you forgot about.',
        descZh:
          '把支付宝/微信扣费截图、银行对账单 PDF 或邮箱账单发给我，我帮你逐条核算金额并列出取消步骤，扣款前不再稀里糊涂。',
        descEn:
          'Send billing screenshots or statement PDFs. I will spot every recurring charge and walk through cancelling anything you do not want.',
        includes: [
          {
            labelZh: '周期扣费清单与年化汇总',
            labelEn: 'Recurring charge breakdown',
            detailZh: '自动汇总月度/年度订阅项目、续费日期和年度总开销估算。',
            detailEn: 'Maps each subscription, billing cycle, and annual spend total.',
          },
          {
            labelZh: '一键退订指引',
            labelEn: 'Step-by-step cancellation guide',
            detailZh: '为每一项闲置会员提供精确的关闭入口与申诉退款模板。',
            detailEn: 'Direct cancellation steps for iOS, Android, Alipay, WeChat, or web portals.',
          },
        ],
        promptZh:
          '我想梳理一下容易遗忘的自动续费和周期扣费订阅：请告诉我需要上传哪些账单文件或截图，收到后帮我整理一份续费清单、年度开销统计和逐项取消方法。',
        promptEn:
          'Help me audit recurring subscriptions I may have forgotten. Tell me what statement PDFs or billing screenshots to share, then produce a spend breakdown and cancellation checklist.',
      },
      {
        id: 'bill-optimizer',
        category: 'finance',
        iconName: 'wifi',
        tintBg: '#F4EFEA',
        tintColor: '#7C5A3C',
        titleZh: '对比我的宽带、话费或云服务账单，找出更划算的方案。',
        titleEn: 'Show me your internet or phone bill. I will find a better plan.',
        descZh:
          '拍照或粘贴你的当前套餐与账单明细，我帮你核对现行资费和隐藏优惠活动，先把省钱方案列给你再决定是否调整。',
        descEn:
          'Share your current plan or invoice. I will compare current offers and promos so you see every saving before changing anything.',
        includes: [
          {
            labelZh: '资费结构拆解',
            labelEn: 'Plan & fee audit',
            detailZh: '标出流量溢出、多余增值包或到期涨价项目。',
            detailEn: 'Spots unused add-ons, promotional expirations, and overage charges.',
          },
          {
            labelZh: '高性价比替代建议与客服话术',
            labelEn: 'Savings script & alternatives',
            detailZh: '对比同档位替代套餐，并准备礼貌直接的议价/降档沟通话术。',
            detailEn: 'Compares cheaper tiers and gives you ready-to-send negotiation talking points.',
          },
        ],
        promptZh:
          '我想检查自己目前的话费/宽带或长期订阅账单有没有更便宜的替代方案。请先让我粘贴套餐或上传账单截图，然后分析多余扣费并给出降费方案。',
        promptEn:
          'Audit my internet, mobile, or recurring service bill for savings. Ask me for the current plan details or invoice screenshot, then recommend lower-cost options and a retention script.',
      },
      {
        id: 'morning-brief',
        category: 'finance',
        iconName: 'newspaper',
        tintBg: '#EAF4FF',
        tintColor: '#0A66C2',
        titleZh: '每天早上一份定制财经与行业早报，关键变化不漏掉。',
        titleEn: 'Prepare a morning market & industry briefing before I wake up.',
        descZh:
          '设定一次你关注的板块、指数、汇率或重点公司，以后每天准点生成早报摘要，在「计划」里随时管理时间。',
        descEn:
          'Pick your tickers, sectors, or currencies once and get a crisp morning brief pushed right back on schedule.',
        includes: [
          {
            labelZh: '关注标的试跑首刊',
            labelEn: 'Sample morning edition',
            detailZh: '确认你关注的领域和阅读习惯后，先立即试生成今天的第一版。',
            detailEn: 'Generates today’s sample digest right after confirming your watchlist.',
          },
          {
            labelZh: '每日定时任务配置',
            labelEn: 'Daily recurring schedule',
            detailZh: '确认推送时刻后自动加入每日定时调度列表。',
            detailEn: 'Adds a daily recurring schedule at your chosen time.',
          },
        ],
        promptZh:
          '我想定制一份每日财经/行业早报：先问我最关注的 2–3 个板块、指数或关键词以及希望每天几点推送，确认后试生成今日早报并创建定时计划。',
        promptEn:
          'Help me set up a daily morning market & industry briefing. Ask me which 2-3 sectors, tickers, or topics I track and my preferred time, generate a sample today, and schedule it once I confirm.',
      },
    ],
  },
  {
    id: 'shopping',
    titleZh: '消费与购物',
    titleEn: 'Shopping',
    items: [
      {
        id: 'price-drop',
        category: 'shopping',
        iconName: 'tag',
        tintBg: '#FAF1DF',
        tintColor: '#B57B1C',
        titleZh: '追踪心仪好物与已购商品价格变动，降价立刻提醒保价。',
        titleEn: 'Watch prices on items I want or bought, and alert me to claim money back.',
        descZh:
          '发送商品链接、型号和入手价格，我可以定期关注官方售价与大促券后价变动，方便在保价期内第一时间申请差价返还。',
        descEn:
          'Share product links and what you paid. I will check price drops periodically so you never miss price-protection windows or deals.',
        includes: [
          {
            labelZh: '价格台账与比价基准',
            labelEn: 'Purchase price tracker',
            detailZh: '记录型号、规格、到手价及保价截止期限，一目了然。',
            detailEn: 'Logs SKU specs, paid price, and protection window dates cleanly.',
          },
          {
            labelZh: '周期价格巡检建议',
            labelEn: 'Scheduled price check',
            detailZh: '可按需开启每日/每周价格复查计划，降价时立刻汇报。',
            detailEn: 'Optional recurring price check notifying you when a threshold is hit.',
          },
        ],
        promptZh:
          '帮我盯住一件准备买或刚买不久的商品价格（支持价保）：请先让我发送商品名称/链接、入手价和期望心理价位，确认后帮我建立价格档案并在必要时设为定时巡检。',
        promptEn:
          'Track prices for an item I want or recently bought. Ask me for the product link or SKU, target/paid price, and check cadence, then check current prices and set up monitoring if helpful.',
      },
      {
        id: 'buy-guide',
        category: 'shopping',
        iconName: 'shopping',
        tintBg: '#FCECF4',
        tintColor: '#C2256E',
        titleZh: '买大件前怕踩坑？帮你做全网真实口碑对比与选购清单。',
        titleEn: 'Compare specs & real reviews before I buy something big.',
        descZh:
          '无论是笔记本电脑、咖啡机、显示器还是耳机，告诉我预算和核心诉求，直接给你去伪存真的优缺点矩阵和推荐档位。',
        descEn:
          'Tell me your budget and priorities for tech, appliances, or gear—I will build a clear pros/cons matrix filtering out hype.',
        includes: [
          {
            labelZh: '3 档候选横向对比表',
            labelEn: 'Shortlist comparison matrix',
            detailZh: '按预算、核心配置、实测短板与售后保修同屏横向对比。',
            detailEn: 'Side-by-side comparison covering specs, real trade-offs, and value.',
          },
          {
            labelZh: '避坑要点与凑单提醒',
            labelEn: 'Buying checklist',
            detailZh: '提醒容易忽略的耗材成本、换代窗口与配件兼容性。',
            detailEn: 'Flags hidden consumable costs, upcoming refreshes, and accessory caveats.',
          },
        ],
        promptZh:
          '我想选购一件产品但不想看软广，请先问我想买什么品类、预算范围和最在意的 2–3 个使用场景，然后输出客观的对比表和 3 个值得闭眼选的具体型号。',
        promptEn:
          'I am shopping for something and want hype-free advice. Ask me the category, budget, and top 2-3 use cases, then give me an honest comparison matrix with 3 clear picks.',
      },
      {
        id: 'trip-plan',
        category: 'shopping',
        iconName: 'plane',
        tintBg: '#ECF7F3',
        tintColor: '#0F7B58',
        titleZh: '规划一次高性价比出行：机酒比价、每日动线与预算清单。',
        titleEn: 'Plan a smart trip with hotel picks, daily routes, and budget notes.',
        descZh:
          '输入目的地、出发天数、同行人数和偏好节奏，生成不绕路、适合在手机上随时翻看的离线日程卡片与打包清单。',
        descEn:
          'Share your destination, dates, and pace. I will organize logical day-by-day routes, lodging areas, and a tidy packing list.',
        includes: [
          {
            labelZh: '分区域住宿与交通建议',
            labelEn: 'Neighborhood & transit guide',
            detailZh: '对比不同落脚点商圈性价比，避免行程折返浪费时间。',
            detailEn: 'Compares stay neighborhoods and transit convenience to cut backtracking.',
          },
          {
            labelZh: '手机随身离线行程单',
            labelEn: 'Library itinerary Markdown',
            detailZh: '每天节奏清晰明了并附带预算拆分，存进「产出库」离线也能翻。',
            detailEn: 'Clean Markdown itinerary and packing checklist saved to your Library.',
          },
        ],
        promptZh:
          '帮我策划一趟省心省钱的旅行：先问我目的地、天数、预算区间与同行风格（特种兵还是慢度假），再生成分区域住宿建议、不绕路每日动线和便携打包清单。',
        promptEn:
          'Plan a practical, well-paced trip for me. Ask me the destination, dates, budget, and travel style first, then create an itinerary Markdown saved to Library with neighborhood and budget notes.',
      },
    ],
  },
  {
    id: 'productivity',
    titleZh: '效率与办公',
    titleEn: 'Productivity',
    items: [
      {
        id: 'personal-dashboard',
        category: 'productivity',
        iconName: 'layout',
        tintBg: '#EDF3FF',
        tintColor: '#245BD8',
        titleZh: '为我搭建每天早上的个人工作看板，所有重点汇总于一处。',
        titleEn: 'I can build your personal dashboard—everything in one place.',
        descZh:
          '无需复杂配置，把你的待办重点、桌面仓库动态、定时结果和需要确认的事项整理成一份每天清晨自动刷新的看板。',
        descEn:
          'No setup required. What needs your attention sits up top in a clean overview you can refresh every morning.',
        includes: [
          {
            labelZh: 'HTML / Markdown 每日总览',
            labelEn: 'Interactive daily dashboard',
            detailZh: '生成高颜值可直接在手机预览的总览页并存入「产出库」。',
            detailEn: 'Clean HTML/Markdown dashboard viewable right inside Mobile Library.',
          },
          {
            labelZh: '每日自动刷新计划',
            labelEn: 'Morning auto-refresh',
            detailZh: '每天上班前静默汇总最新文档与日程变动，随时开箱即看。',
            detailEn: 'Optional morning schedule updating your dashboard automatically.',
          },
        ],
        promptZh:
          '我想为自己搭建一个每天早上的个人数字工作台/信息看板：先问我希望看板包含哪些板块（例如今日重点、桌面项目进度、市场信息或日程提醒），然后先产出一版保存至产出库。',
        promptEn:
          'Build me a personal morning dashboard saved in Library. Ask what blocks matter most to me (priorities, repo status, briefings, upcoming reminders), then generate the first edition.',
      },
      {
        id: 'remix-website',
        category: 'productivity',
        iconName: 'link',
        tintBg: '#FFF1E8',
        tintColor: '#C75214',
        titleZh: '贴一个你喜欢的网页或工具，我照着灵感为你定做专属版本。',
        titleEn: 'Paste a website you love. I will build you your own version.',
        descZh:
          '作品集、极简倒计时、互动小游戏或数据计算器都可以——告诉我参考链接或效果，我直接在电脑端写好给你手机实时预览。',
        descEn:
          'A portfolio, calculator, timer, or fun mini-app. Share a link or reference and I will study it and build a custom version for you.',
        includes: [
          {
            labelZh: '单文件可预览成品',
            labelEn: 'Ready-to-preview HTML app',
            detailZh: '自动输出独立可运行的 HTML 页面，在手机「产出库」点击即刻体验。',
            detailEn: 'Self-contained HTML artifact previewable directly on your phone.',
          },
          {
            labelZh: '多轮微调定制',
            labelEn: 'Live iterative tweaks',
            detailZh: '生成后可直接用语音或文字让我调整配色、文案与交互细节。',
            detailEn: 'Reply with changes to palette, copy, or layout anytime.',
          },
        ],
        promptZh:
          '我想仿照一个我喜欢的网页或实用小工具，做一个属于我自己的定制版本。请让我先贴参考网址或描述我想要的效果、用途与风格。',
        promptEn:
          'I want you to study a site or tool I love and build my own custom version. Ask me for the reference URL or concept plus what tweaks I want.',
      },
      {
        id: 'deep-research',
        category: 'productivity',
        iconName: 'search',
        tintBg: '#EBFBF3',
        tintColor: '#138252',
        titleZh: '给定一个问题或标的，输出结构化深度调研报告。',
        titleEn: 'Turn any complex question into a crisp research report.',
        descZh:
          '从核心结论、关键数据对比到正反观点与风险提示，整理成适合手机一屏一屏顺畅阅读的 Markdown 调研简报。',
        descEn:
          'Synthesizes evidence, trade-offs, and key numbers into an editorial Markdown report stored right in your Library.',
        includes: [
          {
            labelZh: '一分钟执行结论摘要',
            labelEn: 'Executive summary',
            detailZh: '开篇直给判断结论与核心论据，通勤途中也能迅速抓重点。',
            detailEn: 'Bottom-line conclusions and metrics upfront for fast mobile scanning.',
          },
          {
            labelZh: '完整引用与产出归档',
            labelEn: 'Full sourced report',
            detailZh: '保留出处链接、数据表格与分歧点，存入「产出库」随时查阅。',
            detailEn: 'Structured Markdown with sources archived straight into Library.',
          },
        ],
        promptZh:
          '我想做一个深度主题调研，请先问我要调研的具体问题或标的，然后输出一份包含执行结论、关键数据对比、多方观点与风险提示的结构化 Markdown 报告。',
        promptEn:
          'I need an objective deep-dive research brief. Ask me for the question or topic first, then deliver a structured Markdown report saved to Library.',
      },
      {
        id: 'tidy-workspace',
        category: 'productivity',
        iconName: 'folder',
        tintBg: '#FFF4E6',
        tintColor: '#C66912',
        titleZh: '远程扫描清理电脑桌面与下载目录里堆积的文档。',
        titleEn: 'Tidy up messy Downloads & Desktop folders on my computer.',
        descZh:
          '先盘点最近下载的 PDF、安装包、表格与截图并给出分类清单，等你审批确认后再安全归档，绝不擅自删文件。',
        descEn:
          'Categorizes Downloads & Desktop clutter into a clean cleanup plan first—nothing is moved or deleted until you approve.',
        includes: [
          {
            labelZh: '大文件与类型清单',
            labelEn: 'Storage & type inventory',
            detailZh: '按文档、图片、压缩包与陈旧安装包分类统计并标出占空间大户。',
            detailEn: 'Highlights large installers, duplicates, and misplaced documents.',
          },
          {
            labelZh: '确认后再安全移动',
            labelEn: 'Approval-gated cleanup',
            detailZh: '列出清晰移动方案等待你的手机一键审批，重要文件零误删。',
            detailEn: 'Asks for explicit sign-off before reorganizing any folder.',
          },
        ],
        promptZh:
          '帮我检查电脑上下载文件夹和桌面最近堆积的文件，先按类型和体积列出一份清理整理建议清单发给我审批，在我确认之前不要删除任何文件。',
        promptEn:
          'Inspect my desktop Downloads & Desktop folders and send me an organization and cleanup proposal for approval—never delete files without asking.',
      },
      {
        id: 'weekly-notes',
        category: 'productivity',
        iconName: 'calendar',
        tintBg: '#FDF2F8',
        tintColor: '#BE185D',
        titleZh: '整合本周零散语音笔记与交付成果，生成周报或纪要。',
        titleEn: 'Turn this week’s work logs and voice notes into a clean summary.',
        descZh:
          '结合最近工作区进展和你零散口述的几个重点，一键输出适合群发的简版和留档的详版文档。',
        descEn:
          'Combines recent workspace activity and quick voice notes into both a chat-ready recap and a detailed Markdown document.',
        includes: [
          {
            labelZh: '已交付与下周推进项',
            labelEn: 'Shipped & next priorities',
            detailZh: '自动提取核心里程碑、关键数字和阻塞风险提示。',
            detailEn: 'Summarizes milestones, numbers, and blockers cleanly.',
          },
          {
            labelZh: '双版本输出（精简/详版）',
            labelEn: 'Short chat + full doc',
            detailZh: '一份适合手机直接复制发群，一份结构化长版留档「产出库」。',
            detailEn: 'One message ready to paste, plus one complete Library report.',
          },
        ],
        promptZh:
          '帮我根据本周电脑上的项目进度、产出文件，再结合我要补充的重点，整理一份包含群发精简版和详细归档版的工作周报。先问我本周有没有想额外强调的事情。',
        promptEn:
          'Draft a weekly progress update from this week’s work and files. First ask if there are extra highlights or blockers to include, then produce both a short summary and full Markdown doc.',
      },
    ],
  },
  {
    id: 'daily',
    titleZh: '日常与成长',
    titleEn: 'Daily Life',
    items: [
      {
        id: 'habit-coach',
        category: 'daily',
        iconName: 'heart',
        tintBg: '#FFEFF2',
        tintColor: '#DC264A',
        titleZh: '启动一个健康、运动或阅读小目标，让我温柔跟进你的节奏。',
        titleEn: 'Start a health, exercise, or reading goal with gentle check-ins.',
        descZh:
          '不需要繁重打卡，一起定一个现实轻松的周目标，约定固定时间问候复盘，走偏了也能马上调整方案。',
        descEn:
          'Pick one realistic goal and cadence. I will set up friendly check-ins and adapt cleanly whenever your schedule shifts.',
        includes: [
          {
            labelZh: '轻负担行动计划',
            labelEn: 'Realistic weekly plan',
            detailZh: '根据你的作息拆出最小可行每日习惯，不搞完不成的苛刻任务。',
            detailEn: 'Breaks your goal into low-friction steps built around your real day.',
          },
          {
            labelZh: '定制频率温情跟进',
            labelEn: 'Scheduled check-ins',
            detailZh: '在「计划」页生成轻量化复盘提醒，手机收到推送随时回一句进度。',
            detailEn: 'Creates lightweight recurring check-ins in Schedules you can adjust anytime.',
          },
        ],
        promptZh:
          '我想开启一个温和可持续的日常/健康小目标（比如规律运动、早睡、喝水或每周阅读），先问我想培养什么习惯、当前作息难点以及喜欢多久提醒复盘一次。',
        promptEn:
          'I want to build a sustainable daily habit (health, sleep, fitness, or reading). Ask what goal I want to start, my routine constraints, and how often I want gentle check-ins.',
      },
      {
        id: 'persona-tune',
        category: 'daily',
        iconName: 'sparkles',
        tintBg: '#FFF8EB',
        tintColor: '#B45309',
        titleZh: '定制 Buddy 的回复风格与协作默契，让每次对话都更合拍。',
        titleEn: 'Build a fresh personality & response style tailored to you.',
        descZh:
          '用 4 个轻松问答校准你喜欢的篇幅、先给结论还是先展开细节、语气温暖还是高效利落。',
        descEn:
          'Answer 4 quick questions to calibrate conciseness, formatting, approval thresholds, and conversational tone.',
        includes: [
          {
            labelZh: '5 分钟偏好校准',
            labelEn: 'Quick style calibration',
            detailZh: '围绕回答简洁度、结论前置和确认边界快速完成校准。',
            detailEn: 'Covers brevity, conclusion-first formatting, and autonomy limits.',
          },
          {
            labelZh: '专属协作备忘',
            labelEn: 'Personal working guide',
            detailZh: '沉淀一份专属沟通备忘，让桌面和手机端保持同样合拍的风格。',
            detailEn: 'Saves a clear style guide so every reply feels effortless.',
          },
        ],
        promptZh:
          '帮我通过 3–5 个简短问题校准你和我之间最舒服的沟通风格与回复偏好（比如简洁度、是否先给结论、遇到风险如何确认等），最后总结成我的偏好备忘。',
        promptEn:
          'Ask me 3-5 brief questions to customize how we communicate (length, tone, conclusion-first vs detailed, and when to check before acting), then summarize my profile.',
      },
    ],
  },
];

export const MOBILE_IDEAS: readonly MobileIdeaItem[] = MOBILE_IDEA_SECTIONS.flatMap(
  (section) => section.items,
);

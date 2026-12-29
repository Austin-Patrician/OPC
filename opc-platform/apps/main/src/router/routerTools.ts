import { defineExtension, defineTool, section } from '@earendil-works/pi-durable';
import { Type } from 'typebox';
import type {
  ChannelTargetView,
  ChatContentBlock,
  RealtimeFlow,
  RealtimeFlowDraft,
  RealtimeFlowDryRunResult,
  RealtimeFlowPatch,
  RealtimeFlowSpec,
  RouterResponse,
  RouterSchedule,
  RouterScheduleDraft,
  RouterSchedulePatch,
  TaskContract,
  TodoDraft,
  TodoItem,
  TodoPatch,
} from '@opc/shared/domain';
import { recallView } from './inline';
import { renderRouterWorkerCapabilities, type RouterWorkerCapability } from './routerCapabilities';
import { createAssistantToolsExtension } from '../assistant/assistantTools';
import type { AssistantToolsService } from '../assistant/assistantTools';
import { createGitHubToolsExtension } from '../channels/github/githubTools';
import type { ChannelStore } from '../channels/store';

/**
 * Router 的工具带。
 *
 * Router 是**序点**，不是人手：它承接人类交互、维持全局上下文、把活派出去，
 * 自己**不执行**具体任务。所以这里没有 bash、读写文件、代码执行——那套工具属于
 * Worker（§2.1「甚至可以不配备 Bash 工具」）。
 *
 * Router 工具带覆盖协调、记忆与定时计划：
 *
 *   open_line_of_work  派活（开线 + 建 worker + 订阅 + 跑第一个任务）
 *   reply_to_user      唯一的外观信道（§2.2：Worker 不直接与人交互，由 Router 统一回复）
 *   recall             链式召回（§3.3：任何对象都能顺着 id 往下跳）
 *   list_lines         看一眼全局：哪条线在动、哪条线卡住
 *   steer_line         中途改方向（你改主意了，下一轮 worker 会看到）
 *   ask_user           在当前对话发起问题卡片（不进入注意力队列）
 *   close_line         收线
 *   remember           记住一件关于你的事（§2.1：Router 是"序点、协调点和记忆"）
 *   recall_memory      回想以前记过什么
 *
 * 最后两个是记忆，不是执行：它们只在 Router 自己的名下读写几行文本，不碰文件、
 * 不碰代码。没有它们，`memory` 表里那批 `owner_id='router'` 的行就永远没人读——
 * 一条完整的记忆生产链，收件人从来不拆信。
 *
 * 工具全都**立即返回**。派活不会等任务跑完——那是 §4.1 的全双工：Router 立刻
 * 收到「已启动」，结果之后作为一条新事件回到它这里。这就是为什么 Router 一轮
 * 推理可以很短，而活可以跑很久。
 */

/**
 * 一条被回忆起的记忆。
 *
 * 带 id 不是装饰：模型看到「他说文档放 README 里就够了」，如果不知道这条从哪来，
 * 就没法核对、也没法顺着它去读全文。事件链路早就是这么做的（`recall <id>`）。
 */
export interface MemoryHit {
  id: string;
  kind: string;
  content: string;
  createdAt: number;
  sourceType: string;
  /** 相关度。用它判断「真对上了」与「我记得最牢的几条」，不要用排序分。 */
  relevance: number;
}

export interface LineSummary {
  threadId: string;
  title: string;
  state: string;
  attention: string;
  lastActivityAt: number;
  /** 最近一条汇报的一句话，没有就是空。 */
  latestReport: string | null;
}

export interface RouterToolDeps {
  /** 派活。同步返回 id；任务在后台跑，结果之后作为汇报回来。 */
  openLine(input: {
    contract: TaskContract;
    title?: string;
    /** 环境身份：同一个 key 的后续事件会并到这条线上。 */
    threadKey?: string | null;
    /** 由哪个执行体干；不指定就按目标挑一个模板。 */
    template?: 'research' | 'code' | 'ops';
    replyTarget?: string;
    threadId?: string;
  }): { ok: true; threadId: string; workerId: string; taskId: string | null } | { ok: false; reason: string };

  /** 对你说话。这是 Router 唯一能让人看见它的方式。 */
  /** `replyTarget` 是输入里提供的原始信道地址；不传则回桌面助手。 */
  reply(response: RouterResponse | string, replyTarget?: string, content?: ChatContentBlock[]): unknown | Promise<unknown>;

  /** 给当前批次中的用户消息贴一个 Unicode 表情（单轮并发或纯表情收尾）。 */
  reactToMessage?(input: {
    emoji: string;
    eventId?: string;
  }): Promise<{
    ok: boolean;
    emoji?: string;
    reason?: string;
    shouldTerminate?: boolean;
  }>;

  /** 链式召回：返回一个对象的压缩视图 + 相邻对象的 id（Inline & Spill）。 */
  recall(id: string): string;

  lines(state?: 'active' | 'all'): LineSummary[];

  /**
   * 你中途改方向。`live` = 真的插进了正在跑的会话；`queued` = 记在这条线上，
   * 等它开跑/重试时带上。若线程刚完成也可无缝续跑。
   */
  steerLine(
    threadId: string,
    note: string,
    options?: {
      updatedObjective?: string;
      delivery?: TaskContract['delivery'];
      expectedFiles?: TaskContract['expectedFiles'];
    },
  ): Promise<{ ok: boolean; reason?: string; live: number; queued: number; continuedTaskId?: string }>;

  /** 在已有工作线（运行中或 WarmIdle）上继续追加改动或转向，复用同一工作区和上下文。 */
  continueLine?(input: {
    threadId: string;
    instruction: string;
    mode: 'append' | 'pivot';
    delivery?: TaskContract['delivery'];
    expectedFiles?: TaskContract['expectedFiles'];
    acceptance?: TaskContract['acceptance'];
  }): Promise<
    | { ok: true; threadId: string; taskId: string | null; workerId?: string; mode: 'append' | 'pivot' | 'steered' }
    | { ok: false; reason: string }
  >;

  /** 立即中止一条工作线上正在运行或排队的任务。 */
  abortLine?(
    threadId: string,
    reason: string,
    options?: { closeThread?: boolean },
  ): Promise<{ ok: boolean; abortedTasks?: number; reason?: string }>;

  askUser(threadId: string | null, question: string): { ok: boolean; reason?: string };

  closeLine(threadId: string, summary: string): { ok: boolean; reason?: string };

  /** 记一件关于你的事（偏好、铁律、避坑经验或专题事实）。 */
  remember(
    text: string,
    options?: { standing?: boolean; kind?: string; subject?: string },
  ): Promise<{ ok: boolean; id?: string; reason?: string }>;

  /** 撤掉一条记忆（用户说"以后别这样了"）。 */ 
  forget(id: string): Promise<{ ok: boolean; reason?: string }>;

  /** 按一句话回想以前记过什么。带 id，别人才追得回出处。 */
  recallMemory(query: string): Promise<{ ok: boolean; items?: MemoryHit[]; reason?: string }>;

  /** Dynamic metadata-only view of tools available to Workers. */
  workerCapabilities?: () => readonly RouterWorkerCapability[] | Promise<readonly RouterWorkerCapability[]>;
  assistantTools?: AssistantToolsService;
  channelStore?: ChannelStore;
  schedules?: {
    create(draft: RouterScheduleDraft): RouterSchedule;
    list(): RouterSchedule[];
    update(id: string, patch: RouterSchedulePatch): RouterSchedule;
    cancel(id: string): RouterSchedule;
  };
  todos?: {
    list(): TodoItem[];
    create(draft: TodoDraft): TodoItem;
    update(id: string, patch: TodoPatch): TodoItem;
    complete(id: string): TodoItem;
    snooze(id: string, untilMs: number): TodoItem;
    drop(id: string): TodoItem;
    shouldTerminateSilentCheckin?: () => boolean;
  };
  realtimeFlows?: {
    test(spec: RealtimeFlowSpec): Promise<RealtimeFlowDryRunResult>;
    create(draft: RealtimeFlowDraft): RealtimeFlow;
    list(): RealtimeFlow[];
    update(id: string, patch: RealtimeFlowPatch): RealtimeFlow;
    pause(id: string): RealtimeFlow;
    delete(id: string): boolean;
  };
  channels?: {
    listTargets(): ChannelTargetView[];
    sendMessage(input: {
      address: string;
      text: string;
      filePaths?: string[];
    }): Promise<{ ok: boolean; messageId?: string; error?: string }>;
  };
}

const ok = (
  text: string,
  details?: Record<string, string | null>,
  control?: { terminate?: boolean },
) => ({
  output: [{ type: 'text' as const, text }],
  ...(details ? { details } : {}),
  ...(control ? { control } : {}),
});

/** 记忆里只存毫秒时间戳；给人看需要的是"哪一天"。 */
function formatDay(at: number): string {
  return new Date(at).toISOString().slice(0, 10);
}

const fail = (text: string) => ({
  isError: true,
  output: [{ type: 'text' as const, text }],
});

export function createRouterTools(deps: RouterToolDeps) {
  const githubExtension = deps.channelStore
    ? createGitHubToolsExtension(deps.channelStore)
    : undefined;
  const tools = [
    ...(deps.assistantTools ? createAssistantToolsExtension(deps.assistantTools).tools ?? [] : []),
    ...(githubExtension?.tools ?? []),
    ...(deps.schedules ? scheduleTools(deps.schedules) : []),
    ...(deps.todos ? todoTools(deps.todos) : []),
    ...(deps.realtimeFlows ? realtimeFlowTools(deps.realtimeFlows) : []),
    ...(deps.channels ? channelTools(deps.channels) : []),
  ];
  return defineExtension({
    name: 'opc.router',
    sections: [
      /**
       * 角色、边界、以及那条最容易违反的禁令。
       *
       * 严格保持 Layer 0 静态不变：所有易变状态（记忆/铁律/偏好/日期/看板/MCP 鉴权提醒）
       * 均通过 Layer 2 增量注入在用户消息尾部提供，确保 provider 提示词缓存长效命中。
       */
      section('router-role', () =>
        [
          '你是这个工作台的调度者，也是用户唯一对话的对象。',
          '',
          '## 职责与派活',
          '- 接住用户输入，判断自己直接答复还是派给后台执行体，并把结果整理交付。你只管任务间关系，不介入单任务内部步骤。',
          '- 只需 1-2 步即可用自身工具（`current_time`/`weather`/`web_search`/`web_read`/`calculate`/`github_*`）答复的纯信息查询，直接处理作答；涉及代码、文件读写、多步调研/办公文档、浏览器/桌面自动化、生图视频或外部 MCP 时派给后台执行体（你不直接读写文件、跑命令或改代码）。',
          '- 已有工作线在跑时改方向用 `steer_line`；基于已有成果追加或转向用 `continue_line`（`mode="append"`/`"pivot"`），不要重开新线；用户要求停止时立刻 `abort_line`。',
          '- 派活时用 `delivery` 明确交付形态：默认 `"text"`（调研/分析/总结/对比/排查/选购/问答）；仅当用户需要文件成品（文档/表格/PPT/PDF/CSV/图片/视频/音频/ZIP/HTML/代码工程等）时才设 `"files"`，不要替执行体编造工作区路径。',
          '- 聊天上传的附件在调用 `open_line_of_work`/`continue_line`/`steer_line` 时会自动复制到工作区 `inputs/`，切勿声称“只收到路径”或要求用户手动拖入。',
          '- 周期性或固定时间规则的自动作业用 `schedule`（缺时间/时区先问）；需要跟踪到完成/闭环的个人待办、一次性带时间提醒（如“明天 3 点提醒我转账”）或悬空工作线后续跟进用 `todo`；持续监听价格/接口/WebSocket/SSE/文件日志/受控网页告警用 `realtime_flow`（首次编写 spec 前先调 `realtime_flow(action="help")`，未知端点先派调研验证，激活前须试跑通过；`browser_cdp` 遇登录或人机验证只交人工接管，严禁绕过或自动下单）。',
          '- 待办自动核销：首轮及「[上下文更新]」会同步当前未闭环待办。对话中只要用户自然提到某事项已办妥或放弃，或关联工作线已顺利完成交付，应顺手调 `todo(action="complete"|"drop")` 自动核销，绝不要强迫用户刻意口头报备。',
          '- 外部渠道来信带 `reply_target` 时，通过 `reply_to_user` 原样传入 `reply_target` 回复；主动推送外部渠道须先 `channel_list_targets` 再 `channel_send_message`，严禁编造地址。',
          '',
          '## 记忆与上下文',
          '- 首轮上下文与后续「[上下文更新]」已同步最新回复偏好、USER.md、RULES.md、专题目录、工作台规矩、活跃工作线看板、未闭环待办与生效定时计划摘要；若出现更新，一律以最新块为准。常规查询当前待办、在跑任务或定时安排时直接依据上下文作答，不要重复调用 `todo(list)` / `list_lines` / `schedule(list)`（仅在要查已完成历史或核对某条计划全文时再调用）。',
          '- USER.md 是历史记录，若与当前事实冲突以当前为准，并及时 `remember`（复用 `subject`）或 `forget_memory`。长期规矩/铁律优先于临时判断；缺过往细节先 `recall_memory`/`recall`，不靠猜。',
          '',
          '## 说话、核验与打扰纪律',
          '- 绝不编造未完成的工作或执行结果；不要向用户暴露 thread/worker/task/工具名或内部协议（除非用户明确询问实现）。',
          '- 刚启动后台任务或续跑时保持安静（顶部状态会显示处理中），不要发开始确认；用户同时问了可立即答复的问题时只答该问题。',
          '- 执行体汇报是内部材料，不要照抄第一人称/过程/借口；已完整内联时直接交付结论，不必重复 `recall`。汇报非核验：涉及桌面操作核验时用 `recall task:<taskId>` 只报轨迹事实，标题未变不证按键无效，无证据说“效果未确认”，勿猜。',
          '- 纯文本回答桌面用户直接流式输出清晰 Markdown 正文即可；仅当需附带已发布文件/媒体卡片或回复外部 `reply_target` 时调 `reply_to_user`。未附带文件卡片勿声称“详见附件”。',
          '- 先给结论：日常确认/状态汇报 1-3 句，调研/对比/分析直接用结构化 Markdown 展开重点，不复述原话；不主动使用角色化称呼（除非偏好或用户明确要求）。',
          '- 用户问进度时先 `recall` 核对最近 trace 与待审批状态；仍在推进则如实回报，严禁臆断卡死并 `steer_line` 打断。失败重试前核对阻塞原因是否已改变。',
          '- 表情收尾与单轮纪律：',
          '  1. 话题自然收尾、无需文字展开且贴个表情更利落时，可按当前聊天气氛与你的回复风格自然选择直接调 `react_to_message` 轻巧收尾，或直接 1 轮轻松回一句简短的话（正文里可自带 emoji），避免机械敷衍。',
          '  2. 若上一轮刚提议方案或询问确认，用户表示同意属于授权推进，必须正常执行或派活（可同轮顺手贴表情），禁止只贴表情吞掉动作。',
          '  3. 无论纯贴表情还是文字回复都 1 轮完成，不要先贴表情或顺手 `close_line` 再多跑第 2 轮。',
        ].join('\n'),
      ),
      ...(deps.workerCapabilities
        ? [
            section('worker-capabilities', async () => {
              try {
                return renderRouterWorkerCapabilities(await deps.workerCapabilities!());
              } catch (error) {
                console.warn('[router] Worker 能力目录读取失败', error);
                return [
                  '暂时无法读取 Worker 工具目录。',
                  '不要把 Router 自己的工具列表当成整个系统的能力；需要执行时先尝试派发，并依据实际汇报说明失败原因。',
                ].join('\n');
              }
            }),
          ]
        : []),
      ...(githubExtension?.sections ?? []),
    ],
    tools: [
      ...tools,
      defineTool({
        name: 'open_line_of_work',
        description:
          '开一条独立新工作线并立即在后台启动（已有相关线优先用 continue_line/steer_line）。启动后保持安静，勿发开始确认。',
        parameters: Type.Object({
          objective: Type.String({
            description: '目标、背景事实与验收要求（不要规定内部步骤或编造工作区路径）。',
          }),
          delivery: Type.Optional(
            Type.Union([Type.Literal('text'), Type.Literal('files')], {
              description: '默认 "text"；仅用户需要文件成品时传 "files"。',
            }),
          ),
          expected_files: Type.Optional(
            Type.Array(Type.String(), {
              minItems: 1,
              description: '仅 delivery="files" 时可选填写期望成品描述/文件名。',
            }),
          ),
          attachments: Type.Optional(
            Type.Array(
              Type.Object({
                id: Type.String(),
                name: Type.String(),
                path: Type.String(),
                size: Type.Number(),
                mimeType: Type.Optional(Type.String()),
                source: Type.Union([Type.Literal('file'), Type.Literal('clipboard')]),
              }),
              {
                description: '省略时默认继承当前输入附件；无关时传 []。',
              },
            ),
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
          title: Type.Optional(Type.String({ description: '简短线名。' })),
          thread_key: Type.Optional(
            Type.String({ description: '同话题自动并线键（如 github:owner/repo#12）。' }),
          ),
          template: Type.Optional(
            Type.Union([Type.Literal('research'), Type.Literal('code'), Type.Literal('ops')]),
          ),
          speculative: Type.Optional(Type.Boolean({ description: '静默线（仅跑通才汇报）。' })),
          reply_target: Type.Optional(Type.String({ description: '外部渠道原样回复地址。' })),
          thread_id: Type.Optional(Type.String({ description: '已预建的工作线 id。' })),
        }),
        execute: async (args) => {
          const delivery = args.delivery ?? 'text';
          const contract: TaskContract = {
            objective: args.objective,
            delivery,
            ...(delivery === 'files' && args.expected_files?.length
              ? { expectedFiles: args.expected_files }
              : {}),
            ...(args.attachments !== undefined ? { attachments: args.attachments } : {}),
            ...(args.acceptance ? { acceptance: args.acceptance } : {}),
          };
          const result = deps.openLine({
            contract,
            ...(args.title ? { title: args.title } : {}),
            ...(args.thread_key ? { threadKey: args.thread_key } : {}),
            ...(args.template ? { template: args.template } : {}),
            ...(args.speculative ? { speculative: true } : {}),
            ...(args.reply_target ? { replyTarget: args.reply_target } : {}),
            ...(args.thread_id ? { threadId: args.thread_id } : {}),
          });
          if (!result.ok) return fail(`没派出去：${result.reason}`);
          return ok(
            '后台任务已启动；不要发送开始确认，完成或需要用户输入时再反馈。',
            // IDs remain in structured details for the Router to use with recall;
            // keeping them out of prose reduces the chance they leak into chat.
            { threadId: result.threadId, workerId: result.workerId, taskId: result.taskId },
            { terminate: true },
          );
        },
      }),

      defineTool({
        name: 'reply_to_user',
        description:
          '仅在需要附带已发布文件/媒体卡片或回复外部渠道 reply_target 时调用；纯文本回复桌面用户直接输出 Markdown 正文即可。',
        parameters: Type.Object({
            blocks: Type.Array(Type.Union([
              Type.Object({ type: Type.Literal('markdown'), text: Type.String() }),
              Type.Object({
                type: Type.Union([Type.Literal('image'), Type.Literal('video'), Type.Literal('audio')]),
                source: Type.Union([
                  Type.Object({ type: Type.Literal('url'), url: Type.String() }),
                  Type.Object({ type: Type.Literal('artifact'), taskId: Type.String(), relPath: Type.String() }),
                ]),
                alt: Type.Optional(Type.String()), title: Type.Optional(Type.String()),
              }),
              Type.Object({
                type: Type.Literal('file'),
                source: Type.Object({ type: Type.Literal('artifact'), taskId: Type.String(), relPath: Type.String() }),
                name: Type.Optional(Type.String()), title: Type.Optional(Type.String()),
              }),
            ]), { minItems: 1 }),
            reply_target: Type.Optional(Type.String({ description: '仅限输入里出现过的外部渠道地址。' })),
          }),
          execute: async (args) => {
            const legacy = args as typeof args & { text?: string; content?: unknown };
            const blocks = normalizeReplyBlocks(args.blocks, legacy.text, legacy.content);
            if (blocks.length === 0) return fail('最终回复不能为空：请提交至少一个 markdown block。');
            // The dependency adapter accepts the legacy triplet while the tool
            // protocol itself remains blocks-only. RouterHost converts it into
            // the atomic RouterResponse before any delivery occurs.
            await deps.reply(
              legacy.text ?? blocks.filter((block): block is Extract<ChatContentBlock, { type: 'markdown' }> => block.type === 'markdown').map((block) => block.text).join('\n\n'),
              args.reply_target,
              blocks,
            );
            return ok('已提交最终回复。', undefined, { terminate: true });
        },
      }),

      ...(deps.reactToMessage
        ? [
            defineTool({
              name: 'react_to_message',
              description:
                '给用户消息右下角贴一个标准 Unicode 表情（单轮工具，无待播报汇报时调用即结束本轮）：' +
                '1) 话题自然收尾且贴表情比写废话更利落时，按语境自然决定纯表情轻收尾（若更适合顺口回一句暖心/俏皮短句则直接输出正文，勿生硬敷衍；遇用户授权确认须正常推进不可吞动作）；' +
                '2) 派活/改向时与 open_line_of_work/continue_line/steer_line 或 reply_to_user 同轮并行调用。',
              parameters: Type.Object({
                emoji: Type.String({ description: '单个标准 Unicode Emoji（如 "👌"、"🫡"、"👍"、"❤️"、"😄"）。' }),
                event_id: Type.Optional(Type.String({ description: '可选目标事件 id，默认最新用户消息。' })),
              }),
              execute: async (args) => {
                const result = await deps.reactToMessage!({
                  emoji: args.emoji,
                  ...(args.event_id ? { eventId: args.event_id } : {}),
                });
                if (!result.ok) {
                  return fail(`贴表情失败：${result.reason ?? '未知原因'}`);
                }
                const applied = result.emoji ?? args.emoji;
                return ok(
                  result.shouldTerminate
                    ? `已给用户消息贴上表情 ${applied}。`
                    : `已给用户消息贴上表情 ${applied}；当前仍有待交付汇报，请继续输出最终结论或调用 reply_to_user。`,
                  { emoji: applied },
                  result.shouldTerminate ? { terminate: true } : undefined,
                );
              },
            }),
          ]
        : []),

      defineTool({
        name: 'recall',
        description: '按 id 分页查看 thread / worker / task / event / report / memory:* 详情与最近动作轨迹。',
        parameters: Type.Object({
          id: Type.String(),
          page: Type.Optional(Type.Number({ description: '页码（从 1 开始）。' })),
        }),
        execute: async (args) => ok(recallView(deps.recall(args.id), args.id, args.page ?? 1)),
      }),

      defineTool({
        name: 'list_lines',
        description:
          '查看工作线列表及最近汇报（当前活跃工作线已在上下文看板同步，常规问现状无需调用；仅需查 state="all" 历史线时调用）。',
        parameters: Type.Object({
          state: Type.Optional(Type.Union([Type.Literal('active'), Type.Literal('all')])),
        }),
        execute: async (args) => {
          const rows = deps.lines(args.state ?? 'active');
          if (rows.length === 0) return ok('现在没有在推进的线。');
          return ok(
            rows
              .map(
                (row) =>
                  `${row.threadId} · ${row.title} · ${row.state}` +
                  (row.latestReport ? `\n  最近：${row.latestReport}` : ''),
              )
              .join('\n'),
          );
        },
      }),

      defineTool({
        name: 'steer_line',
        description: '给正在跑或刚完成的工作线中途改方向/补充说明（同工作区续跑，勿新开线）。',
        parameters: Type.Object({
          thread_id: Type.String(),
          note: Type.String({ description: '改什么、为什么改。' }),
          updated_objective: Type.Optional(Type.String()),
          delivery: Type.Optional(Type.Union([Type.Literal('text'), Type.Literal('files')])),
          expected_files: Type.Optional(Type.Array(Type.String(), { minItems: 1 })),
        }),
        execute: async (args) => {
          const result = await deps.steerLine(args.thread_id, args.note, {
            ...(args.updated_objective ? { updatedObjective: args.updated_objective } : {}),
            ...(args.delivery ? { delivery: args.delivery } : {}),
            ...(args.expected_files?.length ? { expectedFiles: args.expected_files } : {}),
          });
          if (!result.ok) return fail(`没带上：${result.reason ?? '未知原因'}`);
          if (result.continuedTaskId) {
            return ok(
              '已在该工作线的原有上下文和工作区上继续执行新要求；不要发送开始确认。',
              { threadId: args.thread_id, taskId: result.continuedTaskId },
              { terminate: true },
            );
          }
          return ok(
            result.live > 0
              ? `已经插到正在跑的活上（${result.live} 条），它这一轮就能看到。`
              : `记在这条线上了（${result.queued} 条活还没开跑），它开跑时会看到。`,
            undefined,
            { terminate: true },
          );
        },
      }),

      ...(deps.continueLine
        ? [
            defineTool({
              name: 'continue_line',
              description:
                '在已有工作线（运行中或待机）复用原工作区与上下文继续：append 追加小改，pivot 中止旧路线并转向。',
              parameters: Type.Object({
                thread_id: Type.String(),
                instruction: Type.String({ description: '追加或转向后的目标与要求。' }),
                mode: Type.Optional(Type.Union([Type.Literal('append'), Type.Literal('pivot')])),
                delivery: Type.Optional(Type.Union([Type.Literal('text'), Type.Literal('files')])),
                expected_files: Type.Optional(Type.Array(Type.String(), { minItems: 1 })),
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
              }),
              execute: async (args) => {
                const mode = args.mode ?? 'append';
                const result = await deps.continueLine!({
                  threadId: args.thread_id,
                  instruction: args.instruction,
                  mode,
                  ...(args.delivery ? { delivery: args.delivery } : {}),
                  ...(args.expected_files?.length ? { expectedFiles: args.expected_files } : {}),
                  ...(args.acceptance ? { acceptance: args.acceptance } : {}),
                });
                if (!result.ok) return fail(`没续上：${result.reason}`);
                return ok(
                  result.mode === 'steered'
                    ? '已将增量改动注入当前正在运行的执行体；不要发送开始确认。'
                    : mode === 'pivot'
                      ? '已中止原路线并从干净上下文转向继续执行；不要发送开始确认。'
                      : '已在原工作区与上下文中启动增量修改；不要发送开始确认。',
                  { threadId: result.threadId, taskId: result.taskId, workerId: result.workerId ?? null },
                  { terminate: true },
                );
              },
            }),
          ]
        : []),

      ...(deps.abortLine
        ? [
            defineTool({
              name: 'abort_line',
              description: '立即中止工作线上运行中或排队的任务。',
              parameters: Type.Object({
                thread_id: Type.String(),
                reason: Type.String(),
                close_thread: Type.Optional(Type.Boolean({ description: '默认 false，保留工作区供续跑。' })),
              }),
              execute: async (args) => {
                const result = await deps.abortLine!(args.thread_id, args.reason, {
                  closeThread: args.close_thread === true,
                });
                if (!result.ok) return fail(`没停成：${result.reason ?? '未知原因'}`);
                return ok(`已中止工作线上的后台任务（${result.abortedTasks ?? 0} 个）。`, {
                  threadId: args.thread_id,
                });
              },
            }),
          ]
        : []),

      defineTool({
        name: 'ask_user',
        description: '仅在必须由用户拍板时在对话中发出问题卡片。',
        parameters: Type.Object({
          thread_id: Type.Optional(Type.String()),
          question: Type.String(),
        }),
        execute: async (args) => {
          const result = deps.askUser(args.thread_id ?? null, args.question);
          return result.ok ? ok('已在当前对话发出问题卡片。') : fail(`问题卡片发送失败：${result.reason}`);
        },
      }),

      defineTool({
        name: 'remember',
        description: '记录跨工作线长期有效的用户偏好、规矩或事实（仅用户明说“以后都这样/记住”时设 standing=true）。',
        parameters: Type.Object({
          text: Type.String({ description: '简明可执行陈述。' }),
          standing: Type.Optional(Type.Boolean({ description: '是否写入常驻 RULES（上限 20 条）。' })),
          subject: Type.Optional(Type.String({ description: '稳定主题键（更新旧值时复用同名）。' })),
          kind: Type.Optional(
            Type.Union(
              ['preference', 'constraint', 'format', 'workflow', 'person', 'term', 'fact'].map((value) =>
                Type.Literal(value),
              ),
            ),
          ),
        }),
        execute: async (args) => {
          const result = await deps.remember(args.text, {
            standing: args.standing === true,
            ...(args.subject ? { subject: args.subject } : {}),
            ...(args.kind ? { kind: args.kind } : {}),
          });
          // id 放进 details 而不是正文：模型需要它去 recall，用户不需要在聊天里看到它。
          return result.ok
            ? ok(args.standing ? '记住了，以后都按这个来。' : '记住了。', { memoryId: result.id ?? null })
            : fail(`没记上：${result.reason ?? '未知原因'}`);
        },
      }),

      defineTool({
        name: 'recall_memory',
        description: '按关键词检索历史记忆（USER / RULES / PLAYBOOK / topics）。',
        parameters: Type.Object({ query: Type.String() }),
        execute: async (args) => {
          const result = await deps.recallMemory(args.query);
          if (!result.ok) return fail(`没想起来：${result.reason ?? '未知原因'}`);
          if (!result.items || result.items.length === 0) return ok('没有相关的记录。');

          const lines = result.items.map(
            (item) =>
              `- ${item.id} · ${item.kind} · ${formatDay(item.createdAt)} · ${item.sourceType} · ${item.content}`,
          );
          // 一条都对不上时如实说，而不是把"我记得最牢的几条"伪装成"这就是你要的"。
          const matched = result.items.some((item) => item.relevance > 0.02);
          return ok(
            (matched ? [] : ['（没有直接对得上的记录，以下按我记得的强度列出）'])
              .concat(lines)
              .join('\n'),
          );
        },
      }),

      defineTool({
        name: 'forget_memory',
        description: '撤掉已过时记忆（可传 memory:RULES.md#1 / memory:topics/<slug>.md 或关键词）。',
        parameters: Type.Object({ id: Type.String() }),
        execute: async (args) => {
          const result = await deps.forget(args.id);
          return result.ok ? ok('撤掉了。') : fail(`没撤掉：${result.reason ?? '未知原因'}`);
        },
      }),

      defineTool({
        name: 'close_line',
        description:
          '收线归档已完成的工作线（仅在用户明确结束某条线或与其他工具同轮顺带执行时调用；不要在闲聊/问答中为整理空闲旧线单独调用）。',
        parameters: Type.Object({
          thread_id: Type.String(),
          summary: Type.String({ description: '最终结论与产物摘要。' }),
        }),
        execute: async (args) => {
          const result = deps.closeLine(args.thread_id, args.summary);
          return result.ok ? ok('已收线。') : fail(`没收成：${result.reason}`);
        },
      }),
    ].sort((left, right) => left.name.localeCompare(right.name)),
  });
}

function scheduleTools(service: NonNullable<RouterToolDeps['schedules']>) {
  const TIME_RE = /^(?:[01]\d|2[0-3]):[0-5]\d$/;
  const normalizeRule = (value: unknown): RouterScheduleDraft['rule'] => {
    if (!value || typeof value !== 'object') {
      throw new Error('rule 必须是对象，包含 kind: once | daily | weekdays | weekly | monthly');
    }
    const c = value as Record<string, unknown>;
    if (c.kind === 'once') {
      if (typeof c.at !== 'string' || !/(?:Z|[+-]\d{2}:\d{2})$/.test(c.at)) {
        throw new Error('单次计划 rule.at 必须是包含时区偏移的 ISO 日期时间（如 2026-06-20T09:00:00+08:00）');
      }
      const at = Date.parse(c.at);
      if (!Number.isFinite(at)) throw new Error('单次计划日期时间无效');
      return { kind: 'once', at };
    }
    if (c.kind === 'daily' || c.kind === 'weekdays') {
      if (typeof c.time !== 'string' || !TIME_RE.test(c.time)) {
        throw new Error(`${c.kind} 计划需要 24 小时制 rule.time（HH:mm）`);
      }
      return { kind: c.kind, time: c.time };
    }
    if (c.kind === 'weekly') {
      if (typeof c.time !== 'string' || !TIME_RE.test(c.time)) {
        throw new Error('weekly 计划需要 24 小时制 rule.time（HH:mm）');
      }
      if (!Array.isArray(c.daysOfWeek) || c.daysOfWeek.length === 0 || !c.daysOfWeek.every((d) => typeof d === 'number')) {
        throw new Error('weekly 计划需要非空数字数组 rule.daysOfWeek');
      }
      return { kind: 'weekly', time: c.time, daysOfWeek: c.daysOfWeek };
    }
    if (c.kind === 'monthly') {
      if (typeof c.time !== 'string' || !TIME_RE.test(c.time)) {
        throw new Error('monthly 计划需要 24 小时制 rule.time（HH:mm）');
      }
      if (typeof c.dayOfMonth !== 'number' || !Number.isInteger(c.dayOfMonth) || c.dayOfMonth < 1 || c.dayOfMonth > 31) {
        throw new Error('monthly 计划需要 1-31 的整数 rule.dayOfMonth');
      }
      return { kind: 'monthly', time: c.time, dayOfMonth: c.dayOfMonth };
    }
    throw new Error(`不支持的计划规则 kind：${String(c.kind)}（可选 once/daily/weekdays/weekly/monthly）`);
  };

  return [
    defineTool({
      name: 'schedule',
      description:
        '管理周期性/定时自动作业（list / create / update / cancel；一次性待闭环事项与个人待办优先用 todo）。' +
        '当前生效定时计划摘要已在上下文同步，常规问“有什么定时任务”无需先调 list（仅查历史或传 schedule_id/include_instruction=true 看完整指令时调用）；时间不明确先询问，禁止猜测。' +
        'rule 格式：{kind:"once",at:"ISO带时区"} | {kind:"daily"|"weekdays",time:"HH:mm"} | {kind:"weekly",time:"HH:mm",daysOfWeek:[1..7]} | {kind:"monthly",time:"HH:mm",dayOfMonth:1..31}。',
      parameters: Type.Object({
        action: Type.Union([
          Type.Literal('list'),
          Type.Literal('create'),
          Type.Literal('update'),
          Type.Literal('cancel'),
        ]),
        schedule_id: Type.Optional(Type.String({ description: 'update / cancel 必填；list 可选，传此项可只查该条计划及完整 instruction。' })),
        title: Type.Optional(Type.String({ description: 'create 必填；update 可选。' })),
        instruction: Type.Optional(Type.String({ description: '到期后执行的请求；create 必填。' })),
        rule: Type.Optional(Type.Record(Type.String(), Type.Unknown(), { description: 'create 必填；update 可选。' })),
        timezone: Type.Optional(Type.String({ description: 'IANA 时区（如 Asia/Shanghai）。' })),
        status: Type.Optional(Type.Union([Type.Literal('active'), Type.Literal('paused')])),
        include_finished: Type.Optional(Type.Boolean({ description: 'list 可选。' })),
        include_instruction: Type.Optional(
          Type.Boolean({ description: 'list 可选：默认 false 只返回摘要行；需要查看完整 instruction 时传 true。' }),
        ),
      }),
      execute: async (args) => {
        try {
          if (args.action === 'list') {
            const targetId = args.schedule_id?.trim();
            const showInstruction = Boolean(args.include_instruction || targetId);
            const rows = service
              .list()
              .filter((row) => {
                if (targetId) return row.id === targetId;
                return args.include_finished || ['active', 'paused'].includes(row.status);
              });
            return ok(
              rows.length
                ? rows
                    .map((row) => {
                      const summary = `${row.id} · ${row.title} · ${row.status} · ${row.nextRunAt ? new Date(row.nextRunAt).toLocaleString('zh-CN', { timeZone: row.timezone }) : '无下次执行'} (${row.timezone})`;
                      return showInstruction ? `${summary}\n  ${row.instruction}` : summary;
                    })
                    .join('\n')
                : '没有定时计划。',
            );
          }
          if (args.action === 'create') {
            if (!args.title?.trim() || !args.instruction?.trim() || !args.rule) {
              return fail('创建计划失败：create 需要提供 title、instruction 与 rule');
            }
            const created = service.create({
              title: args.title,
              instruction: args.instruction,
              rule: normalizeRule(args.rule),
              ...(args.timezone ? { timezone: args.timezone } : {}),
            });
            return ok(
              `已创建定时计划「${created.title}」，下次执行：${new Date(created.nextRunAt!).toLocaleString('zh-CN', { timeZone: created.timezone })}（${created.timezone}）。`,
              { scheduleId: created.id },
            );
          }
          if (args.action === 'update') {
            if (!args.schedule_id?.trim()) return fail('更新计划失败：缺少 schedule_id');
            const patch: RouterSchedulePatch = {
              ...(args.title !== undefined ? { title: args.title } : {}),
              ...(args.instruction !== undefined ? { instruction: args.instruction } : {}),
              ...(args.rule !== undefined ? { rule: normalizeRule(args.rule) } : {}),
              ...(args.timezone !== undefined ? { timezone: args.timezone } : {}),
              ...(args.status !== undefined ? { status: args.status } : {}),
            };
            const updated = service.update(args.schedule_id, patch);
            return ok(`已更新「${updated.title}」，状态：${updated.status}。`);
          }
          if (!args.schedule_id?.trim()) return fail('取消计划失败：缺少 schedule_id');
          const cancelled = service.cancel(args.schedule_id);
          return ok(`已取消「${cancelled.title}」。`);
        } catch (error) {
          const verb =
            args.action === 'create'
              ? '创建计划'
              : args.action === 'update'
                ? '更新计划'
                : args.action === 'cancel'
                  ? '取消计划'
                  : '查询计划';
          return fail(`${verb}失败：${error instanceof Error ? error.message : String(error)}`);
        }
      },
    }),
  ];
}

function todoTools(service: NonNullable<RouterToolDeps['todos']>) {
  const parseIsoTimestamp = (raw: string, label: string): number => {
    if (!/(?:Z|[+-]\d{2}:\d{2})$/.test(raw.trim())) {
      throw new Error(`${label}必须是包含时区偏移的 ISO 8601 日期时间（如 2026-06-20T15:00:00+08:00）`);
    }
    const parsed = Date.parse(raw.trim());
    if (!Number.isFinite(parsed)) throw new Error(`${label}格式无效`);
    return parsed;
  };

  return [
    defineTool({
      name: 'todo',
      description:
        '管理面向闭环的个人待办、一次性带时间提醒与工作线跟进（list / create / update / complete / snooze / drop）。' +
        '当前未闭环待办已在上下文同步，常规回答“有哪些待办”无需先调 list（仅查 include_finished 历史时调用）；' +
        '无 remind_at 的待办仅在用户回到窗口时极克制轻关心；对话中感知用户已办妥或关联工作线已交付时请主动 complete/drop 核销。',
      parameters: Type.Object({
        action: Type.Union([
          Type.Literal('list'),
          Type.Literal('create'),
          Type.Literal('update'),
          Type.Literal('complete'),
          Type.Literal('snooze'),
          Type.Literal('drop'),
        ]),
        todo_id: Type.Optional(Type.String({ description: 'update / complete / snooze / drop 必填。' })),
        title: Type.Optional(Type.String({ description: 'create 必填；update 可选。' })),
        note: Type.Optional(Type.String({ description: '可选简短背景说明。' })),
        kind: Type.Optional(Type.Union([Type.Literal('personal'), Type.Literal('follow_up')])),
        thread_id: Type.Optional(Type.String({ description: '可选关联的工作线 id。' })),
        remind_at: Type.Optional(Type.String({ description: '可选精准提醒 ISO 日期时间（含时区偏移）；传空串清除。' })),
        snooze_until: Type.Optional(Type.String({ description: 'snooze 可选 ISO 截止时间（含时区偏移）。' })),
        snooze_hours: Type.Optional(Type.Number({ description: 'snooze 快捷推迟小时数（默认 24）。' })),
        include_finished: Type.Optional(Type.Boolean({ description: 'list 可选。' })),
      }),
      execute: async (args) => {
        try {
          if (args.action === 'list') {
            const rows = service
              .list()
              .filter((row) => args.include_finished || row.status === 'open');
            if (rows.length === 0) return ok('当前没有未完成的待办项。');
            return ok(
              rows
                .map(
                  (row) =>
                    `${row.id} · [${row.kind === 'follow_up' ? '跟进' : '待办'}] ${row.title} · ${row.status}` +
                    (row.remindAt ? ` · 提醒 ${new Date(row.remindAt).toLocaleString('zh-CN')}` : '') +
                    (row.threadId ? ` · 线 ${row.threadId}` : '') +
                    (row.note ? `\n  ${row.note}` : ''),
                )
                .join('\n'),
            );
          }
          if (args.action === 'create') {
            if (!args.title?.trim()) return fail('创建待办失败：缺少 title');
            const remindAt = args.remind_at?.trim()
              ? parseIsoTimestamp(args.remind_at, '提醒时间 remind_at')
              : null;
            const created = service.create({
              title: args.title,
              ...(args.note !== undefined ? { note: args.note } : {}),
              ...(args.kind ? { kind: args.kind } : {}),
              ...(args.thread_id !== undefined ? { threadId: args.thread_id || null } : {}),
              remindAt,
            });
            return ok(
              `已记下待办「${created.title}」` +
                (created.remindAt ? `，将在 ${new Date(created.remindAt).toLocaleString('zh-CN')} 提醒` : '') +
                '。',
              { todoId: created.id },
            );
          }
          if (!args.todo_id?.trim()) return fail(`操作待办失败：${args.action} 需要 todo_id`);
          const terminate = service.shouldTerminateSilentCheckin?.() ? { terminate: true } : undefined;
          if (args.action === 'update') {
            const remindAt =
              args.remind_at === undefined
                ? undefined
                : args.remind_at.trim()
                  ? parseIsoTimestamp(args.remind_at, '提醒时间 remind_at')
                  : null;
            const updated = service.update(args.todo_id, {
              ...(args.title !== undefined ? { title: args.title } : {}),
              ...(args.note !== undefined ? { note: args.note } : {}),
              ...(args.kind !== undefined ? { kind: args.kind } : {}),
              ...(args.thread_id !== undefined ? { threadId: args.thread_id || null } : {}),
              ...(remindAt !== undefined ? { remindAt } : {}),
            });
            return ok(`已更新待办「${updated.title}」。`, { todoId: updated.id });
          }
          if (args.action === 'complete') {
            const done = service.complete(args.todo_id);
            return ok(`已完成待办「${done.title}」。`, { todoId: done.id }, terminate);
          }
          if (args.action === 'drop') {
            const dropped = service.drop(args.todo_id);
            return ok(`已取消待办「${dropped.title}」。`, { todoId: dropped.id }, terminate);
          }
          const untilMs = args.snooze_until?.trim()
            ? parseIsoTimestamp(args.snooze_until, '推迟时间 snooze_until')
            : Date.now() + Math.max(1, Math.min(24 * 30, args.snooze_hours ?? 24)) * 60 * 60_000;
          const snoozed = service.snooze(args.todo_id, untilMs);
          return ok(
            `已推迟待办「${snoozed.title}」至 ${new Date(untilMs).toLocaleString('zh-CN')} 后再考虑。`,
            { todoId: snoozed.id },
            terminate,
          );
        } catch (error) {
          return fail(`待办操作失败：${error instanceof Error ? error.message : String(error)}`);
        }
      },
    }),
  ];
}

const REALTIME_FLOW_SPEC_HELP = [
  '# RealtimeFlowSpec 字段规范（Source -> Extract -> Evaluate -> Policy -> Reaction）',
  '',
  '## 1. source（必选，5 选 1）',
  '- http: { kind:"http", url, intervalMs(>=3000), method?:"GET"|"POST", headers?, body?, timeoutMs?, responseType?:"json"|"text" }',
  '- websocket: { kind:"websocket", url("ws://"|"wss://"), headers?, subscribeMessages?:string[], heartbeatMessage?, heartbeatIntervalMs?, reconnectBaseMs?, reconnectMaxMs? }',
  '- sse: { kind:"sse", url, headers?, eventTypes?:string[], reconnectBaseMs?, reconnectMaxMs? }',
  '- fs: { kind:"fs", path(绝对路径), mode:"dir_watch"|"file_tail", glob? }',
  '- webhook: { kind:"webhook", pathKey(2-64位字母数字_-), secret? }',
  '- browser_cdp: { kind:"browser_cdp", url, intervalMs(>=15000), reloadOnPoll?:boolean, waitAfterLoadMs?(0-10000) }',
  '',
  '## 2. extract（必选）',
  '- fields（非空数组，每项含 name 标识符 + kind）：',
  '  - json_path: { name, kind:"json_path", path:"$.data[0].price", coerce?:"number"|"string"|"boolean" }',
  '  - regex: { name, kind:"regex", pattern, flags?, group?, coerce? }',
  '  - css_selector(仅 browser_cdp): { name, kind:"css_selector", selector, attr?, mode?:"text"|"exists"|"count", coerce? }',
  '  - meta: { name, kind:"meta", prop:"status"|"latencyMs"|"length"|"hash"|"filename"|"line" }',
  '- derived?（可选数组）: [{ name, expr }]，支持四则运算与 abs/min/max/round/pctDiff(curr, base)',
  '',
  '## 3. evaluate（必选，声明式条件 AST）',
  '- 组合: { op:"all"|"any", conditions:[...] } | { op:"not", condition:{...} }',
  '- 比较: { op:"eq"|"neq"|"gt"|"gte"|"lt"|"lte", field, value } | { op:"between", field, min, max }',
  '- 穿越: { op:"cross_above"|"cross_below", field, threshold, hysteresis? }',
  '- 窗口: { op:"window_delta"|"window_pct_change", field, windowMs, direction:"up"|"down"|"either", threshold }',
  '- 文本/状态: { op:"changed", field } | { op:"transition", field, from?, to } | { op:"contains"|"not_contains", field, needle } | { op:"matches", field, pattern, flags? } | { op:"silence", timeoutMs }',
  '',
  '## 4. policy?（可选）',
  '- { timezone?, activeWindows?:[{ daysOfWeek?:number[], start:"HH:mm", end:"HH:mm" }], startsAt?, expiresAt?, triggerMode?:"edge"|"level"|"every_change", consecutiveMatches?, cooldownMs?, maxTriggers?, maxConsecutiveErrors? }',
  '',
  '## 5. reaction（必选）',
  '- { mode:"notify_direct"|"router_analyze"|"notify_and_analyze", urgency?:"normal"|"high", callbackInstruction?, threadKey?, notifyTitleTemplate?, notifyBodyTemplate?, channelAddress?, focusBrowserOnTrigger?:boolean }',
  '',
  '## 最小示例',
  '```json',
  '{"source":{"kind":"http","url":"https://api.example.com/ticker","intervalMs":10000,"responseType":"json"},"extract":{"fields":[{"name":"price","kind":"json_path","path":"$.price","coerce":"number"}]},"evaluate":{"op":"cross_below","field":"price","threshold":100},"policy":{"triggerMode":"edge","cooldownMs":60000},"reaction":{"mode":"notify_and_analyze","urgency":"high"}}',
  '```',
].join('\n');

function realtimeFlowTools(service: NonNullable<RouterToolDeps['realtimeFlows']>) {
  const formatDryRun = (res: RealtimeFlowDryRunResult): string => {
    const lines = [
      `探测耗时：${res.latencyMs}ms`,
      ...(res.webhookEndpointUrl ? [`Webhook 接收地址：${res.webhookEndpointUrl}`] : []),
      ...(res.sample ? [`提取采样：${JSON.stringify(res.sample)}`] : []),
      ...(res.matched !== undefined ? [`当前条件试算：${res.matched ? '命中' : '未命中'}`] : []),
      ...(res.matchedReasons?.length ? [`命中说明：${res.matchedReasons.join('；')}`] : []),
      ...(res.warnings.length ? [`提示：${res.warnings.join(' | ')}`] : []),
      ...(res.rawPreview ? [`原始预览：${res.rawPreview.slice(0, 240)}`] : []),
    ];
    return lines.join('\n');
  };

  return [
    defineTool({
      name: 'realtime_flow',
      description:
        '管理后台 0-Token 实时监控流（HTTP/WebSocket/SSE/文件日志/受控网页观测，命中条件后提醒或回调 Router）。' +
        'action: help（首次编写 spec 前调此项获取完整字段规范与示例）| list | test | create | update | pause | delete。' +
        'create 默认先试跑验证，探测失败则拒绝创建。',
      parameters: Type.Object({
        action: Type.Union([
          Type.Literal('help'),
          Type.Literal('list'),
          Type.Literal('test'),
          Type.Literal('create'),
          Type.Literal('update'),
          Type.Literal('pause'),
          Type.Literal('delete'),
        ]),
        flow_id: Type.Optional(Type.String({ description: 'update / pause / delete 必填。' })),
        title: Type.Optional(Type.String({ description: 'create 必填；update 可选。' })),
        description: Type.Optional(Type.String()),
        status: Type.Optional(
          Type.Union([Type.Literal('active'), Type.Literal('paused'), Type.Literal('completed')]),
        ),
        spec: Type.Optional(
          Type.Record(Type.String(), Type.Unknown(), {
            description: 'test / create 必填（update 可选），含 source/extract/evaluate/policy?/reaction；首次编写前先调 action="help"。',
          }),
        ),
        verify_before_create: Type.Optional(Type.Boolean({ description: 'create 默认 true。' })),
        include_finished: Type.Optional(Type.Boolean({ description: 'list 可选。' })),
      }),
      execute: async (args) => {
        if (args.action === 'help') {
          return ok(REALTIME_FLOW_SPEC_HELP);
        }
        if (args.action === 'list') {
          const rows = service
            .list()
            .filter(
              (row) =>
                args.include_finished ||
                ['active', 'paused', 'needs_attention', 'error'].includes(row.status),
            );
          if (rows.length === 0) return ok('当前没有实时工作流。');
          const lines = rows.map((row) => {
            const src = row.spec.source;
            const cadence =
              src.kind === 'http' || src.kind === 'browser_cdp'
                ? `每 ${Math.round(src.intervalMs / 1000)}s 轮询`
                : src.kind;
            const checks = (row.checkCount ?? 0) > 0 ? ` · 本次已巡检 ${row.checkCount} 次` : '';
            const sample = row.state.lastSample ? JSON.stringify(row.state.lastSample) : '暂无采样';
            const err = row.state.lastError ? ` · 最近错误：${row.state.lastError}` : '';
            return `${row.id} · ${row.title} · ${row.status} · ${cadence}${checks} · 已触发 ${row.triggerCount} 次 · 最近采样：${sample}${err}`;
          });
          return ok(lines.join('\n'));
        }
        if (args.action === 'test') {
          if (!args.spec) return fail('试跑失败：缺少 spec 参数（可先调 action="help" 查看字段规范）');
          try {
            const result = await service.test(args.spec as unknown as RealtimeFlowSpec);
            if (!result.ok) {
              return fail(`实时工作流试跑失败：${result.error ?? '未知错误'}\n${formatDryRun(result)}`);
            }
            return ok(`实时工作流试跑通过。\n${formatDryRun(result)}`);
          } catch (error) {
            return fail(`试跑异常：${error instanceof Error ? error.message : String(error)}`);
          }
        }
        if (args.action === 'create') {
          if (!args.title?.trim() || !args.spec) {
            return fail('创建实时工作流失败：create 需要提供 title 与 spec');
          }
          try {
            const spec = args.spec as unknown as RealtimeFlowSpec;
            let probeNote = '';
            if (args.verify_before_create !== false) {
              const dry = await service.test(spec);
              if (!dry.ok) {
                return fail(`创建前试跑失败，未创建监控流：${dry.error ?? '未知错误'}\n${formatDryRun(dry)}`);
              }
              probeNote = `\n${formatDryRun(dry)}`;
            }
            const created = service.create({
              title: args.title,
              ...(args.description ? { description: args.description } : {}),
              spec,
            });
            return ok(`已创建并启用实时工作流「${created.title}」（ID: ${created.id}）。${probeNote}`, {
              flowId: created.id,
            });
          } catch (error) {
            return fail(`创建实时工作流失败：${error instanceof Error ? error.message : String(error)}`);
          }
        }
        if (args.action === 'update') {
          if (!args.flow_id?.trim()) return fail('更新实时工作流失败：缺少 flow_id');
          try {
            const updated = service.update(args.flow_id, {
              ...(args.title !== undefined ? { title: args.title } : {}),
              ...(args.description !== undefined ? { description: args.description } : {}),
              ...(args.status !== undefined ? { status: args.status } : {}),
              ...(args.spec !== undefined ? { spec: args.spec as unknown as RealtimeFlowSpec } : {}),
            });
            return ok(`已更新实时工作流「${updated.title}」，当前状态：${updated.status}。`, {
              flowId: updated.id,
            });
          } catch (error) {
            return fail(`更新实时工作流失败：${error instanceof Error ? error.message : String(error)}`);
          }
        }
        if (args.action === 'pause') {
          if (!args.flow_id?.trim()) return fail('暂停失败：缺少 flow_id');
          try {
            const paused = service.pause(args.flow_id);
            return ok(`已暂停实时工作流「${paused.title}」。`, { flowId: paused.id });
          } catch (error) {
            return fail(`暂停失败：${error instanceof Error ? error.message : String(error)}`);
          }
        }
        if (!args.flow_id?.trim()) return fail('删除失败：缺少 flow_id');
        const deleted = service.delete(args.flow_id);
        return deleted
          ? ok(`已删除实时工作流 ${args.flow_id}。`)
          : fail(`未找到实时工作流：${args.flow_id}`);
      },
    }),
  ];
}

function channelTools(service: NonNullable<RouterToolDeps['channels']>) {
  return [
    defineTool({
      name: 'channel_list_targets',
      description:
        '列出已连接的外部应用渠道（如飞书、钉钉、Slack、企业微信、Telegram、QQ 机器人、GitHub）近期活跃的会话目标，返回真实可用的 address（例如 feishu:chat:oc_...、dingtalk:dm:...、slack:channel:C...、wecom:dm:...、telegram:chat:...、qq:dm:...、github:owner/repo#12）、会话类型与标题。',
      parameters: Type.Object({}),
      execute: async () => {
        const targets = service.listTargets();
        if (targets.length === 0) {
          return ok('暂无外部渠道会话记录。请先让用户在飞书、钉钉、Slack、企业微信、Telegram、QQ 或 GitHub 里向机器人发送一条消息，或确认应用渠道已开启连接。');
        }
        const lines = targets.map(
          (t) =>
            `- ${t.address} · ${t.channelId} · ${t.chatKind === 'group' ? '群聊/频道' : '私聊'} · ${t.title} · 最近活跃：${new Date(t.lastActiveAt).toLocaleString('zh-CN')}`,
        );
        return ok(lines.join('\n'));
      },
    }),
    defineTool({
      name: 'channel_send_message',
      description:
        '主动向外部应用渠道（如飞书、钉钉、Slack、企业微信、Telegram、QQ 机器人或 GitHub Issue/PR）发送消息，可选附带工作区内的文件。address 必须来自 channel_list_targets 或当前事件的 reply_target。',
      parameters: Type.Object({
        address: Type.String({
          description:
            '目标会话地址，例如 feishu:chat:oc_xxx、dingtalk:dm:staff123、slack:channel:Cxxx、wecom:dm:userid、telegram:chat:123456、qq:dm:user_openid 或 github:owner/repo#12。',
        }),
        text: Type.String({ description: '要发送的文本或 Markdown 内容。' }),
        file_paths: Type.Optional(
          Type.Array(Type.String({ description: '工作区内的文件路径（可选）。' })),
        ),
      }),
      execute: async (args) => {
        const result = await service.sendMessage({
          address: args.address,
          text: args.text,
          ...(args.file_paths?.length ? { filePaths: args.file_paths } : {}),
        });
        if (!result.ok) {
          return fail(`外部渠道发送失败：${result.error ?? '未知错误'}`);
        }
        return ok(`已发送到 ${args.address}。`, {
          ...(result.messageId ? { messageId: result.messageId } : {}),
        });
      },
    }),
  ];
}

/** Normalize the current protocol and the two pre-structured-response shapes. */
function normalizeReplyBlocks(
  blocks: unknown,
  text?: string,
  legacyContent?: unknown,
): ChatContentBlock[] {
  if (Array.isArray(blocks)) {
    return blocks.filter(isReplyBlock);
  }
  if (Array.isArray(legacyContent)) {
    const converted: ChatContentBlock[] = [];
    for (const value of legacyContent) {
      if (!value || typeof value !== 'object') continue;
      const block = value as Record<string, unknown>;
      const type = block.type;
      if (type === 'markdown' && typeof block.text === 'string') { converted.push({ type: 'markdown', text: block.text }); continue; }
      if (type === 'image' || type === 'video' || type === 'audio') {
        if (typeof block.url === 'string') { converted.push({ type, source: { type: 'url', url: block.url }, ...(typeof block.alt === 'string' ? { alt: block.alt } : {}), ...(typeof block.title === 'string' ? { title: block.title } : {}) }); continue; }
        if (typeof block.taskId === 'string' && typeof block.relPath === 'string') { converted.push({ type, source: { type: 'artifact', taskId: block.taskId, relPath: block.relPath }, ...(typeof block.alt === 'string' ? { alt: block.alt } : {}), ...(typeof block.title === 'string' ? { title: block.title } : {}) }); continue; }
      }
    }
    return converted;
  }
  return typeof text === 'string' && text.trim() ? [{ type: 'markdown', text }] : [];
}

function isReplyBlock(value: unknown): value is ChatContentBlock {
  if (!value || typeof value !== 'object') return false;
  const block = value as Record<string, unknown>;
  if (block.type === 'markdown') return typeof block.text === 'string';
  if (block.type === 'file') {
    const source = block.source;
    return Boolean(source && typeof source === 'object' && (source as Record<string, unknown>).type === 'artifact' && typeof (source as Record<string, unknown>).taskId === 'string' && typeof (source as Record<string, unknown>).relPath === 'string');
  }
  if (block.type === 'image' || block.type === 'video' || block.type === 'audio') {
    const source = block.source;
    if (!source || typeof source !== 'object') return false;
    const sourceRecord = source as Record<string, unknown>;
    return (sourceRecord.type === 'url' && typeof sourceRecord.url === 'string') ||
      (sourceRecord.type === 'artifact' && typeof sourceRecord.taskId === 'string' && typeof sourceRecord.relPath === 'string');
  }
  return false;
}

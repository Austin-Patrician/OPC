import type { AttentionLevel, ChatAttachmentRef, ChatContentBlock, TriggerEvent, WorkReport, WorkThread } from '@opc/shared/domain';
import type { FaultSink } from '../data/systemEventRepository';
import { messageOf } from '../data/systemEventRepository';
import type { ThreadRepository } from '../data/threadRepository';
import type { TriggerReplyTarget } from '@opc/shared/domain';
import type { SemanticScreener } from './semanticGate';
import { DEFAULT_INLINE_BUDGET, perItemBudget, spillText, type InlineBudget } from './inline';
import { RouterInterruptedError } from './routerSession';
import { isValidThreadKey } from './threadKey';
import { bodyOf } from './triage';

/**
 * 调度循环：**一条流水线，Router 只在最后一段**。
 *
 * ```
 *   事件 ──► ① 程序层过滤 ──► ② 归属查表 ──► ③ 语义门 ──► ④ 冷启动交给 Router
 *             零 token         零 token        一次分类调用        一轮推理
 *                                  │
 *                                  └──► 有订阅者：直接派给执行体（不经过 Router）
 * ```
 *
 * 这个顺序是整篇设计的负载答案：**Router 的调用次数不随事件量线性增长，只随"新的
 * 事件流"和"需要说出口的汇报"增长**。同一份 PR 的第 50 条评论和第一条一样便宜——
 * 它走的是 ② 那条支路。
 *
 * 每段的职责都是单一的，而且失败方向都是"往上交"：
 *
 * - **① 程序层过滤**（§3.1 Fast Path，`triage.ts`）。噪声在这里就死掉，永远见不到
 *   模型。它只挡确定是噪声的三类，拿不准就放行。
 * - **② 归属查表**（§3.2 Fast Path）。事件带着环境身份（`threadKey`）来，这个身份上
 *   已经有一条活跃的线、线也已经有执行体在盯 → 直接发给它。原文 7.1 量过：去掉直通
 *   后完成时间几乎不变，但 Router 的决策数与读缓存 token 各涨约 30%，所以它省的是
 *   **成本与延迟**，不是正确性——关掉它活的照样能干，只是贵一些。
 * - **③ 语义门**（可选，`semanticGate.ts`）。只对"没有归属"的事件问一个问题：
 *   值不值得占用 Router 的上下文。它是省钱的一层，所以**没有丢活的权力**：模型没配、
 *   调用失败、答案缺失，一律放行。
 * - **④ 冷启动 / 协调**。到这里的只有两种东西：**没有归属的新事件流**和**要开口说
 *   的汇报**。这正是 Router 该管的两件事——开新线、跨线协调。一次成功交付的
 *   `silent` 汇报根本不进这一层（它是记录，不是话），否则每干完一件正常的事就要花
 *   一次推理去得出"不用说"这个恒定的答案。
 *
 * 攒批（§2.1）不是这里实现的：`deliver` 把一条输入交给会话，会话忙的时候 pi 的
 * inbox 会把它排到下一个 boundary。这一层只管**拼**，不管**等**。
 */

export type PrefilterVerdict = 'keep' | 'drop';

/**
 * 事件的环境身份。适配器在 payload 里放 `threadKey`，没放就永远不并线。
 *
 * 键要过 `isValidThreadKey`：它也可能来自外部数据（webhook 正文），一个半截键
 * 不该被当成身份——那种键会把不相关的东西并成一条线。判不过就当没有身份，
 * 事件照旧进 Slow Path。
 */
export function threadKeyOf(event: TriggerEvent): string | null {
  const key = event.payload.threadKey;
  return isValidThreadKey(key) ? key.trim() : null;
}

export interface Intent {
  event: TriggerEvent;
  thread: WorkThread;
  workerId: string;
}

/** Authorized inbound message target from the current Router batch that may receive an emoji reaction. */
export interface ReactableMessageTarget {
  eventId: string;
  conversationId?: string;
  desktopMessageId?: string;
  replyTarget?: TriggerReplyTarget;
}

export interface RouterDeps {
  threads: ThreadRepository;
  /** 系统故障的去处。没有就只打到控制台（探针与测试走这条）。 */
  faults?: FaultSink;
  /** 程序层。默认全留，配错了会很明显（每一条都进模型）。 */
  prefilter?: (event: TriggerEvent) => PrefilterVerdict;
  /**
   * 语义层的前置门（可选的分类器）。不传 = 不经过任何门，全部交给 Router 判。
   *
   * 它是 `async` 的：这里允许一次网络往返，因为省下来的正是 Router 那一轮推理。
   * 门失败时约定返回"全部放行"，所以这条路径不会丢事件。
   */
  semantic?: SemanticScreener;
  /** 未订阅 → Slow Path：交给 Router 会话判断。 */
  deliver: (
    text: string,
    replyTargets?: readonly TriggerReplyTarget[],
    context?: {
      attachments: readonly ChatAttachmentRef[];
      resultBlocks?: readonly ChatContentBlock[];
      reactableTargets?: readonly ReactableMessageTarget[];
      hasUnannouncedReports?: boolean;
      hasTodoCheckinOnly?: boolean;
    },
  ) => unknown | Promise<unknown>;
  /**
   * 已订阅 → Fast Path：直接发给盯这条线的执行体。
   *
   * 不存在时退化成"全部交给 Router"，功能不丢，只是贵一些——这也正好说明直通
   * 是优化而不是正确性。
   */
  passthrough?: (intent: Intent) => unknown | Promise<unknown>;
  /** 本地 Pull-Auto 相关记忆/避坑自动召回（<2ms 词法索引，零 LLM 开销）。 */
  recallContext?: (events: readonly TriggerEvent[]) => string | undefined;
  /** 一轮最多看多少条事件。 */
  batchSize?: number;
  now?: () => number;
  /** Preemptively aborts an in-flight Router session turn when interrupted by the user. */
  abortCurrent?: (reason?: string) => Promise<void> | void;
}

export interface TickReport {
  /** 程序层丢掉、没花一个 token 的。 */
  dropped: number;
  /**
   * 语义层（分类器）判掉噪声的。和 `dropped` 分开计数：一个是"没花 token 就确定"
   * 的，一个是"花了一点 token 才确定"的，混在一起就看不出去噪到底靠的是哪一层。
   */
  gated: number;
  /** 直通给订阅者的（没花 Router 一个 token）。 */
  passthrough: number;
  /** 交给 Router 会话的事件数。 */
  routed: number;
  /** 一并带过去的待播报汇报数。 */
  reports: number;
  /** 出异常的事件。它们留在 pending，下一轮重试。 */
  failed: number;
}

const DEFAULT_BATCH = 40;

const EXPLICIT_INTERRUPT_RE =
  /^(?:停|停下|停一下|停止|先停|先停一下|算了|取消|别做了|不用做了|不用了|不要了|打住|中止|终止|stop|cancel|abort|never\s*mind|nevermind|forget\s+it)(?:$|[，,。！!？?\s…~]+)/i;

/**
 * Returns true only when a user message sent while Router is actively streaming/working
 * is an explicit request to halt or cancel the current turn. Ordinary follow-ups and
 * clarifications return false so the active response finishes cleanly before queuing the next turn.
 */
export function isExplicitInterruptMessage(text: string): boolean {
  const trimmed = text.trim();
  if (!trimmed || trimmed.length > 60) return false;
  return EXPLICIT_INTERRUPT_RE.test(trimmed);
}

export class Router {
  private readonly batchSize: number;
  private inFlight: Promise<TickReport> | null = null;
  private rerunRequested = false;
  private interruptState: { active: boolean; requeue: boolean } = { active: false, requeue: false };

  constructor(private readonly deps: RouterDeps) {
    this.batchSize = deps.batchSize ?? DEFAULT_BATCH;
  }

  /** True while a tick is currently running (including waiting for Router LLM turn). */
  get busy(): boolean {
    return this.inFlight !== null;
  }

  /**
   * Immediately interrupts the in-flight Router turn (if any).
   * - `requeue: true` (default for Option A new-message interrupt): rolls back the
   *   interrupted batch so the next tick sees both the interrupted input and the new message together.
   * - `requeue: false` (explicit Stop button): discards the interrupted turn without replaying it.
   */
  interrupt = async (
    reason = 'user_interrupt',
    options: { requeue?: boolean } = {},
  ): Promise<boolean> => {
    const running = this.inFlight;
    const requeue = options.requeue ?? false;
    if (!running) {
      await this.deps.abortCurrent?.(reason);
      return false;
    }
    this.interruptState = { active: true, requeue };
    if (!requeue) this.rerunRequested = false;
    try {
      await this.deps.abortCurrent?.(reason);
    } catch (error) {
      console.warn('[router] abortCurrent failed', error);
    }
    await running.catch(() => undefined);
    return true;
  };

  /**
   * 一轮。可以按定时器调用，也可以连着调两次。
   *
   * 任何一步抛异常，那条事件就留在 `pending`：静默丢工作比慢一轮糟得多，
   * 而队列是"它确实来过"的唯一证据。
   *
   * `async` 只有一个原因：语义门是一次模型调用。程序层、直通、攒批仍然是同步的，
   * 所以"没有开语义门"的配置下这一轮只是多了一个 await 一个立即 resolve 的 Promise。
   */
  tick = (): Promise<TickReport> => {
    if (this.inFlight) {
      this.rerunRequested = true;
      return this.inFlight;
    }
    const run = this.runTick();
    this.inFlight = run;
    void run.then(
      () => {
        if (this.inFlight === run) this.inFlight = null;
        this.scheduleRerun();
      },
      () => {
        if (this.inFlight === run) this.inFlight = null;
        this.scheduleRerun();
      },
    );
    return run;
  };

  private scheduleRerun(): void {
    if (!this.rerunRequested) return;
    this.rerunRequested = false;
    queueMicrotask(() => void this.tick());
  }

  private runTick = async (): Promise<TickReport> => {
    const report: TickReport = {
      dropped: 0,
      gated: 0,
      passthrough: 0,
      routed: 0,
      reports: 0,
      failed: 0,
    };

    const pending = this.deps.threads.listPendingEvents(this.batchSize);
    let slow: TriggerEvent[] = [];
    const scheduled: TriggerEvent[] = [];

    for (const event of pending) {
      try {
        if (
          event.kind === 'schedule.due' ||
          event.kind === 'todo.due' ||
          event.kind === 'todo.checkin'
        ) {
          scheduled.push(event);
          continue;
        }
        if (
          event.kind !== 'realtime.triggered' &&
          (this.deps.prefilter?.(event) ?? 'keep') === 'drop'
        ) {
          this.deps.threads.triageEvent(event.id, 'dropped');
          report.dropped += 1;
          continue;
        }

        const intent = this.intentFor(event);
        if (intent && this.deps.passthrough) {
          const accepted = await this.deps.passthrough(intent);
          if (accepted !== false) {
            // 归属已经确定，这条事件不必再出现在 Router 的上下文里。
            this.deps.threads.triageEvent(event.id, 'accepted', intent.thread.id);
            this.deps.threads.touch(intent.thread.id);
            report.passthrough += 1;
            continue;
          }
          // 直通没有真正创建任务：不要伪装成 accepted，继续走 Slow Path。
        }

        slow.push(event);
      } catch {
        report.failed += 1;
      }
    }

    // 语义门：只判"值得占用 Router 上下文吗"，判完还是交给 Router 做决定。
    // 桌面端用户直接发来的对话消息（`directUser: true`）与手动目标跳过语义门，
    // 避免开着决策门控时给本地交互增加额外的分类器往返甚至误判丢消息。
    if (slow.length > 0 && this.deps.semantic) {
      const bypassed: TriggerEvent[] = [];
      const screenable: TriggerEvent[] = [];
      for (const event of slow) {
        if (
          event.payload?.directUser === true ||
          (event.kind === 'realtime.triggered' && event.payload?.urgency === 'high')
        ) {
          bypassed.push(event);
        } else {
          screenable.push(event);
        }
      }
      if (screenable.length > 0) {
        try {
          const screened = await this.deps.semantic(screenable);
          for (const event of screened.dropped) {
            this.deps.threads.triageEvent(event.id, 'dropped');
            report.gated += 1;
          }
          if (screened.error) console.warn('[router] 语义门没判成，这批全部放行', screened.error);
          slow = [...bypassed, ...screened.keep];
        } catch (error) {
          // 门自己炸了：当作没开，全部放行。
          console.warn('[router] 语义门异常，这批全部放行', error);
          slow = [...bypassed, ...screenable];
        }
      }
    }
    slow = [...scheduled, ...slow];

    // 只剩"要开口说的"汇报：`silent` 是记录，不是话，不该占 Router 的一轮推理。
    const reports = this.deps.threads.listUnannouncedReports(20);
    report.reports = reports.length;

    if (slow.length === 0 && reports.length === 0) return report;

    // 先把它们标成"已经交给 Router 了"，再真的交。反过来的话，一次崩溃就会
    // 让同一批事件被讲两遍。
    // `routed` 而不是 `accepted`：交出去不等于归了线，归线是 Router 下一轮的事。
    for (const event of slow) this.deps.threads.triageEvent(event.id, 'routed', event.threadId);
    this.deps.threads.markAnnounced(reports.map((row) => row.id));
    report.routed = slow.length;

    this.interruptState = { active: false, requeue: false };
    const recalled = this.deps.recallContext?.(slow)?.trim() || undefined;
    const reactableTargets = collectReactableTargets(slow);
    const hasTodoCheckinOnly =
      slow.length > 0 && reports.length === 0 && slow.every((event) => event.kind === 'todo.checkin');
    try {
      await this.deps.deliver(
        composeInput(
          slow,
          reports,
          DEFAULT_INLINE_BUDGET,
          recalled,
        ),
        collectReplyTargets(slow, reports),
        {
          attachments: collectAttachments(slow),
          ...(collectReportBlocks(reports).length > 0
            ? { resultBlocks: collectReportBlocks(reports) }
            : {}),
          ...(reactableTargets.length > 0 ? { reactableTargets } : {}),
          ...(reports.length > 0 ? { hasUnannouncedReports: true } : {}),
          ...(hasTodoCheckinOnly ? { hasTodoCheckinOnly: true } : {}),
        },
      );
    } catch (error) {
      const interrupted = this.interruptState;
      this.interruptState = { active: false, requeue: false };
      if (interrupted.active || error instanceof RouterInterruptedError) {
        if (interrupted.requeue) {
          this.deps.threads.resetTriage(slow.map((event) => event.id));
          this.deps.threads.unmarkAnnounced(reports.map((row) => row.id));
        }
        report.routed = 0;
        report.reports = 0;
        return report;
      }
      // 交不进去就把标记撤回，下一轮重来。宁可重复一次，不可丢一次。
      this.deps.threads.resetTriage(slow.map((event) => event.id));
      this.deps.threads.unmarkAnnounced(reports.map((row) => row.id));
      report.routed = 0;
      report.reports = 0;
      report.failed += slow.length;
      console.error('[router] 交给会话失败', error);
      // 这一条以前只活在这一行日志里：Watchdog 读库，看不到"整个轮次都在失败"。
      this.deps.faults?.recordSafely({
        kind: 'router.session_failed',
        severity: 'error',
        subjectType: 'router',
        summary: `Router 这一轮没交进去，${slow.length} 条事件回到队列等待重试。`,
        detail: { events: slow.length, reports: reports.length, reason: messageOf(error) },
      });
    }

    return report;
  };

  /**
   * 这条事件是不是已经有主了。
   *
   * 取订阅者里的**第一个**：一条线一个主执行体。`subscription` 表本身是
   * `(thread_id, worker_id)` 多对多，但那个多对多的意思是"一个执行体可以盯多条线"，
   * 不是"一条线找一堆人抢同一份活"——真让多个执行体同时接手，等于把一条线拆成
   * 互不知情的几份。要改这个口径，得先有"一条线内部怎么分工"的设计。
   */
  private intentFor(event: TriggerEvent): Intent | null {
    const key = threadKeyOf(event);
    if (!key) return null;
    const thread = this.deps.threads.threadByKey(key);
    if (!thread) return null;
    const [worker] = this.deps.threads.subscribersOf(thread.id);
    return worker ? { event, thread, workerId: worker.id } : null;
  }
}

/**
 * 把一批事件与汇报拼成**一条**输入。
 *
 * 一条而不是多条，是因为 Router 的上下文窗口就是缓存：一次调用处理十条，
 * prefill 共享，单条决定的成本比逐条低得多（§2.1 批处理）。
 *
 * 每个对象都带 id 并内联了相邻对象的 id，这样模型可以顺着引用图往下跳
/**
 * 把待处理的新事件、未播报的执行体汇报与当轮自动召回拼成精简的 Layer 2 输入。
 * 长期规则、用户画像与静态调度协议分别在 Layer 0 (`router-role`) 与 Layer 2 增量同步中提供，
 * 不在此处逐轮重复拼接。
 */
export function composeInput(
  events: readonly TriggerEvent[],
  reports: readonly WorkReport[],
  budget: InlineBudget = DEFAULT_INLINE_BUDGET,
  recalledMemory?: string,
): string {
  const lines: string[] = [];
  // 预算按"要内联的对象数"分摊，不是每条一个定值：3 条时给足，40 条时压低。
  const perItem = perItemBudget(budget, events.length + reports.length);

  if (recalledMemory?.trim()) {
    lines.push(recalledMemory.trim());
    lines.push('');
  }

  if (events.length > 0) {
    lines.push(`## 新事件（${events.length}）`);
    for (const event of events) {
      const key = threadKeyOf(event);
      lines.push(
        `- ${event.id} · ${event.source}/${event.kind}` + (key ? ` · 并线键 ${key}` : ''),
      );
      if (event.threadId) lines.push(`  已预建工作线：${event.threadId}（派活时使用 thread_id，不要新开线）`);
      const replyTarget = replyTargetOf(event.payload);
      if (replyTarget) lines.push(`  原始信道回复地址（只能原样使用）：${replyTarget}`);
      const body = bodyOf(event.payload);
      if (event.kind === 'schedule.due') {
        lines.push(indent(`这是用户提前创建的定时请求，到期时间 ${new Date(Number(event.payload.scheduledFor)).toISOString()}（时区 ${String(event.payload.timezone ?? '')}）。请按当时上下文判断是否派发；若信息不足再询问用户。`));
      } else if (event.kind === 'todo.due') {
        const todoId = typeof event.payload.todoId === 'string' ? event.payload.todoId : '';
        const title = typeof event.payload.title === 'string' ? event.payload.title : '待办提醒';
        const note = typeof event.payload.note === 'string' ? event.payload.note.trim() : '';
        const linkedThread = typeof event.payload.threadId === 'string' ? event.payload.threadId : '';
        lines.push(
          indent(
            `这是到点的待办提醒（todo:${todoId}）：「${title}」` +
              (note ? `\n补充：${note}` : '') +
              (linkedThread ? `\n关联工作线：${linkedThread}` : '') +
              '\n请自然简短地提醒用户；如涉及工作线进展可先核对状态。该待办仍保持打开供用户勾选或在后续聊天中由你语境自动核销。',
          ),
        );
      } else if (event.kind === 'todo.checkin') {
        const rawItems = Array.isArray(event.payload.items) ? event.payload.items : [];
        const formattedItems = rawItems
          .map((item) => {
            if (!item || typeof item !== 'object') return '';
            const rec = item as Record<string, unknown>;
            const id = typeof rec.todoId === 'string' ? rec.todoId : '';
            const title = typeof rec.title === 'string' ? rec.title : '';
            const note = typeof rec.note === 'string' && rec.note.trim() ? `（${rec.note.trim()}）` : '';
            const threadId = typeof rec.threadId === 'string' && rec.threadId ? ` [工作线:${rec.threadId}]` : '';
            return `- ${id} · ${title}${note}${threadId}`;
          })
          .filter(Boolean);
        lines.push(
          indent(
            '用户刚刚回到窗口，系统挑出以下处于冷却外的未闭环待办供你评估是否轻声关心：\n' +
              formattedItems.join('\n') +
              '\n若结合上下文觉得现在自然顺口关心一句有帮助，请简短友好地问一句（可按需先 recall 关联工作线）；若已过时或不适合此刻打扰，请直接调用 todo(action="complete"|"drop"|"snooze") 静默处理，不要向用户发消息。',
          ),
        );
      } else if (event.kind === 'realtime.triggered') {
        const flowTitle = typeof event.payload.title === 'string' ? event.payload.title : '实时监控';
        const flowId = typeof event.payload.flowId === 'string' ? event.payload.flowId : '';
        const urgency = event.payload.urgency === 'high' ? 'high' : 'normal';
        const reasons = Array.isArray(event.payload.reasons)
          ? event.payload.reasons.map((item) => String(item)).join('；')
          : '';
        const sampleStr = event.payload.sample ? JSON.stringify(event.payload.sample) : '';
        const prevStr = event.payload.prevSample ? JSON.stringify(event.payload.prevSample) : '';
        const triggeredAt =
          typeof event.payload.triggeredAt === 'number'
            ? new Date(event.payload.triggeredAt).toISOString()
            : '';
        lines.push(
          indent(
            `这是实时工作流触发的回调事件（流：${flowTitle}${flowId ? ` · ${flowId}` : ''}，紧急度：${urgency}${triggeredAt ? `，触发时刻：${triggeredAt}` : ''}）。` +
              (reasons ? `\n触发依据：${reasons}` : '') +
              (sampleStr ? `\n当前采样：${sampleStr}${prevStr ? `（前次：${prevStr}）` : ''}` : ''),
          ),
        );
      }
      if (body) lines.push(indent(spillText(body, `recall ${event.id}`, perItem)));
      const attachments = attachmentsOfPayload(event.payload);
      if (attachments.length > 0) {
        lines.push(
          indent(
            `已上传附件（派发 open_line_of_work / continue_line / steer_line 时系统会自动把文件本体复制到目标工作区的 inputs/ 目录，执行体可直接读取 inputs/<文件名>，切勿说“只收到路径”或要求用户手动拖入工作区）：${attachments.map((attachment) => `${attachment.name} · ${attachment.path}`).join('；')}`,
          ),
        );
      }
    }
  }

  if (reports.length > 0) {
    if (lines.length > 0) lines.push('');
    lines.push(`## 执行体汇报（${reports.length}，都还没告诉用户）`);
    // Widen single-/few-report inline budget under standard budget so rich pure-text
    // Markdown Worker reports arrive intact without truncation or an extra `recall` turn.
    const reportPerItem =
      budget.total >= 6_000
        ? Math.max(perItem, reports.length === 1 ? 12_000 : Math.floor(12_000 / reports.length))
        : perItem;
    for (const report of reports) {
      lines.push(
        `- ${report.id} · 线 ${report.threadId} · ${report.level} · ${report.kind}` +
          (report.taskId ? ` · 任务 ${report.taskId}` : '') +
          ` · ${report.title}`,
      );
      if (report.replyTarget) lines.push(`  原始信道回复地址（只能原样使用）：${report.replyTarget.address}`);
      const bodyText = report.body.trim();
      if (bodyText) {
        lines.push(indent(spillText(bodyText, `recall ${report.id}`, reportPerItem)));
      }
      if (report.result) {
        const conclusionText = report.result.conclusion.trim();
        if (conclusionText && conclusionText !== bodyText) {
          lines.push(
            indent(
              `结构化结果：${report.result.status} · ${spillText(conclusionText, `recall ${report.id}`, reportPerItem)}`,
            ),
          );
        } else {
          lines.push(indent(`结构化结果：${report.result.status}`));
        }
        if (report.result.artifacts.length > 0) {
          lines.push(indent(`产物：${report.result.artifacts.map((artifact) => `${report.result?.taskId}/${artifact.relPath}`).join('、')}`));
        }
      }
    }
  }

  return lines.join('\n').trim();
}

function collectReportBlocks(reports: readonly WorkReport[]): ChatContentBlock[] {
  const blocks: ChatContentBlock[] = [];
  for (const report of reports) {
    if (report.result?.blocks?.length) {
      blocks.push(...report.result.blocks);
    }
  }
  return blocks;
}

/** Only targets explicitly present in this input may be selected by reply_to_user. */
function collectReplyTargets(
  events: readonly TriggerEvent[],
  reports: readonly WorkReport[],
): TriggerReplyTarget[] {
  const found = new Map<string, TriggerReplyTarget>();
  for (const event of events) {
    const value = event.payload.replyTarget;
    if (!value || typeof value !== 'object') continue;
    const target = value as Partial<TriggerReplyTarget>;
    if (
      typeof target.adapterId !== 'string' ||
      typeof target.source !== 'string' ||
      typeof target.address !== 'string' ||
      !target.address.trim()
    ) {
      continue;
    }
    found.set(target.address, {
      adapterId: target.adapterId,
      source: target.source,
      address: target.address,
      ...(typeof target.messageId === 'string' ? { messageId: target.messageId } : {}),
    });
  }
  for (const report of reports) {
    if (report.replyTarget) found.set(report.replyTarget.address, report.replyTarget);
  }
  return [...found.values()];
}

/** Collects authorized inbound user/external messages from this batch for `react_to_message`. */
function collectReactableTargets(events: readonly TriggerEvent[]): ReactableMessageTarget[] {
  const targets: ReactableMessageTarget[] = [];
  for (const event of events) {
    const payload = event.payload;
    if (!payload || typeof payload !== 'object') continue;
    const rawReply = payload.replyTarget;
    let replyTarget: TriggerReplyTarget | undefined;
    if (rawReply && typeof rawReply === 'object') {
      const candidate = rawReply as Partial<TriggerReplyTarget>;
      if (
        typeof candidate.adapterId === 'string' &&
        typeof candidate.source === 'string' &&
        typeof candidate.address === 'string' &&
        candidate.address.trim() &&
        typeof candidate.messageId === 'string' &&
        candidate.messageId.trim()
      ) {
        replyTarget = {
          adapterId: candidate.adapterId,
          source: candidate.source,
          address: candidate.address,
          messageId: candidate.messageId,
        };
      }
    }
    const desktopMessageId =
      event.source === 'im' &&
      payload.directUser === true &&
      typeof payload.messageId === 'string' &&
      payload.messageId.trim()
        ? payload.messageId.trim()
        : undefined;
    const conversationId =
      desktopMessageId && typeof payload.conversationId === 'string' && payload.conversationId.trim()
        ? payload.conversationId.trim()
        : undefined;

    if (desktopMessageId || replyTarget) {
      targets.push({
        eventId: event.id,
        ...(conversationId ? { conversationId } : {}),
        ...(desktopMessageId ? { desktopMessageId } : {}),
        ...(replyTarget ? { replyTarget } : {}),
      });
    }
  }
  return targets;
}

/** Only carry attachment references that were explicitly supplied by the user. */
function collectAttachments(events: readonly TriggerEvent[]): ChatAttachmentRef[] {
  const found = new Map<string, ChatAttachmentRef>();
  for (const event of events) {
    // Attachment paths are authorized by the chat IPC boundary. Do not let an
    // arbitrary webhook/folder payload smuggle a filesystem path into a Worker
    // contract.
    if (event.source !== 'im') continue;
    const values = event.payload.attachments;
    if (!Array.isArray(values)) continue;
    for (const value of values) {
      if (!value || typeof value !== 'object') continue;
      const item = value as Partial<ChatAttachmentRef>;
      if (
        typeof item.id !== 'string' ||
        typeof item.name !== 'string' ||
        typeof item.path !== 'string' ||
        typeof item.size !== 'number' ||
        (item.source !== 'file' && item.source !== 'clipboard')
      ) continue;
      const key = item.id || item.path;
      if (!found.has(key)) found.set(key, {
        id: item.id,
        name: item.name,
        path: item.path,
        size: item.size,
        ...(typeof item.mimeType === 'string' ? { mimeType: item.mimeType } : {}),
        source: item.source,
        ...(item.availability === 'available' || item.availability === 'missing' ? { availability: item.availability } : {}),
      });
    }
  }
  return [...found.values()];
}

function attachmentsOfPayload(payload: Record<string, unknown>): ChatAttachmentRef[] {
  const values = payload.attachments;
  if (!Array.isArray(values)) return [];
  return values.filter((value): value is ChatAttachmentRef => {
    if (!value || typeof value !== 'object') return false;
    const item = value as Partial<ChatAttachmentRef>;
    return typeof item.id === 'string' && typeof item.name === 'string' && typeof item.path === 'string' &&
      typeof item.size === 'number' && (item.source === 'file' || item.source === 'clipboard');
  });
}

function replyTargetOf(payload: Record<string, unknown>): string | null {
  const value = payload.replyTarget;
  if (!value || typeof value !== 'object') return null;
  const address = (value as { address?: unknown }).address;
  return typeof address === 'string' && address.trim() ? address.trim() : null;
}

function indent(text: string): string {
  return text
    .split('\n')
    .map((line) => `  ${line}`)
    .join('\n');
}

/** 注意力三级的说明，设置/首页共用。 */
export const ATTENTION_COPY: Record<AttentionLevel, string> = {
  decide: '需要你拍板',
  notify: '知道一下就行',
  silent: '干完了，只在记录里',
};

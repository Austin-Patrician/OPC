import { createHash } from 'node:crypto';
import path from 'node:path';
import {
  DEFAULT_COMPACTION_SETTINGS,
  resolveWorkerCompactionThresholds,
  type ChatAttachmentRef,
  type CompactionSettings,
  type ModelRef,
  type WorkTask,
} from '@opc/shared/domain';
import type { Context } from '@earendil-works/chord/context';
import {
  type ContextEdit,
  type Conversation,
  type ConversationId,
  type Harness,
} from '@earendil-works/pi-durable';
import {
  registerSandboxAttachments,
  registerSandboxWorkspace,
  unregisterSandboxWorkspace,
} from '../sandbox/workspaces';
import type { AcceptanceFeedback, TaskBrain } from './brain';
import {
  clearSubagentUsage,
  consumeSubagentUsage,
  registerConversationContext,
} from './conversationContext';
import { runtimeIdentityFor, type RuntimeIdentity } from './runtimeIdentity';
import { registerTraceRecorder, type TraceRecorder } from './trace';
import { childStatusLabel } from './children';
import {
  estimateActiveContextTokens,
  PIVOT_COMPACT_TOKENS,
} from './contextHygiene';
import {
  calculateTokenCost,
  diffCostBreakdown,
  diffTokenDetails,
  readConversationUsage,
} from './usage';
import { stageAttachmentsToWorkspaceAsync } from './workspace';

/**
 * Stable static Worker execution discipline mounted once in `opc.work`'s system
 * prompt section (`worker-role`) so prefix caching stays warm across turns and
 * threads without repeating boilerplate in every user message.
 */
export const WORKER_ROLE_SECTION = [
  '## 执行体工作规范',
  '1. **工作区边界与成品显式发布**：当前工作目录 `.`（即环境变量 `OPC_WORKSPACE`）是系统级沙箱授予的**唯一可写任务工作区**。所有临时脚本、排查数据、日志、中间产物与输出文件**必须**使用相对路径（如 `./work/`、`./output/`）落在当前工作区内，**严禁**尝试写入 `C:\\work`、`/work`、`/tmp`、桌面等工作区外路径（操作系统内核会直接拒绝越界写入）。工作区内的脚本、抓取数据与草稿均为私有工作文件，系统不会自动推送给用户或写入产出库。当交付形式为「文本回答」时，直接把完整、结构清晰的 Markdown 结论写在最终回答里即可，无需创建汇报文档；当需要向用户交付成品文件（PDF/Office/CSV/图片/音视频/独立 HTML/代码工程/用户明确要求的文档等）时，生成后调用 `publish_artifact` 发布最终成品（`generate_image` / `generate_video` / `text_to_speech` 默认 `publish=true` 自动发布，用作 PPT 底图或视频首帧等中间素材时传 `publish=false`）。',
  '2. **离线自检与命令环境**：用 `bash` 做离线检查（例如 `node --check server.js`）；**不要**启动长驻服务、不要访问网络——沙箱会阻断出网，系统会在沙箱外运行真实验收。Windows 下 `bash` 在内核写隔离沙箱中直接运行 PowerShell（`pwsh` / Windows PowerShell），请使用 PowerShell 语法（如 `New-Item -ItemType Directory -Force`、`$env:OPC_WORKSPACE`）与工作区相对路径 `./`。',
  '3. **最短路径直出**：确认无误后立即结束。大文件/脚本请分步落盘避免单次输出超长截断；专用生成工具（`generate_image` / `generate_video` / `text_to_speech`）落盘并发布成功后立即结束汇报，不要再 `read` 大图自检，也不要写额外脚本重复核验或格式转换。',
  '4. **工具边界与止损**：可用工具仅限当前已挂载工具（外部 MCP 服务通过 `mcp_discover` / `mcp_call` / `mcp_read_resource` 调用）；严禁用 `bash` 翻查 OPC 程序目录、数据库或扫描本机端口去寻找工具。若缺少所需能力或同一方向连续失败 2 次，立即如实汇报或改换思路，禁止无意义空转。',
  '5. **合并批量调用、禁止串行空转**：彼此独立的多个文件写入（`write`）、生图（`generate_image`）、检索（`web_search({ queries })` / `web_read({ urls })`）或检查命令务必在同一回合并发调用或合并进单个脚本/批量调用，禁止拆成多轮逐个串行；确需视觉自检多页成品（如 PPT/PDF 预览）时，先用脚本把多页拼成 1 张 1600px 宽的 JPEG 拼图再 `read` 1 次，禁止逐页反复 `read` 多张高分辨率 PNG。',
].join('\n');

function isPerfDebugEnabled(): boolean {
  return process.env.OPC_DEBUG_PERF === '1' || process.env.OPC_DEBUG_CACHE === '1';
}

function sha16(value: string): string {
  return createHash('sha256').update(value).digest('hex').slice(0, 16);
}

function workerStandingContextBlock(task: Pick<WorkTask, 'memoryCore' | 'facts'>): string {
  const parts: string[] = [];
  if (task.memoryCore?.trim()) {
    parts.push(`用户环境、习惯与长期铁律（必须遵守）：\n${task.memoryCore.trim()}`);
  }
  if (task.facts && task.facts.length > 0) {
    parts.push(
      `工作台的规定（必须遵守，优先级高于你的习惯）：\n${task.facts.map((fact) => `- ${fact.statement}`).join('\n')}`,
    );
  }
  return parts.join('\n\n');
}

export interface HarnessBrainDeps {
  /** The runtime this task runs in (keyed by worker, not by person). */
  harnessFor: (identity: RuntimeIdentity) => Promise<{
    harness: Harness;
    scopeKey?: string;
    bootMs?: number;
    mcpMountMs?: number;
  }>;
  context: () => Promise<Context>;
  /**
   * The model this runtime runs with: the execution body's own, otherwise the
   * person's, otherwise the company default.
   */
  model: (identity: RuntimeIdentity) => ModelRef | null;
  thinking: () => string;
  /** USD per 1M tokens for the selected model. */
  price: (model: ModelRef) => {
    inputUsdPerM: number;
    outputUsdPerM: number;
    cacheReadUsdPerM?: number;
    cacheWriteUsdPerM?: number;
  };
  onTokens: (taskId: string, tokens: number) => void;
  recordUsage?: (usage: {
    taskId: string;
    workerId?: string;
    providerId: string;
    modelId: string;
    input: number;
    output: number;
    cacheRead?: number;
    cacheWrite?: number;
    reasoning?: number;
    total: number;
    costUsd?: number;
    providerCostUsd?: number;
    configuredCostUsd?: number;
    costSource?: 'provider' | 'configured' | 'unpriced';
    startedAt: number;
    finishedAt: number;
    durationMs: number;
    conversationId: string;
    status: 'ok' | 'error' | 'aborted' | 'interrupted' | 'unknown';
  }) => void;
  /**
   * 动作流（`09-worker-spec.md` §3.4）。不给就是"这个任务没有轨迹"，
   * 不影响执行——观测的缺陷不能变成一个失败的任务。
   */
  trace?: (taskId: string) => TraceRecorder | null;
  /**
   * 动作级审批（M3）。MCP 的 `beforeTool` 是按扩展装的，而"这条会话在跑哪件活"是按任务
   * 知道的——这条回调是两者之间的桥。不给我就是"这个运行时没有要审批的东西"。
   */
  registerApproval?: (conversationId: unknown, taskId: string, scopeKey?: string) => () => void;
  /** Persistent Living Worker conversation lookup by workerId. */
  workerConversation?: (workerId: string) => { conversationId: string | null; lastCleanEntryId: number | null } | null;
  /** Saves a Living Worker's persistent conversation id and optional clean checkpoint entry id. */
  onWorkerConversation?: (workerId: string, conversationId: string, lastCleanEntryId?: number | null) => void;
  /** Records the conversation tail entry id right before a task turn begins (for clean pivot pruning). */
  onTaskCheckpoint?: (taskId: string, entryId: number | null) => void;
  /** Live compaction settings reader (honored by warm-reuse append/pivot compaction). */
  compaction?: () => CompactionSettings;
  /** Real context window lookup for the active Worker model (<= 0 falls back to 128K). */
  contextWindow?: (identity: RuntimeIdentity, model: ModelRef | null) => number | undefined;
}

/**
 * The real agent loop, delegated to pi.
 *
 * We do NOT re-implement "model → tool → model": submitting an input to a
 * conversation that has tools installed makes the Harness run it as durable
 * `pi.generation` / `pi.tool` tasks, with checkpoints, replay policy and usage
 * accounting. Our job is only to give it a workspace, a model and a goal.
 */
export class HarnessBrain implements TaskBrain {
  readonly name = 'pi-agent';
  readonly maxAttempts = Number(process.env.OPC_MAX_ATTEMPTS ?? 3);

  /**
   * 正在跑的会话，按任务记着。
   *
   * 存在的唯一理由是「你中途改方向」：改方向要**现在**生效，而不是等这一轮跑完
   * ——跑到一半才发现方向错了，等它跑完就白跑了。会话一结束就从表里去掉，所以
   * 这张表永远是"正在跑的"，不是缓存。
   */
  private readonly live = new Map<string, Conversation>();
  /** Durable task id -> conversation handle within this process (bounded LRU). */
  private readonly conversations = new Map<string, Conversation>();
  /** Work task id -> durable task id so task completion releases cached handles cleanly. */
  private readonly durableIdByTask = new Map<string, string>();
  /** Last injected standing memory+facts hash per Worker conversation id (for warm delta sync). */
  private readonly standingHashByConversation = new Map<string, string>();
  private static readonly MAX_CACHED_CONVERSATIONS = 32;

  constructor(private readonly deps: HarnessBrainDeps) {}

  releaseTask = (taskId: string): void => {
    const durableId = this.durableIdByTask.get(taskId);
    if (durableId) {
      this.durableIdByTask.delete(taskId);
      this.conversations.delete(durableId);
    }
    this.conversations.delete(taskId);
  };

  clearConversations = (): void => {
    this.conversations.clear();
    this.durableIdByTask.clear();
    this.standingHashByConversation.clear();
  };

  /**
   * 把一句话插进正在跑的活。
   *
   * `whenBusy: 'steer'` 是运行时自带的能力（pi 的 inbox）：会话忙的时候这句话排进
   * `pi.inbox`，在下一个 boundary（一次工具调用结束）被放进上下文，不需要我们去打断
   * generation。§4.1 的"全双工"在这里是白拿的。
   *
   * 返回 `false` 表示这条活此刻没有在跑的会话——那就只能走持久化那条路（写进
   * `task.steering`，下一次尝试读到）。
   */
  /**
   * 插一句进**正在跑**的那个会话。
   *
   * `label` 是这句话的开场白，默认是"改了方向"——因为绝大多数插话都是这个。但回答
   * 请示不是：它是**对执行体自己那句问话的回复**，用"改了方向"开头会让它以为需求变了，
   * 于是重新做一遍而不是接着做。
   */
  interject = async (
    taskId: string,
    text: string,
    options: { label?: string; kind?: 'steer' | 'answer' } = {},
  ): Promise<boolean> => {
    const conversation = this.live.get(taskId);
    if (!conversation) return false;
    const note = text.trim();
    if (!note) return false;

    const ctx = await this.deps.context();
    const submission = await conversation.submit(
      {
        type: 'input',
        content: `${options.label ?? '用户中途改了方向（优先于原来的说明）：'}${note}`,
        whenBusy: 'steer',
        entry: { kind: 'opc.steering', data: { source: 'user', kind: options.kind ?? 'steer' } },
      },
      ctx,
    );
    // 不等它 settle：steer 只在下一个 boundary 才落位，等它等于等到这一轮跑完。
    void submission.wait(ctx).catch(() => undefined);
    return true;
  };

  /** Immediately aborts an in-flight Worker conversation generation. */
  abortLive = async (taskId: string): Promise<boolean> => {
    const conversation = this.live.get(taskId);
    if (!conversation) return false;
    const ctx = await this.deps.context();
    if (typeof conversation.abort === 'function') {
      await conversation.abort(ctx).catch(() => undefined);
    }
    return true;
  };

  /**
   * Non-destructively prunes an aborted/pivoted turn's entries from a Living Worker's
   * active context using pi-durable ContextEdit, keeping prior clean turns intact.
   */
  pruneAfterCheckpoint = async (
    identity: RuntimeIdentity,
    conversationId: string,
    fromEntryId: number | null,
    tombstone: string,
  ): Promise<number> => {
    const { harness } = await this.deps.harnessFor(identity);
    const ctx = await this.deps.context();
    const numericId = Number(conversationId);
    const convId = (Number.isFinite(numericId) ? numericId : conversationId) as ConversationId;
    const conversation = await harness.conversation(convId, ctx).catch(() => undefined);
    if (!conversation || typeof conversation.context !== 'function') return 0;
    const view = await conversation.context(ctx).catch(() => undefined);
    if (!view) return 0;
    const cutoff = fromEntryId ?? 0;
    const targets = view.entries.filter(
      (entry) =>
        Number(entry.id) > cutoff &&
        entry.kind !== 'pi.system' &&
        entry.kind !== 'pi.system_patch' &&
        entry.kind !== 'pi.compaction' &&
        entry.kind !== 'pi.reset',
    );
    if (targets.length === 0) return 0;
    const edits: ContextEdit[] = targets.map((entry, index) =>
      index === 0
        ? {
            target: entry.id,
            action: 'replace',
            messages: [
              {
                role: 'user',
                content: `[上一轮路线已中止并清理，忽略之前未采纳的尝试：${tombstone}]`,
                timestamp: Date.now(),
              } as never,
            ],
          }
        : { target: entry.id, action: 'omit' },
    );
    await conversation
      .submit(
        {
          type: 'write',
          entry: { kind: 'opc.worker_prune', data: { fromEntryId: cutoff, count: edits.length, at: Date.now() }, edits },
        } as never,
        ctx,
      )
      .catch(() => undefined);
    return edits.length;
  };

  async execute(context: {
    task: WorkTask;
    workspaceDir: string;
    durableTaskId?: string;
    log: (text: string) => void;
    feedback?: AcceptanceFeedback;
    reportUsage?: (usage: {
      input: number;
      output: number;
      total: number;
      costUsd?: number;
      providerCostUsd?: number;
      configuredCostUsd?: number;
      costSource?: 'provider' | 'configured' | 'unpriced';
      providerId?: string;
      modelId?: string;
      startedAt?: number;
      finishedAt?: number;
      durationMs?: number;
      conversationId?: string;
      status?: 'ok' | 'error' | 'aborted' | 'interrupted' | 'unknown';
    }) => void;
  }): Promise<{ answer?: string; truncatedNoTools?: boolean; stopReason?: string }> {
    const { task, workspaceDir, durableTaskId, log, feedback, reportUsage } = context;

    const identity = runtimeIdentityFor(task);
    const model = this.deps.model(identity);
    if (!model) throw new Error('未配置默认 LLM');

    const executeStartedAt = Date.now();
    const harnessResult = await this.deps.harnessFor(identity);
    const { harness } = harnessResult;
    const harnessReadyMs = Date.now() - executeStartedAt;
    const ctx = await this.deps.context();
    const configuredThinking = this.deps.thinking() || 'medium';
    const effectiveThinkingLevel = feedback?.truncatedNoTools ? 'low' : configuredThinking;

    const callStartedAt = Date.now();
    let conversation = durableTaskId ? this.conversations.get(durableTaskId) : undefined;
    let reusedWarmConversation = Boolean(conversation);

    // Living Worker: reuse the thread worker's persistent conversation when available.
    if (!conversation && task.workerId && this.deps.workerConversation) {
      const saved = this.deps.workerConversation(task.workerId);
      if (saved?.conversationId && typeof harness.conversation === 'function') {
        const numericId = Number(saved.conversationId);
        const convId = (Number.isFinite(numericId) ? numericId : saved.conversationId) as ConversationId;
        const found = await harness.conversation(convId, ctx).catch(() => undefined);
        if (found) {
          conversation = found;
          reusedWarmConversation = true;
        }
      }
    }

    if (!conversation && durableTaskId && typeof harness.commit === 'function') {
      const existingId = await harness.commit(async (tx) => {
        const page = await tx.scanConversations({ ownerTaskId: durableTaskId as never, order: 'descending' }, 1);
        return page.items[0]?.id;
      }, ctx);
      if (existingId) {
        conversation = await harness.conversation(existingId, ctx);
        if (conversation) reusedWarmConversation = true;
      }
    }
    if (conversation && reusedWarmConversation && typeof conversation.configure === 'function') {
      await conversation
        .configure(
          {
            model: { provider: model.providerId, modelId: model.modelId },
            thinkingLevel: effectiveThinkingLevel as never,
            cwd: workspaceDir,
          } as never,
          ctx,
        )
        .catch(() => undefined);
    }
    if (!conversation) {
      const persistent = Boolean(task.workerId && this.deps.onWorkerConversation);
      conversation = await harness.createConversation(
        {
          ownership: persistent
            ? { kind: 'ownerless' }
            : durableTaskId
              ? { kind: 'task', taskId: durableTaskId as never }
              : { kind: 'ownerless' },
          // cwd is the task workspace: every tool call is rooted there.
          // pi's ModelRef uses `provider`; ours uses `providerId`.
          agent: {
            model: { provider: model.providerId, modelId: model.modelId },
            // Thinking level is a real setting (Settings → LLM), not UI decoration.
            thinkingLevel: effectiveThinkingLevel as never,
            cwd: workspaceDir,
          },
        },
        ctx,
      );
      if (persistent && task.workerId) {
        this.deps.onWorkerConversation?.(task.workerId, String(conversation.id));
      }
    }
    const beforeSnap = await readConversationUsage(harness, conversation.id, ctx);
    const before = beforeSnap.state;
    if (durableTaskId) {
      this.conversations.delete(durableTaskId);
      this.conversations.set(durableTaskId, conversation);
      this.durableIdByTask.set(task.id, durableTaskId);
      while (this.conversations.size > HarnessBrain.MAX_CACHED_CONVERSATIONS) {
        const oldestKey = this.conversations.keys().next().value;
        if (oldestKey === undefined) break;
        this.conversations.delete(oldestKey);
      }
    }

    // Record pre-turn checkpoint entry id so a future pivot can cleanly prune this turn.
    // Historical entries stay strictly append-only (tool image pruning runs non-destructively
    // per request in `opc.context-hygiene` so warm KV prefixes are never invalidated).
    if (typeof conversation.context === 'function') {
      let checkpointView = await conversation.context(ctx).catch(() => undefined);
      if (reusedWarmConversation && checkpointView) {
        let contextMutated = false;

        if (!feedback && typeof conversation.compact === 'function') {
          const compaction = this.deps.compaction?.() ?? DEFAULT_COMPACTION_SETTINGS;
          const activeModelWindow = this.deps.contextWindow?.(runtimeIdentityFor(task), model);
          const appendThreshold = resolveWorkerCompactionThresholds(
            compaction,
            activeModelWindow,
          ).backgroundTokensTrigger;
          const estTokens = estimateActiveContextTokens(checkpointView);
          const shouldCompactPivot =
            compaction.enabled &&
            task.turnMode === 'pivot' &&
            (estTokens >= PIVOT_COMPACT_TOKENS || checkpointView.entries.length >= 24);
          const shouldCompactAppend =
            compaction.enabled &&
            task.turnMode === 'append' &&
            appendThreshold !== undefined &&
            estTokens >= appendThreshold;
          if (shouldCompactPivot || shouldCompactAppend) {
            const instructions = shouldCompactPivot
              ? '保留已核实的事实/数据、工作区文件路径与核心结论，舍弃旧版被推翻的实现细节与调试过程，以便按新方向轻装重做。'
              : '保留关键结论、当前工作区产物路径和未完成事项，压缩冗长的历史工具输出。';
            try {
              const compactTaskId = await conversation.compact(instructions, ctx);
              // Block Turn 0 ONLY for explicit `pivot` (discarding an aborted route);
              // routine `append` compaction runs asynchronously in pi-durable without stalling Turn 0 for up to 45s.
              if (shouldCompactPivot && compactTaskId && typeof harness.waitForTask === 'function') {
                let timer: ReturnType<typeof setTimeout> | undefined;
                await Promise.race([
                  harness.waitForTask(compactTaskId, ctx).catch(() => undefined),
                  new Promise<void>((resolve) => {
                    timer = setTimeout(resolve, 45_000);
                  }),
                ]).finally(() => {
                  if (timer !== undefined) clearTimeout(timer);
                });
                contextMutated = true;
              }
              log(
                shouldCompactPivot
                  ? `转向（pivot）前已自动压缩旧上下文（约 ${estTokens} tokens）`
                  : `上下文已达 ${estTokens} tokens，已异步启动后台压缩（不阻塞本轮续跑）`,
              );
            } catch {
              // Best-effort compaction must never block task execution.
            }
          }
        }

        if (contextMutated) {
          checkpointView = (await conversation.context(ctx).catch(() => undefined)) ?? checkpointView;
        }
      }

      const lastEntry = checkpointView?.entries[checkpointView.entries.length - 1];
      const checkpointId = lastEntry ? Number(lastEntry.id) : null;
      this.deps.onTaskCheckpoint?.(task.id, checkpointId);
    }

    const sourceAttachments = task.contract?.attachments ?? [];
    const { staged, missing } = await stageAttachmentsToWorkspaceAsync(workspaceDir, sourceAttachments);
    if (staged.length > 0) {
      log(`已将 ${staged.length} 个附件复制到工作区 inputs/`);
    }
    if (missing.length > 0) {
      log(`部分附件未复制：${missing.map((item) => `${item.name}（${item.reason}）`).join('；')}`);
    }

    const promptAttachments: ChatAttachmentRef[] = staged.map((attachment) => ({
      ...attachment,
      path: path.relative(workspaceDir, attachment.path).replaceAll('\\', '/'),
    }));
    const promptTask: WorkTask = task.contract
      ? {
          ...task,
          contract: {
            ...task.contract,
            attachments: promptAttachments,
          },
        }
      : task;

    // Scope sandbox, attachments, trace, approval, and conversation context by the
    // Harness's scopeKey (`pool-<ownerId>` or legacy runtimeKey) so concurrent threads
    // inside a shared pooled Harness or across separate SQLite DBs never cross-talk.
    const scopeKey = harnessResult.scopeKey ?? identity.runtimeKey;
    const stopConvContext = registerConversationContext(scopeKey, conversation.id, {
      taskId: task.id,
      ...(task.threadId ? { threadId: task.threadId } : {}),
      workerId: task.workerId ?? identity.runtimeKey,
      ownerId: identity.ownerId,
      workspaceDir,
    });
    registerSandboxWorkspace(conversation.id, workspaceDir, scopeKey);
    registerSandboxAttachments(conversation.id, staged, scopeKey);

    // 动作流：从这一刻起，模型每调一个工具都会落一行（`opc.trace` 那个 hook 负责写）。
    // 这里只把"这条会话归哪件任务"挂上去，结束时撤掉。
    let recordedTools = 0;
    const rawRecorder = this.deps.trace?.(task.id) ?? null;
    const recorder: TraceRecorder | null = rawRecorder
      ? {
          taskId: rawRecorder.taskId,
          record(input) {
            if (input.kind === 'tool') recordedTools += 1;
            rawRecorder.record(input);
          },
          ...(rawRecorder.onToolStart
            ? {
                onToolStart(input) {
                  rawRecorder.onToolStart?.(input);
                },
              }
            : {}),
        }
      : null;
    const stopTrace = recorder ? registerTraceRecorder(conversation.id, recorder, scopeKey) : null;
    const stopApproval = this.deps.registerApproval?.(conversation.id, task.id, scopeKey) ?? null;

    log(
      reusedWarmConversation
        ? `复用热上下文继续 pi 循环（${task.turnMode ?? 'append'}）：${model.providerId}/${model.modelId}（工作区 ${workspaceDir}）`
        : `交给 pi 循环：${model.providerId}/${model.modelId}（工作区 ${workspaceDir}）`,
    );
    if (feedback) {
      log(`修复上下文：${feedback.reason}`);
      if (feedback.truncatedNoTools) {
        log('检测到上一轮思考超长被截断，本轮自动降级思考强度为 low');
      }
    }

    const standingBlock = workerStandingContextBlock(promptTask);
    const standingHash = standingBlock ? sha16(standingBlock) : '';
    const convKey = `${scopeKey}:${String(conversation.id)}`;
    const prevStandingHash = this.standingHashByConversation.get(convKey);
    const standingChanged =
      reusedWarmConversation &&
      Boolean(standingBlock) &&
      prevStandingHash !== undefined &&
      prevStandingHash !== standingHash;

    const promptContent =
      reusedWarmConversation && feedback
        ? buildRetryFeedbackPrompt(promptTask, feedback)
        : reusedWarmConversation && (task.turnMode === 'append' || task.turnMode === 'pivot') && !feedback
          ? buildDeltaPrompt(promptTask, missing, standingChanged ? standingBlock : undefined, workspaceDir)
          : buildPrompt(promptTask, feedback, missing, workspaceDir);

    if (standingHash) {
      this.standingHashByConversation.set(convKey, standingHash);
    }

    this.live.set(task.id, conversation);
    try {
      const submitStartedAt = Date.now();
      const submission = await conversation.submit(
        { type: 'input', content: promptContent },
        ctx,
      );
      const settled = await submission.wait(ctx);

      const afterSnap = await readConversationUsage(harness, conversation.id, ctx);
      const after = afterSnap.state;
      const subagentDeltas = consumeSubagentUsage(task.id);
      const delta = diffTokenDetails(before, after);
      const costDelta = diffCostBreakdown(before, after);
      if (afterSnap.scoped && subagentDeltas.length > 0) {
        for (const sub of subagentDeltas) {
          const subTokens = diffTokenDetails({}, sub);
          const subCost = diffCostBreakdown({}, sub);
          delta.input += subTokens.input;
          delta.output += subTokens.output;
          delta.cacheRead += subTokens.cacheRead;
          delta.cacheWrite += subTokens.cacheWrite;
          delta.reasoning += subTokens.reasoning;
          delta.total += subTokens.total;
          costDelta.providerCostUsd += subCost.providerCostUsd;
          costDelta.configuredCostUsd += subCost.configuredCostUsd;
          costDelta.totalCostUsd += subCost.totalCostUsd;
        }
      }
      if (isPerfDebugEnabled()) {
        console.warn(
          `[perf:worker] task=${task.id} scope=${scopeKey} ` +
            `harnessMs=${harnessReadyMs} prepMs=${submitStartedAt - executeStartedAt} ` +
            `llmLoopMs=${Date.now() - submitStartedAt} tools=${recordedTools}`,
        );
      }
      const fallbackCost = calculateTokenCost(delta, this.deps.price(model));
      const providerCostUsd =
        costDelta.providerCostUsd > 0 ? costDelta.providerCostUsd : undefined;
      const configuredCostUsd =
        Math.max(costDelta.configuredCostUsd, fallbackCost) || undefined;
      const effectiveCost = providerCostUsd ?? configuredCostUsd ?? 0;
      const costSource: 'provider' | 'configured' | 'unpriced' = providerCostUsd
        ? 'provider'
        : configuredCostUsd
          ? 'configured'
          : 'unpriced';
      const spent = delta.total;
      const finishedAt = Date.now();
      const usageRecord = {
        input: delta.input,
        output: delta.output,
        cacheRead: delta.cacheRead,
        cacheWrite: delta.cacheWrite,
        ...(delta.reasoning > 0 ? { reasoning: delta.reasoning } : {}),
        total: spent,
        ...(effectiveCost > 0 ? { costUsd: effectiveCost } : {}),
        ...(providerCostUsd ? { providerCostUsd } : {}),
        ...(configuredCostUsd ? { configuredCostUsd } : {}),
        costSource,
        providerId: model.providerId,
        modelId: model.modelId,
        startedAt: callStartedAt,
        finishedAt,
        durationMs: finishedAt - callStartedAt,
        conversationId: String(conversation.id),
        status: settled.status === 'done' ? ('ok' as const) : ('interrupted' as const),
      };
      this.deps.recordUsage?.({
        taskId: task.id,
        ...(task.workerId ? { workerId: task.workerId } : {}),
        ...usageRecord,
      });
      const answerEntry =
        settled.status === 'done' && settled.type === 'input'
          ? await conversation.commit((tx) => tx.entry(settled.answer), ctx).catch(() => undefined)
          : undefined;
      const answer = assistantText(answerEntry);
      const stopMeta = assistantStopMeta(answerEntry);
      const truncatedNoTools = stopMeta.stopReason === 'length' && recordedTools === 0;
      if (truncatedNoTools) {
        recorder?.record({
          kind: 'error',
          name: '输出截断',
          ok: false,
          argsDigest: '模型思考或回复超出最大输出限制，未调用任何工具',
        });
      } else if (stopMeta.stopReason === 'error') {
        recorder?.record({
          kind: 'error',
          name: '模型响应异常',
          ok: false,
          argsDigest: stopMeta.errorMessage || 'stopReason=error',
        });
      } else if (settled.status === 'done' && recordedTools === 0) {
        recorder?.record({
          kind: 'decision',
          name: '纯文本回复',
          ok: true,
          argsDigest: answer || '未调用工具直接结束本轮',
        });
      }

      if (spent > 0 || effectiveCost > 0) {
        reportUsage?.(usageRecord);
        log(
          effectiveCost > 0
            ? `模型用量：${spent} tokens · $${effectiveCost.toFixed(4)}`
            : `模型用量：${spent} tokens（未配置价格）`,
        );
        recorder?.record({
          kind: 'usage',
          name: '模型用量',
          ok: true,
          tokens: spent,
          argsDigest: effectiveCost > 0 ? `$${effectiveCost.toFixed(4)}` : '',
        });
      }

      if (settled.status !== 'done') {
        throw new Error(`pi 循环未完成（${settled.status}）`);
      }
      if (task.workerId && this.deps.onWorkerConversation && typeof conversation.context === 'function') {
        const postView = await conversation.context(ctx).catch(() => undefined);
        const tail = postView?.entries[postView.entries.length - 1];
        this.deps.onWorkerConversation(task.workerId, String(conversation.id), tail ? Number(tail.id) : null);
      }
      log('pi 循环结束');
      return {
        ...(answer ? { answer } : {}),
        ...(truncatedNoTools ? { truncatedNoTools: true } : {}),
        ...(stopMeta.stopReason ? { stopReason: stopMeta.stopReason } : {}),
      };
    } catch (error) {
      // 失败也要留痕：这是事后回答"它为什么没干完"唯一的证据。
      recorder?.record({
        kind: 'error',
        name: '执行失败',
        ok: false,
        argsDigest: error instanceof Error ? error.message : String(error),
      });
      throw error;
    } finally {
      // 一定要在这里删：留着它，下一次"插话"会插进一条已经结束的会话。
      this.live.delete(task.id);
      clearSubagentUsage(task.id);
      stopConvContext();
      stopTrace?.();
      stopApproval?.();
      unregisterSandboxWorkspace(conversation.id, scopeKey);
    }
  }
}

/**
 * 一次尝试的提示词。导出是因为它是**契约**：你改的方向、工作台规定、验收反馈各自
 * 以什么顺序、什么口吻进到执行体眼前，是这套系统对外承诺的一部分，值得单独测。
 */
export function buildPrompt(
  task: WorkTask,
  feedback?: AcceptanceFeedback,
  missingAttachments: ReadonlyArray<{ name: string; path: string; reason: string }> = [],
  workspaceDir?: string,
): string {
  const contract = task.contract ?? {
    objective: task.brief,
    delivery: task.deliverableSpec?.trim() ? ('files' as const) : ('text' as const),
    ...(task.deliverableSpec?.trim() ? { expectedFiles: [task.deliverableSpec.trim()] } : {}),
  };
  const objectiveText = contract.objective.trim();
  const briefText = task.brief.trim();
  const lines: string[] = [];

  // Place cross-task stable user/workspace standing blocks BEFORE task-specific contract
  // details so Turn-0 messages maximize shared prefix caching across tasks.
  if (task.memoryCore?.trim()) {
    lines.push('用户环境、习惯与长期铁律（必须遵守）：', task.memoryCore.trim(), '');
  }
  if (task.facts && task.facts.length > 0) {
    lines.push('工作台的规定（必须遵守，优先级高于你的习惯）：');
    for (const fact of task.facts) lines.push(`- ${fact.statement}`);
    lines.push('');
  }

  lines.push(
    '你要完成下面的任务。',
    '',
    `任务：${task.title}`,
    ...(workspaceDir?.trim()
      ? [`当前任务工作区（唯一可写目录，请统一用相对路径 ./ 落盘）：${workspaceDir.trim()}`]
      : []),
    ...(objectiveText && objectiveText !== briefText ? [`目标：${contract.objective}`] : []),
    ...(briefText ? [`说明：${task.brief}`] : []),
    contract.delivery === 'files'
      ? '交付形式：文件成品（生成最终成品后调用 publish_artifact 发布）'
      : '交付形式：文本回答（直接把完整、结构清晰的 Markdown 结论写在最终回答里）',
  );

  if (contract.expectedFiles && contract.expectedFiles.length > 0) {
    lines.push('期望成品：');
    for (const item of contract.expectedFiles) {
      lines.push(`- ${item}`);
    }
  }

  if (contract.attachments?.length) {
    lines.push('', '本次任务已由系统复制到你工作区 inputs/ 目录的附件（请直接用工作区相对路径读取，不要去访问用户原始外部路径或让用户手动拖拽）：');
    for (const attachment of contract.attachments) {
      lines.push(`- ${attachment.name} · ${attachment.size} bytes · ${attachment.path}`);
    }
    lines.push('如读取或处理失败请如实汇报具体原因，不要猜测内容。');
  }
  if (missingAttachments.length > 0) {
    lines.push('', '注意：以下附件未能复制到工作区（请如实向用户说明具体原因，不要猜测内容）：');
    for (const item of missingAttachments) {
      lines.push(`- ${item.name}：${item.reason}`);
    }
  }

  // 原始记录（§3.3）：给 ID + 摘要，全文用 recall 取。排在"要求"之前、说明之后——
  // 它是对这份说明的**证据**，不是又一条要求。
  if (task.records && task.records.length > 0) {
    lines.push('', '这件事的原始记录（要看全文就 recall <id>）：');
    for (const record of task.records) {
      lines.push(`- ${record.kind} ${record.id} · ${record.title}`);
      // 摘要本身是多行的（头 + 略去多少 + 尾），缩进两格才不会被当成并列条目。
      for (const line of record.excerpt.split('\n')) lines.push(`  ${line}`);
    }
  }

  /*
   * 子任务的产出（团队收口）。排在原始记录之后、"要求"之前：它们是**已经做完的那部分
   * 活**，不是又一条要求，也不是背景——父的交付物要把它们合成进去。
   *
   * 最后那句提醒是给这一层用的：子任务各自有工作目录，父读不到里面的东西（沙箱只放行
   * 它自己那个可写根）。不说清楚，模型会以为自己能 `cat` 到，然后花几步撞墙。
   */
  if (task.children && task.children.length > 0) {
    lines.push('', '子任务的产出（你是这条线的收口人，交付物要把它们合进去）：');
    for (const child of task.children) {
      lines.push(`- ${child.title} · ${child.id} · ${childStatusLabel(child.status)}`);
      if (child.artifacts.length > 0) lines.push(`  产物：${child.artifacts.join('、')}`);
      if (child.reason) lines.push(`  结论：${child.reason}`);
      if (child.verdict === null) lines.push('  （没有闸门能判它对不对——别当它已经对了。）');
    }
    lines.push(
      '  需要看某一份的内容就用 recall 取；它们的文件不在你的工作目录里，别照着重新做一遍。',
    );
  }

  lines.push(
    '',
    '要求：严格遵循系统执行规范与上述输出契约；确认无误后立即结束，若要求文本回答则把最终结论直接写在回答里。',
  );

  /*
   * 他回答了你请示的问题。单独一段、排在"改方向"之前：这是**对你那句问话的回复**，
   * 不是你换了需求。混在一起模型会重新做一遍，而它该做的是接着做。
   */
  const answers = (task.steering ?? []).filter((entry) => entry.kind === 'answer');
  if (answers.length > 0) {
    lines.push('', '他回答了你请示的问题（照这个做，不要再问一遍）：');
    for (const entry of answers) lines.push(`- ${entry.note}`);
  }

  // 你改的方向排在"要求"之后：它是后说的，而且与原说明冲突时以它为准。
  const steers = (task.steering ?? []).filter((entry) => entry.kind !== 'answer');
  if (steers.length > 0) {
    lines.push('', '用户在做这件事的过程中改了方向（**与上面的说明冲突时，以这里为准**）：');
    for (const entry of steers) lines.push(`- ${entry.note}`);
  }

  if (task.memoryPlaybook && task.memoryPlaybook.length > 0) {
    lines.push('', '历史避坑提醒（动手前务必先核对，避免重复踩坑）：');
    for (const tip of task.memoryPlaybook) lines.push(`- ${tip}`);
  }

  if (task.memoryTopics && task.memoryTopics.length > 0) {
    lines.push('', '相关专题与背景知识：');
    for (const topic of task.memoryTopics) lines.push(`- ${topic}`);
  }

  if (feedback) {
    lines.push('', `注意：上一版没有通过系统验收（第 ${feedback.attempt} 次）：${feedback.reason}`);
    if (feedback.truncatedNoTools) {
      lines.push('重要提示：上一轮思考超长触及输出上限被截断且未调用任何工具。请不要在思考中草拟整篇代码或文本，先调用工具探索/分步写入文件。');
    }
    if (feedback.existingFiles && feedback.existingFiles.length > 0) {
      lines.push(`当前工作区已检测到以下文件（若已生成但路径不符可直接移动/重命名）：${feedback.existingFiles.join('、')}`);
    }
    if (feedback.evidence.command[0] !== 'opc') {
      lines.push(
        `退出码：${feedback.evidence.exitCode ?? 'null'}`,
        `stdout：${feedback.evidence.stdoutTail || '(空)'}`,
        `stderr：${feedback.evidence.stderrTail || '(空)'}`,
      );
    }
    lines.push('请修复问题后重新验证。');
  }

  return lines.join('\n');
}

/**
 * Concise retry prompt used when reusing an already-populated conversation (`attempt >= 2`),
 * avoiding re-injecting the entire cold-start contract, records, and memory pack.
 */
export function buildRetryFeedbackPrompt(task: WorkTask, feedback: AcceptanceFeedback): string {
  const contract = task.contract ?? {
    objective: task.brief,
    delivery: task.deliverableSpec?.trim() ? ('files' as const) : ('text' as const),
    ...(task.deliverableSpec?.trim() ? { expectedFiles: [task.deliverableSpec.trim()] } : {}),
  };
  const lines = [
    `上一轮（第 ${feedback.attempt} 次尝试）未通过系统验收：${feedback.reason}`,
  ];
  if (feedback.truncatedNoTools) {
    lines.push(
      '',
      '纠偏提醒：上一轮模型思考过长触及输出上限被截断，未调用任何工具。请简短思考，立即调用工具分步写入文件或检查工作区，不要在思考中草拟整篇脚本或内容。',
    );
  }
  if (contract.delivery === 'files') {
    lines.push(
      '',
      contract.expectedFiles?.length
        ? `交付形式：文件成品（期望：${contract.expectedFiles.join('、')}），请确认已通过 publish_artifact 发布最终成品。`
        : '交付形式：文件成品，请确认已通过 publish_artifact 发布最终成品。',
    );
  }
  if (feedback.existingFiles && feedback.existingFiles.length > 0) {
    lines.push('', `当前工作区已检测到的文件：${feedback.existingFiles.join('、')}`);
    lines.push('如果最终成品已在上述文件中，直接调用 publish_artifact 发布即可，无需从头重做。');
  }
  if (feedback.evidence.command[0] !== 'opc') {
    lines.push(
      '',
      `验收命令退出码：${feedback.evidence.exitCode ?? 'null'}`,
      `stdout：${feedback.evidence.stdoutTail || '(空)'}`,
      `stderr：${feedback.evidence.stderrTail || '(空)'}`,
    );
  }
  lines.push('', '请直接修复上述问题并在验证无误后立即结束。');
  return lines.join('\n');
}

/**
 * Concise delta prompt used when a Living Worker resumes an existing warm conversation
 * (`turnMode: 'append' | 'pivot'`). Avoids repeating full cold-start boilerplate.
 */
export function buildDeltaPrompt(
  task: WorkTask,
  missingAttachments: ReadonlyArray<{ name: string; path: string; reason: string }> = [],
  standingUpdate?: string,
  workspaceDir?: string,
): string {
  const contract = task.contract ?? {
    objective: task.brief,
    delivery: 'text' as const,
  };
  const header =
    task.turnMode === 'pivot'
      ? '用户调整了方向（已清理上一轮跑偏尝试，请保留工作区中仍有用的部分并按新方向继续）：'
      : '用户基于你当前的工作区和成果提出了增量要求（直接在此基础上修改/追加即可，无需从头推倒）：';
  const lines: string[] = [];
  if (standingUpdate?.trim()) {
    lines.push('[上下文更新]', standingUpdate.trim(), '');
  }
  lines.push(
    header,
    '',
    `新指令：${contract.objective}`,
    ...(workspaceDir?.trim()
      ? [`当前任务工作区（唯一可写目录，请统一用相对路径 ./ 落盘）：${workspaceDir.trim()}`]
      : []),
    contract.delivery === 'files'
      ? '交付形式：文件成品（生成或更新最终成品后调用 publish_artifact 发布）'
      : '交付形式：文本回答（直接把完整结论写在最终回答里）',
  );
  if (contract.expectedFiles && contract.expectedFiles.length > 0) {
    lines.push('期望成品：');
    for (const item of contract.expectedFiles) {
      lines.push(`- ${item}`);
    }
  }
  if (contract.attachments?.length) {
    lines.push('', '本次任务工作区 inputs/ 目录中已就绪的附件（请直接用工作区相对路径读取，不要访问外部路径或让用户手动拖拽）：');
    for (const attachment of contract.attachments) {
      lines.push(`- ${attachment.name} · ${attachment.size} bytes · ${attachment.path}`);
    }
  }
  if (missingAttachments.length > 0) {
    lines.push('', '注意：以下附件未能复制到工作区（请如实向用户说明具体原因）：');
    for (const item of missingAttachments) {
      lines.push(`- ${item.name}：${item.reason}`);
    }
  }
  if (task.memoryPlaybook && task.memoryPlaybook.length > 0) {
    lines.push('', '历史避坑提醒（本次增量修改也请留意）：');
    for (const tip of task.memoryPlaybook) lines.push(`- ${tip}`);
  }
  lines.push(
    '',
    '按最短路径完成改动：多个独立 write / generate_image 请同回合并发调用或合并进单次 bash；专用生成工具落盘后无需 read 大图或重复核验。若确需视觉自检多页预览，先用脚本拼成 1 张 1600px 宽的 JPEG 拼图再调用 1 次 read，禁止逐页反复 read 高分辨率 PNG；最后简洁说明结果。',
  );
  return lines.join('\n');
}

function assistantText(entry: { model?: readonly unknown[] } | undefined): string {
  if (!entry?.model) return '';
  const parts: string[] = [];
  for (const message of entry.model) {
    const content = (message as { content?: unknown }).content;
    if (!Array.isArray(content)) continue;
    for (const block of content) {
      if (typeof block === 'object' && block !== null && (block as { type?: unknown }).type === 'text') {
        const text = (block as { text?: unknown }).text;
        if (typeof text === 'string' && text.trim()) parts.push(text.trim());
      }
    }
  }
  return parts.join('\n').trim();
}

function assistantStopMeta(entry: { model?: readonly unknown[] } | undefined): {
  stopReason?: string;
  errorMessage?: string;
} {
  if (!entry?.model) return {};
  for (const message of entry.model) {
    if (typeof message !== 'object' || message === null) continue;
    const item = message as { role?: unknown; stopReason?: unknown; errorMessage?: unknown };
    if (item.role === 'assistant') {
      return {
        ...(typeof item.stopReason === 'string' ? { stopReason: item.stopReason } : {}),
        ...(typeof item.errorMessage === 'string' ? { errorMessage: item.errorMessage } : {}),
      };
    }
  }
  return {};
}

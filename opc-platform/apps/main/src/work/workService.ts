import type {
  ApprovalPermitScope,
  AttentionLevel,
  ChatAttachmentRef,
  ChatContentBlock,
  McpApprovalMetadata,
  TaskStatus,
  ToolPolicy,
  LinkType,
  CreateTaskInput,
  CreateTaskResult,
  TaskContract,
  SubtaskDraft,
  TaskError,
  TaskRecord,
  TaskTrace,
  WorkReport,
  WorkTask,
  WorkThread,
  Worker,
  WorkerProgressEvent,
} from '@opc/shared/domain';
import type { PricingMode } from '@opc/shared/domain';
import type {
  AgentCapability,
  ArtifactBatchDeleteResult,
  CapabilityCatalog,
  WorkerStackInput,
  WorkerStackView,
} from '@opc/shared/ipc';
import type { Context } from '@earendil-works/chord/context';
import { AgentDoc, AssistantEntry, configure, createRegistry, defineExtension, section } from '@earendil-works/pi-durable';
import type { Conversation, Extension, Harness, Registry } from '@earendil-works/pi-durable';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { createSandboxExtension } from '../sandbox/extension';
import { revokeMediaForFile } from '../chat/mediaProtocol';
import { OpcExecutionEnv } from '../sandbox/executionEnv';
import type { ShellExecutionSettingsStore } from '../sandbox/settings';
import type { CompanyDatabase } from '../data/companyDatabase';
import type { UsageRepository } from '../data/usageRepository';
import type { FaultSink } from '../data/systemEventRepository';
import { messageOf } from '../data/systemEventRepository';
import { USER_ID } from '../data/schema';
import { TaskRepository, taskWorkspaceRelPath, type CreateTaskDraft } from '../data/taskRepository';
import { ThreadRepository } from '../data/threadRepository';
import type { AppPaths } from '../env';
import type { McpServerConfig } from '../mcp/contract';
import { isEnabled as isMcpServerEnabled, mcpToolPolicyKey } from '../mcp/contract';
import { mountMcp, type McpMount } from '../mcp/extension';
import { peekSharedMcpConnection, sharedMcpConnection } from '../mcp/connection';
import { toView as toMcpServerView } from '../mcp/settings';
import { findMcpConnectorById } from '@opc/shared/mcpCatalog';
import type { DecisionService } from '../models/decisionService';
import { cacheDiagnosticsHook } from '../models/cacheDiagnostics';
import { toolCallStopReasonCompatHook } from '../models/toolCallCompat';
import type { ImageService } from '../models/imageService';
import type { VideoService } from '../models/videoService';
import type { SpeechService } from '../models/speechService';
import type { FactService } from '../memory/factService';
import type { MarkdownMemoryStore } from '../memory/markdownMemoryStore';
import type { MemoryReflector } from '../memory/memoryReflector';
import type { MemorySearchIndex } from '../memory/memorySearchIndex';
import { validateDecomposition } from './decomposition';
import type { ModelConfigService } from '../models/modelConfigService';
import { scriptedBrain, type TaskBrain } from './brain';
import { DurableWorkRunner } from './durableWorkRunner';
import { HarnessBrain, WORKER_ROLE_SECTION } from './harnessBrain';
import {
  getConversationContext,
  recordSubagentUsage,
  registerConversationContext,
  resolveTaskIdForConversation,
} from './conversationContext';
import {
  buildWorkerCompactionSettings,
  createWorkerContextHygieneExtension,
} from './contextHygiene';
import { createWorkerImageProcessor } from './imageProcessor';
import { priceUsage, readConversationUsage, resolveChargedCost, subtractUsageState } from './usage';
import { OwnerQueue } from './ownerQueue';
import { runtimeIdentityFor, type RuntimeIdentity } from './runtimeIdentity';
import { threadOutcomeFor } from './threadOutcome';
import { createTraceRecorder } from './trace';
import { subjectOfWorker, type RegistrySubject } from './registrySubject';
import { createDecomposeToolExtension } from './decomposeTool';
import { createPublishArtifactToolExtension, type PublishArtifactEntry } from './publishArtifactTool';
import { createDecisionToolExtension } from './decisionTool';
import { createImageToolExtension } from './imageTool';
import { createVideoToolExtension } from './videoTool';
import { createOcrToolExtension } from './ocrTool';
import { createSpeechToolExtension } from './speechTool';
import { createRememberToolExtension } from '../memory/rememberTool';
import { buildRecords, type RecordSource } from './records';
import { ensureDir, listWorkspaceFiles, stageAttachmentsToWorkspace } from './workspace';
import {
  clearInvestigateState,
  createInvestigateToolExtension,
  registerSubagentConversation,
} from './investigateTool';
import {
  countEscalations,
  createEscalateToolExtension,
  createHandBackToolExtension,
  escalationLevel,
  escalationTag,
} from './escalateTool';
import { buildSubagentPrompt, type SubagentAnswer, type SubagentToolApi } from './subagent';
import { createTraceExtension } from './trace';
import { registerApprovalBridge } from '../mcp/approval';
import { registerSandboxWorkspace, unregisterSandboxWorkspace, workspaceOf } from '../sandbox/workspaces';
import { createRecallToolExtension, type RecallOutcome } from './recallTool';
import { bodyOf } from '../router/triage';
import { recallView } from '../router/inline';
import {
  notifyApprovalResolved,
  notifyChildSettled,
  setWorkTaskServices,
  WorkTaskDefinition,
} from './workTaskDefinition';
import {
  EMPTY_TOOL_POLICY,
  filterExtensionTools,
  isExtensionEnabled,
  isToolActive,
  isToolEnabled,
  normalizeToolPolicy,
} from './toolPolicy';
import { resolveWorkerModelRef } from '../models/workerModel';
import type { NetworkClient } from '../network/networkClient';
import type { OcrEngine } from '../ocr/service';
import { RuntimeService } from '../runtime/service';
import type { PiExtensionHost } from '../extensions/host';
import type { PiSkillHost } from '../skills/host';
import {
  createSkillAuthoringExtension,
  createSkillInstallerExtension,
  createSkillsExtension,
  SKILL_CREATOR,
  SKILL_INSTALLER,
} from '../skills/extension';
import { SkillInstallerService } from '../skills/installer';
import type { SkillPackService } from '../skills/packs';
import type { BrowserBroker } from '../browser/broker';
import { createBrowserToolExtension } from './browserTool';
import type { DesktopBroker } from '../desktop/broker';
import { createDesktopToolExtension, type DesktopApprovalMetadata } from './desktopTool';
import type { DouyinApprovalMetadata } from '@opc/shared/domain';
import type { DouyinBroker } from '../douyin/broker';
import { createDouyinToolExtension } from './douyinTool';
import {
  summarizeWorkerTools,
  type RouterMcpServerCapability,
  type RouterWorkerCapability,
} from '../router/routerCapabilities';
import { createAssistantToolsExtension } from '../assistant/assistantTools';
import type { AssistantToolsService } from '../assistant/assistantTools';
import { createGitHubToolsExtension } from '../channels/github/githubTools';
import type { ChannelStore } from '../channels/store';

/** How many manager rework rounds a task may take before it is parked for you. */

/** Which work task each worker runtime is executing right now (keyed by runtimeKey = workerId ?? assigneeId). */
const runningTaskByWorker = new Map<string, string>();

function legacyContract(input: CreateTaskInput): TaskContract {
  const objective = input.brief?.trim() || input.deliverableSpec?.trim() || input.title;
  const spec = input.deliverableSpec?.trim();
  const command = input.acceptanceCommand?.filter((part) => part.trim().length > 0) ?? [];
  return {
    objective,
    delivery: spec ? 'files' : 'text',
    ...(spec ? { expectedFiles: [spec] } : {}),
    ...(command.length > 0 || input.acceptanceTemplate
      ? { acceptance: { command, ...(input.acceptanceTemplate ? { template: input.acceptanceTemplate } : {}) } }
      : {}),
  };
}

function contractOf(task: Pick<WorkTask, 'contract' | 'brief' | 'deliverableSpec'>): TaskContract {
  if (task.contract) return task.contract;
  const spec = task.deliverableSpec?.trim();
  return {
    objective: task.brief,
    delivery: spec ? 'files' : 'text',
    ...(spec ? { expectedFiles: [spec] } : {}),
  };
}

function mergeAttachments(
  existing?: readonly ChatAttachmentRef[],
  incoming?: readonly ChatAttachmentRef[],
): ChatAttachmentRef[] {
  const byKey = new Map<string, ChatAttachmentRef>();
  const keyOf = (rawPath: string) => {
    const resolved = path.resolve(rawPath);
    return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
  };
  for (const item of existing ?? []) {
    if (!item.path?.trim()) continue;
    byKey.set(keyOf(item.path), item);
  }
  for (const item of incoming ?? []) {
    if (!item.path?.trim()) continue;
    byKey.set(keyOf(item.path), item);
  }
  return [...byKey.values()];
}

function currentTaskIdFor(runtimeKey: string, fallbackOwnerId?: string): string | undefined {
  return runningTaskByWorker.get(runtimeKey) ?? (fallbackOwnerId ? runningTaskByWorker.get(fallbackOwnerId) : undefined);
}

/** Non-research tools stripped from child `investigate` subagent conversations. */
const SUBAGENT_STRIPPED_TOOLS = [
  'investigate',
  'decompose_task',
  'escalate',
  'hand_back',
  'publish_artifact',
  'browser_request_takeover',
  'browser_click',
  'browser_fill',
  'browser_type',
  'browser_press',
  'browser_select',
  'browser_batch',
  'browser_download',
  'browser_upload',
  'browser_mouse',
  'browser_dialog',
  'browser_find',
  'browser_navigate',
  'browser_frame',
  'generate_image',
  'generate_video',
  'text_to_speech',
  'transcribe_audio',
  'save_skill',
  'prepare_skill_update',
  'list_installable_skills',
  'install_skill',
  'remember',
] as const;

const LEGACY_SQLITE_CLEANED_KEY = 'worker.legacy_sqlite_cleaned_v1';

/**
 * One-time startup cleanup of retired per-worker SQLite files (`agents/<uuid>.sqlite*`)
 * left over from pre-pool installs, strictly preserving `router.sqlite*` and `pool-*.sqlite*`.
 */
export function cleanupLegacyWorkerStores(db: CompanyDatabase, agentsDir: string): string[] {
  try {
    const already = db
      .prepare('SELECT 1 FROM app_setting WHERE key = ?')
      .get(LEGACY_SQLITE_CLEANED_KEY);
    if (already) return [];
  } catch {
    // Minimal test schemas may omit app_setting; skip cleanup safely.
    return [];
  }

  const removed: string[] = [];
  if (fs.existsSync(agentsDir)) {
    for (const entry of fs.readdirSync(agentsDir)) {
      if (!/\.sqlite(?:-wal|-shm)?$/i.test(entry)) continue;
      if (/^router\.sqlite/i.test(entry) || /^pool-/i.test(entry)) continue;
      try {
        fs.rmSync(path.join(agentsDir, entry), { force: true });
        removed.push(entry);
      } catch {
        // Ignore locked/missing files; cleanup is best-effort.
      }
    }
  }

  try {
    const now = Date.now();
    db.prepare(
      `INSERT INTO app_setting (key, value, updated_at) VALUES (?, ?, ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
    ).run(LEGACY_SQLITE_CLEANED_KEY, String(now), now);
  } catch {
    // Best-effort marker write.
  }
  return removed;
}

interface EmployeeHarness {
  harness: Harness;
  root: Conversation;
  /** Shared pool key (`pool-<ownerId>`). */
  scopeKey: string;
  /** Several runtimes can belong to one person once workers exist. */
  ownerId: string;
  lastUsedAt: number;
  /** Becomes true when `harness.closed` settles (explicit close or storage fault). */
  sessionClosed: boolean;
  bootMs?: number;
  mcpMountMs?: number;
}


/**
 * One installable capability group.
 *
 * `extension` is present only when the runtime can actually support it. A slot
 * with `available: false` is what the stack page renders greyed out with a
 * reason code, so "why can't this employee draw?" has one answer for both the UI
 * and the registry.
 */
interface ToolSlot {
  name: string;
  /** Core groups cannot be switched off wholesale (their tools still can). */
  essential: boolean;
  available: boolean;
  reason?: string;
  extension?: Extension;
}

export interface WorkServiceDeps {
  db: CompanyDatabase;
  /** Shared thread repository used by the chat/router lifecycle observers. */
  threads?: ThreadRepository;
  /** 系统故障的去处（`system_event`）。没有就只打到控制台。 */
  faults?: FaultSink;
  paths: AppPaths;
  /** Injects / updates the task card in the conversation. */
  upsertTaskCard: (task: WorkTask) => void;
  /** Delivers an interactive approval to the Router chat. */
  onApprovalCard?: (input: {
    report: WorkReport;
    task: WorkTask;
    tool: string;
    browser?: {
      action: string;
      kind?: 'login' | 'captcha' | 'registration' | 'payment' | 'other';
      url?: string;
      preview?: string;
      instructions?: string;
      sessionId?: string;
      screenshot?: { taskId: string; relPath: string };
      screenshotSelector?: string;
    };
    desktop?: DesktopApprovalMetadata;
    douyin?: DouyinApprovalMetadata;
    shell?: { command: string; cwd?: string };
    mcp?: McpApprovalMetadata;
  }) => void;
  onApprovalResolved?: (reportId: string, state: 'allowed' | 'denied') => void;
  shellExecution?: ShellExecutionSettingsStore;
  modelConfig?: ModelConfigService;
  images?: ImageService;
  videos?: VideoService;
  /** Speech recognition / synthesis; each tool is installed only when usable. */
  speech?: SpeechService;
  /**
   * 接入的 MCP 服务器（`mcp.json` 那一份）。空 = 没有外部能力。
   *
   * 挂载点在建注册表时：pi 的 deferred 工具是**注册表里的东西**，不是运行时凭空长出来的。
   */
  mcp?: () => readonly McpServerConfig[];
  /** Structured decisions (Jev / System One); absent = no `decide` tool. */
  decisions?: DecisionService;
  memoryStore?: MarkdownMemoryStore;
  memoryIndex?: MemorySearchIndex;
  memoryReflector?: MemoryReflector;
  facts?: FactService;
  /** Colleague messaging (F5); absent = employees cannot talk to each other. */
  /** Proxy policy for spawned commands (acceptance scripts, git/npm). */
  network?: NetworkClient;
  /** Company-wide base environment; absent = build one from `paths` + `network`. */
  runtime?: RuntimeService;
  /** Image → text (OCR) for employees whose model has no vision. */
  ocr?: OcrEngine;
  /**
   * Pi coding-agent extensions found on disk. Absent in probes and tests, which
   * is why every use below is optional.
   */
  piExtensions?: PiExtensionHost;
  /** `SKILL.md` folders found on disk; same optionality as above. */
  piSkills?: PiSkillHost;
  /** Built-in managed office skill packs and isolated Python environment. */
  skillPacks?: SkillPackService;
  /** Wakes the Router after a worker report is committed. */
  wakeRouter?: () => void;
  /** Optional native browser capability. It is deliberately not an MCP server. */
  browser?: BrowserBroker;
  /** Optional native desktop computer-use capability. */
  desktop?: DesktopBroker;
  /** Optional Buddy-managed Douyin Open CLI capability. */
  douyin?: DouyinBroker;
  /** Shared time, weather, search, page-reading and calculation tools. */
  assistantTools?: AssistantToolsService;
  /** Shared external channel credentials store (used for built-in GitHub tools). */
  channelStore?: ChannelStore;
  /** Call-level AI usage ledger shared with Settings → Usage. */
  usageRepository?: UsageRepository;
  pricingMode?: () => PricingMode;
}

/**
 * Orchestrates work: business state in SQLite, execution in the employee's
 * durable pi task, and a live event stream for the UI.
 *
 * Crash safety is the point of this class: nothing runs as an un-tracked promise,
 * and startup reconciles whatever the previous process left behind.
 */
export class WorkService {
  private readonly repository: TaskRepository;
  private readonly runner: DurableWorkRunner;
  private readonly listeners = new Set<(task: WorkTask) => void>();
  private readonly progressListeners = new Set<(event: WorkerProgressEvent) => void>();
  private readonly harnesses = new Map<string, EmployeeHarness>();
  private readonly harnessesInFlight = new Map<string, Promise<EmployeeHarness>>();
  /** Active task ids currently executing inside each Harness key (ref-counted for pooled Harnesses). */
  private readonly activeTasksByHarness = new Map<string, Set<string>>();
  /** Reverse lookup from taskId to its Harness key for safe ref-count cleanup and fault isolation. */
  private readonly taskToHarnessKey = new Map<string, string>();
  /** Bounded LRU cache of OpcExecutionEnv instances keyed by workspace cwd. */
  private readonly executionEnvCache = new Map<string, OpcExecutionEnv>();
  private static readonly MAX_EXECUTION_ENV_CACHE = 32;
  private harnessSweepTimer: ReturnType<typeof setInterval> | null = null;
  private workerCompactionCache: {
    version: number;
    value: ReturnType<typeof buildWorkerCompactionSettings>;
  } | null = null;
  private routerCapabilitiesCache: {
    fingerprint: string;
    expiresAt: number;
    value: RouterWorkerCapability[];
  } | null = null;
  private static readonly ROUTER_CAPABILITIES_TTL_MS = 5_000;
  private static readonly HARNESS_IDLE_TTL_MS = 10 * 60_000;
  private static readonly HARNESS_SWEEP_INTERVAL_MS = 2 * 60_000;
  private static readonly MAX_IDLE_HARNESSES = 6;
  private static readonly MAX_TRACKED_THREAD_ENTRIES = 500;
  /** Employees whose stack changed while a task was running; evicted when it ends. */
  private readonly dirtyHarnesses = new Set<string>();
  /** Last status each task reported to its thread, so one outcome is not announced twice. */
  private readonly reportedThreads = new Map<string, TaskStatus>();
  /** Threads already warned about their ceiling; the warning is not a metronome. */
  private readonly warnedThreads = new Set<string>();
  /** 一个执行体一条队：同一执行体的任务串行跑（`ownerQueue.ts`）。 */
  private readonly queue: OwnerQueue;
  private readonly runtime: RuntimeService;
  /** Owned here rather than injected: nine construction sites, one dependency. */
  private readonly threads: ThreadRepository;
  /**
   * 已经交回的线。
   *
   * 交回之后，这条任务的结束**不许**再改线的状态：线已经回到 `open` 等别人接手，
   * 而一次"跑完了/跑挂了"的汇报会把它重新按成 done/failed——那等于交回没发生。
   * 和 `reportedThreads` 一样是进程内的：它记的是"这一次运行里发生过什么"。
   */
  private readonly handedBack = new Set<string>();
  /** 每个执行体看到的 MCP 服务器状态（栈页面据此说"接了几个、哪个没连上"）。 */
  readonly mcpServers = new Map<string, { name: string; tools: number; resources: number; error?: string }[]>();
  /**
   * 每个执行体一份 MCP 挂载。
   *
   * 缓存而不是每次现连：`toolSlots` 会被栈页面、`capabilities`、建注册表三条路调用，
   * 而连接本身是进程级共享的——真正要省的是"每次重新读一遍目录"。
   */
  private readonly mcpMounts = new Map<string, Promise<McpMount>>();
  /** Structured UI blocks emitted by tools during a task (e.g. payment QR cards), keyed by taskId. */
  private readonly taskResultBlocks = new Map<string, ChatContentBlock[]>();
  /** Ephemeral runtime preview files (takeover screenshots, QR login images) authorized for chatMedia without entering task.artifacts. */
  private readonly ephemeralMediaByTask = new Map<string, Set<string>>();
  /** One-shot approval permits (`scope: 'once'`), keyed by `${taskId}:${tool}`. */
  private readonly oneShotPermits = new Map<string, number>();
  /** Blocking human-in-the-loop browser takeover requests awaiting user completion, keyed by reportId. */
  private readonly pendingTakeovers = new Map<
    string,
    {
      taskId: string;
      threadId: string;
      resolve: (result: { completed: boolean; note?: string }) => void;
      timer: ReturnType<typeof setTimeout>;
      cleanupAbort?: () => void;
    }
  >();
  /** Blocking browser tool-approval requests awaiting user decision, keyed by reportId. */
  private readonly pendingToolApprovals = new Map<
    string,
    {
      taskId: string;
      threadId: string;
      tool: string;
      resolvers: Array<(allowed: boolean) => void>;
      timer: ReturnType<typeof setTimeout>;
      cleanupAbort?: () => void;
    }
  >();
  /**
   * The model-driven brain, when a model is configured. Kept as a field（不是构造
   * 函数里的临时变量）because 你中途改方向要能插进**正在跑**的那个会话，而那个
   * 会话只有 brain 自己认识。
   */
  private readonly modelBrain: HarnessBrain | null;
  private readonly imageProcessor = createWorkerImageProcessor();
  private readonly skillInstaller?: SkillInstallerService;

  constructor(private readonly deps: WorkServiceDeps) {
    this.repository = new TaskRepository(deps.db);
    cleanupLegacyWorkerStores(deps.db, deps.paths.agentsDir);
    const registerEphemeralPreview = (taskId: string, absolutePath: string, label: string) => {
      const task = this.repository.getTaskSummary(taskId);
      if (!task) return;
      const root = path.resolve(this.deps.paths.workspaceDir, task.workspaceRelPath);
      const resolved = path.resolve(absolutePath);
      if (resolved !== root && !resolved.startsWith(`${root}${path.sep}`)) throw new Error(`${label}预览文件越过任务工作区`);
      if (!fs.existsSync(resolved)) throw new Error(`${label}预览文件不存在`);
      const relPath = path.relative(root, resolved).replace(/\\/g, '/').replace(/^\.\//, '');
      let set = this.ephemeralMediaByTask.get(taskId);
      if (!set) {
        set = new Set();
        this.ephemeralMediaByTask.set(taskId, set);
      }
      set.add(relPath);
    };
    const resolveTaskWorkspace = (taskId: string) => {
      const task = this.repository.getTaskSummary(taskId);
      return task ? path.resolve(this.deps.paths.workspaceDir, task.workspaceRelPath) : undefined;
    };
    deps.browser?.setTaskWorkspaceResolver(resolveTaskWorkspace);
    deps.browser?.setArtifactRegistrar((taskId, absolutePath) => registerEphemeralPreview(taskId, absolutePath, '浏览器'));
    deps.desktop?.setTaskWorkspaceResolver(resolveTaskWorkspace);
    deps.desktop?.setArtifactRegistrar((taskId, absolutePath) => registerEphemeralPreview(taskId, absolutePath, '桌面'));
    deps.douyin?.setTaskWorkspaceResolver(resolveTaskWorkspace);
    deps.douyin?.setArtifactRegistrar((taskId, absolutePath) => registerEphemeralPreview(taskId, absolutePath, '抖音'));
    this.threads = deps.threads ?? new ThreadRepository(deps.db);

    // One environment for the whole company: every tool call and acceptance
    // command resolves `node` / `python` through this service.
    this.runtime =
      deps.runtime ??
      new RuntimeService(deps.db, {
        userDataDir: deps.paths.userData,
        ...(deps.network ? { network: deps.network } : {}),
      });
    this.skillInstaller = deps.piSkills
      ? new SkillInstallerService({
          host: deps.piSkills,
          ...(deps.network ? { network: deps.network } : {}),
        })
      : undefined;


    // The real loop: HarnessBrain drives pi's generation/tool tasks. Without a
    // configured model we fall back to the deterministic brain so the app still works.
    const modelConfig = deps.modelConfig;
    this.modelBrain = modelConfig
      ? new HarnessBrain({
          harnessFor: (identity) => this.harnessFor(identity),
          context: () => getBackgroundContext(),
          model: (identity) =>
            resolveWorkerModelRef({
              worker: this.threads.getWorker(identity.runtimeKey),
              modelConfig,
            }),
          thinking: () => modelConfig.getThinking(),
          price: (ref) => {
            const provider = modelConfig.listProviders().find((entry) => entry.id === ref.providerId);
            const model = provider?.models.find((entry) => entry.id === ref.modelId);
            return {
              inputUsdPerM: model?.inputUsdPerM ?? 0,
              outputUsdPerM: model?.outputUsdPerM ?? 0,
              ...(model?.cacheReadUsdPerM !== undefined ? { cacheReadUsdPerM: model.cacheReadUsdPerM } : {}),
              ...(model?.cacheWriteUsdPerM !== undefined ? { cacheWriteUsdPerM: model.cacheWriteUsdPerM } : {}),
            };
          },
          onTokens: (taskId, tokens) => this.repository.addTokens(taskId, tokens),
          recordUsage: (usage) => {
            const mode = deps.pricingMode?.() ?? 'provider_first';
            const providerCost = usage.providerCostUsd;
            const configuredCost = usage.configuredCostUsd;
            const { chargedCostUsd: chargedCost, costSource } = resolveChargedCost(
              mode,
              providerCost,
              configuredCost,
            );
            deps.usageRepository?.recordSafely({
              idempotencyKey: `pi:${usage.conversationId}:${usage.startedAt}`,
              startedAt: usage.startedAt,
              finishedAt: usage.finishedAt,
              durationMs: usage.durationMs,
              workerId: usage.workerId,
              taskId: usage.taskId,
              conversationId: usage.conversationId,
              capability: 'chat',
              operation: 'pi conversation usage delta',
              origin: 'worker',
              providerId: usage.providerId,
              modelId: usage.modelId,
              status: usage.status,
              inputTokens: usage.input,
              outputTokens: usage.output,
              cacheReadTokens: usage.cacheRead ?? 0,
              cacheWriteTokens: usage.cacheWrite ?? 0,
              ...(usage.reasoning && usage.reasoning > 0 ? { reasoningTokens: usage.reasoning } : {}),
              totalTokens: usage.total,
              tokenSource: 'pi.session-delta',
              billingUnit: 'token',
              ...(providerCost !== undefined ? { providerCostUsd: providerCost } : {}),
              ...(configuredCost !== undefined ? { configuredCostUsd: configuredCost } : {}),
              ...(chargedCost !== undefined ? { chargedCostUsd: chargedCost } : {}),
              costSource,
            });
          },
          // 动作流（W6）：工具调用、失败、用量都落 `task_trace`，Router 不读它；仅向 UI 推送轻量侧带进度。
          trace: (taskId) =>
            createTraceRecorder({
              repository: this.repository,
              taskId,
              onToolStart: ({ name, argsDigest, at }) =>
                this.emitTraceProgress(taskId, name, argsDigest, null, 'tool_start', undefined, at),
              onRecord: (entry) =>
                this.emitTraceProgress(
                  taskId,
                  entry.name,
                  entry.argsDigest,
                  entry.ok,
                  'tool_end',
                  entry.ms,
                  entry.at,
                ),
            }),
          workerConversation: (workerId) => {
            const worker = this.threads.getWorker(workerId);
            if (!worker) return null;
            return {
              conversationId: worker.conversationId ?? null,
              lastCleanEntryId: worker.lastCleanEntryId ?? null,
            };
          },
          onWorkerConversation: (workerId, conversationId, lastCleanEntryId) => {
            try {
              this.threads.setWorkerConversation(workerId, conversationId, lastCleanEntryId);
            } catch (error) {
              console.warn('[work] 持久化 worker 会话 id 失败', error);
            }
          },
          onTaskCheckpoint: (taskId, entryId) => {
            try {
              this.repository.setCheckpointEntryId(taskId, entryId);
            } catch (error) {
              console.warn('[work] 持久化任务检查点失败', error);
            }
          },
          compaction: () => modelConfig.getCompaction(),
          contextWindow: (_identity, ref) => {
            if (!ref) return undefined;
            const provider = modelConfig.listProviders().find((entry) => entry.id === ref.providerId);
            return provider?.models.find((entry) => entry.id === ref.modelId)?.contextWindow;
          },
          // 动作级审批（M3）：MCP 的 hook 按扩展装，桥按任务挂。
          // 优先走 `requestApproval` 工具内异步挂起快速通道，用户点击允许后立即执行工具，省去 2 次冗余 LLM 往返。
          registerApproval: (conversationId, taskId, scopeKey) =>
            registerApprovalBridge(
              conversationId,
              {
                taskId: () => taskId,
                hasPermit: (id, tool) => this.repository.hasMcpPermit(id, tool),
                ask: (input) => this.askForApproval(input),
                requestApproval: (input) => this.requestToolApproval(input),
              },
              scopeKey,
            ),
        })
      : null;

    this.runner = new DurableWorkRunner({
      repository: this.repository,
      workspaceRoot: deps.paths.workspaceDir,
      checksRoot: path.join(deps.paths.userData, 'checks'),
      harnessFor: (identity) => this.harnessFor(identity),
      context: () => getBackgroundContext(),
      onTaskChanged: (taskId) => {
        const task = this.repository.getTask(taskId);
        if (task) {
          if (task.status === 'running') this.setWorkerRuntimeStatus(task, 'running');
          this.emit(task);
        }
      },
      isApprovalPending: (taskId) => {
        const task = this.repository.getTaskSummary(taskId);
        return task?.threadId
          ? this.threads.listReportsOf(task.threadId, 50)
              .some((report) => report.taskId === taskId && report.kind === 'approval' && report.readAt === null)
          : false;
      },
      onResumed: () => undefined,
      onFinished: (taskId, outcome, result) => {
        // Native desktop sessions are task-scoped. Close them as soon as the
        // durable task settles so profiles and accessibility handles do not
        // accumulate until the idle sweeper runs.
        if (this.deps.desktop) void this.deps.desktop.disposeTask(taskId);
        // 放行条属于那条正在跑的活：活收尾了它就没有意义（下一次要重新问）。
        this.repository.clearMcpPermits(taskId);
        for (const key of this.oneShotPermits.keys()) {
          if (key.startsWith(`${taskId}:`)) this.oneShotPermits.delete(key);
        }
        const finishedHarnessKey = this.releaseActiveTask(taskId);
        clearInvestigateState(taskId);
        this.ephemeralMediaByTask.delete(taskId);
        this.modelBrain?.releaseTask(taskId);
        const task = this.repository.getTask(taskId);
        if (task && ['delivered', 'accepted', 'rejected', 'cancelled', 'failed'].includes(task.status)) {
          this.setWorkerRuntimeStatus(task, 'idle');
          if (task.threadId) {
            this.emitProgress({
              threadId: task.threadId,
              taskId: task.id,
              ...(task.workerId ? { workerId: task.workerId } : {}),
              title: task.title,
              toolName: 'lifecycle',
              phase: 'lifecycle',
              summary:
                task.status === 'cancelled'
                  ? '已中止'
                  : task.status === 'accepted' || task.status === 'delivered'
                    ? '已完成'
                    : '执行结束',
              ok: task.status === 'accepted' || task.status === 'delivered',
              state:
                task.status === 'cancelled'
                  ? 'aborted'
                  : task.status === 'accepted' || task.status === 'delivered'
                    ? 'completed'
                    : 'failed',
              at: Date.now(),
            });
          }
        }
        // Only force-evict a shared pool if the underlying Session actually closed/faulted,
        // so a single task timeout never tears down concurrent threads sharing the pool.
        if (outcome === 'faulted' && task) {
          const targetKey = finishedHarnessKey ?? this.resolveHarnessPlan(runtimeIdentityFor(task)).harnessKey;
          const entry = this.harnesses.get(targetKey);
          if (entry?.sessionClosed) {
            void this.evictRuntime(targetKey, { force: true });
          }
        }
        const passed = outcome === 'completed' && result?.verdict === 'pass';

        if (task && this.deps.memoryReflector && task.status !== 'cancelled') {
          const traceSteps = this.repository
            .listTrace(taskId, 15)
            .filter((entry) => !entry.ok)
            .map((entry) => `${entry.name}: ${entry.argsDigest}`.slice(0, 120));
          if (passed && (result?.attempts ?? 1) > 1) {
            const detail = traceSteps.length > 0 ? `；曾遇错误：${traceSteps.slice(-2).join(' | ')}` : '';
            this.deps.memoryReflector.recordSignal({
              origin: 'task_recovery',
              threadId: task.threadId,
              taskId: task.id,
              text: `任务「${task.title}」重试 ${result?.attempts} 次后通过验收（${task.brief.slice(0, 100)}）${detail}`,
            });
          } else if (!passed && (task.error || result?.reason)) {
            const errMsg = task.error || result?.reason || outcome;
            const detail = traceSteps.length > 0 ? `；失败轨迹：${traceSteps.slice(-2).join(' | ')}` : '';
            this.deps.memoryReflector.recordSignal({
              origin: 'task_failure',
              threadId: task.threadId,
              taskId: task.id,
              text: `任务「${task.title}」执行失败：${String(errMsg).slice(0, 180)}${detail}`,
            });
          }
        }

        if (!passed && task?.isReview && task.reviewOfTaskId) {
          // The reviewer never produced a verdict: surface it instead of leaving the
          // reviewed task stuck in `review` forever.
          this.repository.setStatus(task.reviewOfTaskId, 'rejected', {
            finishedAt: Date.now(),
            error: `负责人验收未完成（${result?.reason ?? outcome}）`,
          });
          const original = this.repository.getTask(task.reviewOfTaskId);
          if (original) this.emit(original);
        }

        // Last thing, so the status the thread hears about is the settled one.
        // `reportToThread` writes a report into `threads` which already wakes Router via
        // `threads.onReportCreated`; avoid firing a duplicate `wakeRouter()` right after it.
        const reported = this.reportToThread(taskId);
        this.taskResultBlocks.delete(taskId);
        this.ephemeralMediaByTask.delete(taskId);
        if (task?.parentTaskId) notifyChildSettled(task.parentTaskId);
        const reviewReported = task?.reviewOfTaskId ? this.reportToThread(task.reviewOfTaskId) : false;
        if (!reported && !reviewReported && !task?.parentTaskId) {
          this.deps.wakeRouter?.();
        }
      },
    });

    setWorkTaskServices({
      recallMemoryPack:
        this.deps.memoryStore || this.deps.memoryIndex
          ? async (task) => {
              const core = this.deps.memoryStore?.renderWorkerCoreBlock();
              const matched = this.deps.memoryIndex?.recallForWorker(
                `${task.title} ${task.brief}`,
              );
              return {
                ...(core ? { core } : {}),
                playbook: (matched?.playbook ?? []).map(
                  (hit) => `[${hit.sectionTitle}] ${hit.snippet}`,
                ),
                topics: (matched?.topics ?? []).map(
                  (hit) => `[${hit.docTitle} / ${hit.sectionTitle}] ${hit.snippet}`,
                ),
              };
            }
          : undefined,
      /**
       * 原始记录：这条线上的事件、之前的汇报、之前跑过的任务。
       *
       * 这是 E1 的全部意义。以前执行体只看到 `brief = goal`——Router 用自己的话把目标
       * 重写了一遍，执行体拿到的是转述。转述是有损的，而且当 Router 理解偏了，执行体
       * 是唯一有机会发现的人，却手里没有原文。
       *
       * 只给 ID + 摘要：全文留在库里，`recall` 随时能取。
       */
      recallRecords: (task) =>
        task.threadId ? this.recordsOfThread(task.threadId, task.taskId) : [],
      recallFacts: this.deps.facts
        ? async (task) => {
            // 规定挂在**这条线**上；工作台那一层（global）永远都在，它讲的是这个助手
            // 本身该守的规矩。
            const scopes = [
              { type: 'global' as const },
              ...(task.threadId ? [{ type: 'thread' as const, id: task.threadId }] : []),
            ];
            return this.deps.facts!.current(scopes).map((fact) => ({
              statement: fact.statement,
              scopeType: fact.scopeType,
            }));
          }
        : undefined,
      brain: (process.env.OPC_BRAIN_VARIANT ? scriptedBrain : (this.modelBrain ?? scriptedBrain)) as TaskBrain,
      ...(process.env.OPC_BRAIN_VARIANT ? { fallbackBrain: scriptedBrain } : {}),
      repository: this.repository,
      recordDurableStep: (taskId, text) => this.recordDurableStep(taskId, text),
      approvalReport: (taskId) => {
        const task = this.repository.getTaskSummary(taskId);
        if (!task?.threadId) return null;
        return this.threads.listReportsOf(task.threadId, 50).find(
          (report) => report.taskId === taskId && report.kind === 'approval' && report.readAt === null,
        ) ?? null;
      },
      approvalPending: (taskId, reportId) => {
        if (reportId) {
          const report = this.threads.getReport(reportId);
          return report?.kind === 'approval' && report.readAt === null;
        }
        const task = this.repository.getTaskSummary(taskId);
        return task?.threadId
          ? this.threads.listReportsOf(task.threadId, 50)
              .some((report) => report.taskId === taskId && report.kind === 'approval' && report.readAt === null)
          : false;
      },
      onTaskChanged: (taskId) => {
        const task = this.repository.getTask(taskId);
        if (task) this.emit(task);
      },
      network: this.deps.network,
      runtime: this.runtime,
    });

    /**
     * 一个执行体一条队（`ownerQueue.ts`）。
     *
     * 入队时**不**判 `refuseToStart`：它查的是"有没有模型、前置任务完成没有"，
     * 而排队本身可能要等上几分钟，等轮到自己时那个前置可能已经跑完了。判在开跑
     * 那一瞬间才对。
     */
    this.queue = new OwnerQueue({
      run: async (taskId) => {
        if (this.refuseToStart(taskId)) return;
        const task = this.repository.getTask(taskId);
        if (task) {
          const identity = runtimeIdentityFor(task);
          const runtimeKey = identity.runtimeKey;
          const { harnessKey } = this.resolveHarnessPlan(identity);
          if (this.dirtyHarnesses.has(harnessKey) && !this.hasActiveTasksOnHarness(harnessKey)) {
            this.dirtyHarnesses.delete(harnessKey);
            await this.evictRuntime(harnessKey, { force: true });
          }
          this.markTaskActive(taskId, runtimeKey, harnessKey);
          if (task.threadId) {
            this.emitProgress({
              threadId: task.threadId,
              taskId: task.id,
              ...(task.workerId ? { workerId: task.workerId } : {}),
              title: task.title,
              toolName: 'lifecycle',
              phase: 'lifecycle',
              summary: task.turnMode === 'append' ? '正在基于现有成果追加修改…' : task.turnMode === 'pivot' ? '已转向，正在重新执行…' : '开始执行…',
              ok: null,
              state: 'running',
              at: Date.now(),
            });
          }
        }
        return this.runner.run(taskId);
      },
      onError: (taskId, error) => {
        if (this.deps.desktop) void this.deps.desktop.disposeTask(taskId);
        this.releaseActiveTask(taskId);
        // 记账这一步本身可能失败（库已经关了、盘满了），而它失败不该再抛一次：
        // 一次没记上的失败会以 unhandled rejection 结束整个进程，而真正的问题是
        // 原来那个 error——它就在下面这行里。
        try {
          this.repository.addStep(
            taskId,
            `启动失败：${error instanceof Error ? error.message : String(error)}`,
          );
          this.repository.setStatus(taskId, 'failed', { finishedAt: Date.now(), error: String(error) });
          const failed = this.repository.getTask(taskId);
          if (failed) {
            // `runner.run()` marks the worker running before opening its harness.
            // If that bootstrap throws, there is no durable `onFinished` callback
            // to return the roster to idle, so settle it here with the task row.
            this.setWorkerRuntimeStatus(failed, 'idle');
            this.emit(failed);
          }
        } catch (recordError) {
          console.error('记失败这一步也失败了', recordError);
        }
        console.error('task run failed', error);
        // 任务跑挂是 Watchdog 最该知道的一类事：它现在能从库里读到，
        // 而不是只能从某一行日志里被偶然发现。
        this.deps.faults?.recordSafely({
          kind: 'work.run_failed',
          severity: 'error',
          subjectType: 'task',
          subjectId: taskId,
          summary: `任务启动/运行失败：${messageOf(error)}`,
          detail: { taskId },
        });
      },
    });
    this.harnessSweepTimer = setInterval(() => {
      void this.sweepIdleHarnesses();
    }, WorkService.HARNESS_SWEEP_INTERVAL_MS);
    this.harnessSweepTimer.unref?.();
  }

  listTasks = (limit?: number): WorkTask[] => this.repository.listTasks(limit);

  /** 未结束的活：Watchdog 每分钟体检一次的对象。 */
  listPending = (): WorkTask[] => this.repository.listPending();

  /** Everything, newest first — the issue list needs the whole set, not a page. */
  listAllTasks = (limit = 500): WorkTask[] => this.repository.listTasks(limit);

  /** One-time backfill for rows created before issue keys existed. */
  backfillIssueKeys = (): number => this.repository.ensureIssueKeys();

  linkTasks = (fromId: string, toId: string, type: LinkType = 'blocks'): WorkTask => {
    this.repository.link(fromId, toId, type);
    return this.repository.getTask(toId) as WorkTask;
  };

  unlinkTasks = (fromId: string, toId: string, type: LinkType = 'blocks'): WorkTask => {
    this.repository.unlink(fromId, toId, type);
    return this.repository.getTask(toId) as WorkTask;
  };

  /** Edits the issue fields you owns (priority / labels / due date). */
  setIssueMeta = (
    taskId: string,
    patch: { priority?: WorkTask['priority']; labels?: string[]; dueAt?: number | null },
  ): WorkTask => {
    this.repository.setIssueMeta(taskId, patch);
    const updated = this.repository.getTask(taskId) as WorkTask;
    this.emit(updated);
    return updated;
  };

  getTask = (taskId: string): WorkTask | undefined => this.repository.getTask(taskId);

  listSubtasks = (taskId: string): WorkTask[] => this.repository.listChildren(taskId);

  /**
   * 动作流（`09-worker-spec.md` W6）。
   *
   * 界面与 `recall task:<id>` 读它；**Router 的调度不读**——过程进 Router 的输入，
   * 就等于让 Router 变成日志消费者。默认 40 条够答"它现在在干什么"。
   */
  listTrace = (taskId: string, limit = 40): TaskTrace[] =>
    this.repository.listTrace(taskId, limit);

  listReviews = (taskId: string): WorkTask[] => this.repository.listReviews(taskId);

  /**
   * Third and last acceptance: you. Only a task the system and the manager
   * both passed can be signed off, so you is judging a finished deliverable.
   */
  userDecision = (taskId: string, decision: 'approve' | 'reject', reason?: string): WorkTask => {
    const task = this.repository.getTask(taskId);
    if (!task) throw new Error('任务不存在');
    if (task.status !== 'accepted') throw new Error(`当前状态不能终审：${task.status}`);

    const approve = decision === 'approve';
    const note = reason?.trim() || (approve ? '你确认交付' : '你否决');
    this.repository.addAcceptance(
      taskId,
      {
        verdict: approve ? 'pass' : 'fail',
        reason: `你终审：${note}`,
        evidence: { command: [USER_ID, decision], exitCode: approve ? 0 : 1, stdoutTail: note, stderrTail: '', durationMs: 0 },
      },
      USER_ID,
    );
    this.repository.setStatus(taskId, approve ? 'delivered' : 'rejected', {
      finishedAt: Date.now(),
      error: approve ? null : `你否决：${note}`,
    });
    const updated = this.repository.getTask(taskId) as WorkTask;
    this.emit(updated);
    // You just settled it: the line of work hears the final answer, not the
    // interim "awaiting sign-off" one.
    this.reportedThreads.delete(taskId);
    this.reportToThread(taskId);
    return updated;
  };

  /**
   * 你在活还没干完时改方向（§8.2「随时介入」在双层架构里的落点）。
   *
   * 两件事一起做，因为它们覆盖的是两个不同的时刻：
   *
   * - **正在跑**的活：把话插进它的会话（pi 的 inbox，`steer` 模式，下一个 boundary
   *   生效），这一轮就能看到；
   * - **还没开跑 / 要重试**的活：写进 `task.steering`。`produce` 每次尝试都重新读
   *   任务，所以下一轮一定带上。
   *
   * 两条都覆盖不到的情形只有一种：这条线上的活已经到终态。那时该做的是开一条新线，
   * 而不是改一条已经收尾的线——所以这里如实拒绝，让 Router 去 open_line。
   */
  steerThread = async (
    threadId: string,
    note: string,
    options?: {
      updatedObjective?: string;
      delivery?: TaskContract['delivery'];
      expectedFiles?: TaskContract['expectedFiles'];
      attachments?: ChatAttachmentRef[];
    },
  ): Promise<{ ok: boolean; reason?: string; live: number; queued: number; continuedTaskId?: string }> => {
    const text = note.trim();
    if (!text) return { ok: false, reason: '改方向总得说清楚改什么', live: 0, queued: 0 };

    const thread = this.threads.getThread(threadId);
    if (!thread) return { ok: false, reason: `未知工作线：${threadId}`, live: 0, queued: 0 };

    const open = this.repository.listPending().filter((task) => task.threadId === threadId);
    if (open.length === 0) {
      const latest = this.repository.latestForThread(threadId);
      if (latest && latest.status !== 'review') {
        // Living Worker: steering a recently finished/warm thread seamlessly continues in the same workspace & context.
        const continued = await this.continueThread({
          threadId,
          instruction: options?.updatedObjective?.trim() || text,
          mode: 'append',
          ...(options?.delivery ? { delivery: options.delivery } : {}),
          ...(options?.expectedFiles ? { expectedFiles: options.expectedFiles } : {}),
          ...(options?.attachments?.length ? { attachments: options.attachments } : {}),
        });
        if (continued.ok) {
          return { ok: true, live: 0, queued: 1, ...(continued.taskId ? { continuedTaskId: continued.taskId } : {}) };
        }
        return { ok: false, reason: continued.reason, live: 0, queued: 0 };
      }
      const reason =
        latest && latest.status === 'review'
          ? `这条线上的活正在等验收（${latest.status}）：要改方向就让它重做，别在验收里改`
          : '这条线上还没有任务：先开一条线，再改它的方向';
      return { ok: false, reason, live: 0, queued: 0 };
    }

    // 中途改方向同样是"原来的方向错了"的直接证据——交由 MemoryReflector 异步去重消化。
    this.deps.memoryReflector?.recordSignal({ origin: 'steering', threadId, text });
    const nextGoal = options?.updatedObjective?.trim()
      ? options.updatedObjective.trim()
      : `${thread.livingGoal || thread.goal}\n[追加/改方向] ${text}`;
    this.threads.updateGoal(threadId, nextGoal);

    let live = 0;
    for (const task of open) {
      let effectiveNote = text;
      const incomingAttachments = options?.attachments ?? [];
      let mergedAttachments: ChatAttachmentRef[] | undefined;

      if (incomingAttachments.length > 0) {
        const workspaceDir = path.resolve(this.deps.paths.workspaceDir, task.workspaceRelPath);
        const { staged, missing } = stageAttachmentsToWorkspace(workspaceDir, incomingAttachments);
        const relativeStaged = staged.map((attachment) => ({
          ...attachment,
          path: path.relative(workspaceDir, attachment.path).replaceAll('\\', '/'),
        }));
        mergedAttachments = mergeAttachments(contractOf(task).attachments, relativeStaged);
        if (staged.length > 0) {
          const listing = relativeStaged.map((a) => `${a.name} -> ${a.path}`).join('；');
          effectiveNote += `\n[新附件已复制到工作区 inputs/，请直接用工作区相对路径读取：${listing}]`;
        }
        if (missing.length > 0) {
          const failed = missing.map((m) => `${m.name}（${m.reason}）`).join('；');
          effectiveNote += `\n[部分附件未能复制到工作区：${failed}]`;
        }
      }

      if (options?.updatedObjective || options?.delivery || options?.expectedFiles || mergedAttachments) {
        this.repository.updateContract(task.id, {
          ...(options?.updatedObjective ? { objective: options.updatedObjective } : {}),
          ...(options?.delivery ? { delivery: options.delivery } : {}),
          ...(options?.expectedFiles ? { expectedFiles: options.expectedFiles } : {}),
          ...(mergedAttachments ? { attachments: mergedAttachments } : {}),
        });
      }
      this.repository.addSteering(task.id, effectiveNote);
      // 时间线上留一行：你会想知道这句话到底有没有被带到。
      this.repository.addStep(task.id, `你改方向：${effectiveNote}`);
      if (this.modelBrain && (await this.modelBrain.interject(task.id, effectiveNote))) live += 1;
    }
    this.threads.touch(threadId);
    return { ok: true, live, queued: open.length - live };
  };

  /**
   * Immediately aborts all running or queued tasks on a thread.
   * When `pruneFailedTurn` is true, non-destructively removes the aborted turn's entries
   * from the Living Worker's persistent conversation via pi-durable ContextEdit.
   */
  abortThread = async (
    threadId: string,
    reason = '用户中止',
    options: { closeThread?: boolean; pruneFailedTurn?: boolean } = {},
  ): Promise<{ ok: boolean; abortedTasks: number; reason?: string }> => {
    const thread = this.threads.getThread(threadId);
    if (!thread) return { ok: false, abortedTasks: 0, reason: `未知工作线：${threadId}` };

    const pending = this.repository.listPending().filter((task) => task.threadId === threadId);
    for (const [reportId, takeover] of [...this.pendingTakeovers.entries()]) {
      if (takeover.threadId !== threadId) continue;
      clearTimeout(takeover.timer);
      takeover.cleanupAbort?.();
      this.pendingTakeovers.delete(reportId);
      this.threads.markReportRead(reportId);
      this.deps.onApprovalResolved?.(reportId, 'denied');
      takeover.resolve({ completed: false, note: `任务已中止：${reason}` });
    }
    for (const [reportId, approval] of [...this.pendingToolApprovals.entries()]) {
      if (approval.threadId !== threadId) continue;
      clearTimeout(approval.timer);
      approval.cleanupAbort?.();
      this.pendingToolApprovals.delete(reportId);
      this.threads.markReportRead(reportId);
      this.deps.onApprovalResolved?.(reportId, 'denied');
      for (const resolve of approval.resolvers) {
        resolve(false);
      }
    }
    let abortedTasks = 0;

    for (const task of pending) {
      const identity = runtimeIdentityFor(task);
      const removedFromQueue = this.queue.cancelQueued(identity.runtimeKey, task.id);
      if (removedFromQueue) {
        this.repository.addStep(task.id, `已取消排队：${reason}`);
        this.repository.setStatus(task.id, 'cancelled', {
          finishedAt: Date.now(),
          error: reason,
          errorKind: 'cancelled',
        });
        const cancelled = this.repository.getTask(task.id);
        if (cancelled) {
          this.setWorkerRuntimeStatus(cancelled, 'idle');
          this.emit(cancelled);
        }
        this.emitProgress({
          threadId,
          taskId: task.id,
          ...(task.workerId ? { workerId: task.workerId } : {}),
          title: task.title,
          toolName: 'lifecycle',
          summary: `已中止：${reason}`,
          ok: null,
          state: 'aborted',
          at: Date.now(),
        });
        abortedTasks += 1;
        continue;
      }

      // Live running task: mark cancelled first so produce() never falls back to fallbackBrain.
      this.repository.addStep(task.id, `正在中止：${reason}`);
      this.repository.setStatus(task.id, 'cancelled', {
        finishedAt: Date.now(),
        error: reason,
        errorKind: 'cancelled',
      });
      await this.modelBrain?.abortLive(task.id).catch(() => undefined);
      await this.runner.abort(task.id).catch(() => undefined);
      if (this.queue.isRunning(task.id)) {
        await Promise.race([
          this.queue.whenDone(task.id),
          new Promise<void>((resolve) => setTimeout(resolve, 2_500)),
        ]);
      }

      if (options.pruneFailedTurn && task.workerId && this.modelBrain) {
        const worker = this.threads.getWorker(task.workerId);
        if (worker?.conversationId) {
          const checkpoint = task.checkpointEntryId ?? worker.lastCleanEntryId ?? null;
          await this.modelBrain
            .pruneAfterCheckpoint(identity, worker.conversationId, checkpoint, reason)
            .catch(() => undefined);
        }
      }

      const updated = this.repository.getTask(task.id);
      if (updated) {
        this.setWorkerRuntimeStatus(updated, 'idle');
        this.emit(updated);
      }
      this.emitProgress({
        threadId,
        taskId: task.id,
        ...(task.workerId ? { workerId: task.workerId } : {}),
        title: task.title,
        toolName: 'lifecycle',
        phase: 'lifecycle',
        summary: `已中止：${reason}`,
        ok: null,
        state: 'aborted',
        at: Date.now(),
      });
      abortedTasks += 1;
    }

    if (options.closeThread) {
      this.threads.setState(threadId, 'done');
    } else if (thread.state === 'running' || thread.state === 'waiting') {
      this.threads.setState(threadId, 'open');
    }

    if (reason.trim() && !['用户中止', '用户点击停止'].includes(reason.trim()) && !reason.startsWith('转向：')) {
      this.deps.memoryReflector?.recordSignal({ origin: 'abort', threadId, text: reason.trim() });
    }

    return { ok: true, abortedTasks };
  };

  /** Aborts every currently running/queued thread (wired to the UI Stop button). */
  abortActiveThreads = async (reason = '用户点击停止'): Promise<{ abortedThreads: number; abortedTasks: number }> => {
    const threadIds = new Set<string>();
    for (const task of this.repository.listPending()) {
      if (task.threadId) threadIds.add(task.threadId);
    }
    let abortedTasks = 0;
    for (const threadId of threadIds) {
      const result = await this.abortThread(threadId, reason, { closeThread: false, pruneFailedTurn: true });
      abortedTasks += result.abortedTasks;
    }
    return { abortedThreads: threadIds.size, abortedTasks };
  };

  /**
   * Continues work on an existing thread in the SAME workspace and persistent Living Worker
   * conversation (`mode: 'append'` for incremental additions; `mode: 'pivot'` to abort the
   * wrong direction, prune the dead turn, and continue cleanly).
   */
  continueThread = async (input: {
    threadId: string;
    instruction: string;
    mode: 'append' | 'pivot';
    delivery?: TaskContract['delivery'];
    expectedFiles?: TaskContract['expectedFiles'];
    acceptance?: TaskContract['acceptance'];
    attachments?: ChatAttachmentRef[];
  }): Promise<
    | { ok: true; threadId: string; taskId: string | null; workerId?: string; mode: 'append' | 'pivot' | 'steered' }
    | { ok: false; reason: string }
  > => {
    const instruction = input.instruction.trim();
    if (!instruction) return { ok: false, reason: '追加/转向指令不能为空' };

    const thread = this.threads.getThread(input.threadId);
    if (!thread) return { ok: false, reason: `未知工作线：${input.threadId}` };

    const pending = this.repository.listPending().filter((task) => task.threadId === input.threadId);
    if (pending.length > 0 && input.mode === 'append') {
      const steered = await this.steerThread(input.threadId, instruction, {
        updatedObjective: instruction,
        ...(input.delivery ? { delivery: input.delivery } : {}),
        ...(input.expectedFiles ? { expectedFiles: input.expectedFiles } : {}),
        ...(input.attachments?.length ? { attachments: input.attachments } : {}),
      });
      if (!steered.ok) return { ok: false, reason: steered.reason ?? '注入增量要求失败' };
      return {
        ok: true,
        threadId: input.threadId,
        taskId: pending[0]?.id ?? null,
        workerId: pending[0]?.workerId,
        mode: 'steered',
      };
    }

    if (pending.length > 0 && input.mode === 'pivot') {
      await this.abortThread(input.threadId, `转向：${instruction.slice(0, 80)}`, {
        closeThread: false,
        pruneFailedTurn: true,
      });
    }

    if (input.mode === 'pivot') {
      this.deps.memoryReflector?.recordSignal({
        origin: 'pivot',
        threadId: input.threadId,
        text: instruction,
      });
    }

    const latest = this.repository.latestForThread(input.threadId);
    let worker =
      this.threads.listWorkers(input.threadId)[0] ??
      this.threads.listWorkersIncludingRetired(input.threadId)[0] ??
      null;
    if (worker && worker.status === 'retired') {
      worker = this.threads.reviveWorker(worker.id);
    }
    if (!worker) {
      const fallbackOwner =
        latest?.assigneeId ??
        this.threads.listTemplateWorkers()[0]?.id ??
        this.threads.listAllWorkers()[0]?.id;
      if (!fallbackOwner) return { ok: false, reason: '没有可用的执行体可以续跑这条线' };
      worker = this.ensureWorker(input.threadId, fallbackOwner);
    }

    this.threads.subscribe(input.threadId, worker.id);
    const hasAcceptedHistory = this.repository
      .listByThread(input.threadId, 20)
      .some((entry) => entry.status === 'accepted');
    let effectiveTurnMode: 'initial' | 'append' | 'pivot' = input.mode;
    const latestFailed =
      latest && (latest.status === 'failed' || latest.status === 'cancelled' || latest.status === 'rejected');

    if (latestFailed) {
      if (hasAcceptedHistory && worker.conversationId && this.modelBrain) {
        const pruneFrom = latest.checkpointEntryId ?? worker.lastCleanEntryId ?? null;
        if (pruneFrom != null) {
          await this.modelBrain
            .pruneAfterCheckpoint(
              { runtimeKey: worker.id, ownerId: worker.ownerId ?? worker.id },
              worker.conversationId,
              pruneFrom,
              '清理上一轮未成功尝试',
            )
            .catch(() => undefined);
        }
      } else {
        // No accepted turn yet: clear the polluted conversation so the retry starts clean in the same workspace.
        this.threads.setWorkerConversation(worker.id, null, null);
        worker = this.threads.getWorker(worker.id) ?? worker;
        effectiveTurnMode = 'initial';
      }
    } else if (input.mode === 'pivot' && pending.length === 0 && !hasAcceptedHistory) {
      this.threads.setWorkerConversation(worker.id, null, null);
      worker = this.threads.getWorker(worker.id) ?? worker;
      effectiveTurnMode = 'initial';
    }

    const evolvedGoal =
      effectiveTurnMode === 'pivot' || effectiveTurnMode === 'initial'
        ? instruction
        : `${thread.livingGoal || thread.goal}\n[追加] ${instruction}`;
    this.threads.updateGoal(input.threadId, evolvedGoal);

    const baseContract = latest ? contractOf(latest) : { objective: thread.goal, delivery: 'text' as const };
    // Follow-up turns default to `'text'` unless explicitly requesting files—never silently
    // inherit a previous turn's file deliverable mode onto a conversational follow-up.
    const nextDelivery: TaskContract['delivery'] = input.delivery ?? 'text';
    const mergedAttachments = mergeAttachments(baseContract.attachments, input.attachments);
    const nextContract: TaskContract = {
      objective: instruction,
      delivery: nextDelivery,
      ...(nextDelivery === 'files' && input.expectedFiles?.length
        ? { expectedFiles: input.expectedFiles }
        : {}),
      ...(mergedAttachments.length > 0 ? { attachments: mergedAttachments } : {}),
      ...(input.acceptance ? { acceptance: input.acceptance } : {}),
    };

    const created = this.createTask({
      title: thread.title,
      contract: nextContract,
      assigneeId: worker.ownerId ?? worker.id,
      workerId: worker.id,
      threadId: input.threadId,
      turnMode: effectiveTurnMode,
      estTokens: latest?.estTokens ?? 20_000,
      acceptanceCommand: input.acceptance?.command ?? latest?.acceptanceCommand ?? [],
      acceptanceTemplate: input.acceptance?.template ?? latest?.acceptanceTemplate ?? 'http-ok',
    });
    if (!created.ok) return { ok: false, reason: created.error.message };

    this.threads.setState(input.threadId, 'running');
    this.runTask(created.task.id);
    return {
      ok: true,
      threadId: input.threadId,
      taskId: created.task.id,
      workerId: worker.id,
      mode: input.mode,
    };
  };

  /**
   * 它要做一件可能造成后果的事（M3）。
   *
   * 和 `escalateFor` 是同一张桌子上的两句话，但不是同一句：那个问的是"我该怎么做"，
   * 这个问的是"我能不能做"。所以它落 `kind: 'approval'`，收件动词是**允许 / 不允许**，
   * 而不是回答一句话。
   *
   * 等级一律 `decide`：拦住一次已经够贵了（它得换个做法或者停在那儿），再降级就等于
   * 让人永远看不到自己被拦住过。
   */
  askForApproval = (input: {
    taskId: string;
    tool: string;
    title: string;
    browser?: {
      action: string;
      kind?: 'login' | 'captcha' | 'registration' | 'payment' | 'other';
      url?: string;
      preview?: string;
      instructions?: string;
      sessionId?: string;
      screenshot?: { taskId: string; relPath: string };
      screenshotSelector?: string;
    };
    desktop?: DesktopApprovalMetadata;
    douyin?: DouyinApprovalMetadata;
    shell?: { command: string; cwd?: string };
    mcp?: McpApprovalMetadata;
  }): void => {
    const task = this.repository.getTask(input.taskId);
    if (!task?.threadId) return;
    const enrichedMcp = input.mcp ? { ...input.mcp, taskTitle: task.title } : undefined;
    const displayTitle = enrichedMcp
      ? `${enrichedMcp.serviceTitle} · ${enrichedMcp.toolTitle || enrichedMcp.toolName}`
      : input.title;
    this.repository.addStep(task.id, `等待确认：${displayTitle}`);

    // 同一件活、同一个工具只问一次：问第二遍是噪音（和 escalate 那条规则同一个理由）。
    // 按 `subject` 判，不按标题：标题是写给人看的那句话。
    const already = this.threads.pendingApproval(task.id, input.tool);
    if (already) return;

    const bodyLines = input.shell
      ? [
          `命令：${input.shell.command.length > 260 ? `${input.shell.command.slice(0, 260)}…` : input.shell.command}`,
          ...(input.shell.cwd ? [`工作区：${input.shell.cwd}`] : []),
          `（${task.title} · ${task.id}）`,
          'Windows 暂不支持系统级容器沙箱；允许后将在工作区内本机执行（也可在「设置 → 运行时」调整策略）。',
        ]
      : enrichedMcp
        ? [
            enrichedMcp.toolDescription || `请求调用「${enrichedMcp.serviceTitle}」的外部操作工具，确认后将执行。`,
            ...(enrichedMcp.args && enrichedMcp.args.length > 0
              ? [`参数：${enrichedMcp.args.slice(0, 3).map((item) => `${item.key}=${item.value}`).join(' · ')}`]
              : []),
            `来自任务：${task.title}`,
          ]
        : input.douyin
          ? [
              input.douyin.dryRunOutput || `请求执行抖音操作「${displayTitle}」，确认后仅对本次生效。`,
              `来自任务：${task.title}`,
            ]
          : [
              `请求执行「${displayTitle}」操作，确认后仅对当前任务生效。`,
              `来自任务：${task.title}`,
            ];

    const report = this.threads.addReport({
      threadId: task.threadId,
      // The report is retained for audit and card recovery, but approvals are
      // delivered through the Router chat instead of the attention queue.
      level: 'silent',
      title: enrichedMcp ? displayTitle : `要你点头：${input.title}`,
      body: bodyLines.join('\n'),
      taskId: task.id,
      // 放行要落回到**这个工具**上，所以它必须是一列，不是标题里的一段话。
      subject: input.tool,
      kind: 'approval',
    });
    this.threads.setState(task.threadId, 'waiting');
    try {
      this.deps.onApprovalCard?.({
        report,
        task,
        tool: input.tool,
        ...(input.browser ? { browser: input.browser } : {}),
        ...(input.desktop ? { desktop: input.desktop } : {}),
        ...(input.douyin ? { douyin: input.douyin } : {}),
        ...(input.shell ? { shell: input.shell } : {}),
        ...(enrichedMcp ? { mcp: enrichedMcp } : {}),
      });
    } catch (error) {
      // A renderer/chat delivery problem must not turn a valid approval pause
      // into a failed task. The report remains available for recovery.
      console.warn('approval card delivery failed', error);
    }
    const updated = this.repository.getTask(task.id);
    if (updated) this.emit(updated);
  };

  /**
   * Pauses a browser tool call while the user completes login, QR scan, CAPTCHA,
   * registration, or confirmation in the real visible browser window.
   */
  /** Consumes an existing task-wide or one-shot permit for a guarded tool call. */
  private consumeToolPermit(taskId: string, tool: string): boolean {
    if (this.repository.hasMcpPermit(taskId, tool)) return true;
    const oneShotKey = `${taskId}:${tool}`;
    const remaining = this.oneShotPermits.get(oneShotKey) ?? 0;
    if (remaining <= 0) return false;
    if (remaining === 1) this.oneShotPermits.delete(oneShotKey);
    else this.oneShotPermits.set(oneShotKey, remaining - 1);
    return true;
  }

  /**
   * Suspends a gated tool call (browser, desktop, douyin, Windows bash, or MCP)
   * until the user approves/denies the card, supporting once/task/always permits
   * and abort cancellation without wasting extra Worker LLM rounds.
   */
  requestToolApproval = async (input: {
    taskId: string;
    tool: string;
    title: string;
    browser?: NonNullable<WorkServiceDeps['onApprovalCard']> extends (arg: infer T) => void ? T extends { browser?: infer B } ? B : never : never;
    desktop?: DesktopApprovalMetadata;
    douyin?: DouyinApprovalMetadata;
    shell?: { command: string; cwd?: string };
    mcp?: McpApprovalMetadata;
    alwaysAsk?: boolean;
    signal?: AbortSignal;
  }): Promise<boolean> => {
    if (!input.alwaysAsk && this.consumeToolPermit(input.taskId, input.tool)) return true;
    if (input.signal?.aborted) return false;

    const task = this.repository.getTask(input.taskId);
    if (!task?.threadId) return false;

    this.askForApproval({
      taskId: input.taskId,
      tool: input.tool,
      title: input.title,
      ...(input.browser ? { browser: input.browser } : {}),
      ...(input.desktop ? { desktop: input.desktop } : {}),
      ...(input.douyin ? { douyin: input.douyin } : {}),
      ...(input.shell ? { shell: input.shell } : {}),
      ...(input.mcp ? { mcp: input.mcp } : {}),
    });

    const report = this.threads.pendingApproval(task.id, input.tool);
    if (!report) return false;

    return new Promise<boolean>((resolve) => {
      let settled = false;
      const settle = (allowed: boolean) => {
        if (settled) return;
        settled = true;
        resolve(allowed);
      };

      const existing = this.pendingToolApprovals.get(report.id);
      if (existing) {
        existing.resolvers.push(settle);
        return;
      }

      const finishAll = (allowed: boolean) => {
        const entry = this.pendingToolApprovals.get(report.id);
        if (!entry) return;
        clearTimeout(entry.timer);
        entry.cleanupAbort?.();
        this.pendingToolApprovals.delete(report.id);
        for (const cb of entry.resolvers) {
          cb(allowed);
        }
      };

      const timer = setTimeout(() => {
        this.threads.markReportRead(report.id);
        this.deps.onApprovalResolved?.(report.id, 'denied');
        this.repository.addStep(task.id, `审批等待超时：${input.title}`);
        if (task.threadId) this.threads.setState(task.threadId, 'running');
        finishAll(false);
      }, 10 * 60_000);
      timer.unref?.();

      const onAbort = () => {
        this.threads.markReportRead(report.id);
        this.deps.onApprovalResolved?.(report.id, 'denied');
        finishAll(false);
      };
      if (input.signal) {
        input.signal.addEventListener('abort', onAbort, { once: true });
      }

      this.pendingToolApprovals.set(report.id, {
        taskId: task.id,
        threadId: task.threadId!,
        tool: input.tool,
        resolvers: [settle],
        timer,
        ...(input.signal
          ? {
              cleanupAbort: () => input.signal?.removeEventListener('abort', onAbort),
            }
          : {}),
      });
    });
  };

  /**
   * Pauses a browser or desktop tool call while the user completes login, QR scan,
   * CAPTCHA, confirmation, or payment in the real window.
   */
  private requestTakeoverApproval(input: {
    taskId: string;
    subject: 'browser_takeover' | 'desktop_takeover' | 'douyin_takeover';
    tool: string;
    label: string;
    stepPrefix: string;
    titlePrefix: string;
    title: string;
    instructions: string;
    timeoutNote: string;
    browser?: NonNullable<WorkServiceDeps['onApprovalCard']> extends (arg: infer T) => void ? T extends { browser?: infer B } ? B : never : never;
    desktop?: DesktopApprovalMetadata;
    douyin?: DouyinApprovalMetadata;
    signal?: AbortSignal;
    autoComplete?: (signal: AbortSignal) => Promise<{ completed: boolean; note?: string } | null>;
  }): Promise<{ completed: boolean; note?: string }> {
    const task = this.repository.getTask(input.taskId);
    if (!task?.threadId) {
      return Promise.resolve({ completed: false, note: '当前任务无有效工作线，无法发起人工接管' });
    }
    if (input.signal?.aborted) {
      return Promise.resolve({ completed: false, note: '任务已中止' });
    }

    this.repository.addStep(task.id, `${input.stepPrefix}：${input.title}`);
    const report = this.threads.addReport({
      threadId: task.threadId,
      level: 'silent',
      title: `${input.titlePrefix}：${input.title}`,
      body: input.instructions,
      taskId: task.id,
      subject: input.subject,
      kind: 'approval',
    });
    this.threads.setState(task.threadId, 'waiting');
    const updated = this.repository.getTask(task.id);
    if (updated) this.emit(updated);

    try {
      this.deps.onApprovalCard?.({
        report,
        task,
        tool: input.tool,
        ...(input.browser ? { browser: input.browser } : {}),
        ...(input.desktop ? { desktop: input.desktop } : {}),
        ...(input.douyin ? { douyin: input.douyin } : {}),
      });
    } catch (error) {
      console.warn(`${input.label} takeover card delivery failed`, error);
    }

    return new Promise((resolve) => {
      let settled = false;
      const watchAbort = input.autoComplete ? new AbortController() : undefined;
      const finish = (outcome: { completed: boolean; note?: string }) => {
        if (settled) return;
        settled = true;
        const entry = this.pendingTakeovers.get(report.id);
        if (entry) {
          clearTimeout(entry.timer);
          entry.cleanupAbort?.();
          this.pendingTakeovers.delete(report.id);
        } else {
          watchAbort?.abort();
        }
        resolve(outcome);
      };

      const timer = setTimeout(() => {
        this.threads.markReportRead(report.id);
        this.deps.onApprovalResolved?.(report.id, 'denied');
        this.repository.addStep(task.id, `${input.label}等待超时`);
        if (task.threadId) this.threads.setState(task.threadId, 'running');
        finish({ completed: false, note: input.timeoutNote });
      }, 10 * 60_000);
      timer.unref?.();

      const onAbort = () => {
        this.threads.markReportRead(report.id);
        this.deps.onApprovalResolved?.(report.id, 'denied');
        finish({ completed: false, note: '任务已中止' });
      };
      if (input.signal) {
        input.signal.addEventListener('abort', onAbort, { once: true });
      }

      const cleanupAbort = () => {
        if (input.signal) input.signal.removeEventListener('abort', onAbort);
        watchAbort?.abort();
      };

      this.pendingTakeovers.set(report.id, {
        taskId: task.id,
        threadId: task.threadId!,
        resolve: finish,
        timer,
        cleanupAbort,
      });

      if (input.autoComplete && watchAbort) {
        void input
          .autoComplete(watchAbort.signal)
          .then((outcome) => {
            if (!outcome || watchAbort.signal.aborted) return;
            const entry = this.pendingTakeovers.get(report.id);
            if (!entry) return;
            this.threads.markReportRead(report.id);
            this.deps.onApprovalResolved?.(report.id, outcome.completed ? 'allowed' : 'denied');
            this.repository.addStep(
              task.id,
              outcome.completed ? `已完成${input.label}` : `已取消${input.label}`,
            );
            if (task.threadId) this.threads.setState(task.threadId, 'running');
            const refreshed = this.repository.getTask(task.id);
            if (refreshed) this.emit(refreshed);
            finish(outcome);
          })
          .catch(() => undefined);
      }
    });
  }

  requestBrowserTakeover = (input: {
    taskId: string;
    title: string;
    instructions: string;
    kind: 'login' | 'captcha' | 'registration' | 'payment' | 'other';
    url?: string;
    sessionId?: string;
    screenshot?: { taskId: string; relPath: string };
    screenshotSelector?: string;
    signal?: AbortSignal;
  }): Promise<{ completed: boolean; note?: string }> =>
    this.requestTakeoverApproval({
      taskId: input.taskId,
      subject: 'browser_takeover',
      tool: 'browser_request_takeover',
      label: '浏览器接管',
      stepPrefix: '等待你接管浏览器',
      titlePrefix: '需要你接管浏览器',
      title: input.title,
      instructions: input.instructions,
      timeoutNote: '等待用户在浏览器中完成操作超时（10 分钟）',
      ...(input.signal ? { signal: input.signal } : {}),
      browser: {
        action: 'takeover',
        kind: input.kind,
        ...(input.url ? { url: input.url } : {}),
        instructions: input.instructions,
        ...(input.sessionId ? { sessionId: input.sessionId } : {}),
        ...(input.screenshot ? { screenshot: input.screenshot } : {}),
        ...(input.screenshotSelector ? { screenshotSelector: input.screenshotSelector } : {}),
      },
    });

  requestDesktopTakeover = (input: {
    taskId: string;
    title: string;
    instructions: string;
    kind: 'login' | 'captcha' | 'confirm' | 'payment' | 'other';
    appId?: string;
    windowId?: string;
    sessionId?: string;
    screenshot?: { taskId: string; relPath: string };
    signal?: AbortSignal;
  }): Promise<{ completed: boolean; note?: string }> =>
    this.requestTakeoverApproval({
      taskId: input.taskId,
      subject: 'desktop_takeover',
      tool: 'desktop_request_takeover',
      label: '桌面接管',
      stepPrefix: '等待你接管桌面应用',
      titlePrefix: '需要你接管桌面应用',
      title: input.title,
      instructions: input.instructions,
      timeoutNote: '等待用户在桌面应用中完成操作超时（10 分钟）',
      ...(input.signal ? { signal: input.signal } : {}),
      desktop: {
        action: 'takeover',
        kind: input.kind,
        ...(input.appId ? { appId: input.appId } : {}),
        ...(input.windowId ? { windowId: input.windowId } : {}),
        instructions: input.instructions,
        ...(input.sessionId ? { sessionId: input.sessionId } : {}),
        ...(input.screenshot ? { screenshot: input.screenshot } : {}),
      },
    });

  requestDouyinTakeover = (input: {
    taskId: string;
    title: string;
    instructions: string;
    qrImage?: { taskId: string; relPath: string };
    verificationUrl?: string;
    expiresAt?: string;
    retryAfterSeconds?: number;
    signal?: AbortSignal;
    autoComplete?: (signal: AbortSignal) => Promise<{ completed: boolean; note?: string } | null>;
  }): Promise<{ completed: boolean; note?: string }> =>
    this.requestTakeoverApproval({
      taskId: input.taskId,
      subject: 'douyin_takeover',
      tool: 'douyin_auth_login',
      label: '抖音扫码登录',
      stepPrefix: '等待你扫码登录抖音',
      titlePrefix: '需要你扫码登录抖音',
      title: input.title,
      instructions: input.instructions,
      timeoutNote: '等待用户在抖音 App 扫码授权超时（10 分钟）',
      ...(input.signal ? { signal: input.signal } : {}),
      ...(input.autoComplete ? { autoComplete: input.autoComplete } : {}),
      douyin: {
        action: 'takeover',
        kind: 'login',
        instructions: input.instructions,
        ...(input.qrImage ? { qrImage: input.qrImage } : {}),
        ...(input.verificationUrl ? { verificationUrl: input.verificationUrl } : {}),
        ...(input.expiresAt ? { expiresAt: input.expiresAt } : {}),
        ...(input.retryAfterSeconds ? { retryAfterSeconds: input.retryAfterSeconds } : {}),
      },
    });

  /**
   * 回答执行体的请示（W3）。
   *
   * 在这之前它没有收件动词：请示落到队列里，和"活干完了请你验收"长得一模一样，而你能
   * 按的只有**认可**（把活标成通过）和**返工**（重开一件活）。两个都回答不了一句问句。
   *
   * 回答必须回到**问它的那件活**上，而且要覆盖两种时刻：
   *
   * - 还在跑：插进它正在跑的那个会话，这一轮就能看到（`interject`）；
   * - 还没开跑 / 要重试：写进 `task.steering`，下一次尝试一定带上；
   * - **已经收尾**：答案不能烂在地里——开一件新的活带上它（等价于"带着意见再做一次"）。
   */
  answerFor = async (input: {
    reportId: string;
    text: string;
    /** 审批行才有意义：允不允许。`question` 行不看它。 */
    allow?: boolean;
    /** 审批放行范围：单次（once）、本任务内（task，默认）、后续自动执行（always）。 */
    scope?: ApprovalPermitScope;
  }): Promise<
    { ok: true; delivered: 'live' | 'next-attempt' | 'new-task' } | { ok: false; error: string }
  > => {
    const text = input.text.trim();
    // 审批行可以只点「允许」不写字；请示行必须有内容。
    if (!text && input.allow === undefined) return { ok: false, error: '回答不能是空的' };

    const report = this.threads.getReport(input.reportId);
    if (!report) return { ok: false, error: `找不到这条请示：${input.reportId}` };
    if (report.kind === 'report') {
      return { ok: false, error: '这条是汇报不是请示：要表态就用认可或返工' };
    }
    if (!report.taskId) return { ok: false, error: '这条请示没记下是哪件活问的' };

    const task = this.repository.getTask(report.taskId);
    if (!task) return { ok: false, error: '问这个问题的那件活已经不在了' };

    if (report.kind === 'approval') {
      if (!report.subject) return { ok: false, error: '这条审批没记下是哪个工具' };
      return this.resolveApproval({
        report,
        task,
        tool: report.subject,
        text,
        allow: input.allow === true,
        scope: input.scope ?? 'task',
      });
    }

    const question = report.title.replace(/^请示：/, '');
    this.threads.markReportRead(report.id);

    if (task.status !== 'open' && task.status !== 'running') {
      const threadId = task.threadId;
      if (!threadId) return { ok: false, error: '这条请示不在任何工作线上' };
      const created = this.decideThread(threadId, 'rework', `你回答了他请示的问题：${text}`);
      return created.ok
        ? { ok: true, delivered: 'new-task' }
        : { ok: false, error: created.error };
    }

    const note = `回答（我问的「${question}」）：${text}`;
    this.repository.addSteering(task.id, note, 'answer');
    this.repository.addStep(task.id, `你回答了请示：${text}`);
    const live =
      this.modelBrain !== null &&
      (await this.modelBrain.interject(
        task.id,
        `「${question}」——${text}`,
        { label: '他回答了你请示的问题（照这个做，不要再问一遍）：', kind: 'answer' },
      ));

    // 它不再"在等人做决定"了。
    if (task.threadId) this.threads.setState(task.threadId, 'running');
    const updated = this.repository.getTask(task.id);
    if (updated) this.emit(updated);
    return { ok: true, delivered: live ? 'live' : 'next-attempt' };
  };

  /**
   * 你点了「允许」或「不允许」（M3）。
   *
   * 允许 = 落一张放行条（这件活 × 这个工具），并把这句话插进它正在跑的那个会话——
   * 它被拦下时已经换了做法，不告诉它就等于放行条没人用。不允许 = 只告诉它别再试，
   * 不落条：它该做的是换路子或者停下来，而不是过一会儿再问一遍。
   */
  private async resolveApproval(input: {
    report: WorkReport;
    task: WorkTask;
    tool: string;
    text: string;
    allow: boolean;
    scope?: ApprovalPermitScope;
  }): Promise<
    { ok: true; delivered: 'live' | 'next-attempt' | 'new-task' } | { ok: false; error: string }
  > {
    const { report, task, tool, text, allow, scope = 'task' } = input;
    const grantApprovalPermit = (targetTaskId: string) => {
      if (!allow) return;
      if (scope === 'once') {
        const key = `${targetTaskId}:${tool}`;
        this.oneShotPermits.set(key, (this.oneShotPermits.get(key) ?? 0) + 1);
        return;
      }
      this.repository.grantMcpPermit(targetTaskId, tool);
      if (scope === 'always' && tool === 'bash') {
        this.deps.shellExecution?.set({ windowsMode: 'auto' });
      }
    };
    if (report.readAt !== null) {
      // A card can outlive the report resolution (for example after a renderer
      // reload or a duplicate click). Treat the operation as idempotent, but
      // still notify the chat so the stale card is removed instead of appearing
      // to ignore the user's click.
      this.deps.onApprovalResolved?.(report.id, allow ? 'allowed' : 'denied');
      return { ok: true, delivered: 'next-attempt' };
    }

    const pendingTakeover = this.pendingTakeovers.get(report.id);
    if (pendingTakeover) {
      clearTimeout(pendingTakeover.timer);
      pendingTakeover.cleanupAbort?.();
      this.pendingTakeovers.delete(report.id);
      this.threads.markReportRead(report.id);
      this.deps.onApprovalResolved?.(report.id, allow ? 'allowed' : 'denied');
      const takeoverLabel =
        report.subject === 'desktop_takeover'
          ? '桌面接管'
          : report.subject === 'douyin_takeover'
            ? '抖音扫码登录'
            : '浏览器接管';
      this.repository.addStep(task.id, allow ? `你完成了${takeoverLabel}` : `你取消了${takeoverLabel}`);
      if (task.threadId) this.threads.setState(task.threadId, 'running');
      const updated = this.repository.getTask(task.id);
      if (updated) this.emit(updated);
      pendingTakeover.resolve({
        completed: allow,
        ...(text ? { note: text } : {}),
      });
      return { ok: true, delivered: 'live' };
    }

    const pendingToolApproval = this.pendingToolApprovals.get(report.id);
    if (pendingToolApproval) {
      clearTimeout(pendingToolApproval.timer);
      pendingToolApproval.cleanupAbort?.();
      this.pendingToolApprovals.delete(report.id);
      if (allow && scope !== 'once' && tool !== 'douyin_write') {
        grantApprovalPermit(task.id);
      }
      this.threads.markReportRead(report.id);
      this.deps.onApprovalResolved?.(report.id, allow ? 'allowed' : 'denied');
      const note = allow
        ? `放行（${tool}）：${text || '可以'}`
        : `不放行（${tool}）：${text || '不许'}`;
      this.repository.addSteering(task.id, note, 'answer');
      this.repository.addStep(task.id, allow ? `你允许了：${tool}` : `你不允许：${tool}`);
      if (task.threadId) this.threads.setState(task.threadId, 'running');
      const updated = this.repository.getTask(task.id);
      if (updated) this.emit(updated);
      for (const resolve of pendingToolApproval.resolvers) {
        resolve(allow);
      }
      return { ok: true, delivered: 'live' };
    }

    if (task.status !== 'open' && task.status !== 'running') {
      // Legacy data may contain an approval whose task already settled. Keep
      // the original line and execution body when creating the only necessary
      // compatibility continuation; normal approvals never take this path.
      this.threads.markReportRead(report.id);
      this.deps.onApprovalResolved?.(report.id, allow ? 'allowed' : 'denied');
      const note = allow
        ? `放行（${tool}）：${text || '可以'}`
        : `不放行（${tool}）：${text || '不许'}`;
      const created = this.createTask({
        title: task.title,
        contract: {
          ...contractOf(task),
          objective: `${contractOf(task).objective}\n\n${note}`,
        },
        assigneeId: task.assigneeId,
        estTokens: task.estTokens,
        acceptanceCommand: task.acceptanceCommand,
        acceptanceTemplate: task.acceptanceTemplate,
        threadId: task.threadId ?? undefined,
        workerId: task.workerId,
      });
      if (!created.ok) return { ok: false, error: created.error.message };
      grantApprovalPermit(created.task.id);
      this.repository.addSteering(created.task.id, note, 'answer');
      this.repository.addStep(created.task.id, allow ? `你允许了：${tool}` : `你不允许：${tool}`);
      if (created.task.threadId) this.threads.setState(created.task.threadId, 'running');
      this.runTask(created.task.id);
      return { ok: true, delivered: 'new-task' };
    }

    grantApprovalPermit(task.id);
    this.threads.markReportRead(report.id);
    notifyApprovalResolved(task.id);
    this.deps.onApprovalResolved?.(report.id, allow ? 'allowed' : 'denied');

    const note = allow
      ? `放行（${tool}）：${text || '可以'}`
      : `不放行（${tool}）：${text || '不许'}`;
    this.repository.addSteering(task.id, note, 'answer');
    this.repository.addStep(task.id, allow ? `你允许了：${tool}` : `你不允许：${tool}`);

    const live =
      this.modelBrain !== null &&
      (await this.modelBrain.interject(
        task.id,
        allow ? `${tool} 已经放行，可以重试了。` : `${tool} 没有放行，别再试它。`,
        {
          label: allow ? '他允许了这一步：' : '他没允许这一步：',
          kind: 'answer',
        },
      ));
    if (task.threadId) this.threads.setState(task.threadId, 'running');
    const updated = this.repository.getTask(task.id);
    if (updated) this.emit(updated);
    return { ok: true, delivered: live ? 'live' : 'next-attempt' };
  };

  /**
   * 你在对话报告卡片上的两个动作（steering 层）。
   *
   * `approve` —— 认可。这活只有人能判，所以认可就是终审：任务记成你通过，
   * 工作线关掉。`rework` —— 不满意，带着意见再做一次：**新建一个任务**而不是
   * 重开旧的，因为旧任务的预算已结算、验收记录已定案，重开会让账本和验收历史
   * 互相矛盾。
   */
  decideThread = (
    threadId: string,
    decision: 'approve' | 'rework',
    note?: string,
    reportId?: string,
  ): { ok: true; thread: WorkThread } | { ok: false; error: string } => {
    const latest = this.repository.latestForThread(threadId);
    const text = note?.trim() || '';

    if (decision === 'approve') {
      // `userDecision` only accepts a task awaiting judgement; a thread whose task
      // is already delivered just needs closing.
      if (latest?.status === 'accepted') {
        this.userDecision(latest.id, 'approve', text || undefined);
      } else {
        this.threads.setState(threadId, 'done');
      }
      const thread = this.threads.getThread(threadId);
      if (!thread) return { ok: false, error: `未知工作线：${threadId}` };
      if (reportId) {
        const report = this.threads.getReport(reportId);
        // `decide` is idempotent for cards restored from an older transcript;
        // mark again so the chat callback also removes a stale pending card.
        if (report) this.threads.markReportRead(reportId);
      }
      return { ok: true, thread };
    }

    if (!latest) return { ok: false, error: '这条工作线上还没有任务，无法返工' };
    const created = this.createTask({
      title: latest.title,
      contract: {
        ...contractOf(latest),
        objective: text ? `${contractOf(latest).objective}\n\n你的意见：${text}` : `${contractOf(latest).objective}\n\n你要求重做`,
      },
      assigneeId: latest.assigneeId,
      estTokens: latest.estTokens,
      acceptanceCommand: latest.acceptanceCommand,
      acceptanceTemplate: latest.acceptanceTemplate,
      threadId,
      workerId: latest.workerId,
    });
    if (!created.ok) return { ok: false, error: created.error.message };
    if (reportId) {
      const report = this.threads.getReport(reportId);
      if (report) this.threads.markReportRead(reportId);
    }

    // 立刻记入纠偏信号，交由 MemoryReflector 提炼成规则或避坑。
    if (text) this.deps.memoryReflector?.recordSignal({ origin: 'rework', threadId, text });

    this.threads.setState(threadId, 'running');
    this.runTask(created.task.id);
    const thread = this.threads.getThread(threadId);
    if (!thread) return { ok: false, error: `未知工作线：${threadId}` };
    return { ok: true, thread };
  };

  /**
   * Manager decomposition. Children are ordinary tasks, so they run through the
   * same pi loop and acceptance as anything you dispatches.
   */
  decompose = (
    parentTaskId: string,
    requesterId: string,
    subtasks: readonly SubtaskDraft[],
  ): { ok: true; created: WorkTask[] } | { ok: false; error: TaskError } => {
    const parent = this.repository.getTask(parentTaskId);
    if (!parent) return { ok: false, error: { code: 'DECOMPOSE_EMPTY', message: '未知父任务' } };
    if (parent.assigneeId !== requesterId) {
      return { ok: false, error: { code: 'DECOMPOSE_SELF', message: '只有负责人能拆解自己的任务' } };
    }

    const assignable = this.assignableTo(requesterId);
    const refusal = validateDecomposition({
      parent,
      requesterId,
      subtasks,
      assignable,
      parentRemainingTokens: Math.max(0, parent.estTokens - parent.tokensUsed),
    });
    if (refusal) return { ok: false, error: refusal };

    const created: WorkTask[] = [];
    for (const subtask of subtasks) {
      const childId = `task-${crypto.randomUUID()}`;

      const childWorker = parent.threadId
        ? this.ensureWorker(parent.threadId, subtask.assigneeId)
        : null;
      const child = this.repository.createTask(
        {
          title: subtask.title,
          contract: subtask.contract,
          assigneeId: subtask.assigneeId,
          estTokens: subtask.estTokens,
          acceptanceCommand: ['node', '{checks}/verify.mjs'],
          acceptanceTemplate: subtask.acceptanceTemplate ?? 'http-ok',
          // Same line of work as the parent: a goal decomposed into five tasks is
          // still one thing to you, and must be recallable as one thread.
          ...(parent.threadId ? { threadId: parent.threadId } : {}),
          ...(childWorker ? { workerId: childWorker.id } : {}),
        },
        taskWorkspaceRelPath(childId),
        childId,
        { parentTaskId: parent.id, depth: parent.depth + 1 },
      );
      this.emit(child);
      created.push(child);
      // A decomposed subtask is dispatched just like user work: it must progress
      // without another manual click.
      this.runTask(child.id);
    }

    this.repository.addStep(parent.id, `拆解为 ${created.length} 个子任务`);
    this.emit(this.repository.getTask(parent.id) as WorkTask);
    return { ok: true, created };
  };

  /**
   * Reservation happens before the row exists: refusing a task must cost nothing
   * and must not leave an orphan task you thinks is running.
   */
  /**
   * A configured-but-unusable default LLM used to make the harness wait on the
   * network until the task timed out ("stuck in 进行中" with no explanation).
   * Refuse up front with a message you can act on.
   */
  private assertModelUsable(): void {
    const config = this.deps.modelConfig;
    if (!config) return;
    const llm = config.getDefaults().llm;
    // 没配模型就不装成"有人在干活"：脚本化执行只留给探针（它们显式设 OPC_BRAIN_VARIANT）。
    // 真实使用里先把模型配好（设置 → 模型），否则任务直接失败并说明原因，而不是让一个
    // 写死 hello-world 的替身把任务"干完"。
    if (!llm && !process.env.OPC_BRAIN_VARIANT) {
      throw new Error(
        '未配置默认模型：到 设置 → 模型 选一个 LLM 后再执行（演练可设 OPC_BRAIN_VARIANT=ok）',
      );
    }
    if (!llm) return; // 探针模式：脚本化大脑离线可跑
    const provider = config.listProviders().find((entry) => entry.id === llm.providerId);
    if (!provider) throw new Error(`默认模型指向不存在的 provider：${llm.providerId}`);
    if (!provider.hasKey) {
      throw new Error(`默认模型 ${provider.name} / ${llm.modelId} 没有可用的 API Key，任务未启动`);
    }
  }

  createTask = (input: CreateTaskInput): CreateTaskResult => {
    const taskId = `task-${crypto.randomUUID()}`;
    const contract = input.contract ?? legacyContract(input);
    const draft: CreateTaskDraft = {
      ...input,
      contract,
      acceptanceTemplate: contract.acceptance?.template ?? input.acceptanceTemplate ?? 'http-ok',
      acceptanceCommand:
        (contract.acceptance?.command ?? input.acceptanceCommand ?? []).length > 0
          ? (contract.acceptance?.command ?? input.acceptanceCommand ?? [])
          : ['node', '{checks}/verify.mjs'],
    };
    const normalizedContract = draft.contract ?? legacyContract(input);

    // Every task belongs to a line of work, so a finished task always has somewhere
    // to report to. Living Worker threads share a persistent thread-level workspace.
    const thread =
      (draft.threadId ? this.threads.getThread(draft.threadId) : null) ??
      this.threads.createThread({ title: draft.title, goal: normalizedContract.objective });
    const threadId = thread.id;
    draft.threadId = threadId;
    const workspaceRelPath = thread.workspaceRelPath || taskWorkspaceRelPath(taskId);
    // The dispatcher may already have chosen an execution body (workerPool); it
    // wins over the default "one worker per person per thread". A worker from a
    // different line of work is ignored rather than trusted.
    const chosen = draft.workerId ? this.threads.getWorker(draft.workerId) : null;
    draft.workerId =
      chosen && chosen.threadId === threadId
        ? chosen.id
        : this.ensureWorker(threadId, draft.assigneeId).id;

    let task: WorkTask;
    try {
      task = this.repository.createTask(draft, workspaceRelPath, taskId);
    } catch (error) {
      return {
        ok: false,
        error: {
          code: 'ASSIGNEE_UNAVAILABLE',
          message: error instanceof Error ? error.message : String(error),
        },
      };
    }

    this.emit(task);
    return { ok: true, task };
  };

  /*
   * 这里原本是「二级验收」：系统验收过了，再交给这个人的经理看一遍 verdict.json。
   *
   * v2 里没有经理，这条链也就没有了。三层验收的边界写死在 docs/v2/01-core.md §9：
   * ① Watchdog 判"还在不在往前走" ② 可执行闸门（退出码）③ 人的确认。
   * 闸门过了就关单；闸门不存在或没过，就通过对话报告卡片交给用户——中间不需要一个同事。
   */

  /**
   * Reasons a task must not start: no usable model, or an unfinished blocker.
   * Both fail the task with a readable message instead of leaving it hanging —
   * "stuck in 进行中" is the worst state a ledger can show.
   */
  private refuseToStart(taskId: string): boolean {
    try {
      this.assertModelUsable();
      if (this.repository.isBlocked(taskId)) {
        const blockers = this.repository.getTask(taskId)?.blockedBy ?? [];
        throw new Error(
          `还有未完成的前置任务：${blockers.map((link) => link.issueKey ?? link.title).join('、')}`,
        );
      }
      return false;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.repository.addStep(taskId, message);
      this.repository.setStatus(taskId, 'failed', {
        finishedAt: Date.now(),
        error: message,
        // §3.7：这类失败**不消耗尝试也不该重试**——没模型、前置没做完，
        // 再跑一百次也是同一个结果。分类让它不再伪装成"跑挂了"。
        errorKind: 'blocked',
      });
      const failed = this.repository.getTask(taskId);
      if (failed) this.emit(failed);
      return true;
    }
  }

  /**
   * 这个任务是不是已经有 run 在跑（或排在队里）。
   *
   * 判的是队列而不是单个字段：同一个执行体的两个任务必须**串行**，而一个字段只能
   * 记住其中一个。原因见 `ownerQueue.ts`——并发写同一个 sqlite 会话会把 harness 毒化。
   */
  private isRunning(taskId: string): boolean {
    return this.queue.isRunning(taskId) || this.repository.getTask(taskId)?.status === 'running';
  }

  /** 这个执行体现在跑着什么，还有几个在等。界面用它说"忙"。 */
  queueSnapshot(ownerId: string): { running: string | null; waiting: number } {
    return {
      running: this.queue.activeTask(ownerId) ?? null,
      waiting: this.queue.waitingFor(ownerId).length,
    };
  }

  /** Fire-and-forget: the UI follows `subscribe()`. Keyed by worker runtimeKey for true cross-thread parallelism. */
  runTask = (taskId: string): void => {
    const task = this.repository.getTask(taskId);
    if (!task) return;
    if (this.isRunning(taskId)) return;
    this.queue.enqueue(runtimeIdentityFor(task).runtimeKey, taskId);
  };

  runTaskAndWait = async (taskId: string): Promise<WorkTask> => {
    const task = this.repository.getTask(taskId) as WorkTask;
    if (this.isRunning(taskId)) return task;
    await this.queue.enqueueAndWait(runtimeIdentityFor(task).runtimeKey, taskId);
    return this.repository.getTask(taskId) as WorkTask;
  };

  subscribe = (listener: (task: WorkTask) => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  /**
   * Moves one or more task workspace artifacts to OS Trash (falling back to unlink
   * when trash is unavailable), removes their SQLite `artifact` rows, revokes any
   * active `opc-media://` proxy tokens, and emits at most one `WorkTask` update per
   * affected task — never broadcasting `chat:changed` so the chat message list stays untouched.
   */
  deleteArtifacts = async (
    items: ReadonlyArray<{ taskId: string; relPath: string }>,
    options?: { trashFile?: (absPath: string) => Promise<void> },
  ): Promise<ArtifactBatchDeleteResult> => {
    const failed: ArtifactBatchDeleteResult['failed'] = [];
    const affectedTaskIds = new Set<string>();
    const workspaceRoot = path.resolve(this.deps.paths.workspaceDir);
    let realWorkspaceRoot: string | null;
    try {
      realWorkspaceRoot = fs.realpathSync(workspaceRoot);
    } catch {
      realWorkspaceRoot = null;
    }

    let deleted = 0;
    const seen = new Set<string>();
    for (const rawItem of items) {
      const taskId = rawItem.taskId.trim();
      const normalizedRelPath = rawItem.relPath.trim().replace(/\\/g, '/').replace(/^\.\//, '').trim();
      if (!taskId || !normalizedRelPath) {
        failed.push({ taskId: rawItem.taskId, relPath: rawItem.relPath, error: '参数无效' });
        continue;
      }
      const dedupeKey = `${taskId}:${normalizedRelPath}`;
      if (seen.has(dedupeKey)) continue;
      seen.add(dedupeKey);

      const task = this.repository.getTaskSummary(taskId);
      if (!task) {
        failed.push({ taskId, relPath: normalizedRelPath, error: '未知任务' });
        continue;
      }

      const taskDir = path.resolve(workspaceRoot, task.workspaceRelPath);
      const targetPath = path.resolve(taskDir, normalizedRelPath);
      if (
        targetPath === taskDir ||
        !targetPath.startsWith(`${taskDir}${path.sep}`) ||
        !targetPath.startsWith(`${workspaceRoot}${path.sep}`)
      ) {
        failed.push({ taskId, relPath: normalizedRelPath, error: '路径越界' });
        continue;
      }

      const stat = fs.lstatSync(targetPath, { throwIfNoEntry: false });
      if (stat) {
        try {
          if (stat.isDirectory()) {
            failed.push({ taskId, relPath: normalizedRelPath, error: '不支持直接删除目录' });
            continue;
          }
          if (!stat.isSymbolicLink() && realWorkspaceRoot) {
            const realTaskDir = fs.realpathSync(taskDir);
            const realTarget = fs.realpathSync(targetPath);
            if (
              !realTarget.startsWith(`${realTaskDir}${path.sep}`) ||
              !realTarget.startsWith(`${realWorkspaceRoot}${path.sep}`)
            ) {
              failed.push({ taskId, relPath: normalizedRelPath, error: '符号链接路径越界' });
              continue;
            }
          }
          if (options?.trashFile) {
            try {
              await options.trashFile(targetPath);
            } catch {
              await fs.promises.unlink(targetPath);
            }
          } else {
            await fs.promises.unlink(targetPath);
          }
        } catch (error) {
          const code = (error as NodeJS.ErrnoException | undefined)?.code;
          if (code !== 'ENOENT') {
            failed.push({
              taskId,
              relPath: normalizedRelPath,
              error: error instanceof Error ? error.message : String(error),
            });
            continue;
          }
        }
      }

      revokeMediaForFile(targetPath);
      this.repository.deleteArtifact(taskId, normalizedRelPath);
      affectedTaskIds.add(taskId);
      deleted += 1;
    }

    for (const taskId of affectedTaskIds) {
      const updated = this.repository.getTask(taskId);
      if (updated) this.emit(updated);
    }

    return {
      ok: failed.length === 0,
      deleted,
      failed,
    };
  };

  /** Subscribes to live sideband Worker progress events (UI-only; never enters Router). */
  subscribeProgress = (listener: (event: WorkerProgressEvent) => void): (() => void) => {
    this.progressListeners.add(listener);
    return () => this.progressListeners.delete(listener);
  };

  /**
   * Startup: resume interrupted durable tasks, then fail anything that is stuck.
   *
   * 预算删掉之后这里不再有"回收预留"这一步：没有预留，就没有需要回收的东西。
   */
  recover = async (): Promise<void> => {
    try {
      await this.runner.resumeInterrupted();
    } catch (error) {
      console.error('resume failed', error);
      // 「状态恢复失败」正是文章 §6 点名的那类基础设施故障：它意味着有活被
      // 落下了，而主流程不会再提它第二次。
      this.deps.faults?.recordSafely({
        kind: 'work.resume_failed',
        severity: 'error',
        subjectType: 'process',
        summary: `启动恢复失败：${messageOf(error)}。可能有任务停在中断状态。`,
      });
    }
    this.sweepStaleRunning();
  };

  /**
   * Second line of defence: a row still marked `running` that nothing is working on
   * (no durable task, or no activity for 10 minutes) is failed, so its reservation
   * can be reclaimed. Covers builds from before durable execution existed.
   */
  sweepStaleRunning = (): number => {
    const cutoff = Date.now() - 10 * 60_000;
    let swept = 0;

    for (const task of this.repository.listRunning()) {
      if (task.updatedAt && task.updatedAt > cutoff) continue;
      const durableId = this.repository.getDurableTaskId(task.id);
      this.repository.addStep(task.id, '启动对账：任务长时间无进展，标记失败');
      this.repository.setStatus(task.id, 'failed', {
        finishedAt: Date.now(),
        error: durableId ? '恢复超时' : '缺少 durable 记录',
      });
      swept += 1;
    }

    return swept;
  };

  /**
   * Authorizes media preview reads for either a formally published task artifact
   * or an ephemeral runtime takeover/approval preview (never written to `task.artifacts`).
   */
  isAuthorizedTaskMedia = (taskId: string, relPath: string): boolean => {
    const normalized = relPath.trim().replace(/\\/g, '/').replace(/^\.\//, '');
    if (!normalized) return false;
    if (this.ephemeralMediaByTask.get(taskId)?.has(normalized)) return true;
    const task = this.repository.getTask(taskId);
    if (!task) return false;
    return task.artifacts.some(
      (artifact) => artifact.relPath.replace(/\\/g, '/').replace(/^\.\//, '') === normalized,
    );
  };

  /** Publishes validated deliverable files onto a task (explicit protocol entry point). */
  publishTaskArtifacts = async (
    taskId: string,
    files: readonly PublishArtifactEntry[],
    options?: { replace?: boolean },
  ): Promise<void> => {
    if (options?.replace) {
      this.repository.clearArtifacts(taskId);
    }
    for (const file of files) {
      await this.repository.addArtifactAsync(taskId, file.relPath, file.absolutePath);
    }
    const updated = this.repository.getTask(taskId);
    if (updated) this.emit(updated);
  };

  dispose = async (): Promise<void> => {
    if (this.harnessSweepTimer) {
      clearInterval(this.harnessSweepTimer);
      this.harnessSweepTimer = null;
    }
    this.listeners.clear();
    this.progressListeners.clear();
    this.modelBrain?.clearConversations();
    this.taskResultBlocks.clear();
    this.ephemeralMediaByTask.clear();
    this.reportedThreads.clear();
    this.warnedThreads.clear();
    this.handedBack.clear();
    this.harnessesInFlight.clear();
    this.activeTasksByHarness.clear();
    this.taskToHarnessKey.clear();
    this.executionEnvCache.clear();
    this.routerCapabilitiesCache = null;
    for (const [reportId, takeover] of [...this.pendingTakeovers.entries()]) {
      clearTimeout(takeover.timer);
      takeover.cleanupAbort?.();
      this.pendingTakeovers.delete(reportId);
      this.deps.onApprovalResolved?.(reportId, 'denied');
      takeover.resolve({ completed: false, note: '工作台已关闭' });
    }
    for (const [reportId, approval] of [...this.pendingToolApprovals.entries()]) {
      clearTimeout(approval.timer);
      approval.cleanupAbort?.();
      this.pendingToolApprovals.delete(reportId);
      this.deps.onApprovalResolved?.(reportId, 'denied');
      for (const resolve of approval.resolvers) {
        resolve(false);
      }
    }
    const context = await getBackgroundContext();
    for (const entry of this.harnesses.values()) {
      await entry.harness.close(context).catch(() => undefined);
    }
    this.harnesses.clear();
    for (const [workerId, opening] of this.mcpMounts) {
      this.mcpMounts.delete(workerId);
      await opening.then((mount) => mount.close()).catch(() => undefined);
      this.mcpServers.delete(workerId);
    }
  };

  /**
   * The capability catalogue shown on the 「技能与工具」 page.
   *
   * Every row is read from the same `buildRegistry()` the worker installs, so a
   * tool that runtime conditions exclude (no image provider, no speech model, no
   * subordinates) cannot appear here. `skills` rides along as metadata: it is an
   * archive tag and is never injected into the prompt.
   */
  capabilities = async (
    workersOverride?: readonly Worker[],
    options?: { connectMcp?: boolean },
  ): Promise<CapabilityCatalog> => {
    const agents: AgentCapability[] = [];
    const targetWorkers = workersOverride ?? this.threads.listAllWorkers();
    for (const worker of targetWorkers) {
      const snapshot = (await this.buildRegistry(subjectOfWorker(worker), options)).snapshot();
      const model = resolveWorkerModelRef({ worker, modelConfig: this.deps.modelConfig });
      agents.push({
        workerId: worker.id,
        name: worker.name,
        template: worker.template,
        status: worker.status,
        model: model ? labelOf(this.deps.modelConfig, model) : '',
        skills: worker.skills,
        extensions: snapshot.installed().map((extension) => ({
          name: extension.name,
          tools: (extension.tools ?? []).map((tool) => tool.name),
          hooks: extension.hooks?.length ?? 0,
          tasks: extension.tasks?.length ?? 0,
          sections: extension.sections?.length ?? 0,
        })),
        tools: snapshot.tools().map(({ extension, tool }) => ({
          name: tool.name,
          description: tool.description,
          extension: extension.name,
        })),
      });
    }

    agents.sort((left, right) => left.name.localeCompare(right.name));
    return { generatedAt: Date.now(), agents };
  };

  /**
   * Small, read-only capability metadata for Router decisions. The complete
   * Worker registry remains private and is never installed in Router.
   *
   * Never cold-spawns stdio MCP servers during Router turns: inspects config and
   * already-connected shared MCP handles, and caches the directory for 5s keyed
   * by worker/model/MCP/capability fingerprint.
   */
  routerCapabilities = async (): Promise<RouterWorkerCapability[]> => {
    const templates = this.threads.listTemplateWorkers();
    const targetWorkers = templates.length > 0 ? templates : this.threads.listAllWorkers();
    const configuredMcp = [...(this.deps.mcp?.() ?? [])]
      .filter((config) => isMcpServerEnabled(config))
      .sort((left, right) => left.name.localeCompare(right.name));
    const now = Date.now();
    const fingerprint = [
      targetWorkers.map((w) => `${w.id}:${w.name}:${w.status}:${w.template}:${w.policyJson ?? ''}`).join(','),
      configuredMcp.map((c) => `${c.name}:${peekSharedMcpConnection(c)?.tools.length ?? -1}`).join(','),
      this.deps.modelConfig?.configVersion ?? 0,
      this.deps.browser?.settings().enabled ? 1 : 0,
      this.deps.desktop?.settings().enabled ? 1 : 0,
      this.deps.douyin?.status().healthy ? 1 : 0,
      this.deps.douyin?.settings().enabled ? 1 : 0,
      this.deps.skillPacks?.enabledSummaries().map((p) => p.id).join(',') ?? '',
      this.deps.piSkills?.enabled().map((s) => s.name).join(',') ?? '',
      this.deps.assistantTools?.hasEnabledSearchProvider() ? 1 : 0,
      this.deps.assistantTools?.hasEnabledCrawlProvider() ? 1 : 0,
    ].join('|');
    if (
      this.routerCapabilitiesCache &&
      this.routerCapabilitiesCache.fingerprint === fingerprint &&
      this.routerCapabilitiesCache.expiresAt > now
    ) {
      return this.routerCapabilitiesCache.value;
    }

    const workerById = new Map(targetWorkers.map((worker) => [worker.id, worker]));
    const catalog = await this.capabilities(targetWorkers, { connectMcp: false });
    const packSkills =
      this.deps.skillPacks?.enabledSummaries().map((pack) => ({
        name: pack.title,
        summary: pack.summary,
      })) ?? [];
    const standaloneSkills =
      this.deps.piSkills
        ?.enabled()
        .filter(
          (skill) =>
            skill.scope === 'bundled' ||
            skill.scope === 'custom' ||
            (skill.scope === 'managed' && skill.name === 'douyin-open-cli'),
        )
        .map((skill) => ({
          name: skill.name,
          summary: skill.description,
        })) ?? [];
    const computed = catalog.agents
      .filter((agent) => agent.status !== 'retired')
      .map((agent) => {
        const hasDesktop = agent.tools.some((tool) => tool.name.startsWith('desktop_'));
        const canReadSkill = agent.tools.some((tool) => tool.name === 'read_skill');
        const canSaveSkill = agent.tools.some((tool) => tool.name === 'save_skill');
        const canInstallSkill = agent.tools.some((tool) => tool.name === 'install_skill');
        const activeSkills = canReadSkill
          ? [
              ...packSkills,
              ...standaloneSkills.filter(
                (skill) =>
                  (skill.name !== SKILL_CREATOR || canSaveSkill) &&
                  (skill.name !== SKILL_INSTALLER || canInstallSkill),
              ),
            ]
          : [];
        const worker = workerById.get(agent.workerId);
        const workerPolicy = (worker ? subjectOfWorker(worker).policy : undefined) ?? EMPTY_TOOL_POLICY;
        const allowMcp = isExtensionEnabled(workerPolicy, 'opc.mcp');
        const liveStatuses = this.mcpServers.get(agent.workerId) ?? [];
        const mcpServers: RouterMcpServerCapability[] = allowMcp
          ? configuredMcp.flatMap((config): RouterMcpServerCapability[] => {
              const view = toMcpServerView(config, this.deps.paths.userData);
              const preset = findMcpConnectorById(view.connectorId);
              const live = liveStatuses.find((status) => status.name === config.name);
              const connected = peekSharedMcpConnection(config);
              const visibleToolCount = connected
                ? connected.tools.filter((tool) =>
                    isToolEnabled(workerPolicy, mcpToolPolicyKey(config.name, tool.name)),
                  ).length
                : 0;
              // If the server connected with tools, but worker policy denied all of them, omit it for this worker.
              if (connected && connected.tools.length > 0 && visibleToolCount === 0) {
                return [];
              }

              let status: RouterMcpServerCapability['status'] = 'ready';
              let error: string | undefined;
              if (connected || (live && !live.error)) {
                status = 'ready';
              } else if (view.authStatus === 'needs-reauth' || view.authStatus === 'signed-out') {
                status = 'needs-auth';
              } else if (view.authStatus === 'secret-missing') {
                status = 'needs-secret';
              } else if (live?.error) {
                status = 'error';
                error = live.error;
              }

              const summary =
                config.description?.trim() || preset?.agentDescription || preset?.summaryZh;
              const toolCount = connected
                ? visibleToolCount
                : live && !live.error
                  ? live.tools
                  : undefined;
              return [
                {
                  name: config.name,
                  title: preset?.nameZh ?? config.name,
                  ...(summary ? { summary } : {}),
                  ...(toolCount !== undefined ? { tools: toolCount } : {}),
                  status,
                  ...(error ? { error } : {}),
                },
              ];
            })
          : [];

        return {
          name: agent.name,
          template: agent.template,
          ...summarizeWorkerTools(agent.tools.map((tool) => tool.name)),
          ...(hasDesktop ? { desktop: true } : {}),
          ...(activeSkills && activeSkills.length > 0 ? { skills: activeSkills } : {}),
          ...(mcpServers.length > 0 ? { mcpServers } : {}),
        };
      });
    this.routerCapabilitiesCache = {
      fingerprint,
      expiresAt: now + WorkService.ROUTER_CAPABILITIES_TTL_MS,
      value: computed,
    };
    return computed;
  };

  // ── internals ──────────────────────────────────────────────────────────

  /**
   * Every capability group this employee could be given, with availability.
   *
   * This is the one catalogue: `buildRegistry` installs from it and the stack
   * page renders it. Reasons are codes, not sentences, so both locales can
   * explain the same missing provider without the main process translating.
   */
  /** 这个执行体（或共享池）的 MCP 挂载；没有配置就是 null。 */
  private async mcpMountFor(
    scopeKey: string,
    fallbackOwnerId?: string,
    options?: { nonBlocking?: boolean; policy?: ToolPolicy },
  ): Promise<McpMount | null> {
    const servers = [...(this.deps.mcp?.() ?? [])];
    if (servers.length === 0) return null;

    const cached = this.mcpMounts.get(scopeKey);
    if (cached) return cached;

    const policy = options?.policy ?? EMPTY_TOOL_POLICY;
    const fallbackTask = () => {
      const active = this.activeTasksByHarness.get(scopeKey);
      if (active && active.size === 1) return active.values().next().value;
      return currentTaskIdFor(scopeKey, fallbackOwnerId);
    };
    const opening = mountMcp({
      servers,
      userDataDir: this.deps.paths.userData,
      scopeKey,
      ...(options?.nonBlocking ? { nonBlocking: true } : {}),
      isToolAllowed: (server, toolName) =>
        isToolEnabled(policy, mcpToolPolicyKey(server, toolName)),
      connectServer: (config) => sharedMcpConnection(config),
      // Connections are process-wide shared via `sharedMcpConnection`; evicting one worker
      // must only unsubscribe its mount listeners, never tear down shared MCP servers.
      shouldCloseConnection: () => false,
      onResultBlock: (block, conversationId) => {
        const taskId = resolveTaskIdForConversation(scopeKey, conversationId, fallbackTask);
        if (!taskId) return;
        const list = this.taskResultBlocks.get(taskId) ?? [];
        // Replace an earlier QR block on the same task (e.g. re-created order) so only the active one is delivered.
        const next =
          block.type === 'qrcode'
            ? [...list.filter((entry) => entry.type !== 'qrcode'), block]
            : [...list, block];
        this.taskResultBlocks.set(taskId, next);
      },
    });
    this.mcpMounts.set(scopeKey, opening);
    try {
      const mount = await opening;
      for (const server of mount.servers) {
        if (!server.error) continue;
        console.warn(`[mcp] ${server.name} 没连上：${server.error}`);
        this.deps.faults?.recordSafely({
          kind: 'mcp.connect_failed',
          severity: 'warning',
          subjectType: 'mcp',
          subjectId: server.name,
          summary: `MCP 服务器 ${server.name} 没连上：${server.error}`,
          detail: { server: server.name },
        });
      }
      this.mcpServers.set(scopeKey, mount.servers);
      // 一个都没连上就别占着一个槽：它会让界面显示"有 MCP"，而实际什么都没有。
      if (!mount.extension) {
        this.mcpMounts.delete(scopeKey);
        return null;
      }
      return mount;
    } catch (error) {
      this.mcpMounts.delete(scopeKey);
      console.warn('[mcp] 挂载失败', error);
      return null;
    }
  }

  private async toolSlots(subject: RegistrySubject): Promise<ToolSlot[]> {
    return (await this.buildToolSlots(subject, { connectMcp: true })).slots;
  }

  private async buildToolSlots(
    subject: RegistrySubject,
    options: { connectMcp?: boolean; nonBlockingMcp?: boolean } = {},
  ): Promise<{ slots: ToolSlot[]; mcpMount: McpMount | null }> {
    const personId = subject.ownerId ?? subject.id;
    const scopeKey = subject.id;
    const fallbackTask = () => {
      const active = this.activeTasksByHarness.get(scopeKey);
      if (active && active.size === 1) return active.values().next().value;
      return currentTaskIdFor(scopeKey, personId);
    };
    const resolveTask = (conversationId?: unknown): string | undefined =>
      resolveTaskIdForConversation(scopeKey, conversationId, fallbackTask);
    const resolveWorker = (conversationId?: unknown): string => {
      const bound = getConversationContext(scopeKey, conversationId);
      if (bound) return bound.workerId;
      const taskId = resolveTask(conversationId);
      return (taskId ? this.repository.getTaskSummary(taskId)?.workerId : undefined) ?? scopeKey;
    };
    const resolveThread = (conversationId?: unknown): string | undefined => {
      const bound = getConversationContext(scopeKey, conversationId);
      if (bound?.threadId) return bound.threadId;
      const taskId = resolveTask(conversationId);
      return taskId ? this.repository.getTaskSummary(taskId)?.threadId : undefined;
    };
    const resolveWorkspace = (conversationId?: unknown): string | undefined => {
      const bound = getConversationContext(scopeKey, conversationId);
      if (bound?.workspaceDir) return bound.workspaceDir;
      const taskId = resolveTask(conversationId);
      const task = taskId ? this.repository.getTaskSummary(taskId) : undefined;
      return task ? path.resolve(this.deps.paths.workspaceDir, task.workspaceRelPath) : undefined;
    };
    // §2.2：工具集是执行体自己的属性。`employee` 那一路只是迁移期兜底。
    const policy = subject.policy ?? EMPTY_TOOL_POLICY;

    const publishSingleMediaArtifact = async (input: {
      relPath: string;
      absolutePath: string;
      conversationId?: unknown;
    }): Promise<void> => {
      const taskId = resolveTask(input.conversationId);
      if (!taskId) return;
      const stat = fs.statSync(input.absolutePath, { throwIfNoEntry: false });
      if (!stat?.isFile() || stat.size <= 0) return;
      await this.publishTaskArtifacts(taskId, [
        {
          relPath: input.relPath.replace(/\\/g, '/').replace(/^\.\//, ''),
          absolutePath: input.absolutePath,
          bytes: stat.size,
        },
      ]);
    };

    const { createCodingTools } = await import('@earendil-works/pi-durable/tools');
    const slots: ToolSlot[] = [
      {
        name: 'coding-tools',
        essential: true,
        available: true,
        extension: createCodingTools({ images: this.imageProcessor }),
      },
      {
        name: 'opc.publish-artifact',
        essential: true,
        available: true,
        extension: createPublishArtifactToolExtension({
          taskId: resolveTask,
          workspaceDir: resolveWorkspace,
          publish: (taskId, files, options) => this.publishTaskArtifacts(taskId, files, options),
        }),
      },
    ];

    slots.push({
      name: 'opc.assistant-tools',
      essential: false,
      available: Boolean(this.deps.assistantTools),
      ...(this.deps.assistantTools
        ? {
            extension: createAssistantToolsExtension(this.deps.assistantTools, {
              filterUnavailableSearch: true,
            }),
          }
        : { reason: 'assistant-tools-unavailable' }),
    });

    const githubReady = Boolean(this.deps.channelStore?.getGitHubConfig().hasToken);
    slots.push({
      name: 'opc.github',
      essential: false,
      available: githubReady,
      ...(githubReady && this.deps.channelStore
        ? { extension: createGitHubToolsExtension(this.deps.channelStore) }
        : { reason: 'github-unavailable' }),
    });

    // The agent can draw, but only when a usable image provider exists.
    const images = this.deps.images;
    slots.push(
      images?.isAvailable()
        ? {
            name: 'opc.image',
            essential: false,
            available: true,
            extension: createImageToolExtension({
              generate: images.generateBytes,
              capabilities: images.getCapabilities,
              defaultRoot: this.deps.paths.workspaceDir,
              onPublishArtifact: publishSingleMediaArtifact,
            }),
          }
        : { name: 'opc.image', essential: false, available: false, reason: 'no-image-provider' },
    );

    // Video generation (T2V & I2V), enabled once a video provider has a key and model enabled.
    const videos = this.deps.videos;
    slots.push(
      videos?.isAvailable()
        ? {
            name: 'opc.video',
            essential: false,
            available: true,
            extension: createVideoToolExtension({
              generate: videos.generateBytes,
              defaultRoot: this.deps.paths.workspaceDir,
              onPublishArtifact: publishSingleMediaArtifact,
            }),
          }
        : { name: 'opc.video', essential: false, available: false, reason: 'no-video-provider' },
    );

    // Speech: each half is installed only when a model is enabled, so the model
    // never sees a tool that can only fail. Workspace file transcription needs a
    // batch HTTP ASR model; realtime-only WebSocket models still power live mic input.
    const speech = this.deps.speech;
    const batchAsrReady = speech ? (speech.isBatchAsrAvailable?.() ?? speech.isAsrAvailable()) : false;
    const transcribe = batchAsrReady ? speech?.transcribe : undefined;
    const synthesize = speech?.isTtsAvailable() ? speech.synthesize : undefined;
    if (transcribe || synthesize) {
      slots.push({
        name: 'opc.speech',
        essential: false,
        available: true,
        extension: createSpeechToolExtension({
          transcribe,
          synthesize,
          defaultRoot: this.deps.paths.workspaceDir,
          onPublishArtifact: publishSingleMediaArtifact,
        }),
      });
    } else {
      slots.push({ name: 'opc.speech', essential: false, available: false, reason: 'no-speech-model' });
    }

    // Structured decisions replace a chat model with a bounded classifier. Like
    // speech, the tool exists only when a decision model is enabled and keyed, so
    // the agent never sees a tool whose first call can only fail.
    const decisions = this.deps.decisions;
    if (decisions?.isAvailable()) {
      slots.push({
        name: 'opc.decision',
        essential: false,
        available: true,
        extension: createDecisionToolExtension({ classify: decisions.classify }),
      });
    } else {
      slots.push({
        name: 'opc.decision',
        essential: false,
        available: false,
        reason: 'no-decision-model',
      });
    }

    // Text out of pictures for models without vision. Two independent gates: the
    // your switch (设置 → 运行时) and the models actually being on disk. An
    // installed tool that can only fail is worse than an absent one.
    const ocr = this.deps.ocr;
    if (ocr && (ocr.settings?.().enabled ?? true) && (ocr.assetsReady?.() ?? true)) {
      slots.push({
        name: 'opc.ocr',
        essential: false,
        available: true,
        extension: createOcrToolExtension({
          ocr,
          defaultRoot: this.deps.paths.workspaceDir,
          scopeKey,
        }),
      });
    } else {
      const reason =
        ocr && (ocr.settings?.().enabled ?? true) ? 'ocr-models-missing' : 'ocr-disabled';
      slots.push({ name: 'opc.ocr', essential: false, available: false, reason });
    }

    // Every employee can save concrete reusable lessons into PLAYBOOK.md or topics/.
    const memoryStore = this.deps.memoryStore;
    if (memoryStore) {
      slots.push({
        name: 'opc.memory',
        essential: false,
        available: true,
        extension: createRememberToolExtension({
          ownerId: personId,
          taskId: resolveTask,
          remember: async ({ content, scope, section }) => {
            if (scope === 'topic') {
              const title = section || '工作线经验';
              const detail = memoryStore.upsertTopicDoc(title, title, `- ${content}`, {
                mode: 'append',
                reason: 'worker:remember',
              });
              return `memory:${detail.relPath}`;
            }
            const res = memoryStore.upsertPlaybookEntry(section || '执行经验', content, 'worker:remember');
            return res.ok ? `memory:PLAYBOOK.md#${res.section}` : 'PLAYBOOK.md';
          },
        }),
      });
    } else {
      slots.push({ name: 'opc.memory', essential: false, available: false, reason: 'memory-disabled' });
    }

    // 原始记录（§3.3）：顺着 ID 回到源头，而不是只相信 Router 的转述。
    // 只读、永远可用——它查的是库，不是外部服务，所以没有"装了却只能失败"的问题。
    slots.push({
      name: 'opc.recall',
      essential: false,
      available: true,
      extension: createRecallToolExtension({
        taskId: resolveTask,
        recall: (input) => this.recallRecord(input),
      }),
    });

    // 子代理（原文 §2.2）：把一段思考交给一个干净的上下文。
    // 没有模型就不装——它自己也跑不起来，装了只会让模型第一次调用就撞墙。
    slots.push(
      this.modelBrain
        ? {
            name: 'opc.investigate',
            essential: false,
            available: true,
            extension: createInvestigateToolExtension({
              taskId: resolveTask,
              scopeKey,
              run: (input, api, context) => this.runSubagent(input, api, context),
              log: (taskId, text) => {
                this.repository.addStep(taskId, text);
                const task = this.repository.getTask(taskId);
                if (task) this.emit(task);
              },
            }),
          }
        : { name: 'opc.investigate', essential: false, available: false, reason: 'no-llm' },
    );

    // 请示与交回（E3）：执行体以前只有终局的嘴——卡住只能猜，或者失败。
    slots.push({
      name: 'opc.escalate',
      essential: false,
      available: true,
      extension: createEscalateToolExtension({
        taskId: resolveTask,
        escalate: (input) => this.escalateFor(input),
      }),
    });
    slots.push({
      name: 'opc.handback',
      essential: false,
      available: true,
      extension: createHandBackToolExtension({
        taskId: resolveTask,
        handBack: (input) => this.handBackFor(input),
      }),
    });

    // 拆解的前提是"还有别的模板执行体可派"。只有一个时工具根本不装；
    // 有两个以上时，谁都可以把活交给别人——这里已经没有汇报线了。
    const assignable = this.assignableTo(personId);
    if (assignable.length > 0) {
      slots.push({
        name: 'opc.decompose',
        essential: false,
        available: true,
        extension: createDecomposeToolExtension({
          requesterId: (conversationId) =>
            getConversationContext(scopeKey, conversationId)?.ownerId ?? personId,
          parentTaskId: resolveTask,
          decompose: (parentId, requesterId, subtasks) =>
            this.decompose(parentId, requesterId, subtasks),
        }),
      });
    } else {
      slots.push({ name: 'opc.decompose', essential: false, available: false, reason: 'sole-executor' });
    }

    // Skill content is resolved at render/call time so installation stays live.
    const skills = this.deps.piSkills;
    if (skills) {
      const enabled = skills.enabled();
      const hasManagedPacks = (this.deps.skillPacks?.enabledSummaries().length ?? 0) > 0;
      // Advertising a skill the model cannot open would be a trap: the section
      // and the tool have to be on or off together.
      const canRead = hasManagedPacks || isToolEnabled(policy, 'read_skill');
      const canAuthor = canRead &&
        (hasManagedPacks || isExtensionEnabled(policy, 'opc.skills')) &&
        isToolActive(policy, 'opc.skill-authoring', 'save_skill');
      const canInstall = canRead &&
        (hasManagedPacks || isExtensionEnabled(policy, 'opc.skills')) &&
        isToolActive(policy, 'opc.skill-installer', 'install_skill');
      slots.push(
        enabled.length > 0 && canRead
          ? {
              name: 'opc.skills',
              essential: false,
              available: true,
              extension: createSkillsExtension({
                skills: () =>
                  skills.enabled().filter(
                    (skill) =>
                      (skill.name !== SKILL_CREATOR || canAuthor) &&
                      (skill.name !== SKILL_INSTALLER || canInstall),
                  ),
                stageCustom: (conversationId, name) => {
                  const workspace = workspaceOf(conversationId, scopeKey);
                  if (!workspace) throw new Error('当前会话没有登记工作区。');
                  return skills.stageCustom(workspace, name).sourceDir;
                },
                hasImageTool: () =>
                  Boolean(images?.isAvailable()) && isToolActive(policy, 'opc.image', 'generate_image'),
                hasTtsTool: () =>
                  Boolean(speech?.isTtsAvailable()) && isToolActive(policy, 'opc.speech', 'text_to_speech'),
              }),
            }
          : { name: 'opc.skills', essential: false, available: false, reason: 'no-skills' },
      );
      const authoringAvailable = canAuthor &&
        enabled.some((skill) => skill.scope === 'bundled' && skill.name === SKILL_CREATOR);
      slots.push(authoringAvailable
        ? {
            name: 'opc.skill-authoring', essential: false, available: true,
            extension: createSkillAuthoringExtension(skills, scopeKey),
          }
        : { name: 'opc.skill-authoring', essential: false, available: false, reason: 'no-skills' });
      const installerAvailable = Boolean(this.skillInstaller) && canInstall &&
        enabled.some((skill) => skill.scope === 'bundled' && skill.name === SKILL_INSTALLER);
      slots.push(installerAvailable && this.skillInstaller
        ? {
            name: 'opc.skill-installer', essential: false, available: true,
            extension: createSkillInstallerExtension(skills, this.skillInstaller, scopeKey),
          }
        : { name: 'opc.skill-installer', essential: false, available: false, reason: 'no-skills' });
    }

    // Pi extensions the user turned on in 技能与工具. They install last, so the
    // sandbox and the tool limit still see every call they make, and a disabled
    // one simply never appears here (its code was never imported).
    const external = this.deps.piExtensions;
    if (external) {
      await external.ensureLoaded();
      for (const entry of external.slots()) {
        slots.push({
          name: entry.name,
          essential: false,
          available: true,
          extension: entry.extension,
        });
      }
    }

    // 外部能力（MCP）：统一挂载固定静态 3 工具网关（mcp_discover / mcp_call / mcp_read_resource），
    // 并支持按执行体策略禁用整个 `opc.mcp` 或用 `mcp:github:*` 细粒度禁用单服务工具。
    const mcp =
      options.connectMcp === false
        ? null
        : await this.mcpMountFor(scopeKey, personId, {
            ...(options.nonBlockingMcp ? { nonBlocking: true } : {}),
            policy,
          });
    slots.push(
      mcp?.extension
        ? { name: 'opc.mcp', essential: false, available: true, extension: mcp.extension }
        : { name: 'opc.mcp', essential: false, available: false, reason: 'no-mcp-servers' },
    );

    const browser = this.deps.browser;
    const browserAvailable = browser?.status().healthy === true && browser.settings().enabled === true;
    slots.push(
      browserAvailable && browser
        ? {
            name: 'opc.browser',
            essential: false,
            available: true,
            extension: createBrowserToolExtension({
              broker: browser,
              taskId: resolveTask,
              threadId: resolveThread,
              workerId: resolveWorker,
              userId: personId,
              workspace: resolveWorkspace,
              imageProcessor: this.imageProcessor,
              requestTakeover: (req) => this.requestBrowserTakeover(req),
              authorize: (tool, title, metadata, signal, conversationId) => {
                const taskId = resolveTask(conversationId);
                if (!taskId) return false;
                return this.requestToolApproval({
                  taskId,
                  tool,
                  title,
                  ...(metadata ? { browser: metadata } : {}),
                  ...(signal ? { signal } : {}),
                });
              },
            }),
          }
        : { name: 'opc.browser', essential: false, available: false, reason: 'browser-not-installed-or-disabled' },
    );

    const desktop = this.deps.desktop;
    const desktopAvailable = desktop?.status().runtimeHealthy === true && desktop.settings().enabled === true;
    slots.push(
      desktopAvailable && desktop
        ? {
            name: 'opc.desktop',
            essential: false,
            available: true,
            extension: createDesktopToolExtension({
              broker: desktop,
              taskId: resolveTask,
              workerId: resolveWorker,
              imageProcessor: this.imageProcessor,
              requestTakeover: (req) => this.requestDesktopTakeover(req),
              authorize: (tool, title, metadata, signal, conversationId) => {
                const taskId = resolveTask(conversationId);
                if (!taskId) return false;
                return this.requestToolApproval({
                  taskId,
                  tool,
                  title,
                  ...(metadata ? { desktop: metadata } : {}),
                  ...(signal ? { signal } : {}),
                });
              },
            }),
          }
        : { name: 'opc.desktop', essential: false, available: false, reason: 'desktop-not-installed-or-disabled' },
    );

    const douyin = this.deps.douyin;
    const douyinAvailable = douyin?.status().healthy === true && douyin.settings().enabled === true;
    slots.push(
      douyinAvailable && douyin
        ? {
            name: 'opc.douyin',
            essential: false,
            available: true,
            extension: createDouyinToolExtension({
              broker: douyin,
              taskId: resolveTask,
              threadId: resolveThread,
              workerId: resolveWorker,
              userId: personId,
              workspace: resolveWorkspace,
              requestTakeover: (req) => this.requestDouyinTakeover(req),
              authorize: (tool, title, metadata, signal, conversationId) => {
                const taskId = resolveTask(conversationId);
                if (!taskId) return false;
                return this.requestToolApproval({
                  taskId,
                  tool,
                  title,
                  alwaysAsk: true,
                  ...(metadata ? { douyin: metadata } : {}),
                  ...(signal ? { signal } : {}),
                });
              },
            }),
          }
        : { name: 'opc.douyin', essential: false, available: false, reason: 'douyin-not-installed-or-disabled' },
    );

    return { slots, mcpMount: mcp };
  }

  /**
   * Builds the extension registry for one employee (or shared owner pool).
   *
   * This is the single source of truth for "what can this agent do": the harness
   * opens with this registry, and the capability/stack pages read the same slots.
   * Conditions and the employee's deny-list live here on purpose, so no page can
   * describe a tool the model does not get.
   */
  private async buildRegistryWithMeta(
    subject: RegistrySubject,
    options?: { connectMcp?: boolean; nonBlockingMcp?: boolean },
  ): Promise<{ registry: Registry; mcpMount: McpMount | null }> {
    const { slots, mcpMount } = await this.buildToolSlots(subject, options);
    const policy = subject.policy ?? EMPTY_TOOL_POLICY;

    // The registry carries our durable task definition: without it a resumed
    // task is "blocked: missing_task".
    const registry = createRegistry();
    registry.install(
      defineExtension({
        name: 'opc.work',
        tasks: [WorkTaskDefinition],
        hooks: [toolCallStopReasonCompatHook(), cacheDiagnosticsHook('worker')],
        sections: [section('worker-role', () => WORKER_ROLE_SECTION)],
      }),
    );
    // 动作流（W6）：工具调用 → `task_trace`。装在这里而不是每个工具里，
    // 因为它是"所有调用的旁听者"，不该由哪个工具自己负责。
    const scopeKey = subject.id;
    registry.install(createTraceExtension({ scopeKey }));
    // 上下文卫生：限制单次请求内联历史图片数量与字节预算，防止多轮大图滚雪球拖垮延迟。
    registry.install(createWorkerContextHygieneExtension());

    const hasManagedPacks = (this.deps.skillPacks?.enabledSummaries().length ?? 0) > 0;
    const canonicalizeExtension = (extension: Extension, applyPolicy: boolean): Extension => {
      const filtered = applyPolicy ? filterExtensionTools(extension, policy) : extension;
      if (!filtered.tools || filtered.tools.length <= 1) return filtered;
      return {
        ...filtered,
        tools: [...filtered.tools].sort((left, right) => left.name.localeCompare(right.name)),
      };
    };
    const install = (slot: ToolSlot) => {
      if (!slot.available || !slot.extension) return;
      const forceGlobalSkills = slot.name === 'opc.skills' && hasManagedPacks;
      if (!slot.essential && !forceGlobalSkills && !isExtensionEnabled(policy, slot.name)) return;
      registry.install(canonicalizeExtension(slot.extension, !forceGlobalSkills));
    };

    // Coding tools first (sorted deterministically for byte-identical Layer 0 KV prefix);
    // the sandbox is installed right after so `beforeTool` is the single choke point for path policy.
    const personId = subject.ownerId ?? subject.id;
    const fallbackTask = () => {
      const active = this.activeTasksByHarness.get(scopeKey);
      if (active && active.size === 1) return active.values().next().value;
      return currentTaskIdFor(scopeKey, personId);
    };
    const essentialSlots = slots
      .filter((slot) => slot.essential)
      .sort((left, right) => left.name.localeCompare(right.name));
    for (const slot of essentialSlots) install(slot);
    registry.install(
      createSandboxExtension({
        scopeKey,
        readOnlyRoots: () => this.runtime.sandboxRoots(),
        windowsShellMode: () => this.deps.shellExecution?.get().windowsMode ?? 'safe-auto',
        authorizeShell: ({ conversationId, tool, command, cwd, signal }) => {
          const taskId = resolveTaskIdForConversation(scopeKey, conversationId, fallbackTask);
          if (!taskId) return true;
          return this.requestToolApproval({
            taskId,
            tool,
            title: '在工作区执行终端命令',
            shell: { command, cwd },
            ...(signal ? { signal } : {}),
          });
        },
      }),
    );
    const optionalSlots = slots
      .filter((slot) => !slot.essential)
      .sort((left, right) => left.name.localeCompare(right.name));
    for (const slot of optionalSlots) install(slot);

    return { registry, mcpMount };
  }

  private async buildRegistry(
    subject: RegistrySubject,
    options?: { connectMcp?: boolean; nonBlockingMcp?: boolean },
  ): Promise<Registry> {
    return (await this.buildRegistryWithMeta(subject, options)).registry;
  }

  /**
   * 一个**执行体**的模型与工具策略，以及运行时现在能装什么。
   *
   * 按 worker 而不是按人查：§2.2 说 Worker 挂载完整的执行工具，那么"它装了哪些、
   * 还差什么"就是它自己的问题。一条线可以有多个执行体，它们本来就可以不一样。
   */
  stack = async (workerId: string): Promise<WorkerStackView> => {
    const worker = this.threads.getWorker(workerId);
    if (!worker) throw new Error(`未知执行体：${workerId}`);

    const subject = subjectOfWorker(worker);
    const policy = subject.policy ?? EMPTY_TOOL_POLICY;
    const slots = await this.toolSlots(subject);
    const pinned =
      worker.modelProvider && worker.modelId
        ? { providerId: worker.modelProvider, modelId: worker.modelId }
        : null;
    return {
      workerId,
      name: worker.name,
      model: pinned,
      modelLabel: pinned ? labelOf(this.deps.modelConfig, pinned) : '',
      defaultModel: this.deps.modelConfig?.getDefaults().llm ?? null,
      policy,
      extensions: slots.map((slot) => {
        const enabled =
          slot.available && (slot.essential || isExtensionEnabled(policy, slot.name));
        return {
          name: slot.name,
          essential: slot.essential,
          available: slot.available,
          ...(slot.reason ? { reason: slot.reason } : {}),
          enabled,
          tools: (slot.extension?.tools ?? []).map((tool) => ({
            name: tool.name,
            label: tool.name,
            available: slot.available,
            enabled: enabled && isToolActive(policy, slot.name, tool.name),
          })),
        };
      }),
    };
  };

  /**
   * 改执行体的模型 / 工具策略，并丢掉缓存的 harness，让下一个任务立刻用新的。
   *
   * 工具装在 harness 的注册表里、开库时固定；模型是每个任务解析的，所以只有
   * 注册表需要重建。
   */
  setStack = async (workerId: string, input: WorkerStackInput): Promise<WorkerStackView> => {
    const worker = this.threads.getWorker(workerId);
    if (!worker) throw new Error(`未知执行体：${workerId}`);

    const slots = await this.toolSlots(subjectOfWorker(worker));
    const knownExtensions = new Map(slots.map((slot) => [slot.name, slot]));

    let policy: ToolPolicy | undefined;
    if (input.policy) {
      policy = normalizeToolPolicy(input.policy);
      const unknown = policy.disabledExtensions.filter((name) => !knownExtensions.has(name));
      if (unknown.length > 0) throw new Error(`未知的扩展：${unknown.join('、')}`);
      const essential = policy.disabledExtensions.filter(
        (name) => knownExtensions.get(name)?.essential,
      );
      if (essential.length > 0) throw new Error(`核心扩展不能关闭：${essential.join('、')}`);
      // Tool names are deliberately not validated: a deny-list entry for a tool
      // whose provider is temporarily unavailable must survive, not make the
      // whole save fail when you changes something else.
    }

    if (input.model) {
      const provider = this.deps.modelConfig
        ?.listProviders()
        .find((entry) => entry.id === input.model?.providerId);
      const model = provider?.models.find((entry) => entry.id === input.model?.modelId);
      if (!provider || !model) throw new Error('模型不存在或未配置');
      if (model.capability !== 'chat') throw new Error('执行体只能配置对话模型');
      if (model.chatEnabled === false) throw new Error('该模型未启用对话能力');
    }

    if (policy) this.threads.setWorkerPolicy(workerId, JSON.stringify(policy));
    if (input.model !== undefined) {
      this.threads.setWorkerModel(
        workerId,
        input.model?.providerId ?? null,
        input.model?.modelId ?? null,
      );
    }

    const poolKey = `pool-${worker.ownerId ?? workerId}`;
    await this.evictRuntime(poolKey);
    return this.stack(workerId);
  };

  /**
   * Public hook called when Router (`close_line`) retires a thread worker.
   * Under the unified shared pool (`pool-<ownerId>`), retiring one thread never tears
   * down the owner's pool (reclamation is handled by idle TTL / LRU / setStack / dispose).
   */
  evictWorkerRuntime = async (_workerId: string): Promise<void> => undefined;

  private markTaskActive(taskId: string, runtimeKey: string, harnessKey: string): void {
    runningTaskByWorker.set(runtimeKey, taskId);
    let set = this.activeTasksByHarness.get(harnessKey);
    if (!set) {
      set = new Set<string>();
      this.activeTasksByHarness.set(harnessKey, set);
    }
    set.add(taskId);
    this.taskToHarnessKey.set(taskId, harnessKey);
  }

  private releaseActiveTask(taskId: string): string | undefined {
    const harnessKey = this.taskToHarnessKey.get(taskId);
    if (harnessKey) {
      this.taskToHarnessKey.delete(taskId);
      const set = this.activeTasksByHarness.get(harnessKey);
      if (set) {
        set.delete(taskId);
        if (set.size === 0) this.activeTasksByHarness.delete(harnessKey);
      }
    }
    const finishedRuntimeKeys: string[] = [];
    for (const [runtimeKey, running] of runningTaskByWorker) {
      if (running === taskId) {
        runningTaskByWorker.delete(runtimeKey);
        finishedRuntimeKeys.push(runtimeKey);
      }
    }
    const keysToTouch = new Set<string>(finishedRuntimeKeys);
    if (harnessKey) keysToTouch.add(harnessKey);
    for (const key of keysToTouch) {
      const cachedHarness = this.harnesses.get(key);
      if (cachedHarness) cachedHarness.lastUsedAt = Date.now();
      if (this.dirtyHarnesses.has(key) && !this.hasActiveTasksOnHarness(key)) {
        this.dirtyHarnesses.delete(key);
        void this.evictRuntime(key);
      }
    }
    return harnessKey;
  }

  private hasActiveTasksOnHarness(harnessKey: string): boolean {
    const active = this.activeTasksByHarness.get(harnessKey);
    if (active && active.size > 0) return true;
    return runningTaskByWorker.has(harnessKey) || Boolean(this.queue.activeTask(harnessKey));
  }

  /** Evicts idle worker harnesses beyond TTL or the idle LRU cap to reclaim SQLite page cache & RAM. */
  private async sweepIdleHarnesses(): Promise<void> {
    const now = Date.now();
    const idleEntries: Array<[string, EmployeeHarness]> = [];
    for (const [key, entry] of this.harnesses) {
      if (this.hasActiveTasksOnHarness(key)) continue;
      if (now - entry.lastUsedAt >= WorkService.HARNESS_IDLE_TTL_MS) {
        await this.evictRuntime(key);
      } else {
        idleEntries.push([key, entry]);
      }
    }
    if (idleEntries.length > WorkService.MAX_IDLE_HARNESSES) {
      idleEntries.sort((a, b) => a[1].lastUsedAt - b[1].lastUsedAt);
      const excess = idleEntries.length - WorkService.MAX_IDLE_HARNESSES;
      for (let i = 0; i < excess; i += 1) {
        const pair = idleEntries[i];
        if (pair) await this.evictRuntime(pair[0]);
      }
    }
  }

  /** 关掉一个执行体/共享池的运行时。若此刻仍有在途任务，先记为 dirty，等全部在途任务收敛后立刻重建，避免半路关闭导致 Harness is closed。 */
  private async evictRuntime(workerId: string, options?: { force?: boolean }): Promise<void> {
    this.routerCapabilitiesCache = null;
    if (!options?.force && this.hasActiveTasksOnHarness(workerId)) {
      this.dirtyHarnesses.add(workerId);
      return;
    }
    this.dirtyHarnesses.delete(workerId);
    // 挂载也要丢：注册表要重建，而挂载是"这个执行体看到的那份目录"——留着它，
    // 设置页改完 `mcp.json` 之后新的服务器不会出现。
    const mountOpening = this.mcpMounts.get(workerId);
    this.mcpMounts.delete(workerId);
    this.mcpServers.delete(workerId);
    if (mountOpening) {
      try {
        // Unsubscribe from tools/list_changed before discarding the mount.  A
        // plain map clear would leave the old connection's listener alive and
        // let a stale MCP directory repopulate a newly built registry.
        await (await mountOpening).close();
      } catch (error) {
        console.warn('关闭执行体 MCP 挂载失败（栈已变更）', error);
      }
    }
    const entry = this.harnesses.get(workerId);
    if (!entry) return;
    this.harnesses.delete(workerId);
    const context = await getBackgroundContext();
    try {
      await entry.harness.close(context);
    } catch (error) {
      console.warn('关闭执行体 harness 失败（栈已变更）', error);
    }
  }

  /**
   * Drops every cached harness after a company-wide capability change (an
   * external Pi extension was enabled or disabled). Registries are fixed at open
   * time, so without this the change would only apply after a restart.
   */
  invalidateAllHarnesses = async (): Promise<void> => {
    this.routerCapabilitiesCache = null;
    this.executionEnvCache.clear();
    // A mount can be created by the capability/stack pages before any harness
    // exists.  Include mount-only keys and close every mount so a newly saved
    // server cannot reuse a stale directory or listener until restart.
    const runtimeKeys = new Set([...this.harnesses.keys(), ...this.mcpMounts.keys()]);
    for (const runtimeKey of runtimeKeys) {
      await this.evictRuntime(runtimeKey);
    }
  };



  private emit(task: WorkTask): void {
    this.deps.upsertTaskCard(task);
    this.listeners.forEach((listener) => listener(task));
  }

  private emitProgress(event: WorkerProgressEvent): void {
    this.progressListeners.forEach((listener) => {
      try {
        listener(event);
      } catch {
        // Best-effort sideband UI telemetry.
      }
    });
  }

  private emitTraceProgress(
    taskId: string,
    toolName: string,
    argsDigest: string,
    ok: boolean | null,
    phase: 'tool_start' | 'tool_end' = 'tool_end',
    ms?: number,
    at: number = Date.now(),
  ): void {
    if (this.progressListeners.size === 0) return;
    const task = this.repository.getTaskSummary(taskId);
    if (!task?.threadId) return;
    this.emitProgress({
      threadId: task.threadId,
      taskId: task.id,
      ...(task.workerId ? { workerId: task.workerId } : {}),
      title: task.title,
      toolName,
      phase,
      argsDigest,
      ...(ms === undefined ? {} : { ms }),
      summary: argsDigest ? `${toolName} · ${argsDigest}` : toolName,
      ok,
      state: 'running',
      at,
    });
  }

  /** Keep the worker roster truthful while the task ledger remains authoritative. */
  private setWorkerRuntimeStatus(task: WorkTask, status: 'idle' | 'running'): void {
    const workerId = task.workerId;
    if (!workerId) return;
    const worker = this.threads.getWorker(workerId);
    if (!worker || worker.status === status) return;
    try {
      this.threads.setWorkerStatus(workerId, status);
    } catch (error) {
      // Runtime presentation must never make a durable task fail.
      console.warn('[work] worker runtime status update failed', error);
    }
  }

  /**
   * 请示：把一句"我定不了"投到线上（E3）。
   *
   * 等级由宿主决定，不由模型决定：**同一件事问第二次就不再插队**。第一次是 `decide`
   * ——他会放下手上的事；第二次是 `notify`——你看得见，但它不插队。一个执行体在同一件
   * 事上请示两次，说明它不该接这件事。
   *
   * 它落一条 `report`，不是落一条进度。进度走步骤流：每一步都汇报，Router 就变成日志
   * 消费者了（§3.2 只接收两种东西：没有归属的新事件，和要开口的汇报）。
   */
  escalateFor = (input: {
    taskId: string;
    question: string;
    tried: string;
    suggestion: string;
    /** 这件事叫什么。同一件事问第二次才降级；换一件事照样打断人。 */
    subject?: string;
  }): { level: 'decide' | 'notify' } => {
    const task = this.repository.getTask(input.taskId);
    if (!task?.threadId) throw new Error('这条任务不在任何工作线上，没有可请示的地方');

    // 数的是**同一件事**问过几次，不是这条任务问过几次（W-G5）。
    const previous = countEscalations(task.steps, input.subject);
    // 静默线上的请示也不插队：这条线本来就是我自作主张开的，不能反过来向他要决定。
    const speculative = this.threads.getThread(task.threadId)?.speculative === true;
    const level = speculative ? 'notify' : escalationLevel(previous);
    const tag = escalationTag(input.subject);
    this.repository.addStep(input.taskId, `请示${tag}：${input.question}`);

    const body = [
      input.question,
      input.tried ? `试过：${input.tried}` : '',
      input.suggestion ? `建议：${input.suggestion}` : '',
      `（${task.title} · ${task.id}）`,
    ]
      .filter((line) => line.length > 0)
      .join('\n');
    this.threads.addReport({
      threadId: task.threadId,
      level,
      title: `请示：${input.question}`,
      body,
      // 回答要落到**问这个问题的那件活**上，不能落到"这条线上最近的一件"。
      taskId: task.id,
      kind: 'question',
    });
    // 在等人做决定，这条线就不再是"在跑"。
    if (level === 'decide') this.threads.setState(task.threadId, 'waiting');

    const updated = this.repository.getTask(input.taskId);
    if (updated) this.emit(updated);
    return { level };
  };

  /**
   * 交回：这条线不该由我做（原文 §3.2）。
   *
   * 三件事：退订（后续事件不再直通给它）、线回到 `open`（等别人接或等人重新分派）、
   * 留一条 `decide` 说明原因。**它不是失败**——失败要花掉一次尝试和一笔预算，而"这不是
   * 我该做的"是一次成功的判断。
   */
  handBackFor = (input: { taskId: string; reason: string }): { ok: boolean; reason?: string } => {
    const task = this.repository.getTask(input.taskId);
    if (!task) return { ok: false, reason: '未知任务' };
    if (!task.threadId) return { ok: false, reason: '这条任务不在任何工作线上' };

    this.threads.unsubscribe(task.threadId, task.workerId ?? task.assigneeId);
    this.threads.setState(task.threadId, 'open');
    this.handedBack.add(task.id);
    this.repository.addStep(task.id, `交回：${input.reason}`);
    this.threads.addReport({
      threadId: task.threadId,
      level: 'decide',
      title: task.title,
      body: `我把这件事交回了：${input.reason}\n（${task.id}）`,
      taskId: task.id,
    });

    const updated = this.repository.getTask(task.id);
    if (updated) this.emit(updated);
    return { ok: true };
  };

  /**
   * 子代理真的跑一次（原文 §2.2）。
   *
   * 三件事决定了它的形状：
   *
   * 1. **它有自己的会话、自己的上下文**，但**共用父执行体的 harness**（也就是同一份
   *    registry）：它是这个人派出去的手，不是另一个人。
   * 2. **它的 cwd 是临时目录，沙箱只放行那一个可写根**。父任务的工作目录对它只读——
   *    这一条不靠提示词，靠沙箱：验收只认父目录里的产物，子代理要是能往里写，父就失去
   *    了"我交出的是什么"的确定性。
   * 3. **账记在父任务上**。账目里不该出现"没有任务的支出"，否则线级预算说不清"这件事
   *    值不值"。
   */
  private async runSubagent(
    request: {
      taskId: string;
      question: string;
      expects: string;
    },
    api: SubagentToolApi,
    ctx: Context,
  ): Promise<SubagentAnswer> {
    const task = this.repository.getTask(request.taskId);
    if (!task) throw new Error('父任务不见了');
    if (!this.deps.modelConfig) throw new Error('没有配置模型');

    const identity = runtimeIdentityFor(task);
    const model = resolveWorkerModelRef({
      worker: this.threads.getWorker(identity.runtimeKey),
      modelConfig: this.deps.modelConfig,
    });
    if (!model) throw new Error('执行体没有可用的模型');

    const workspaceDir = path.resolve(this.deps.paths.workspaceDir, task.workspaceRelPath);
    const scratchDir = path.join(
      this.deps.paths.userData,
      'scratch',
      task.id,
      `sub-${crypto.randomUUID().slice(0, 8)}`,
    );
    ensureDir(scratchDir);

    const harnessEntry = await this.harnessFor(identity);
    const { harness, scopeKey } = harnessEntry;

    /*
     * 子会话**归这个工具调用所有**，和父会话在同一个 harness 里。
     *
     * 归它所有买来三样手写不出来的东西：**中止顺着所有权传下去**、**重启认得出是
     * 同一个子会话**（`scanConversations({ownerTaskId})`）、**界面能挂上去看它在
     * 干什么**（`api.details`）。
     */
    const childId = await api.commit(async (tx) => {
      const existing = (await tx.scanConversations({ ownerTaskId: api.taskId }, 1)).items[0];
      if (existing !== undefined) return existing.id;
      const created = await tx.createConversation({
        ownership: { kind: 'task', taskId: api.taskId },
      });
      // 子会话**继承父的 agent**（同一套工具、同一个模型），这里改：
      // 模型（执行体可能 pinned 了自己的）、思考档位（严格遵循设置页配置）、
      // 工作目录（临时目录）以及裁剪非调研类工具（避免子代理工具菜单臃肿）。
      const subagentThinking = this.deps.modelConfig!.getThinking() || 'medium';
      await configure(tx, created.id, {
        model: { provider: model.providerId, modelId: model.modelId },
        thinkingLevel: subagentThinking as never,
        cwd: scratchDir,
      });
      const agentState = await tx.doc(AgentDoc, created.id);
      const existingRemove = Array.isArray(agentState.modelTools) ? [] : (agentState.modelTools?.remove ?? []);
      const remove = [...new Set([...existingRemove, ...SUBAGENT_STRIPPED_TOOLS])];
      const existingAdd = Array.isArray(agentState.modelTools)
        ? []
        : (agentState.modelTools?.add ?? []).filter((name) => !remove.includes(name));
      agentState.modelTools = {
        remove,
        ...(existingAdd.length > 0 ? { add: existingAdd } : {}),
      };
      return created.id;
    }, ctx);

    const beforeSnap = await readConversationUsage(harness, childId, ctx);

    // 沙箱只放行一个可写根。父任务的工作目录不在里面，所以"写不进去"是执行出来的，
    // 不是叮嘱出来的（读仍然放行）。同时用 `scopeKey` 绑定会话上下文以兼容共享池。
    const unregisterConvCtx = registerConversationContext(scopeKey, childId, {
      taskId: task.id,
      ...(task.threadId ? { threadId: task.threadId } : {}),
      workerId: task.workerId ?? identity.runtimeKey,
      ownerId: identity.ownerId,
      workspaceDir: scratchDir,
      isSubagent: true,
    });
    registerSandboxWorkspace(childId, scratchDir, scopeKey);
    const unregisterSubagent = registerSubagentConversation(childId, scopeKey);
    try {
      // UI 顺着这条 details 找得到子会话：不写它，界面上就只有一个"查了一下"的黑盒。
      await api.details({ conversationId: String(childId) }, ctx);

      const handle = await api.conversation(childId, ctx);
      if (!handle) throw new Error('拿不到子会话的句柄');

      const submission = await handle.submit(
        {
          type: 'input',
          content: buildSubagentPrompt({
            ...request,
            deliverableSpec: task.deliverableSpec,
            workspaceDir,
            scratchDir,
            constraints: this.constraintsFor(task),
          }),
          // 重启之后同一个 requestId 找得到同一次提交，不会问第二遍。
          requestId: `subagent:${api.taskId}`,
        },
        ctx,
      );
      const settled = await submission.wait(ctx);

      // Read child's own UsageDoc in O(1). Because HarnessBrain.execute() also reads only
      // the parent conversation's UsageDoc, we record the child's delta against `task.id`
      // so parent billing includes subagent spend without cross-thread double-counting.
      const afterSnap = await readConversationUsage(harness, childId, ctx);
      if (afterSnap.scoped) {
        recordSubagentUsage(task.id, subtractUsageState(beforeSnap.state, afterSnap.state));
      }
      const price = this.pricingFor(model);
      const { tokens, costUsd } = priceUsage(beforeSnap.state, afterSnap.state, price);

      if (settled.type !== 'input' || settled.status !== 'done') {
        throw new Error(`子代理未完成（${settled.type === 'input' ? settled.status : settled.type}）`);
      }

      // 答案是它这一轮的**结果条目**，不是"最后一条消息"：`settled.answer` 是具体
      // 那一条的 id，所以这里没有猜。以前约定 `answer.md`，那是在用一个文件协议补
      // 一件平台本来就给了的事。
      const answerEntry = await api.commit((tx) => tx.entry(AssistantEntry, settled.answer), ctx);

      return {
        answer: textOfEntry(answerEntry),
        written: listWorkspaceFiles(scratchDir).map((file) => file.relPath),
        tokens,
        costUsd,
      };
    } finally {
      unregisterSubagent();
      unregisterConvCtx();
      unregisterSandboxWorkspace(childId, scopeKey);
    }
  }

  /**
   * 子代理要继承的**约束**（不是历史）。
   *
   * 用户对输出的要求对子输出同样成立，所以常驻约束、做事规矩、工作台规定都带上；
   * 父的对话历史一概不给——隔离正是它有价值的原因。
   */
  private constraintsFor(task: WorkTask): string[] {
    const rules: string[] = [];
    if (this.deps.memoryStore) {
      for (const rule of this.deps.memoryStore.listRules()) rules.push(rule);
    }
    if (this.deps.facts) {
      const scopes = [
        { type: 'global' as const },
        ...(task.threadId ? [{ type: 'thread' as const, id: task.threadId }] : []),
      ];
      for (const fact of this.deps.facts.current(scopes)) rules.push(fact.statement);
    }
    return rules;
  }

  private pricingFor(model: { providerId: string; modelId: string }): {
    inputUsdPerM: number;
    outputUsdPerM: number;
  } {
    const provider = this.deps.modelConfig?.listProviders().find((entry) => entry.id === model.providerId);
    const found = provider?.models.find((entry) => entry.id === model.modelId);
    return { inputUsdPerM: found?.inputUsdPerM ?? 0, outputUsdPerM: found?.outputUsdPerM ?? 0 };
  }

  /**
   * 这条线上的原始记录，按时间排，取最近几条。
   *
   * 三样东西，各有各的用途：**事件**是这件事的来由（用户原话、CI 输出、PR 评论）；
   * **汇报**是之前几轮的结果（干成过什么、哪里没过）；**任务**是这条线跑过几回、
   * 每次要求什么。
   *
   * 当前这条任务自己不进去——它是"背景"，不是"背景里的自己"。
   */
  recordsOfThread(threadId: string, currentTaskId = ''): TaskRecord[] {
    const sources: RecordSource[] = [];

    for (const event of this.threads.listEventsOf(threadId, 6)) {
      sources.push({
        kind: 'event',
        id: event.id,
        title: `${event.source}/${event.kind}`,
        body: bodyOf(event.payload),
        at: event.createdAt,
      });
    }

    for (const report of this.threads.listReportsOf(threadId, 4)) {
      sources.push({
        kind: 'report',
        id: report.id,
        title: `${report.level} · ${report.title}`,
        body: report.body,
        at: report.createdAt,
      });
    }

    for (const task of this.repository.listByThread(threadId, 4)) {
      if (task.id === currentTaskId) continue;
      sources.push({
        kind: 'task',
        id: task.id,
        title: `${task.status} · ${task.title}`,
        body: `${task.brief}\n交付物：${task.deliverableSpec}`,
        at: task.createdAt,
      });
    }

    return buildRecords(sources);
  }

  /**
   * `recall` 的读侧：按 id 取这一条线上的一条记录的全文。
   *
   * 作用域在这里守住——不是模型说查什么就查什么。`out-of-scope` 和 `not-found`
   * 分开报：前者是边界（它该知道边界在哪），后者是打错了。
   */
  recallRecord(input: { taskId: string; id: string; page: number }): RecallOutcome {
    const task = this.repository.getTask(input.taskId);
    if (!task?.threadId) return { found: false, reason: 'no-task' };
    const threadId = task.threadId;

    const event = this.threads.getEvent(input.id);
    if (event) {
      if (event.threadId !== threadId) return { found: false, reason: 'out-of-scope' };
      return {
        found: true,
        text: recallView(bodyOf(event.payload), event.id, input.page),
      };
    }

    const report = this.threads.getReport(input.id);
    if (report) {
      if (report.threadId !== threadId) return { found: false, reason: 'out-of-scope' };
      return {
        found: true,
        text: recallView(`${report.title}\n\n${report.body}`, report.id, input.page),
      };
    }

    const other = this.repository.getTask(input.id);
    if (other) {
      if (other.threadId !== threadId) return { found: false, reason: 'out-of-scope' };
      return {
        found: true,
        text: recallView(
          `${other.title}\n\n${other.brief}\n\n交付物：${other.deliverableSpec}`,
          other.id,
          input.page,
        ),
      };
    }

    return { found: false, reason: 'not-found' };
  }

  /**
   * Tells the task's line of work what happened, and how loudly.
   *
   * Called at every point a task can reach an outcome — the run finishing, the
   * manager's verdict, the your own decision — and de-duplicated by status, so
   * a task that goes accepted → review → accepted reports once, at the end.
   */
  private reportToThread(taskId: string): boolean {
    const task = this.repository.getTask(taskId);
    if (!task) return false;
    // 交回过的任务不再改线的状态：线已经回到 open 等别人接手，一条"跑完了"会把它按回去。
    if (this.handedBack.has(task.id)) return false;
    const thread = task.threadId ? this.threads.getThread(task.threadId) : null;
    const outcome = threadOutcomeFor(task, { speculative: thread?.speculative === true });
    if (!outcome) return false;
    if (this.reportedThreads.get(task.id) === task.status) return false;
    this.reportedThreads.set(task.id, task.status);
    while (this.reportedThreads.size > WorkService.MAX_TRACKED_THREAD_ENTRIES) {
      const oldestKey = this.reportedThreads.keys().next().value;
      if (oldestKey === undefined) break;
      this.reportedThreads.delete(oldestKey);
    }

    const threadId = task.threadId;
    if (!threadId) return false;

    /*
     * 一条线的状态由它的**根任务**决定，不由子任务决定。
     *
     * 以前是任何任务跑完都改线状态，于是"谁先跑完谁说了算"：父还在等子，线已经是
     * `done` 了；子再失败，线又变 `failed`——而你看到的是最后写进去的那一条，还以为
     * 整件事挂了。团队只有一个收口人，那个人是根任务。
     */
    const isChild = Boolean(task.parentTaskId);
    if (!isChild) this.threads.setState(threadId, outcome.state);

    if (outcome.report) {
      const resultBlocks = this.taskResultBlocks.get(task.id);
      this.taskResultBlocks.delete(task.id);

      this.threads.addReport({
        threadId,
        ...outcome.report,
        taskId: task.id,
        result: {
          taskId: task.id,
          status: task.status === 'accepted' || task.status === 'delivered'
            ? 'accepted'
            : task.status === 'rejected'
              ? 'rejected'
              : task.status === 'failed'
                ? 'failed'
                : 'waiting',
          conclusion: outcome.report.body,
          artifacts: task.artifacts,
          ...(resultBlocks && resultBlocks.length > 0 ? { blocks: resultBlocks } : {}),
          acceptance: task.acceptance ?? null,
          evidence: (task.records ?? []).map((record) => ({
            kind: record.kind === 'event' ? ('source' as const) : ('record' as const),
            label: record.title,
            refId: record.id,
            excerpt: record.excerpt,
          })),
        },
        // 子任务的终局一律只留记录：它该由父先消化（父知道全局，你只知道这一条），
        // 不该赶在父汇总之前占用你的一次注意。
        ...(isChild ? { level: 'silent' as AttentionLevel } : {}),
      });
      // Spend belongs to the line of work, not only to the person (§8 axis flip).
      if (this.threads.charge(threadId, task.tokensUsed) && !this.warnedThreads.has(threadId)) {
        this.warnedThreads.add(threadId);
        this.threads.addReport({
          threadId,
          // 静默线超预算也只说一次、且不插队：它是我自己开的，不该让他替我焦虑。
          level: thread?.speculative ? 'notify' : 'decide',
          title: task.title,
          body: '这条工作线已经超出它自己的额度，继续还是收手？',
          taskId: task.id,
        });
      }
      return true;
    }
    return false;
  }

  /**
   * 运行时主体：优先是这个执行体本身；旧任务还没有 worker 行时，用一个不含
   * `ownerId` 的通用主体（没有同事、没有可拆的活、策略为空）。
   */
  private subjectFor(identity: RuntimeIdentity): RegistrySubject {
    const worker = this.threads.getWorker(identity.runtimeKey);
    if (worker) return subjectOfWorker(worker);
    return { id: identity.ownerId, name: identity.ownerId, template: 'research', skills: [] };
  }

  /**
   * Who may take a subtask from this execution body: every other live *template* worker.
   *
   * Querying template workers (instead of all historical thread-scoped workers) avoids
   * ghost-mounting `decompose_task` in single-worker setups once past threads exist.
   * Falls back to standalone workers (`!ownerId`) only for bare test databases without templates.
   */
  private assignableTo(workerId: string): { id: string }[] {
    const worker = this.threads.getWorker(workerId);
    const selfOwner = worker?.ownerId ?? workerId;
    const templates = this.threads.listTemplateWorkers();
    if (templates.length > 0) {
      return templates
        .filter((candidate) => candidate.id !== workerId && candidate.id !== selfOwner)
        .map((candidate) => ({ id: candidate.id }));
    }
    return this.threads
      .listAllWorkers()
      .filter((candidate) => !candidate.ownerId && candidate.id !== workerId && candidate.id !== selfOwner)
      .map((candidate) => ({ id: candidate.id }));
  }

  /**
   * The execution body for (thread, executor), created on first use.
   *
   * Idempotent by design: a thread with five tasks from the same executor gets one
   * worker, so its context is built once instead of five times. When the dispatcher
   * hands us a live worker id (the seeded default executor), its name / template /
   * skills / model are carried onto the thread-scoped copy.
   */
  private ensureWorker(threadId: string, executorId: string) {
    const existing = this.threads.getWorker(executorId);
    if (existing?.threadId === threadId) return existing;

    // The model is pinned here, at creation: a line of work keeps the runtime it
    // started with, so a later change of the company default does not silently
    // swap the brain under unfinished work.
    const model = resolveWorkerModelRef({
      worker: existing,
      modelConfig: this.deps.modelConfig,
    });
    return this.threads.ensureWorker({
      threadId,
      ownerId: executorId,
      name: existing?.name ?? executorId,
      ...(existing ? { template: existing.template, skills: existing.skills } : {}),
      ...(model ? { modelProvider: model.providerId, modelId: model.modelId } : {}),
    });
  }

  /**
   * Resolves the single unified shared pooled Harness (`agents/pool-<ownerId>.sqlite`)
   * for any execution body, eliminating per-thread SQLite creation + 3x DDL migrations.
   */
  private resolveHarnessPlan(identity: RuntimeIdentity): {
    harnessKey: string;
    subject: RegistrySubject;
  } {
    const worker = this.threads.getWorker(identity.runtimeKey);
    const poolOwner = worker?.ownerId || identity.ownerId || identity.runtimeKey;
    const templateOwner =
      poolOwner !== identity.runtimeKey ? this.threads.getWorker(poolOwner) : worker;

    const harnessKey = `pool-${poolOwner}`;
    const baseSubject = templateOwner
      ? subjectOfWorker(templateOwner)
      : this.subjectFor(identity);
    return {
      harnessKey,
      subject: {
        ...baseSubject,
        id: harnessKey,
        ownerId: poolOwner,
      },
    };
  }

  private getOrCreateExecutionEnv(cwd: string): OpcExecutionEnv {
    const resolved = path.resolve(cwd);
    const cached = this.executionEnvCache.get(resolved);
    if (cached) {
      this.executionEnvCache.delete(resolved);
      this.executionEnvCache.set(resolved, cached);
      return cached;
    }
    const created = new OpcExecutionEnv({
      cwd: resolved,
      shellEnv: this.runtime.envFor(),
    });
    this.executionEnvCache.set(resolved, created);
    while (this.executionEnvCache.size > WorkService.MAX_EXECUTION_ENV_CACHE) {
      const oldest = this.executionEnvCache.keys().next().value;
      if (oldest === undefined) break;
      this.executionEnvCache.delete(oldest);
    }
    return created;
  }

  /**
   * No-op under the unified pooled Worker Harness: `task_step` in `company.sqlite`
   * is the single authoritative step ledger, while `work.step` entries in `root`
   * had zero readers and only bloated the shared pool SQLite.
   */
  private async recordDurableStep(_taskId: string, _text: string): Promise<void> {
    return;
  }

  /**
   * Opens (or reuses) the shared pooled runtime (`agents/pool-<ownerId>.sqlite`)
   * for an execution body's template owner.
   */
  private getCachedWorkerCompaction(): ReturnType<typeof buildWorkerCompactionSettings> | undefined {
    const modelConfig = this.deps.modelConfig;
    if (!modelConfig) return undefined;
    const version = modelConfig.configVersion;
    if (this.workerCompactionCache && this.workerCompactionCache.version === version) {
      return this.workerCompactionCache.value;
    }
    const value = buildWorkerCompactionSettings(
      modelConfig.getCompaction(),
      modelConfig.listProviders(),
    );
    this.workerCompactionCache = { version, value };
    return value;
  }

  private async harnessFor(identity: RuntimeIdentity): Promise<EmployeeHarness> {
    if (this.deps.modelConfig) {
      await this.deps.modelConfig.ensureLiveModels();
    }
    const { harnessKey: cacheKey, subject } = this.resolveHarnessPlan(identity);
    const cached = this.harnesses.get(cacheKey);
    if (cached && !cached.sessionClosed) {
      cached.lastUsedAt = Date.now();
      return cached;
    }
    const pending = this.harnessesInFlight.get(cacheKey);
    if (pending) return pending;

    const opening = (async (): Promise<EmployeeHarness> => {
      const bootStartedAt = Date.now();
      const { Harness } = await import('@earendil-works/pi-durable');
      const { openNodeSqliteStorage } = await import('@earendil-works/pi-durable/storage/sqlite/node');

      const context = await getBackgroundContext();
      const storagePath = path.join(this.deps.paths.agentsDir, `${cacheKey}.sqlite`);

      const registryStartedAt = Date.now();
      const { registry } = await this.buildRegistryWithMeta(subject, {
        nonBlockingMcp: true,
      });
      const mcpMountMs = Date.now() - registryStartedAt;

      const models = this.deps.modelConfig
        ? () => this.deps.modelConfig!.getLiveModelsSync()
        : (await import('@earendil-works/pi-ai/models')).createModels();

      const harness = await Harness.open(
        await openNodeSqliteStorage(storagePath),
        {
          models,
          registry,
          // Compaction thresholds come from Settings → 工作区与压缩, augmented with per-model
          // safety margin overrides for >128K windows so large models reserve safe headroom.
          // Worker UI progress rides on sideband `opc.trace`, so relax `pi.live` SQLite partial commits.
          settings: () => {
            const compaction = this.getCachedWorkerCompaction();
            return {
              stream: { cacheRetention: 'short' as const },
              progress: {
                partialIntervalMs: 1_000,
                outputIntervalMs: 500,
                persistWithinMs: 2_500,
              },
              ...(compaction ? { compaction } : {}),
            };
          },
          // Every tool call runs with the conversation's cwd as the workspace root
          // and the company base environment on its PATH (cached per cwd).
          env: ({ cwd }) => this.getOrCreateExecutionEnv(cwd ?? this.deps.paths.workspaceDir),
        },
        context,
      );
      const root = await harness.root(context);
      const bootMs = Date.now() - bootStartedAt;
      const entry: EmployeeHarness = {
        harness,
        root,
        scopeKey: cacheKey,
        ownerId: subject.ownerId ?? identity.ownerId,
        lastUsedAt: Date.now(),
        sessionClosed: false,
        bootMs,
        mcpMountMs,
      };
      void harness.closed.then(() => {
        entry.sessionClosed = true;
        if (this.harnesses.get(cacheKey) === entry) {
          this.harnesses.delete(cacheKey);
        }
      });
      if (process.env.OPC_DEBUG_PERF === '1' || process.env.OPC_DEBUG_CACHE === '1') {
        console.warn(
          `[perf:harness] opened key=${cacheKey} bootMs=${bootMs} registryMs=${mcpMountMs}`,
        );
      }
      this.harnesses.set(cacheKey, entry);
      if (this.harnesses.size > WorkService.MAX_IDLE_HARNESSES + 2) {
        void this.sweepIdleHarnesses();
      }
      return entry;
    })();
    this.harnessesInFlight.set(cacheKey, opening);
    try {
      return await opening;
    } finally {
      if (this.harnessesInFlight.get(cacheKey) === opening) {
        this.harnessesInFlight.delete(cacheKey);
      }
    }
  }
}

/**
 * 一个模型引用怎么显示给人看。
 *
 * 从目录里现读而不是存一个标签：provider 改过名、模型下过线时，存下来的标签会
 * 一直骗人。查不到就返回空，让界面显示"—"而不是一个过期名字。
 */
function labelOf(
  config: { listProviders(): { models: { id: string; name?: string }[] }[] } | undefined,
  ref: { providerId: string; modelId: string },
): string {
  const model = config
    ?.listProviders()
    .flatMap((provider) => provider.models)
    .find((entry) => entry.id === ref.modelId);
  return model?.name || model?.id || ref.modelId;
}

/** Loaded once: pi-durable is ESM-only, the main bundle is CJS. */
let contextPromise: Promise<Context> | null = null;

function getBackgroundContext(): Promise<Context> {
  contextPromise ??= import('@earendil-works/chord/context').then((module) => module.BACKGROUND_CONTEXT);
  return contextPromise;
}

/**
 * 一条 assistant 条目里的文字。
 *
 * 形状随 provider 略有差别（有的给 content 块数组，有的直接给字符串），所以只认
 * `content` 里的 text 块——认不出来的部分宁可不给，也不把 JSON 倒进父的上下文。
 */
function textOfEntry(entry: unknown): string {
  const messages = (entry as { model?: unknown[] } | undefined)?.model ?? [];
  const texts: string[] = [];
  for (const message of messages as { content?: unknown }[]) {
    const content = message?.content;
    if (!Array.isArray(content)) continue;
    for (const block of content as { type?: string; text?: unknown }[]) {
      if (block?.type === 'text' && typeof block.text === 'string') texts.push(block.text);
    }
  }
  return texts.join('\n').trim();
}

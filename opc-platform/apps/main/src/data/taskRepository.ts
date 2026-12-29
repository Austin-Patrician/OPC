import type {
  AcceptanceTemplate,
  IssueLink,
  LinkType,
  TaskAcceptance,
  TaskContract,
  TaskFailureKind,
  TaskStatus,
  TaskSteering,
  TaskTrace,
  TaskTraceKind,
  WorkTask,
} from '@opc/shared/domain';
import crypto from 'node:crypto';
import { createReadStream, readFileSync, statSync } from 'node:fs';
import fs from 'node:fs/promises';
import type { CompanyDatabase } from './companyDatabase';

/** Lightweight task metadata for hot paths (trace progress, browser/desktop closures, approval checks). */
export interface TaskSummary {
  id: string;
  title: string;
  status: TaskStatus;
  threadId?: string;
  workerId?: string;
  assigneeId: string;
  workspaceRelPath: string;
  parentTaskId?: string;
}

/** What a task needs at creation; anything else is derived or defaulted. */
export interface CreateTaskDraft {
  title: string;
  contract?: TaskContract;
  /** Transitional fields accepted for older internal callers. */
  brief?: string;
  deliverableSpec?: string;
  assigneeId: string;
  /** Charges this project's budget; stored so a resumed task keeps its axis. */
  projectGroupId?: string;
  /** The v2 line of work this task belongs to; subtasks inherit it. */
  threadId?: string;
  /** The execution body that runs it; also the harness key. */
  workerId?: string;
  turnMode?: 'initial' | 'append' | 'pivot' | 'rework';
  checkpointEntryId?: number | null;
  estTokens: number;
  acceptanceCommand: string[];
  acceptanceTemplate: AcceptanceTemplate;
}

/**
 * What this file needs from better-sqlite3's statement object.
 *
 * Declared structurally instead of importing the addon's namespaced types: the
 * package is xport =, so its Statement alias is unreachable from an ESM type
 * import, and this is the whole surface used here.
 */
interface PreparedStatement {
  run(...params: unknown[]): { changes: number; lastInsertRowid: number | bigint };
  get(...params: unknown[]): unknown;
  all(...params: unknown[]): unknown[];
}

/** Position in the task tree; both fields travel together. */
export interface TaskTreePlacement {
  parentTaskId: string;
  depth: number;
}

/** Status patches are explicit nulls: "clear the error" is a real instruction. */
export interface TaskStatusPatch {
  startedAt?: number;
  finishedAt?: number | null;
  error?: string | null;
  /** 这次停下是哪一类（§3.7）；`null` = 没有失败，或者旧任务没分类。 */
  errorKind?: TaskFailureKind | null;
}

type Reviewer = 'auto' | 'system' | 'user';

interface TaskRow {
  id: string;
  title: string;
  brief: string;
  deliverable_spec: string;
  contract_json: string | null;
  owner_id: string;
  owner_name: string;
  parent_task_id: string | null;
  project_group_id: string | null;
  thread_id: string | null;
  worker_id: string | null;
  turn_mode?: string | null;
  checkpoint_entry_id?: number | null;
  review_of_task_id: string | null;
  issue_key: string | null;
  priority: string | null;
  labels: string | null;
  /** JSON `TaskSteering[]`: 你中途改的方向（V32）。 */
  steering: string | null;
  due_at: number | null;
  is_review: number;
  depth: number;
  est_tokens: number;
  acceptance_command: string;
  acceptance_template: string;
  status: string;
  workspace_rel_path: string;
  attempts: number;
  tokens_used: number;
  cost_usd: number;
  error: string | null;
  error_kind: string | null;
  started_at: number | null;
  finished_at: number | null;
  created_at: number;
  updated_at: number;
  child_count: number;
  answer: string | null;
}

/**
 * Where a task's files live, relative to `paths.workspaceDir`.
 *
 * Derived from the id instead of stored at creation time so a resumed task always
 * looks in the same place — the id is the only stable part.
 */
export function taskWorkspaceRelPath(taskId: string): string {
  const safe = taskId.replace(/[^A-Za-z0-9._-]/g, '-');
  return `tasks/${safe}`;
}

/** Persistent thread-level workspace shared across follow-up turns of a Living Worker. */
export function threadWorkspaceRelPath(threadId: string): string {
  const safe = threadId.replace(/[^A-Za-z0-9._-]/g, '-');
  return `threads/${safe}`;
}

/**
 * Tasks as the app's work ledger: business state only.
 *
 * The execution state (checkpoints, transcript) belongs to the employee's
 * pi-durable database (§P2); this class never writes there and the runtime never
 * writes here. They meet at `task.id` and `task.durable_task_id`.
 */
export class TaskRepository {
  private readonly statements = new Map<string, PreparedStatement>();

  constructor(private readonly db: CompanyDatabase) {}

  /**
   * `OPC-12`：工单号的序号。
   *
   * 前缀以前取自部门代码（"活儿归哪儿"）。组织没了，前缀固定成 `OPC`——单机只有
   * 一个工作台，用不着靠前缀区分归属；序号仍然在 insert 的同一个写里取，
   * 两个任务拿不到同一个号。
   */
  private nextIssueKey(): string {
    const prefix = 'OPC';
    const last = this.statement(
      "SELECT issue_key FROM task WHERE issue_key LIKE ? ORDER BY LENGTH(issue_key) DESC, issue_key DESC LIMIT 1",
    ).get(`${prefix}-%`) as { issue_key: string } | undefined;
    const lastSeq = last ? Number(last.issue_key.split('-').pop()) || 0 : 0;
    return `${prefix}-${lastSeq + 1}`;
  }

  /** Blockers of one task, with the fields an issue row needs to explain itself. */
  private linksOf(taskId: string): IssueLink[] {
    return this.db
      .prepare(
        `SELECT t.id, t.issue_key, t.title, t.status
           FROM task_link l JOIN task t ON t.id = l.from_task_id
          WHERE l.to_task_id = ? AND l.type = 'blocks'
          ORDER BY t.created_at`,
      )
      .all(taskId)
      .map((raw) => {
        const row = raw as { id: string; issue_key: string | null; title: string; status: TaskStatus };
        return {
          taskId: row.id,
          issueKey: row.issue_key ?? undefined,
          title: row.title,
          status: row.status,
        };
      });
  }

  /** Links are directional: `fromId blocks toId`. */
  link = (fromId: string, toId: string, type: LinkType = 'blocks'): void => {
    if (fromId === toId) throw new Error('不能把任务连到自己');
    const exists = (id: string) => Boolean(this.db.prepare('SELECT id FROM task WHERE id = ?').get(id));
    if (!exists(fromId) || !exists(toId)) throw new Error('任务不存在');
    this.db
      .prepare(
        `INSERT OR IGNORE INTO task_link (id, from_task_id, to_task_id, type, created_at)
         VALUES (?, ?, ?, ?, ?)`,
      )
      .run(`link-${crypto.randomUUID()}`, fromId, toId, type, Date.now());
  };

  unlink = (fromId: string, toId: string, type: LinkType = 'blocks'): void => {
    this.db
      .prepare('DELETE FROM task_link WHERE from_task_id = ? AND to_task_id = ? AND type = ?')
      .run(fromId, toId, type);
  };

  /** A blocker only blocks while it is unfinished. */
  isBlocked = (taskId: string): boolean =>
    this.linksOf(taskId).some((link) => link.status !== 'accepted' && link.status !== 'delivered');

  /** Priority / labels / due date: the fields you edits after dispatch. */
  setIssueMeta = (
    taskId: string,
    patch: { priority?: WorkTask['priority']; labels?: string[]; dueAt?: number | null },
  ): void => {
    const current = this.db
      .prepare('SELECT priority, labels, due_at FROM task WHERE id = ?')
      .get(taskId) as { priority: string; labels: string; due_at: number | null } | undefined;
    if (!current) throw new Error('任务不存在');

    this.db
      .prepare('UPDATE task SET priority = ?, labels = ?, due_at = ?, updated_at = ? WHERE id = ?')
      .run(
        patch.priority ?? current.priority,
        JSON.stringify(patch.labels ?? (JSON.parse(current.labels || '[]') as string[])),
        patch.dueAt === undefined ? current.due_at : patch.dueAt,
        Date.now(),
        taskId,
      );
  };

  /** One-time backfill for rows that predate keys; idempotent. */
  ensureIssueKeys = (): number => {
    const rows = this.db
      .prepare('SELECT id, owner_id FROM task WHERE issue_key IS NULL ORDER BY created_at')
      .all() as { id: string; owner_id: string }[];
    if (rows.length === 0) return 0;

    const update = this.db.prepare('UPDATE task SET issue_key = ? WHERE id = ?');
    this.db.transaction(() => {
      for (const row of rows) update.run(this.nextIssueKey(), row.id);
    })();
    return rows.length;
  };

  createTask = (
    draft: CreateTaskDraft,
    workspaceRelPath: string,
    taskId: string,
    placement?: TaskTreePlacement,
  ): WorkTask => {
    const contract: TaskContract = draft.contract ?? {
      objective: draft.brief?.trim() || draft.deliverableSpec?.trim() || draft.title,
      delivery: draft.deliverableSpec?.trim() ? 'files' : 'text',
      ...(draft.deliverableSpec?.trim() ? { expectedFiles: [draft.deliverableSpec.trim()] } : {}),
    };
    const deliverableSpec = contract.expectedFiles?.join('；') ?? draft.deliverableSpec?.trim() ?? '';
    // 谁来干：现在是一个执行体，不是一个人。名字随执行体一起记下来，
    // 卡片在 worker 被退休之后仍然能渲染（denormalised on purpose）。
    const owner = this.statement('SELECT id, name FROM worker WHERE id = ?').get(draft.assigneeId) as
      | { id: string; name: string }
      | undefined;
    if (!owner) throw new Error(`执行体不存在：${draft.assigneeId}`);

    const now = Date.now();
    this.statement(
      `INSERT INTO task (id, title, brief, deliverable_spec, owner_id, owner_name,
                         contract_json,
                         parent_task_id, thread_id, worker_id, turn_mode, checkpoint_entry_id,
                         review_of_task_id, is_review, depth, est_tokens,
                         acceptance_command, acceptance_template, status, workspace_rel_path,
                         attempts, tokens_used, cost_usd, issue_key, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, 0, ?, ?, ?, ?, 'open', ?, 0, 0, 0, ?, ?, ?)`,
    ).run(
      taskId,
      draft.title,
      contract.objective,
      deliverableSpec,
      owner.id,
      owner.name,
      JSON.stringify(contract),
      placement?.parentTaskId ?? null,
      draft.threadId ?? null,
      draft.workerId ?? null,
      draft.turnMode ?? 'initial',
      draft.checkpointEntryId ?? null,
      placement?.depth ?? 0,
      draft.estTokens,
      JSON.stringify(draft.acceptanceCommand),
      draft.acceptanceTemplate,
      workspaceRelPath,
      this.nextIssueKey(),
      now,
      now,
    );

    return this.getTask(taskId) as WorkTask;
  };

  /**
   * The most recent task on a line of work.
   *
   * When you approve or ask for a rework from a conversation report card, the
   * newest task is the one they are looking at — the thread's earlier tasks are
   * history, and a rework created a new one rather than reopening the old.
   */
  latestForThread = (threadId: string): WorkTask | undefined => {
    const row = this.statement(
      'SELECT id FROM task WHERE thread_id = ? ORDER BY created_at DESC, rowid DESC LIMIT 1',
    ).get(threadId) as { id: string } | undefined;
    return row ? this.getTask(row.id) : undefined;
  };

  /**
   * Lightweight board summary for the newest task on a thread (id, status, and
   * up to 4 artifact relPaths) without hydrating steps, acceptances, links, or
   * contract JSON. Used by Router's per-turn active-lines board.
   */
  latestBoardSummaryForThread = (
    threadId: string,
  ): { id: string; status: TaskStatus; artifactPaths: string[] } | undefined => {
    const row = this.statement(
      'SELECT id, status FROM task WHERE thread_id = ? ORDER BY created_at DESC, rowid DESC LIMIT 1',
    ).get(threadId) as { id: string; status: TaskStatus } | undefined;
    if (!row) return undefined;
    const artifacts = this.statement(
      'SELECT rel_path FROM artifact WHERE task_id = ? ORDER BY rel_path LIMIT 4',
    ).all(row.id) as { rel_path: string }[];
    return {
      id: row.id,
      status: row.status,
      artifactPaths: artifacts.map((item) => item.rel_path),
    };
  };

  /**
   * Single-query lightweight task lookup without loading artifacts, steps, acceptances,
   * links, or parsing `contract_json`. Use on hot paths that only need routing/workspace ids.
   */
  getTaskSummary = (taskId: string): TaskSummary | undefined => {
    const row = this.statement(
      `SELECT id, title, status, thread_id, worker_id, owner_id, workspace_rel_path, parent_task_id
         FROM task WHERE id = ?`,
    ).get(taskId) as
      | {
          id: string;
          title: string;
          status: TaskStatus;
          thread_id: string | null;
          worker_id: string | null;
          owner_id: string;
          workspace_rel_path: string;
          parent_task_id: string | null;
        }
      | undefined;
    if (!row) return undefined;
    return {
      id: row.id,
      title: row.title,
      status: row.status,
      ...(row.thread_id ? { threadId: row.thread_id } : {}),
      ...(row.worker_id ? { workerId: row.worker_id } : {}),
      assigneeId: row.owner_id,
      workspaceRelPath: row.workspace_rel_path,
      ...(row.parent_task_id ? { parentTaskId: row.parent_task_id } : {}),
    };
  };

  /** Fast existence check avoiding full child hydration (`listChildren`). */
  hasChildren = (taskId: string): boolean =>
    Boolean(this.statement('SELECT 1 FROM task WHERE parent_task_id = ? LIMIT 1').get(taskId));

  getTask = (taskId: string): WorkTask | undefined => {
    const row = this.statement(
      `SELECT t.*,
              (SELECT COUNT(*) FROM task c WHERE c.parent_task_id = t.id) AS child_count
         FROM task t WHERE t.id = ?`,
    ).get(taskId) as TaskRow | undefined;
    if (!row) return undefined;

    const artifacts = this.statement(
      'SELECT id, rel_path, bytes, sha256 FROM artifact WHERE task_id = ? ORDER BY rel_path',
    ).all(row.id) as { id: string; rel_path: string; bytes: number; sha256: string }[];

    const acceptance = this.statement(
      `SELECT verdict, reason, evidence, created_at FROM acceptance
        WHERE task_id = ? ORDER BY created_at DESC, rowid DESC LIMIT 1`,
    ).get(row.id) as
      | { verdict: string; reason: string; evidence: string; created_at: number }
      | undefined;

    const steps = this.statement('SELECT at, text FROM task_step WHERE task_id = ? ORDER BY rowid').all(
      row.id,
    ) as { at: number; text: string }[];

    // 一行坏 JSON 不该让整张任务卡读不出来：丢掉坏的，留下好的。
    const steering = parseJson<TaskSteering[]>(row.steering ?? '[]', []).filter(
      (entry): entry is TaskSteering => typeof entry?.note === 'string',
    );

    /** 库里的字符串只认那七个；手改坏的、将来删掉的，一律当"没分类"。 */
    const errorKind = isFailureKind(row.error_kind) ? row.error_kind : undefined;

    return {
      id: row.id,
      title: row.title,
      brief: row.brief,
      deliverableSpec: row.deliverable_spec,
      contract: parseStoredContract(row.contract_json, row.brief, row.deliverable_spec),
      assigneeId: row.owner_id,
      assigneeName: row.owner_name,
      issueKey: row.issue_key ?? undefined,
      priority: (row.priority as WorkTask['priority']) ?? 'P2',
      blockedBy: this.linksOf(row.id),
      labels: JSON.parse(row.labels || '[]') as string[],
      // 只有真有话说时才带上这个字段：空数组会让"没人改过方向"和"改过又撤回"分开。
      ...(steering.length > 0 ? { steering } : {}),
      dueAt: row.due_at ?? undefined,
      parentTaskId: row.parent_task_id ?? undefined,
      projectGroupId: row.project_group_id ?? undefined,
      threadId: row.thread_id ?? undefined,
      workerId: row.worker_id ?? undefined,
      ...(row.turn_mode === 'initial' || row.turn_mode === 'append' || row.turn_mode === 'pivot' || row.turn_mode === 'rework'
        ? { turnMode: row.turn_mode }
        : {}),
      ...(row.checkpoint_entry_id !== undefined && row.checkpoint_entry_id !== null
        ? { checkpointEntryId: row.checkpoint_entry_id }
        : {}),
      reviewOfTaskId: row.review_of_task_id ?? undefined,
      isReview: row.is_review === 1,
      depth: row.depth,
      childCount: row.child_count,
      estTokens: row.est_tokens,
      acceptanceCommand: parseJson<string[]>(row.acceptance_command, []),
      acceptanceTemplate: row.acceptance_template as AcceptanceTemplate,
      status: row.status as TaskStatus,
      workspaceRelPath: row.workspace_rel_path,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
      ...(row.started_at !== null ? { startedAt: row.started_at } : {}),
      ...(row.finished_at !== null ? { finishedAt: row.finished_at } : {}),
      artifacts: artifacts.map((artifact) => ({
        id: artifact.id,
        relPath: artifact.rel_path,
        bytes: artifact.bytes,
        sha256: artifact.sha256,
      })),
      ...(row.answer ? { answer: row.answer } : {}),
      ...(acceptance
        ? {
            acceptance: {
              verdict: acceptance.verdict as TaskAcceptance['verdict'],
              reason: acceptance.reason,
              evidence: parseJson<TaskAcceptance['evidence']>(acceptance.evidence, {
                command: [],
                exitCode: null,
                stdoutTail: '',
                stderrTail: '',
                durationMs: 0,
              }),
              createdAt: acceptance.created_at,
            },
          }
        : {}),
      attempts: row.attempts,
      tokensUsed: row.tokens_used,
      costUsd: row.cost_usd,
      ...(row.error ? { error: row.error } : {}),
      ...(errorKind ? { errorKind } : {}),
      steps: steps.map((step) => ({ at: step.at, text: step.text })),
    };
  };

  listTasks = (limit = 20): WorkTask[] =>
    this.selectIds(`SELECT id FROM task ORDER BY created_at DESC LIMIT ${Math.max(1, Math.min(1000, limit))}`);

  /** 一条工作线上的任务，最新在前。链式召回从这里往下跳（§3.3）。 */
  listByThread = (threadId: string, limit = 5): WorkTask[] =>
    this.selectIds(
      `SELECT id FROM task WHERE thread_id = ? ORDER BY created_at DESC LIMIT ${Math.max(1, Math.min(100, limit))}`,
      threadId,
    );

  listChildren = (taskId: string): WorkTask[] =>
    this.selectIds('SELECT id FROM task WHERE parent_task_id = ? ORDER BY created_at', taskId);

  /**
   * 放行一条：这件活用这个工具，从现在起可以。
   *
   * 不做成"一次性"：你答了"可以"，意思通常是"这件事上它用这个可以"，而不是
   * "这一次可以、下一次再问我一遍"。问第二遍正是 E3 里那条"同一件事请示第二次就是噪音"。
   * 过期时间兜住另一边：三天后不该还带着一张那时候的放行条。
   */
  grantMcpPermit = (taskId: string, tool: string, ttlMs = 30 * 60_000): void => {
    const now = Date.now();
    this.statement(
      `INSERT INTO mcp_permit (task_id, tool, granted_at, expires_at) VALUES (?, ?, ?, ?)
       ON CONFLICT(task_id, tool) DO UPDATE SET granted_at = excluded.granted_at, expires_at = excluded.expires_at`,
    ).run(taskId, tool, now, now + ttlMs);
  };

  hasMcpPermit = (taskId: string, tool: string): boolean => {
    const row = this.statement(
      'SELECT expires_at FROM mcp_permit WHERE task_id = ? AND tool = ?',
    ).get(taskId, tool) as { expires_at: number } | undefined;
    return row !== undefined && row.expires_at > Date.now();
  };

  /** 任务收尾时清掉：放行条属于那条正在跑的活，不属于这个任务的历史。 */
  clearMcpPermits = (taskId: string): void => {
    this.statement('DELETE FROM mcp_permit WHERE task_id = ?').run(taskId);
  };

  /** Sign-off tasks filed against this one; the count is the rework round counter. */
  listReviews = (taskId: string): WorkTask[] =>
    this.selectIds('SELECT id FROM task WHERE review_of_task_id = ? ORDER BY created_at', taskId);

  /** Running work, oldest activity first: these are the crash-recovery candidates. */
  listRunning = (): WorkTask[] =>
    this.selectIds("SELECT id FROM task WHERE status = 'running' ORDER BY updated_at");

  /** Non-terminal work: what a restarted process must reconcile (§2.4 step 3c). */
  listPending = (): WorkTask[] =>
    this.selectIds("SELECT id FROM task WHERE status IN ('open','running') ORDER BY created_at");

  setStatus = (taskId: string, status: TaskStatus, patch: TaskStatusPatch = {}): void => {
    const assignments = ['status = ?', 'updated_at = ?'];
    const values: (string | number | null)[] = [status, Date.now()];

    if (patch.startedAt !== undefined) {
      assignments.push('started_at = ?');
      values.push(patch.startedAt);
    }
    if (patch.finishedAt !== undefined) {
      assignments.push('finished_at = ?');
      values.push(patch.finishedAt);
    }
    if (patch.error !== undefined) {
      assignments.push('error = ?');
      values.push(patch.error);
    }
    if (patch.errorKind !== undefined) {
      assignments.push('error_kind = ?');
      values.push(patch.errorKind);
    }

    values.push(taskId);
    this.statement(`UPDATE task SET ${assignments.join(', ')} WHERE id = ?`).run(...values);
  };

  addStep = (taskId: string, text: string): void => {
    const now = Date.now();
    this.statement('INSERT INTO task_step (id, task_id, at, text) VALUES (?, ?, ?, ?)').run(
      `step-${crypto.randomUUID()}`,
      taskId,
      now,
      text,
    );
    this.touch(taskId, now);
  };

  // ── trace：过程档（W6）──────────────────────────────────────────────────

  /**
   * 记一个**动作**。
   *
   * 和 `addStep` 的分工是给谁看：这个给界面、Watchdog、复盘看，`step` 是写给人读的叙述。
   * 裁剪**不在这里**做——留多少条是策略（`work/trace.ts`），仓储只管读写。
   */
  appendTrace = (input: {
    taskId: string;
    seq: number;
    kind: TaskTraceKind;
    name: string;
    argsDigest?: string;
    ok?: boolean | null;
    ms?: number;
    tokens?: number;
    at?: number;
  }): TaskTrace => {
    const at = input.at ?? Date.now();
    const row: TaskTrace = {
      id: `trace-${crypto.randomUUID()}`,
      taskId: input.taskId,
      seq: input.seq,
      at,
      kind: input.kind,
      name: input.name,
      argsDigest: input.argsDigest ?? '',
      ok: input.ok === undefined ? null : input.ok,
      ...(input.ms === undefined ? {} : { ms: input.ms }),
      ...(input.tokens === undefined ? {} : { tokens: input.tokens }),
    };
    this.statement(
      `INSERT INTO task_trace (id, task_id, seq, at, kind, name, args_digest, ok, ms, tokens)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      row.id,
      row.taskId,
      row.seq,
      row.at,
      row.kind,
      row.name,
      row.argsDigest,
      row.ok === null ? null : row.ok ? 1 : 0,
      row.ms ?? null,
      row.tokens ?? null,
    );
    this.touch(input.taskId, at);
    return row;
  };

  /** 最近的 N 个动作，按发生顺序（旧 → 新）。 */
  listTrace = (taskId: string, limit = 20): TaskTrace[] => {
    const rows = this.statement(
      'SELECT * FROM task_trace WHERE task_id = ? ORDER BY seq DESC LIMIT ?',
    ).all(taskId, limit) as TraceRow[];
    return rows.reverse().map(toTrace);
  };

  /** 下一个序号从库里续，所以重试/续跑不会把 seq 从头开始。 */
  maxTraceSeq = (taskId: string): number => {
    const row = this.statement('SELECT MAX(seq) AS seq FROM task_trace WHERE task_id = ?').get(
      taskId,
    ) as { seq: number | null } | undefined;
    return row?.seq ?? 0;
  };

  /**
   * 只留头 `head` 条与尾 `tail` 条，中间删掉。
   *
   * 返回**删掉的条数**：用例和探针靠它证明裁剪真的发生了，而不是靠读代码相信。
   * 删掉的那一段在 `seq` 上留空洞，读的人据此说「略去 N 步」。
   */
  pruneTrace = (taskId: string, head: number, tail: number): number => {
    const max = this.maxTraceSeq(taskId);
    const cutoff = max - tail;
    if (cutoff <= head) return 0;
    const info = this.statement(
      'DELETE FROM task_trace WHERE task_id = ? AND seq > ? AND seq <= ?',
    ).run(taskId, head, cutoff) as { changes?: number } | undefined;
    return info?.changes ?? 0;
  };

  /**
   * 你中途改的方向，追加在任务上。
   *
   * 追加而不是覆盖：一段活的中间可能被改两次方向，两次都是真的发生过的事；只有
   * 需要"当前口径"的地方（提示词）才把它整体按顺序读出来。
   */
  addSteering = (taskId: string, note: string, kind: 'steer' | 'answer' = 'steer'): TaskSteering[] => {
    const text = note.trim();
    if (!text) return [];
    const row = this.statement('SELECT steering FROM task WHERE id = ?').get(taskId) as
      | { steering: string | null }
      | undefined;
    if (!row) throw new Error(`任务不存在：${taskId}`);

    const next = [
      ...parseJson<TaskSteering[]>(row.steering ?? '[]', []),
      { note: text, at: Date.now(), kind },
    ];
    this.statement('UPDATE task SET steering = ?, updated_at = ? WHERE id = ?').run(
      JSON.stringify(next),
      Date.now(),
      taskId,
    );
    return next;
  };

  addAcceptance = (
    taskId: string,
    acceptance: Omit<TaskAcceptance, 'createdAt'>,
    reviewer: Reviewer = 'auto',
  ): void => {
    const now = Date.now();
    this.statement(
      `INSERT INTO acceptance (id, task_id, verdict, reason, evidence, reviewer, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      `acc-${crypto.randomUUID()}`,
      taskId,
      acceptance.verdict,
      acceptance.reason,
      JSON.stringify(acceptance.evidence),
      reviewer,
      now,
    );
    // One row per attempt: the count is "how many times the system had to check".
    this.statement('UPDATE task SET attempts = attempts + 1, updated_at = ? WHERE id = ?').run(
      now,
      taskId,
    );
  };

  /** Re-keys a freshly created task as the manager sign-off of `originalTaskId`. */
  markAsReview = (reviewTaskId: string, originalTaskId: string): void => {
    this.statement(
      'UPDATE task SET is_review = 1, review_of_task_id = ?, updated_at = ? WHERE id = ?',
    ).run(originalTaskId, Date.now(), reviewTaskId);
  };

  setDurableTaskId = (taskId: string, durableTaskId: string): void => {
    this.statement('UPDATE task SET durable_task_id = ?, updated_at = ? WHERE id = ?').run(
      durableTaskId,
      Date.now(),
      taskId,
    );
  };

  updateContract = (
    taskId: string,
    patch: {
      objective?: string;
      delivery?: TaskContract['delivery'];
      expectedFiles?: TaskContract['expectedFiles'];
      attachments?: TaskContract['attachments'];
    },
  ): TaskContract | null => {
    const existing = this.getTask(taskId);
    if (!existing) return null;
    const base: TaskContract = existing.contract ?? {
      objective: existing.brief,
      delivery: 'text',
    };
    const next: TaskContract = {
      ...base,
      ...(patch.objective !== undefined ? { objective: patch.objective } : {}),
      ...(patch.delivery !== undefined ? { delivery: patch.delivery } : {}),
      ...(patch.expectedFiles !== undefined ? { expectedFiles: patch.expectedFiles } : {}),
      ...(patch.attachments !== undefined ? { attachments: patch.attachments } : {}),
    };
    if (next.delivery === 'text' && patch.delivery === 'text' && patch.expectedFiles === undefined) {
      delete next.expectedFiles;
    }
    const spec = next.expectedFiles?.join('；') ?? '';
    this.statement(
      'UPDATE task SET contract_json = ?, brief = ?, deliverable_spec = ?, updated_at = ? WHERE id = ?',
    ).run(JSON.stringify(next), next.objective, spec, Date.now(), taskId);
    return next;
  };

  setCheckpointEntryId = (taskId: string, entryId: number | null): void => {
    this.statement('UPDATE task SET checkpoint_entry_id = ?, updated_at = ? WHERE id = ?').run(
      entryId,
      Date.now(),
      taskId,
    );
  };

  setAnswer = (taskId: string, answer: string | null): void => {
    this.statement('UPDATE task SET answer = ?, updated_at = ? WHERE id = ?').run(
      answer?.trim() || null,
      Date.now(),
      taskId,
    );
  };

  getDurableTaskId = (taskId: string): string | undefined => {
    const row = this.statement('SELECT durable_task_id FROM task WHERE id = ?').get(taskId) as
      | { durable_task_id: string | null }
      | undefined;
    return row?.durable_task_id ?? undefined;
  };

  addTokens = (taskId: string, tokens: number): void => {
    if (!Number.isFinite(tokens) || tokens === 0) return;
    this.statement('UPDATE task SET tokens_used = tokens_used + ?, updated_at = ? WHERE id = ?').run(
      Math.max(0, Math.round(tokens)),
      Date.now(),
      taskId,
    );
  };

  addCost = (taskId: string, costUsd: number): void => {
    if (!Number.isFinite(costUsd) || costUsd === 0) return;
    this.statement('UPDATE task SET cost_usd = cost_usd + ?, updated_at = ? WHERE id = ?').run(
      Math.max(0, costUsd),
      Date.now(),
      taskId,
    );
  };

  /** The deliverable list is rebuilt from the workspace on every verify pass. */
  clearArtifacts = (taskId: string): void => {
    this.statement('DELETE FROM artifact WHERE task_id = ?').run(taskId);
  };

  /** Removes one artifact row (matching forward/backslash/`./` normalized paths). */
  deleteArtifact = (taskId: string, relPath: string): boolean => {
    const normalize = (value: string) => value.trim().replace(/\\/g, '/').replace(/^\.\//, '');
    const target = normalize(relPath);
    const rows = this.statement('SELECT id, rel_path FROM artifact WHERE task_id = ?').all(taskId) as Array<{
      id: string;
      rel_path: string;
    }>;
    let removed = 0;
    const delStmt = this.statement('DELETE FROM artifact WHERE id = ?');
    for (const row of rows) {
      if (row.rel_path === relPath || normalize(row.rel_path) === target) {
        const info = delStmt.run(row.id);
        removed += info.changes;
      }
    }
    return removed > 0;
  };

  private readonly artifactHashCache = new Map<string, { size: number; mtimeMs: number; sha256: string }>();

  private upsertArtifactRow(taskId: string, relPath: string, bytes: number, sha256: string): void {
    this.statement(
      `INSERT INTO artifact (id, task_id, rel_path, bytes, sha256, created_at)
       VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT(task_id, rel_path) DO UPDATE SET
         bytes = excluded.bytes, sha256 = excluded.sha256`,
    ).run(`art-${crypto.randomUUID()}`, taskId, relPath, bytes, sha256, Date.now());
  }

  private rememberArtifactHash(absolutePath: string, size: number, mtimeMs: number, sha256: string): void {
    this.artifactHashCache.set(absolutePath, { size, mtimeMs, sha256 });
    if (this.artifactHashCache.size > 256) {
      const oldest = this.artifactHashCache.keys().next().value;
      if (oldest !== undefined) this.artifactHashCache.delete(oldest);
    }
  }

  addArtifact = (taskId: string, relPath: string, absolutePath: string): void => {
    const stat = statSync(absolutePath);
    const cached = this.artifactHashCache.get(absolutePath);
    if (cached && cached.size === stat.size && cached.mtimeMs === stat.mtimeMs) {
      this.upsertArtifactRow(taskId, relPath, stat.size, cached.sha256);
      return;
    }
    const bytes = readFileSync(absolutePath);
    const sha256 = crypto.createHash('sha256').update(bytes).digest('hex');
    this.rememberArtifactHash(absolutePath, bytes.byteLength, stat.mtimeMs, sha256);
    this.upsertArtifactRow(taskId, relPath, bytes.byteLength, sha256);
  };

  /** Async streaming SHA-256 artifact registration so large binaries never block the main event loop. */
  addArtifactAsync = async (taskId: string, relPath: string, absolutePath: string): Promise<void> => {
    const stat = await fs.stat(absolutePath);
    const cached = this.artifactHashCache.get(absolutePath);
    if (cached && cached.size === stat.size && cached.mtimeMs === stat.mtimeMs) {
      this.upsertArtifactRow(taskId, relPath, stat.size, cached.sha256);
      return;
    }
    const sha256 = await new Promise<string>((resolve, reject) => {
      const hash = crypto.createHash('sha256');
      const stream = createReadStream(absolutePath);
      stream.on('data', (chunk) => hash.update(chunk));
      stream.on('error', reject);
      stream.on('end', () => resolve(hash.digest('hex')));
    });
    this.rememberArtifactHash(absolutePath, stat.size, stat.mtimeMs, sha256);
    this.upsertArtifactRow(taskId, relPath, stat.size, sha256);
  };

  private selectIds(sql: string, ...params: unknown[]): WorkTask[] {
    const rows = this.statement(sql).all(...params) as { id: string }[];
    // Explicitly sequential: better-sqlite3 can only run one statement at a time, and
    // a nested re-entrant prepare inside an iteration is exactly how that breaks.
    const tasks: WorkTask[] = [];
    for (const row of rows) {
      const task = this.getTask(row.id);
      if (task) tasks.push(task);
    }
    return tasks;
  }

  private touch(taskId: string, now: number): void {
    this.statement('UPDATE task SET updated_at = ? WHERE id = ?').run(now, taskId);
  }

  private statement(sql: string): PreparedStatement {
    const cached = this.statements.get(sql);
    if (cached) return cached;
    const prepared = this.db.prepare(sql);
    this.statements.set(sql, prepared);
    return prepared;
  }
}

/**
 * Deserializes `task.contract_json` into the canonical `TaskContract` shape,
 * translating historical pre-refactor SQLite rows cleanly at the storage boundary.
 */
function parseStoredContract(
  rawJson: string | null,
  fallbackBrief: string,
  fallbackSpec: string,
): TaskContract {
  const parsed = parseJson<Record<string, unknown> | null>(rawJson ?? '', null);
  if (!parsed || typeof parsed !== 'object') {
    return {
      objective: fallbackBrief,
      delivery: 'text',
    };
  }
  const objective = typeof parsed.objective === 'string' && parsed.objective.trim() ? parsed.objective : fallbackBrief;
  const attachments = Array.isArray(parsed.attachments)
    ? (parsed.attachments as TaskContract['attachments'])
    : undefined;
  const acceptance =
    parsed.acceptance && typeof parsed.acceptance === 'object'
      ? (parsed.acceptance as TaskContract['acceptance'])
      : undefined;

  if (parsed.delivery === 'text' || parsed.delivery === 'files') {
    const expectedFiles = Array.isArray(parsed.expectedFiles)
      ? parsed.expectedFiles.filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
      : undefined;
    return {
      objective,
      delivery: parsed.delivery,
      ...(expectedFiles && expectedFiles.length > 0 ? { expectedFiles } : {}),
      ...(attachments ? { attachments } : {}),
      ...(acceptance ? { acceptance } : {}),
    };
  }

  // One-way storage adapter for historical DB rows that stored `{ outputs: [...] }`.
  const legacyOutputs = Array.isArray(parsed.outputs) ? parsed.outputs : [];
  const legacyFiles = legacyOutputs
    .filter(
      (item): item is { kind: 'file'; path?: string; description?: string } =>
        typeof item === 'object' && item !== null && (item as { kind?: unknown }).kind === 'file',
    )
    .map((item) => item.path?.trim() || item.description?.trim() || '')
    .filter(Boolean);
  const delivery: TaskContract['delivery'] = legacyFiles.length > 0 ? 'files' : 'text';
  const expectedFiles =
    legacyFiles.length > 0 ? legacyFiles : delivery === 'files' && fallbackSpec.trim() ? [fallbackSpec.trim()] : undefined;

  return {
    objective,
    delivery,
    ...(expectedFiles && expectedFiles.length > 0 ? { expectedFiles } : {}),
    ...(attachments ? { attachments } : {}),
    ...(acceptance ? { acceptance } : {}),
  };
}

interface TraceRow {
  id: string;
  task_id: string;
  seq: number;
  at: number;
  kind: TaskTraceKind;
  name: string;
  args_digest: string;
  ok: number;
  ms: number | null;
  tokens: number | null;
}

function toTrace(row: TraceRow): TaskTrace {
  return {
    id: row.id,
    taskId: row.task_id,
    seq: row.seq,
    at: row.at,
    kind: row.kind,
    name: row.name,
    argsDigest: row.args_digest,
    ok: row.ok === null ? null : row.ok === 1,
    ...(row.ms === null ? {} : { ms: row.ms }),
    ...(row.tokens === null ? {} : { tokens: row.tokens }),
  };
}

const FAILURE_KINDS: readonly TaskFailureKind[] = [
  'retryable',
  'rejected',
  'unverified',
  'needs_decision',
  'handed_back',
  'blocked',
  'cancelled',
];

/** 库里的字符串只认这七个；手改坏的、将来删掉的，一律当"没分类"。 */
function isFailureKind(value: string | null): value is TaskFailureKind {
  return value !== null && (FAILURE_KINDS as readonly string[]).includes(value);
}

function parseJson<T>(raw: string, fallback: T): T {
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { WorkTask } from '@opc/shared/domain';
import type { UsageState } from '@earendil-works/pi-durable';
import {
  ensurePooledWorkerMigration,
  openCompanyDatabase,
  type CompanyDatabase,
} from '../data/companyDatabase';
import { TaskRepository } from '../data/taskRepository';
import { ThreadRepository } from '../data/threadRepository';
import type { AppPaths } from '../env';
import {
  getConversationContext,
  recordSubagentUsage,
  registerConversationContext,
  resetConversationContextState,
  resolveTaskIdForConversation,
} from './conversationContext';
import { createRecallToolExtension } from './recallTool';
import { createEscalateToolExtension, createHandBackToolExtension } from './escalateTool';
import { createDecomposeToolExtension } from './decomposeTool';
import { createRememberToolExtension } from '../memory/rememberTool';
import { HarnessBrain } from './harnessBrain';
import { cleanupLegacyWorkerStores, WorkService } from './workService';
import { readConversationUsage, subtractUsageState } from './usage';

let dir: string;
let db: CompanyDatabase;
let paths: AppPaths;

function makeTask(overrides: Partial<WorkTask> = {}): WorkTask {
  return {
    id: 'task-a',
    title: '并发测试任务',
    brief: '执行测试',
    deliverableSpec: '交付结论',
    assigneeId: 'tpl-1',
    assigneeName: '通用助手',
    workerId: 'w-thread-a',
    threadId: 'th-a',
    priority: 'P2',
    labels: [],
    blockedBy: [],
    isReview: false,
    depth: 0,
    childCount: 0,
    estTokens: 5_000,
    acceptanceCommand: [],
    acceptanceTemplate: 'http-ok',
    status: 'running',
    workspaceRelPath: 'threads/th-a',
    createdAt: 0,
    updatedAt: 0,
    artifacts: [],
    attempts: 1,
    tokensUsed: 0,
    costUsd: 0,
    steps: [],
    ...overrides,
  };
}

function makeUsage(input: number, output: number, cost = 0): UsageState {
  return {
    models: {
      'p/m': {
        input,
        output,
        cacheRead: 0,
        cacheWrite: 0,
        totalTokens: input + output,
        cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: cost, totalFromProvider: cost > 0 },
      } as UsageState['models'][string],
    },
    tools: {},
  };
}

beforeEach(() => {
  resetConversationContextState();
  dir = mkdtempSync(path.join(tmpdir(), 'opc-pool-'));
  db = openCompanyDatabase(path.join(dir, 'company.db'));
  paths = {
    userData: dir,
    database: path.join(dir, 'company.db'),
    agentsDir: path.join(dir, 'agents'),
    artifactsDir: path.join(dir, 'artifacts'),
    workspaceDir: path.join(dir, 'workspace'),
    logsDir: path.join(dir, 'logs'),
    probeDir: path.join(dir, 'probe'),
    cacheDir: path.join(dir, 'cache'),
  };
  for (const target of [paths.agentsDir, paths.artifactsDir, paths.workspaceDir, paths.logsDir]) {
    mkdirSync(target, { recursive: true });
  }
});

afterEach(() => {
  resetConversationContextState();
  db.close();
  rmSync(dir, { recursive: true, force: true });
});

describe('Shared Pooled Worker Harness safeguards (R1-R6)', () => {
  it('R1: routes concurrent tool invocations in one pooled scope strictly by conversationId', async () => {
    const scopeKey = 'pool-tpl-1';
    const stopA = registerConversationContext(scopeKey, 'conv-1', {
      taskId: 'task-A',
      threadId: 'th-A',
      workerId: 'w-A',
      ownerId: 'tpl-1',
      workspaceDir: '/ws/A',
    });
    const stopB = registerConversationContext(scopeKey, 'conv-2', {
      taskId: 'task-B',
      threadId: 'th-B',
      workerId: 'w-B',
      ownerId: 'tpl-1',
      workspaceDir: '/ws/B',
    });

    try {
      const resolveTask = (convId?: unknown) => resolveTaskIdForConversation(scopeKey, convId);
      const recallSeen: string[] = [];
      const escalateSeen: string[] = [];
      const handBackSeen: string[] = [];
      const decomposeSeen: Array<{ parent: string; req: string }> = [];
      const rememberSeen: Array<{ convId: unknown; taskId: string | undefined }> = [];

      const recallTool = createRecallToolExtension({
        taskId: resolveTask,
        recall: ({ taskId, id }) => {
          recallSeen.push(`${taskId}:${id}`);
          return { found: true, text: `ok:${taskId}` };
        },
      }).tools![0]!;
      const escalateTool = createEscalateToolExtension({
        taskId: resolveTask,
        escalate: ({ taskId }) => {
          escalateSeen.push(taskId);
          return { level: 'decide' };
        },
      }).tools![0]!;
      const handBackTool = createHandBackToolExtension({
        taskId: resolveTask,
        handBack: ({ taskId }) => {
          handBackSeen.push(taskId);
          return { ok: true };
        },
      }).tools![0]!;
      const decomposeTool = createDecomposeToolExtension({
        requesterId: (convId) => getConversationContext(scopeKey, convId)?.workerId ?? 'fallback',
        parentTaskId: resolveTask,
        decompose: (parent, req) => {
          decomposeSeen.push({ parent, req });
          return { ok: true, created: [] };
        },
      }).tools![0]!;
      const rememberTool = createRememberToolExtension({
        ownerId: 'tpl-1',
        taskId: resolveTask,
        remember: async ({ conversationId }) => {
          rememberSeen.push({ convId: conversationId, taskId: resolveTask(conversationId) });
          return 'memory:PLAYBOOK.md#1';
        },
      }).tools![0]!;

      await Promise.all([
        recallTool.execute({ id: 'ev-1' } as never, { conversationId: 'conv-1' } as never, {} as never),
        recallTool.execute({ id: 'ev-2' } as never, { conversationId: 'conv-2' } as never, {} as never),
        escalateTool.execute({ question: 'A 要怎么选？' } as never, { conversationId: 'conv-1' } as never, {} as never),
        escalateTool.execute({ question: 'B 要怎么选？' } as never, { conversationId: 'conv-2' } as never, {} as never),
        handBackTool.execute({ reason: 'A 不合适' } as never, { conversationId: 'conv-1' } as never, {} as never),
        handBackTool.execute({ reason: 'B 不合适' } as never, { conversationId: 'conv-2' } as never, {} as never),
        decomposeTool.execute({ subtasks: [] } as never, { conversationId: 'conv-1' } as never, {} as never),
        decomposeTool.execute({ subtasks: [] } as never, { conversationId: 'conv-2' } as never, {} as never),
        rememberTool.execute({ content: '经验 A 记录' } as never, { conversationId: 'conv-1' } as never, {} as never),
        rememberTool.execute({ content: '经验 B 记录' } as never, { conversationId: 'conv-2' } as never, {} as never),
      ]);

      expect(recallSeen).toEqual(['task-A:ev-1', 'task-B:ev-2']);
      expect(escalateSeen).toEqual(['task-A', 'task-B']);
      expect(handBackSeen).toEqual(['task-A', 'task-B']);
      expect(decomposeSeen).toEqual([
        { parent: 'task-A', req: 'w-A' },
        { parent: 'task-B', req: 'w-B' },
      ]);
      expect(rememberSeen).toEqual([
        { convId: 'conv-1', taskId: 'task-A' },
        { convId: 'conv-2', taskId: 'task-B' },
      ]);
    } finally {
      stopA();
      stopB();
    }
  });

  it('R2: bills per-conversation UsageDoc + subagent delta accurately without cross-thread double counting', async () => {
    const usageByConv = new Map<string, UsageState>([
      ['conv-A', makeUsage(0, 0, 0)],
      ['conv-B', makeUsage(0, 0, 0)],
    ]);
    let releaseA!: () => void;
    let releaseB!: () => void;

    const makeConv = (id: string, gate: Promise<void>, spend: UsageState, subSpend?: { taskId: string; usage: UsageState }) => ({
      id,
      submit: async () => ({
        wait: async () => {
          await gate;
          usageByConv.set(id, spend);
          if (subSpend) recordSubagentUsage(subSpend.taskId, subSpend.usage);
          return { type: 'input', status: 'done', answer: 'ans-1' };
        },
      }),
      commit: async (fn: (tx: { entry: () => Promise<{ model: unknown[] }> }) => unknown) =>
        fn({ entry: async () => ({ model: [{ role: 'assistant', content: [{ type: 'text', text: `done-${id}` }] }] }) }),
    });

    const gateA = new Promise<void>((resolve) => { releaseA = resolve; });
    const gateB = new Promise<void>((resolve) => { releaseB = resolve; });
    let createIndex = 0;
    const convs = [
      makeConv('conv-A', gateA, makeUsage(700, 300, 0.01), { taskId: 'task-A', usage: makeUsage(250, 150, 0.004) }),
      makeConv('conv-B', gateB, makeUsage(4000, 1000, 0.05)),
    ];

    const sharedHarness = {
      createConversation: async () => convs[createIndex++]!,
      snapshot: async (_doc: unknown, convId: unknown) => usageByConv.get(String(convId)) ?? { models: {}, tools: {} },
      usage: vi.fn(async () => makeUsage(999999, 999999, 99)),
    };

    const recorded: Array<{ taskId: string; total: number; costUsd?: number }> = [];
    const brain = new HarnessBrain({
      harnessFor: async () => ({ harness: sharedHarness as never, scopeKey: 'pool-tpl-1' }),
      context: async () => ({}) as never,
      model: () => ({ providerId: 'p', modelId: 'm' }),
      thinking: () => 'low',
      price: () => ({ inputUsdPerM: 0, outputUsdPerM: 0 }),
      onTokens: () => undefined,
      recordUsage: (u) => recorded.push({ taskId: u.taskId, total: u.total, costUsd: u.costUsd }),
    });

    const runA = brain.execute({ task: makeTask({ id: 'task-A', workerId: 'w-A' }), workspaceDir: dir, log: () => undefined });
    const runB = brain.execute({ task: makeTask({ id: 'task-B', workerId: 'w-B' }), workspaceDir: dir, log: () => undefined });

    releaseB();
    releaseA();
    await Promise.all([runA, runB]);

    // Real snapshot path never falls back to O(N) session-wide harness.usage().
    expect(sharedHarness.usage).not.toHaveBeenCalled();

    const usageA = recorded.find((r) => r.taskId === 'task-A');
    const usageB = recorded.find((r) => r.taskId === 'task-B');
    // Thread A = 1000 (parent) + 400 (subagent) = 1400; NOT contaminated by Thread B's 5000.
    expect(usageA?.total).toBe(1400);
    expect(usageA?.costUsd).toBeCloseTo(0.014, 6);
    // Thread B = 5000; NOT contaminated by Thread A's 1400.
    expect(usageB?.total).toBe(5000);
    expect(usageB?.costUsd).toBeCloseTo(0.05, 6);

    // Helper sanity check: subtractUsageState computes exact positive delta.
    const subDelta = subtractUsageState(makeUsage(100, 50, 0.001), makeUsage(350, 200, 0.005));
    expect(subDelta.models['p/m']?.input).toBe(250);
    expect(subDelta.models['p/m']?.output).toBe(150);
    const read = await readConversationUsage(sharedHarness as never, 'conv-B' as never, {} as never);
    expect(read.scoped).toBe(true);
    expect(read.state.models['p/m']?.totalTokens).toBe(5000);
  });

  it('Unified pool + one-time upgrade migration & orphan legacy SQLite cleanup', async () => {
    const threads = new ThreadRepository(db);
    const tasks = new TaskRepository(db);
    const template = threads.createWorker({ name: '默认助手', template: 'research' });
    const th1 = threads.createThread({ title: '线 1', goal: '任务 1' });
    const th2 = threads.createThread({ title: '线 2', goal: '任务 2' });
    const w1 = threads.ensureWorker({ threadId: th1.id, ownerId: template.id, name: template.name });
    const w2 = threads.ensureWorker({ threadId: th2.id, ownerId: template.id, name: template.name });

    // Simulate a pre-pool DB before the one-time upgrade migration ran.
    db.prepare("DELETE FROM app_setting WHERE key IN ('worker.harness_pool_migrated_v1', 'worker.legacy_sqlite_cleaned_v1')").run();
    threads.setWorkerConversation(w1.id, '2', 10);
    const runningTask = tasks.createTask(
      {
        title: '中断任务',
        brief: '测试',
        deliverableSpec: '输出',
        assigneeId: template.id,
        workerId: w1.id,
        threadId: th1.id,
        estTokens: 1_000,
        acceptanceCommand: [],
        acceptanceTemplate: 'http-ok',
      },
      'threads/th1',
      'task-legacy-running',
    );
    tasks.setStatus(runningTask.id, 'running');
    tasks.setDurableTaskId(runningTask.id, 'dt-legacy-1');

    // First migration run resets legacy pointers cleanly.
    expect(ensurePooledWorkerMigration(db)).toBe(true);
    expect(threads.getWorker(w1.id)?.conversationId).toBeNull();
    expect(threads.getWorker(w1.id)?.lastCleanEntryId).toBeNull();
    expect(tasks.getDurableTaskId(runningTask.id)).toBeUndefined();

    // New pooled conversation ids written after migration are preserved across re-runs.
    threads.setWorkerConversation(w1.id, '7', 12);
    expect(ensurePooledWorkerMigration(db)).toBe(false);
    expect(threads.getWorker(w1.id)?.conversationId).toBe('7');

    // Orphan cleanup removes legacy per-worker sqlite files while preserving router.sqlite and pool-*.sqlite.
    writeFileSync(path.join(paths.agentsDir, 'router.sqlite'), 'router');
    writeFileSync(path.join(paths.agentsDir, 'router.sqlite-wal'), 'router-wal');
    writeFileSync(path.join(paths.agentsDir, `pool-${template.id}.sqlite`), 'pool');
    writeFileSync(path.join(paths.agentsDir, `${w1.id}.sqlite`), 'legacy');
    writeFileSync(path.join(paths.agentsDir, `${w1.id}.sqlite-wal`), 'legacy-wal');
    writeFileSync(path.join(paths.agentsDir, `${w2.id}.sqlite-shm`), 'legacy-shm');

    const removed = cleanupLegacyWorkerStores(db, paths.agentsDir);
    expect(removed.sort()).toEqual([`${w1.id}.sqlite`, `${w1.id}.sqlite-wal`, `${w2.id}.sqlite-shm`].sort());
    expect(existsSync(path.join(paths.agentsDir, 'router.sqlite'))).toBe(true);
    expect(existsSync(path.join(paths.agentsDir, 'router.sqlite-wal'))).toBe(true);
    expect(existsSync(path.join(paths.agentsDir, `pool-${template.id}.sqlite`))).toBe(true);
    expect(existsSync(path.join(paths.agentsDir, `${w1.id}.sqlite`))).toBe(false);
    // Second run is a no-op (marker recorded).
    expect(cleanupLegacyWorkerStores(db, paths.agentsDir)).toEqual([]);

    // Remove dummy placeholder before opening real SQLite storage for pool-<template>.sqlite.
    rmSync(path.join(paths.agentsDir, `pool-${template.id}.sqlite`), { force: true });

    const work = new WorkService({ db, threads, paths, upsertTaskCard: () => undefined });
    const internal = work as unknown as {
      resolveHarnessPlan: (id: { runtimeKey: string; ownerId: string }) => { harnessKey: string };
      harnessFor: (id: { runtimeKey: string; ownerId: string }) => Promise<{ harness: unknown; scopeKey: string }>;
    };

    try {
      expect(internal.resolveHarnessPlan({ runtimeKey: w1.id, ownerId: template.id })).toMatchObject({
        harnessKey: `pool-${template.id}`,
      });
      expect(internal.resolveHarnessPlan({ runtimeKey: w2.id, ownerId: template.id })).toMatchObject({
        harnessKey: `pool-${template.id}`,
      });

      // Both threads share the exact same single cached pooled Harness instance.
      const h1 = await internal.harnessFor({ runtimeKey: w1.id, ownerId: template.id });
      const h2 = await internal.harnessFor({ runtimeKey: w2.id, ownerId: template.id });
      expect(h1.harness).toBe(h2.harness);
      expect(h1.scopeKey).toBe(`pool-${template.id}`);
      expect(existsSync(path.join(paths.agentsDir, `pool-${template.id}.sqlite`))).toBe(true);
      expect(existsSync(path.join(paths.agentsDir, `${w1.id}.sqlite`))).toBe(false);
      expect(existsSync(path.join(paths.agentsDir, `${w2.id}.sqlite`))).toBe(false);
    } finally {
      await work.dispose();
    }
  });

  it('R4: close_line eviction never closes a shared pool, and dirty pool eviction waits until active refcount hits 0', async () => {
    const threads = new ThreadRepository(db);
    const template = threads.createWorker({ name: '默认助手', template: 'research' });
    const th1 = threads.createThread({ title: '线 1', goal: '任务 1' });
    const th2 = threads.createThread({ title: '线 2', goal: '任务 2' });
    const w1 = threads.ensureWorker({ threadId: th1.id, ownerId: template.id, name: template.name });
    const w2 = threads.ensureWorker({ threadId: th2.id, ownerId: template.id, name: template.name });

    const work = new WorkService({ db, threads, paths, upsertTaskCard: () => undefined });
    const internal = work as unknown as {
      harnesses: Map<string, unknown>;
      dirtyHarnesses: Set<string>;
      harnessFor: (id: { runtimeKey: string; ownerId: string }) => Promise<{ harness: unknown; scopeKey: string }>;
      markTaskActive: (taskId: string, runtimeKey: string, harnessKey: string) => void;
      releaseActiveTask: (taskId: string) => string | undefined;
    };

    try {
      const poolKey = `pool-${template.id}`;
      await internal.harnessFor({ runtimeKey: w1.id, ownerId: template.id });
      expect(internal.harnesses.has(poolKey)).toBe(true);

      // Retiring thread worker w1 via close_line must NOT evict the shared pool.
      await work.evictWorkerRuntime(w1.id);
      expect(internal.harnesses.has(poolKey)).toBe(true);

      // Two tasks running concurrently on poolKey: setStack marks pool dirty without tearing it down mid-flight.
      internal.markTaskActive('task-1', w1.id, poolKey);
      internal.markTaskActive('task-2', w2.id, poolKey);
      await work.setStack(template.id, { policy: { disabledExtensions: [], disabledTools: ['calculate'] } });
      expect(internal.harnesses.has(poolKey)).toBe(true);
      expect(internal.dirtyHarnesses.has(poolKey)).toBe(true);

      // Finishing task-1 still leaves task-2 active -> pool must remain open.
      internal.releaseActiveTask('task-1');
      await new Promise((r) => setTimeout(r, 20));
      expect(internal.harnesses.has(poolKey)).toBe(true);

      // Finishing task-2 drops active count to 0 -> dirty pool is evicted automatically.
      internal.releaseActiveTask('task-2');
      await new Promise((r) => setTimeout(r, 50));
      expect(internal.harnesses.has(poolKey)).toBe(false);
      expect(internal.dirtyHarnesses.has(poolKey)).toBe(false);
    } finally {
      await work.dispose();
    }
  });

  it('R6: assignableTo queries template workers only, avoiding ghost decompose_task in single-worker setups', async () => {
    const threads = new ThreadRepository(db);
    const tpl1 = threads.createWorker({ name: '通用助手', template: 'research' });
    const th1 = threads.createThread({ title: '旧任务 1', goal: '目标 1' });
    const th2 = threads.createThread({ title: '旧任务 2', goal: '目标 2' });
    threads.ensureWorker({ threadId: th1.id, ownerId: tpl1.id, name: tpl1.name });
    threads.ensureWorker({ threadId: th2.id, ownerId: tpl1.id, name: tpl1.name });

    const work = new WorkService({ db, threads, paths, upsertTaskCard: () => undefined });
    try {
      const capSingle = await work.capabilities([tpl1], { connectMcp: false });
      expect(capSingle.agents[0]?.tools.map((t) => t.name)).not.toContain('decompose_task');

      // Adding a second distinct template worker enables decompose_task.
      const tpl2 = threads.createWorker({ name: '代码专家', template: 'code' });
      const capMulti = await work.capabilities([tpl1, tpl2], { connectMcp: false });
      expect(capMulti.agents.find((a) => a.workerId === tpl1.id)?.tools.map((t) => t.name)).toContain('decompose_task');
    } finally {
      await work.dispose();
    }
  });
});

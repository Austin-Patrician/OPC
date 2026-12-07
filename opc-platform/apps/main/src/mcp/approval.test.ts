import { describe, expect, it, vi } from 'vitest';
import type { ToolHookCall } from '@earendil-works/pi-durable';
import {
  approvalHook,
  driveApproval,
  driveApprovalAsync,
  registerApprovalBridge,
  summarizeMcpApprovalArgs,
  type ApprovalBridge,
} from './approval';

/**
 * 动作级审批（M3）。
 *
 * 服务器会自己声明 `destructiveHint` / `openWorldHint`——这里是"要不要停一下"的判据。
 * 锁三件事：**没有放行条就拦、有就放行、拦下时必须去问人**。
 *
 * 第三条是最要紧的：模型被拦之后最常见的反应是换个做法继续，而不是回头报告"我被拦了"。
 * 那条话如果只写在工具返回里，你就永远看不到自己被拦住过。
 */
const call = (name: string, args: Record<string, unknown> = {}): ToolHookCall =>
  ({ id: 'c1', name, arguments: args }) as ToolHookCall;

function bridge(overrides: Partial<ApprovalBridge> = {}) {
  const asked: Parameters<ApprovalBridge['ask']>[0][] = [];
  const value: ApprovalBridge = {
    taskId: () => 'task-1',
    hasPermit: () => false,
    ask: (input) => asked.push(input),
    ...overrides,
  };
  const undo = registerApprovalBridge('conv-1', value);
  return { value, asked, undo };
}

describe('拦截', () => {
  it('没有放行条：拦下来，并且**去问人**', () => {
    const { asked, undo } = bridge();
    const hook = approvalHook(new Map([['mcp__fs__write', '[fs] write_file']]))!;
    const result = driveApproval(hook, call('mcp__fs__write'), 'conv-1');

    expect(result?.block).toContain('需要用户确认');
    expect(asked).toEqual([{ taskId: 'task-1', tool: 'mcp__fs__write', title: '[fs] write_file' }]);
    undo();
  });

  it('结构化 MCP 元数据会自动提取并脱敏参数摘要透传给审批卡', () => {
    const { asked, undo } = bridge();
    const hook = approvalHook(
      new Map([
        [
          'mcp__luckin__createOrder',
          {
            serverName: 'luckin',
            connectorId: 'luckin',
            serviceTitle: '瑞幸咖啡',
            toolName: 'createOrder',
            toolDescription: '创建瑞幸待支付订单',
            risk: ['guard'],
          },
        ],
      ]),
    )!;
    const result = driveApproval(
      hook,
      call('mcp__luckin__createOrder', {
        deptId: 388900,
        productList: [{ skuCode: 'SP2077-00193', amount: 1 }],
        remark: '自提，冰饮，少甜',
        accessToken: 'secret-value-should-be-redacted',
      }),
      'conv-1',
    );

    expect(result?.block).toContain('瑞幸咖啡 · createOrder');
    expect(asked).toHaveLength(1);
    expect(asked[0]?.mcp).toMatchObject({
      serverName: 'luckin',
      connectorId: 'luckin',
      serviceTitle: '瑞幸咖啡',
      toolName: 'createOrder',
      risk: ['guard'],
    });
    expect(asked[0]?.mcp?.args).toEqual(
      expect.arrayContaining([
        { key: 'deptId', value: '388900' },
        { key: 'productList', value: 'SP2077-00193 ×1' },
        { key: 'remark', value: '自提，冰饮，少甜' },
        { key: 'accessToken', value: '***' },
      ]),
    );
    expect(asked[0]?.mcp?.rawArgsJson).not.toContain('secret-value-should-be-redacted');

    const summary = summarizeMcpApprovalArgs({ couponCodeList: ['C1', 'C2'] });
    expect(summary.args).toEqual([{ key: 'couponCodeList', value: 'C1、C2' }]);
    undo();
  });

  it('有放行条就放行，不重复问', () => {
    const { asked, undo } = bridge({ hasPermit: () => true });
    const hook = approvalHook(new Map([['mcp__fs__write', '[fs] write_file']]))!;

    expect(driveApproval(hook, call('mcp__fs__write'), 'conv-1')).toBeUndefined();
    expect(asked).toHaveLength(0);
    undo();
  });

  it('supports async requestApproval fast-path allowing or denying in-place without extra LLM rounds', async () => {
    const allowBridge = bridge({
      requestApproval: async () => true,
    });
    const hook = approvalHook(new Map([['mcp__fs__write', '[fs] write_file']]))!;
    const allowed = await driveApprovalAsync(hook, call('mcp__fs__write'), 'conv-1');
    expect(allowed).toBeUndefined();
    expect(allowBridge.asked).toHaveLength(0);
    allowBridge.undo();

    const denyBridge = bridge({
      requestApproval: async () => false,
    });
    const denied = await driveApprovalAsync(hook, call('mcp__fs__write'), 'conv-1');
    expect(denied?.block).toContain('用户拒绝执行');
    denyBridge.undo();
  });

  it('不需要审批的工具、不在任务里的会话，都不拦', () => {
    const { undo } = bridge();
    const hook = approvalHook(new Map([['mcp__fs__write', '[fs] write_file']]))!;

    expect(driveApproval(hook, call('mcp__read__search'), 'conv-1')).toBeUndefined();
    expect(driveApproval(hook, call('mcp__fs__write'), 'another-conversation')).toBeUndefined();
    undo();
  });

  it('没有要拦的工具就不装 hook：空表上跑一个每次调用都问的监听没有意义', () => {
    expect(approvalHook(new Map())).toBeNull();
  });

  it('撤销桥之后不再拦：那条会话已经不是这件活了', () => {
    const { undo } = bridge();
    const hook = approvalHook(new Map([['mcp__fs__write', '[fs] write_file']]))!;
    undo();
    expect(driveApproval(hook, call('mcp__fs__write'), 'conv-1')).toBeUndefined();
  });

  it('并发 Worker 使用相同 conversationId 时，按 scopeKey 隔离审批桥', () => {
    const askedA: string[] = [];
    const askedB: string[] = [];
    const undoA = registerApprovalBridge(
      '14',
      { taskId: () => 'task-a', hasPermit: () => false, ask: (i) => askedA.push(i.taskId) },
      'worker-a',
    );
    const undoB = registerApprovalBridge(
      '14',
      { taskId: () => 'task-b', hasPermit: () => true, ask: (i) => askedB.push(i.taskId) },
      'worker-b',
    );

    const hookA = approvalHook(new Map([['mcp__fs__write', '[fs] write_file']]), 'worker-a')!;
    const hookB = approvalHook(new Map([['mcp__fs__write', '[fs] write_file']]), 'worker-b')!;

    expect(driveApproval(hookA, call('mcp__fs__write'), '14')?.block).toContain('需要用户确认');
    expect(driveApproval(hookB, call('mcp__fs__write'), '14')).toBeUndefined();
    expect(askedA).toEqual(['task-a']);
    expect(askedB).toEqual([]);

    undoA();
    undoB();
  });
});

describe('放行条', () => {
  it('是按"哪件活 × 哪个工具"给的', async () => {
    const { TaskRepository } = await import('../data/taskRepository');
    const { ThreadRepository } = await import('../data/threadRepository');
    const { openCompanyDatabase } = await import('../data/companyDatabase');
    const { mkdtempSync, rmSync } = await import('node:fs');
    const { tmpdir } = await import('node:os');
    const path = await import('node:path');

    const dir = mkdtempSync(path.join(tmpdir(), 'opc-permit-'));
    const db = openCompanyDatabase(path.join(dir, 'company.db'));
    const repository = new TaskRepository(db);
    const threads = new ThreadRepository(db);
    const home = threads.createThread({ title: '台', goal: '台' });
    const worker = threads.createWorker({ name: '执行体', threadId: home.id });
    const task = repository.createTask(
      {
        title: 't',
        brief: 'b',
        deliverableSpec: 'd',
        assigneeId: worker.id,
        estTokens: 1,
        acceptanceCommand: [],
        acceptanceTemplate: 'http-ok',
      },
      'tasks/t',
      'task-t',
    );

    repository.grantMcpPermit(task.id, 'mcp__fs__write');
    expect(repository.hasMcpPermit(task.id, 'mcp__fs__write')).toBe(true);
    // 另一件活、另一个工具都不算。
    expect(repository.hasMcpPermit('task-other', 'mcp__fs__write')).toBe(false);
    expect(repository.hasMcpPermit(task.id, 'mcp__fs__delete')).toBe(false);

    // 过期就不算。
    repository.grantMcpPermit(task.id, 'mcp__fs__delete', -1);
    expect(repository.hasMcpPermit(task.id, 'mcp__fs__delete')).toBe(false);

    repository.clearMcpPermits(task.id);
    expect(repository.hasMcpPermit(task.id, 'mcp__fs__write')).toBe(false);
    db.close();
    rmSync(dir, { recursive: true, force: true });
  });
});

// `vi` 留着不引警告
void vi;

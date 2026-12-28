import { describe, expect, it } from 'vitest';
import {
  authorizeMcpToolCall,
  registerApprovalBridge,
  summarizeMcpApprovalArgs,
  type ApprovalBridge,
  type GatedMcpToolMeta,
} from './approval';

const fsWriteMeta: GatedMcpToolMeta = {
  serverName: 'fs',
  serviceTitle: 'fs',
  toolName: 'write_file',
  risk: ['destructive'],
};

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

describe('MCP 静态网关动作级审批', () => {
  it('没有放行条：拦下来，并且推送结构化审批请求（permitKey=mcp:<server>:<tool>）', async () => {
    const { asked, undo } = bridge();
    const decision = await authorizeMcpToolCall({
      conversationId: 'conv-1',
      meta: fsWriteMeta,
      arguments: { path: 'a.txt' },
    });

    expect(decision.allowed).toBe(false);
    if (!decision.allowed) expect(decision.message).toContain('需要用户确认');
    expect(asked).toHaveLength(1);
    expect(asked[0]).toMatchObject({
      taskId: 'task-1',
      tool: 'mcp:fs:write_file',
      title: 'fs · write_file',
      mcp: {
        serverName: 'fs',
        serviceTitle: 'fs',
        toolName: 'write_file',
        risk: ['destructive'],
      },
    });
    undo();
  });

  it('结构化 MCP 元数据会自动提取并脱敏参数摘要透传给审批卡', async () => {
    const { asked, undo } = bridge();
    const decision = await authorizeMcpToolCall({
      conversationId: 'conv-1',
      meta: {
        serverName: 'luckin',
        connectorId: 'luckin',
        serviceTitle: '瑞幸咖啡',
        toolName: 'createOrder',
        toolDescription: '创建瑞幸待支付订单',
        risk: ['guard'],
      },
      arguments: {
        deptId: 388900,
        productList: [{ skuCode: 'SP2077-00193', amount: 1 }],
        remark: '自提，冰饮，少甜',
        accessToken: 'secret-value-should-be-redacted',
      },
    });

    expect(decision.allowed).toBe(false);
    if (!decision.allowed) expect(decision.message).toContain('瑞幸咖啡 · createOrder');
    expect(asked).toHaveLength(1);
    expect(asked[0]?.tool).toBe('mcp:luckin:createOrder');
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

  it('有放行条就放行，不重复问', async () => {
    const { asked, undo } = bridge({
      hasPermit: (_taskId, tool) => tool === 'mcp:fs:write_file',
    });
    const decision = await authorizeMcpToolCall({
      conversationId: 'conv-1',
      meta: fsWriteMeta,
      arguments: {},
    });

    expect(decision).toEqual({ allowed: true });
    expect(asked).toHaveLength(0);
    undo();
  });

  it('supports async requestApproval fast-path allowing or denying in-place without extra LLM rounds', async () => {
    const allowBridge = bridge({ requestApproval: async () => true });
    const allowed = await authorizeMcpToolCall({
      conversationId: 'conv-1',
      meta: fsWriteMeta,
      arguments: {},
    });
    expect(allowed).toEqual({ allowed: true });
    expect(allowBridge.asked).toHaveLength(0);
    allowBridge.undo();

    const denyBridge = bridge({ requestApproval: async () => false });
    const denied = await authorizeMcpToolCall({
      conversationId: 'conv-1',
      meta: fsWriteMeta,
      arguments: {},
    });
    expect(denied.allowed).toBe(false);
    if (!denied.allowed) expect(denied.message).toContain('用户拒绝执行');
    denyBridge.undo();
  });

  it('不在任务里的会话或撤销桥后都不拦', async () => {
    const { undo } = bridge();
    expect(
      await authorizeMcpToolCall({
        conversationId: 'another-conversation',
        meta: fsWriteMeta,
        arguments: {},
      }),
    ).toEqual({ allowed: true });

    undo();
    expect(
      await authorizeMcpToolCall({
        conversationId: 'conv-1',
        meta: fsWriteMeta,
        arguments: {},
      }),
    ).toEqual({ allowed: true });
  });

  it('并发 Worker 使用相同 conversationId 时，按 scopeKey 隔离审批桥', async () => {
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

    const resA = await authorizeMcpToolCall({
      conversationId: '14',
      scopeKey: 'worker-a',
      meta: fsWriteMeta,
      arguments: {},
    });
    const resB = await authorizeMcpToolCall({
      conversationId: '14',
      scopeKey: 'worker-b',
      meta: fsWriteMeta,
      arguments: {},
    });

    expect(resA.allowed).toBe(false);
    expect(resB).toEqual({ allowed: true });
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

    repository.grantMcpPermit(task.id, 'mcp:fs:write_file');
    expect(repository.hasMcpPermit(task.id, 'mcp:fs:write_file')).toBe(true);
    expect(repository.hasMcpPermit('task-other', 'mcp:fs:write_file')).toBe(false);
    expect(repository.hasMcpPermit(task.id, 'mcp:fs:delete')).toBe(false);

    repository.grantMcpPermit(task.id, 'mcp:fs:delete', -1);
    expect(repository.hasMcpPermit(task.id, 'mcp:fs:delete')).toBe(false);

    repository.clearMcpPermits(task.id);
    expect(repository.hasMcpPermit(task.id, 'mcp:fs:write_file')).toBe(false);
    db.close();
    rmSync(dir, { recursive: true, force: true });
  });
});

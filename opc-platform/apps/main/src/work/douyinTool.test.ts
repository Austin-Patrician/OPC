import fs from 'node:fs';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { ToolExecutionResult } from '@earendil-works/pi-durable';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { openCompanyDatabase, type CompanyDatabase } from '../data/companyDatabase';
import { TaskRepository } from '../data/taskRepository';
import { ThreadRepository } from '../data/threadRepository';
import { DouyinBroker } from '../douyin/broker';
import { DouyinInstallService } from '../douyin/install';
import { PiSkillHost } from '../skills/host';
import { createDouyinToolExtension } from './douyinTool';
import { WorkService } from './workService';

let dir: string;
let db: CompanyDatabase;
let threads: ThreadRepository;
let tasks: TaskRepository;

beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), 'opc-douyin-tool-'));
  db = openCompanyDatabase(path.join(dir, 'company.db'));
  threads = new ThreadRepository(db);
  tasks = new TaskRepository(db);
});

afterEach(() => {
  db.close();
  rmSync(dir, { recursive: true, force: true });
});

function getTool(ext: ReturnType<typeof createDouyinToolExtension>, name: string) {
  const found = ext.tools?.find((t) => t.name === name);
  if (!found) throw new Error(`Tool ${name} not found`);
  return found as unknown as {
    execute: (
      args: Record<string, unknown>,
      api?: unknown,
      context?: { abortSignal?: AbortSignal },
    ) => Promise<ToolExecutionResult>;
  };
}

function makeReadyInstaller(): DouyinInstallService {
  const installer = new DouyinInstallService(db, dir, { platform: 'darwin', arch: 'arm64' });
  fs.mkdirSync(installer.binDir, { recursive: true });
  fs.mkdirSync(installer.skillDir, { recursive: true });
  fs.writeFileSync(installer.binaryPath(), '#!/bin/sh\n', { mode: 0o755 });
  fs.writeFileSync(path.join(installer.skillDir, 'SKILL.md'), '# Douyin\n');
  installer.setSettings({ enabled: true, requireApprovalForWrites: true });
  return installer;
}

describe('opc.douyin tool extension', () => {
  it('registers 4 deferred tools and auto-completes douyin_auth_login takeover when QR polling detects authentication', async () => {
    const cards: Array<{
      reportId: string;
      tool: string;
      douyin?: { action: string; qrImage?: { taskId: string; relPath: string } };
    }> = [];
    const resolvedCards: Array<{ reportId: string; state: string }> = [];

    const work = new WorkService({
      db,
      threads,
      paths: {
        userData: dir,
        database: path.join(dir, 'company.db'),
        workspaceDir: path.join(dir, 'workspace'),
        agentsDir: path.join(dir, 'agents'),
        artifactsDir: path.join(dir, 'artifacts'),
        attachmentsDir: path.join(dir, 'attachments'),
      } as never,
      upsertTaskCard: () => undefined,
      onApprovalCard: ({ report, tool, douyin }) => {
        cards.push({ reportId: report.id, tool, douyin });
      },
      onApprovalResolved: (reportId, state) => {
        resolvedCards.push({ reportId, state });
      },
    });

    const worker = threads.createWorker({ name: '运营专员', template: 'ops' });
    const thread = threads.createThread({ title: '发布抖音视频', goal: '扫码登录并查作品' });
    const createdRes = work.createTask({
      title: thread.title,
      contract: {
        objective: thread.goal,
        deliverable: 'output/result.md',
        outputs: [{ kind: 'file', path: 'output/result.md', description: '发布回执' }],
      },
      assigneeId: worker.id,
      threadId: thread.id,
      estTokens: 5_000,
    });
    expect(createdRes.ok).toBe(true);
    if (!createdRes.ok) return;
    const task = createdRes.task;
    tasks.setStatus(task.id, 'running');

    const taskWorkspace = path.join(dir, 'workspace', task.workspaceRelPath);
    fs.mkdirSync(taskWorkspace, { recursive: true });
    const qrSource = path.join(dir, 'qr.png');
    fs.writeFileSync(qrSource, Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 1]));

    let loggedIn = false;
    const installer = makeReadyInstaller();
    const execMock = vi.fn(async (_file: string, args: readonly string[]) => {
      if (args[0] === 'auth' && args[1] === 'status') {
        return {
          stdout: JSON.stringify({ ok: true, data: { logged_in: loggedIn, ...(loggedIn ? { nickname: '测试号' } : {}) } }),
          stderr: '',
        };
      }
      if (args[0] === 'auth' && args[1] === 'login' && args[2] === '--begin') {
        return {
          stdout: JSON.stringify({
            ok: true,
            data: { status: 'pending', qr_image_path: qrSource, retry_after_seconds: 1 },
          }),
          stderr: '',
        };
      }
      if (args[0] === 'auth' && args[1] === 'login' && args[2] === '--complete') {
        loggedIn = true;
        return {
          stdout: JSON.stringify({ ok: true, data: { status: 'success' } }),
          stderr: '',
        };
      }
      return { stdout: '{}', stderr: '' };
    });

    const broker = new DouyinBroker(installer, { exec: execMock });
    broker.setTaskWorkspaceResolver(() => taskWorkspace);

    const ext = createDouyinToolExtension({
      broker,
      taskId: () => task.id,
      threadId: () => thread.id,
      workerId: task.workerId!,
      workspace: () => taskWorkspace,
      requestTakeover: (req) => work.requestDouyinTakeover(req),
    });

    expect(ext.name).toBe('opc.douyin');
    expect(ext.tools).toHaveLength(4);
    expect(ext.tools?.every((tool) => tool.deferred === true)).toBe(true);

    const loginTool = getTool(ext, 'douyin_auth_login');
    const result = await loginTool.execute({ reason: '发布前需要扫码授权' });

    expect(result.isError).toBeUndefined();
    const text = (result.output?.[0] as { text: string }).text;
    expect(JSON.parse(text)).toMatchObject({ authenticated: true, accountLabel: '测试号' });
    expect(cards).toHaveLength(1);
    expect(cards[0]?.tool).toBe('douyin_auth_login');
    expect(cards[0]?.douyin?.action).toBe('takeover');
    expect(cards[0]?.douyin?.qrImage?.relPath).toMatch(/^\.buddy\/douyin-qr-/);
    expect(resolvedCards).toEqual([{ reportId: cards[0]!.reportId, state: 'allowed' }]);

    await work.dispose();
  });

  it('enforces --dry-run preview and strict single-use approval on douyin_write even if user tries task scope', async () => {
    const cards: Array<{ reportId: string; douyin?: { action: string; dryRunOutput?: string } }> = [];
    const work = new WorkService({
      db,
      threads,
      paths: {
        userData: dir,
        database: path.join(dir, 'company.db'),
        workspaceDir: path.join(dir, 'workspace'),
        agentsDir: path.join(dir, 'agents'),
        artifactsDir: path.join(dir, 'artifacts'),
        attachmentsDir: path.join(dir, 'attachments'),
      } as never,
      upsertTaskCard: () => undefined,
      onApprovalCard: ({ report, douyin }) => {
        cards.push({ reportId: report.id, douyin });
      },
    });

    const worker = threads.createWorker({ name: '运营专员', template: 'ops' });
    const thread = threads.createThread({ title: '发布视频', goal: '两次写操作均需单次确认' });
    const createdRes = work.createTask({
      title: thread.title,
      contract: {
        objective: thread.goal,
        deliverable: 'output/ok.txt',
        outputs: [{ kind: 'file', path: 'output/ok.txt', description: '回执' }],
      },
      assigneeId: worker.id,
      threadId: thread.id,
      estTokens: 5_000,
    });
    expect(createdRes.ok).toBe(true);
    if (!createdRes.ok) return;
    const task = createdRes.task;
    tasks.setStatus(task.id, 'running');
    const taskWorkspace = path.join(dir, 'workspace', task.workspaceRelPath);
    fs.mkdirSync(taskWorkspace, { recursive: true });
    fs.writeFileSync(path.join(taskWorkspace, 'clip.mp4'), 'video');

    const seenArgs: string[][] = [];
    const installer = makeReadyInstaller();
    const execMock = vi.fn(async (_file: string, args: readonly string[]) => {
      seenArgs.push([...args]);
      if (args.includes('--dry-run')) {
        return { stdout: JSON.stringify({ ok: true, data: { will_create: true } }), stderr: '' };
      }
      return { stdout: JSON.stringify({ ok: true, data: { video_id: 'v-99' } }), stderr: '' };
    });

    const broker = new DouyinBroker(installer, { exec: execMock });
    const ext = createDouyinToolExtension({
      broker,
      taskId: () => task.id,
      workerId: task.workerId!,
      workspace: () => taskWorkspace,
      authorize: (tool, title, metadata, signal) =>
        work.requestToolApproval({
          taskId: task.id,
          tool,
          title,
          alwaysAsk: true,
          ...(metadata ? { douyin: metadata } : {}),
          ...(signal ? { signal } : {}),
        }),
    });

    const writeTool = getTool(ext, 'douyin_write');

    // First write waits for approval; even granting 'task' permit must NOT bypass the second write
    const firstPending = writeTool.execute({
      argv: ['video', 'create', '--yes'],
      summary: '发布第一次视频',
      mediaFiles: ['clip.mp4'],
    });
    for (let i = 0; i < 20 && cards.length === 0; i += 1) {
      await new Promise((r) => setImmediate(r));
    }
    expect(cards).toHaveLength(1);
    expect(cards[0]?.douyin?.action).toBe('write');
    expect(cards[0]?.douyin?.dryRunOutput).toContain('will_create');
    expect(seenArgs[0]).toContain('--dry-run');
    expect(seenArgs[0]).not.toContain('--yes');

    await work.answerFor({ reportId: cards[0]!.reportId, text: '同意', allow: true, scope: 'task' });
    const firstResult = await firstPending;
    expect(firstResult.isError).toBeUndefined();
    expect(seenArgs[1]).toContain('--yes');

    // Second write MUST still prompt a fresh approval card
    const secondPending = writeTool.execute({
      argv: ['video', 'create'],
      summary: '发布第二次视频',
    });
    for (let i = 0; i < 20 && cards.length < 2; i += 1) {
      await new Promise((r) => setImmediate(r));
    }
    expect(cards).toHaveLength(2);
    await work.answerFor({ reportId: cards[1]!.reportId, text: '取消', allow: false, scope: 'once' });
    const secondResult = await secondPending;
    expect(secondResult.isError).toBe(true);
    expect(seenArgs).toHaveLength(3); // dry-run #1, write #1, dry-run #2 — NO write #2

    await work.dispose();
  });

  it('aborts fast without popup if --dry-run fails and warns never to retry WRITE_OUTCOME_UNKNOWN', async () => {
    const installer = makeReadyInstaller();
    const authorize = vi.fn(async () => true);
    const execMock = vi.fn(async (_file: string, args: readonly string[]) => {
      if (args.includes('--dry-run')) {
        return { stdout: JSON.stringify({ ok: false, error: { message: 'missing --title' } }), stderr: '' };
      }
      return {
        stdout: JSON.stringify({ ok: false, error: { code: 'WRITE_OUTCOME_UNKNOWN', message: 'timeout' } }),
        stderr: '',
      };
    });

    const broker = new DouyinBroker(installer, { exec: execMock });
    const ext = createDouyinToolExtension({
      broker,
      taskId: () => 't-1',
      workerId: 'w-1',
      authorize,
    });
    const writeTool = getTool(ext, 'douyin_write');

    const badDryRun = await writeTool.execute({ argv: ['video', 'create'], summary: 'bad' });
    expect(badDryRun.isError).toBe(true);
    expect(authorize).not.toHaveBeenCalled();

    execMock.mockImplementationOnce(async () => ({
      stdout: JSON.stringify({ ok: true, data: { will_run: true } }),
      stderr: '',
    }));
    const unknownOutcome = await writeTool.execute({ argv: ['video', 'create'], summary: 'publish' });
    expect(unknownOutcome.isError).toBe(true);
    expect((unknownOutcome.output?.[0] as { text: string }).text).toContain('WRITE_OUTCOME_UNKNOWN');
  });

  it('exposes douyin-guidance section and surfaces douyin_* tools plus managed douyin-open-cli skill to WorkService.routerCapabilities', async () => {
    const installer = makeReadyInstaller();
    const broker = new DouyinBroker(installer);
    const piSkills = new PiSkillHost({
      userDataDir: dir,
      extraManagedDirs: () => [installer.skillsRootDir],
    });
    const work = new WorkService({
      db,
      threads,
      paths: {
        userData: dir,
        database: path.join(dir, 'company.db'),
        workspaceDir: path.join(dir, 'workspace'),
        agentsDir: path.join(dir, 'agents'),
        artifactsDir: path.join(dir, 'artifacts'),
        attachmentsDir: path.join(dir, 'attachments'),
      } as never,
      piSkills,
      douyin: broker,
      upsertTaskCard: () => undefined,
    });

    threads.createWorker({ name: '运营专员', template: 'ops' });

    const caps = await work.routerCapabilities();
    expect(caps).toHaveLength(1);
    expect(caps[0]?.tools).toEqual(
      expect.arrayContaining(['douyin_auth_login', 'douyin_query', 'douyin_write', 'douyin_help']),
    );
    expect(caps[0]?.skills?.some((skill) => skill.name === 'douyin-open-cli')).toBe(true);

    const ext = createDouyinToolExtension({
      broker,
      taskId: () => 't-1',
      workerId: 'w-1',
    });
    const renderedSection = await ext.sections?.[0]?.render?.({} as never, {} as never);
    expect(renderedSection).toContain('严禁擅自回退 `browser_*` / `desktop_*` 启动浏览器 CDP');

    await work.dispose();
  });
});

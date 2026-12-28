import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { ToolExecutionResult } from '@earendil-works/pi-durable';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { BrowserBroker } from '../browser/broker';
import { openCompanyDatabase, type CompanyDatabase } from '../data/companyDatabase';
import { TaskRepository } from '../data/taskRepository';
import { ThreadRepository } from '../data/threadRepository';
import { createBrowserToolExtension, type BrowserTakeoverRequest } from './browserTool';
import { WorkService } from './workService';

let dir: string;
let db: CompanyDatabase;
let threads: ThreadRepository;
let tasks: TaskRepository;

beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), 'opc-browser-tool-'));
  db = openCompanyDatabase(path.join(dir, 'company.db'));
  threads = new ThreadRepository(db);
  tasks = new TaskRepository(db);
});

afterEach(() => {
  db.close();
  rmSync(dir, { recursive: true, force: true });
});

function makeBrokerStub() {
  const show = vi.fn(async () => undefined);
  const command = vi.fn(async (_input: unknown, cmd: string) => {
    if (cmd === 'get') return { ok: true, text: 'https://www.xiaohongshu.com/explore' };
    if (cmd === 'snapshot') return { ok: true, text: '@e1 input "搜索笔记"\n@e2 button "搜索"' };
    return { ok: true, text: 'ok' };
  });
  const batch = vi.fn(async (_input: unknown, _commands: string[][]) => ({ ok: true, text: '[{"ok":true},{"ok":true}]' }));
  const screenshot = vi.fn(
    async (_input: unknown, _opts?: { annotate?: boolean; fullPage?: boolean; selector?: string }) => ({
      ok: true,
      text: '已标注截图',
      path: '',
    }),
  );
  const clickRisk = vi.fn(async () => ({ consequential: false }));

  const open = vi.fn(async (_input: unknown, url: string) => ({ ok: true, text: url }));
  const inputFieldRisk = vi.fn(async (_input: unknown, _ref: string) => ({ sensitive: false }));
  const broker = {
    settings: () => ({
      enabled: true,
      mode: 'managed' as const,
      attachMethod: 'auto-connect' as const,
      cdpEndpoint: '9222',
      pinTab: true,
      headed: true,
      inputMode: 'human' as const,
      allowAllDomains: false,
      allowedDomains: ['xiaohongshu.com', '*.xiaohongshu.com'],
      blockedDomains: [],
      requireApprovalFor: ['external-submit', 'download', 'upload', 'authentication', 'destructive'],
      maxOutputBytes: 32_000,
    }),
    isUrlAllowed: (url: string) => url.includes('xiaohongshu.com'),
    isUrlAllowedForSession: (_input: unknown, url: string) => url.includes('xiaohongshu.com'),
    sessionId: () => 'opc-session-1',
    show,
    open,
    command,
    batch,
    screenshot,
    clickRisk,
    inputFieldRisk,
  } as unknown as BrowserBroker;

  return { broker, show, open, command, batch, screenshot, clickRisk, inputFieldRisk };
}

function getTool(ext: ReturnType<typeof createBrowserToolExtension>, name: string) {
  const found = ext.tools?.find((t) => t.name === name);
  if (!found) throw new Error(`Tool ${name} not found`);
  return found as unknown as {
    execute: (args: Record<string, unknown>, api?: unknown, context?: { abortSignal?: AbortSignal }) => Promise<ToolExecutionResult>;
  };
}

describe('browserTool 人机接管与高效工具集', () => {
  it('browser_request_takeover 置顶浏览器、通过 WorkService 挂起等待并在用户点击继续后带回最新快照', async () => {
    const cards: Array<{ reportId: string; tool: string; browser?: { action: string; kind?: string; instructions?: string } }> = [];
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
      onApprovalCard: ({ report, tool, browser }) => {
        cards.push({ reportId: report.id, tool, browser });
      },
      onApprovalResolved: (reportId, state) => {
        resolvedCards.push({ reportId, state });
      },
    });

    const template = threads.createWorker({ name: '调研员', template: 'research' });
    const thread = threads.createThread({ title: '检索账号数据', goal: '抓小红书笔记' });
    const first = work.createTask({
      title: thread.title,
      contract: {
        objective: thread.goal,
        deliverable: 'output/notes.md',
        outputs: [{ kind: 'file', path: 'output/notes.md', description: '笔记摘要' }],
      },
      assigneeId: template.id,
      threadId: thread.id,
      estTokens: 5_000,
    });
    expect(first.ok).toBe(true);
    if (!first.ok) return;
    const created = first.task;
    tasks.setStatus(created.id, 'running');

    const { broker, show, command } = makeBrokerStub();
    let getCount = 0;
    command.mockImplementation(async (_input: unknown, cmd: string) => {
      if (cmd === 'get') {
        getCount += 1;
        return {
          ok: true,
          text: getCount === 1 ? 'https://www.xiaohongshu.com/login' : 'https://www.xiaohongshu.com/explore?loggedIn=1',
        };
      }
      return { ok: true, text: '@e10 textbox "搜索"\n@e11 button "发布"' };
    });

    const ext = createBrowserToolExtension({
      broker,
      taskId: () => created.id,
      threadId: () => thread.id,
      workerId: created.workerId!,
      userId: 'user',
      workspace: () => dir,
      requestTakeover: (req: BrowserTakeoverRequest) => work.requestBrowserTakeover(req),
    });

    const takeoverTool = getTool(ext, 'browser_request_takeover');
    const pendingPromise = takeoverTool.execute({
      reason: '需要扫码登录小红书',
      instructions: '请在打开的 Chrome 窗口用手机 App 扫码登录，完成后点击「我已完成，继续执行」。',
      kind: 'login',
    });

    // Wait for card emission
    for (let i = 0; i < 20 && cards.length === 0; i += 1) {
      await new Promise((r) => setImmediate(r));
    }
    expect(show).toHaveBeenCalledWith(created.id);
    expect(cards).toHaveLength(1);
    expect(cards[0]?.tool).toBe('browser_request_takeover');
    expect(cards[0]?.browser).toMatchObject({ action: 'takeover', kind: 'login' });
    expect(threads.getThread(thread.id)?.state).toBe('waiting');

    // User clicks "我已完成，继续执行"
    const answerRes = await work.answerFor({
      reportId: cards[0]!.reportId,
      text: '已扫码登录成功',
      allow: true,
      scope: 'once',
    });
    expect(answerRes).toEqual({ ok: true, delivered: 'live' });

    const result = await pendingPromise;
    expect(result.isError).toBeUndefined();
    const outText = (result.output?.[0] as { text: string }).text;
    expect(outText).toContain('已扫码登录成功');
    expect(outText).toContain('https://www.xiaohongshu.com/explore?loggedIn=1');
    expect(outText).toContain('@e10 textbox "搜索"');
    expect(resolvedCards).toEqual([{ reportId: cards[0]!.reportId, state: 'allowed' }]);
    expect(threads.getThread(thread.id)?.state).toBe('running');

    await work.dispose();
  });

  it('browser_batch 拦截敏感字段、检查跳转权限并附带批处理后最新快照', async () => {
    const { broker, batch, command } = makeBrokerStub();
    const authorize = vi.fn(() => false);
    const ext = createBrowserToolExtension({
      broker,
      taskId: () => 't-1',
      threadId: () => 'th-1',
      workerId: 'w-1',
      userId: 'user',
      workspace: () => dir,
      authorize,
    });

    const batchTool = getTool(ext, 'browser_batch');

    // Reject sensitive fill inside batch
    const blockedSensitive = await batchTool.execute({
      steps: [{ action: 'fill', ref: '@e1', value: 'my-secret', sensitive: true }],
    });
    expect(blockedSensitive.isError).toBe(true);
    expect((blockedSensitive.output?.[0] as { text: string }).text).toContain('browser_request_takeover');

    // Reject unapproved domain navigation inside batch
    const blockedDomain = await batchTool.execute({
      steps: [{ action: 'open', url: 'https://unknown-evil.example.com' }],
    });
    expect(blockedDomain.isError).toBe(true);
    expect(authorize).toHaveBeenCalledTimes(1);

    // Valid batch executes and returns post-snapshot (including wait with numeric amount)
    const okRes = await batchTool.execute({
      steps: [
        { action: 'open', url: 'https://www.xiaohongshu.com/explore' },
        { action: 'type', ref: '@e1', value: 'AI 工作台' },
        { action: 'press', value: 'Enter' },
        { action: 'wait', value: '1200' },
        { action: 'wait', amount: 3500 },
      ],
    });
    expect(okRes.isError).toBeUndefined();
    expect(batch).toHaveBeenCalledTimes(1);
    expect(batch.mock.calls[0]?.[1]).toEqual([
      ['open', 'https://www.xiaohongshu.com/explore'],
      ['type', '@e1', 'AI 工作台'],
      ['press', 'Enter'],
      ['wait', '1200'],
      ['wait', '3500'],
    ]);
    expect(command).toHaveBeenCalledWith(expect.anything(), 'snapshot', ['-i']);
    expect((okRes.output?.[0] as { text: string }).text).toContain('最新页面快照');
  });

  it('browser_type / browser_hover / browser_screenshot({ annotate, fullPage }) 正确透传参数且遵循敏感约束', async () => {
    const { broker, command, screenshot } = makeBrokerStub();
    const ext = createBrowserToolExtension({
      broker,
      taskId: () => 't-1',
      threadId: () => 'th-1',
      workerId: 'w-1',
      userId: 'user',
      workspace: () => dir,
    });

    const typeTool = getTool(ext, 'browser_type');
    expect((await typeTool.execute({ ref: '@e1', value: 'pwd', sensitive: true })).isError).toBe(true);
    expect((await typeTool.execute({ ref: '@e1', value: 'hello' })).isError).toBeUndefined();
    expect(command).toHaveBeenCalledWith(expect.anything(), 'type', ['@e1', 'hello']);

    const hoverTool = getTool(ext, 'browser_hover');
    expect((await hoverTool.execute({ ref: '@e9' })).isError).toBeUndefined();
    expect(command).toHaveBeenCalledWith(expect.anything(), 'hover', ['@e9']);

    const shotTool = getTool(ext, 'browser_screenshot');
    expect((await shotTool.execute({ annotate: true, fullPage: true })).isError).toBeUndefined();
    expect(screenshot).toHaveBeenCalledWith(expect.anything(), { annotate: true, fullPage: true });
  });

  it('扫码登录接管自动附带元素截图且不强抢窗口焦点；选择器失败自动回退并在 CAPTCHA 时置顶窗口', async () => {
    const cards: Array<{
      reportId: string;
      browser?: {
        action: string;
        kind?: string;
        screenshot?: { taskId: string; relPath: string };
        screenshotSelector?: string;
      };
    }> = [];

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
      onApprovalCard: ({ report, browser }) => {
        cards.push({ reportId: report.id, browser });
      },
    });

    const template = threads.createWorker({ name: '账号助手', template: 'research' });
    const thread = threads.createThread({ title: '扫码登录测试', goal: '登录并读取主页' });
    const first = work.createTask({
      title: thread.title,
      contract: {
        objective: thread.goal,
        deliverable: 'output/profile.md',
        outputs: [{ kind: 'file', path: 'output/profile.md', description: '主页数据' }],
      },
      assigneeId: template.id,
      threadId: thread.id,
      estTokens: 5_000,
    });
    expect(first.ok).toBe(true);
    if (!first.ok) return;
    const created = first.task;
    tasks.setStatus(created.id, 'running');

    const { broker, show, screenshot } = makeBrokerStub();
    screenshot.mockImplementation(async (_input: unknown, opts?: { selector?: string }) => {
      if (opts?.selector === '@e-missing') return { ok: false, text: 'missing', path: '' };
      return {
        ok: true,
        text: 'ok',
        path: path.join(dir, 'browser/screenshot-qr.png'),
        relPath: 'browser/screenshot-qr.png',
      } as never;
    });

    const ext = createBrowserToolExtension({
      broker,
      taskId: () => created.id,
      threadId: () => thread.id,
      workerId: created.workerId!,
      userId: 'user',
      workspace: () => dir,
      requestTakeover: (req: BrowserTakeoverRequest) => work.requestBrowserTakeover(req),
    });

    const takeoverTool = getTool(ext, 'browser_request_takeover');

    // 1. QR login with screenshot -> attaches artifact relPath and does NOT hijack window focus
    const loginPromise = takeoverTool.execute({
      reason: '扫码登录',
      instructions: '请使用手机扫码二维码后点击继续。',
      kind: 'login',
      screenshotSelector: '@e88',
    });
    for (let i = 0; i < 20 && cards.length < 1; i += 1) {
      await new Promise((r) => setImmediate(r));
    }
    expect(screenshot).toHaveBeenCalledWith(expect.anything(), { selector: '@e88' });
    expect(show).not.toHaveBeenCalled();
    expect(cards[0]?.browser).toMatchObject({
      action: 'takeover',
      kind: 'login',
      screenshot: { taskId: created.id, relPath: 'browser/screenshot-qr.png' },
      screenshotSelector: '@e88',
    });
    await work.answerFor({ reportId: cards[0]!.reportId, text: '已扫码', allow: true, scope: 'once' });
    await loginPromise;

    // 2. CAPTCHA with failing selector falls back to viewport screenshot AND pops up browser window
    const captchaPromise = takeoverTool.execute({
      reason: '滑块验证',
      instructions: '请在浏览器中完成滑块验证。',
      kind: 'captcha',
      screenshotSelector: '@e-missing',
    });
    for (let i = 0; i < 20 && cards.length < 2; i += 1) {
      await new Promise((r) => setImmediate(r));
    }
    expect(screenshot).toHaveBeenCalledWith(expect.anything(), { selector: '@e-missing' });
    expect(screenshot).toHaveBeenCalledWith(expect.anything());
    expect(show).toHaveBeenCalledWith(created.id);
    expect(cards[1]?.browser?.screenshot).toEqual({ taskId: created.id, relPath: 'browser/screenshot-qr.png' });
    await work.answerFor({ reportId: cards[1]!.reportId, text: '已通过', allow: true, scope: 'once' });
    await captchaPromise;

    await work.dispose();
  });

  it('默认密码登录页调用 browser_request_takeover(login) 时先切换扫码再截图，纯账密页才置顶窗口，preferQrLogin:false 时跳过切换', async () => {
    const cards: Array<{
      reportId: string;
      browser?: {
        action: string;
        kind?: string;
        instructions?: string;
        screenshot?: { taskId: string; relPath: string };
      };
    }> = [];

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
      onApprovalCard: ({ report, browser }) => {
        cards.push({ reportId: report.id, browser });
      },
    });

    const template = threads.createWorker({ name: '扫码助手', template: 'research' });
    const thread = threads.createThread({ title: '自动切扫码测试', goal: '登录并处理业务' });
    const first = work.createTask({
      title: thread.title,
      contract: {
        objective: thread.goal,
        deliverable: 'output/done.md',
        outputs: [{ kind: 'file', path: 'output/done.md', description: '结果' }],
      },
      assigneeId: template.id,
      threadId: thread.id,
      estTokens: 5_000,
    });
    expect(first.ok).toBe(true);
    if (!first.ok) return;
    const created = first.task;
    tasks.setStatus(created.id, 'running');

    const { broker, show, screenshot } = makeBrokerStub();
    const callOrder: string[] = [];
    const trySwitchToQrLogin = vi.fn(async () => {
      callOrder.push('switch');
      return { switched: true, method: 'dom' as const, label: 'icon-qrcode' };
    });
    (broker as unknown as { trySwitchToQrLogin: typeof trySwitchToQrLogin }).trySwitchToQrLogin = trySwitchToQrLogin;
    screenshot.mockImplementation(async () => {
      callOrder.push('screenshot');
      return {
        ok: true,
        text: 'ok',
        path: path.join(dir, 'browser/screenshot-qr-switched.png'),
        relPath: 'browser/screenshot-qr-switched.png',
      } as never;
    });

    const ext = createBrowserToolExtension({
      broker,
      taskId: () => created.id,
      threadId: () => thread.id,
      workerId: created.workerId!,
      userId: 'user',
      workspace: () => dir,
      requestTakeover: (req: BrowserTakeoverRequest) => work.requestBrowserTakeover(req),
    });

    const takeoverTool = getTool(ext, 'browser_request_takeover');

    // 1. Default password page switches to QR BEFORE screenshot, appends QR note, skips show()
    const p1 = takeoverTool.execute({
      reason: '需要登录账号',
      instructions: '请输入账号密码完成登录。',
      kind: 'login',
    });
    for (let i = 0; i < 20 && cards.length < 1; i += 1) {
      await new Promise((r) => setImmediate(r));
    }
    expect(callOrder).toEqual(['switch', 'screenshot']);
    expect(show).not.toHaveBeenCalled();
    expect(cards[0]?.browser?.instructions).toContain('已自动切换至扫码登录视图');
    expect(cards[0]?.browser?.screenshot).toEqual({
      taskId: created.id,
      relPath: 'browser/screenshot-qr-switched.png',
    });
    await work.answerFor({ reportId: cards[0]!.reportId, text: '已扫码', allow: true, scope: 'once' });
    await p1;

    // 2. Password-only page still calls show() even when screenshot succeeds
    trySwitchToQrLogin.mockResolvedValueOnce({ switched: false, passwordOnly: true } as never);
    const p2 = takeoverTool.execute({
      reason: '请输入密码登录',
      instructions: '该站点仅支持账密登录，请在窗口完成登录。',
      kind: 'login',
    });
    for (let i = 0; i < 20 && cards.length < 2; i += 1) {
      await new Promise((r) => setImmediate(r));
    }
    expect(show).toHaveBeenCalledTimes(1);
    await work.answerFor({ reportId: cards[1]!.reportId, text: '已完成', allow: true, scope: 'once' });
    await p2;

    // 3. preferQrLogin: false skips trySwitchToQrLogin
    trySwitchToQrLogin.mockClear();
    const p3 = takeoverTool.execute({
      reason: '请使用邮箱登录',
      instructions: '请扫码或输入邮箱登录。',
      kind: 'login',
      preferQrLogin: false,
    });
    for (let i = 0; i < 20 && cards.length < 3; i += 1) {
      await new Promise((r) => setImmediate(r));
    }
    expect(trySwitchToQrLogin).not.toHaveBeenCalled();
    await work.answerFor({ reportId: cards[2]!.reportId, text: '已完成', allow: true, scope: 'once' });
    await p3;

    // 4. Cross-origin login iframe without verified QR calls show() even when screenshot succeeds
    show.mockClear();
    trySwitchToQrLogin.mockResolvedValueOnce({
      switched: false,
      passwordOnly: false,
      hasCrossOriginLoginIframe: true,
    } as never);
    const p4 = takeoverTool.execute({
      reason: '需要完成第三方扫码登录',
      instructions: '请在弹窗中扫码完成登录。',
      kind: 'login',
    });
    for (let i = 0; i < 20 && cards.length < 4; i += 1) {
      await new Promise((r) => setImmediate(r));
    }
    expect(show).toHaveBeenCalledWith(created.id);
    await work.answerFor({ reportId: cards[3]!.reportId, text: '已完成', allow: true, scope: 'once' });
    await p4;

    await work.dispose();
  });

  it('browser_request_takeover 直接挂载（非 deferred）且自动拦截登录页/SSO跳转/敏感输入框并阻止空转', async () => {
    const takeovers: BrowserTakeoverRequest[] = [];
    let takeoverCompleted = true;
    const requestTakeover = vi.fn(async (req: BrowserTakeoverRequest) => {
      takeovers.push(req);
      return { completed: takeoverCompleted, ...(takeoverCompleted ? { note: '已完成扫码' } : { note: '暂不登录' }) };
    });

    const { broker, open, command, screenshot, show, inputFieldRisk } = makeBrokerStub();
    let currentUrl = 'https://www.xiaohongshu.com/login';
    let postSnapshot = '@e1 textbox "搜索"\n@e2 button "发布"';
    open.mockImplementation(async (_i, _u) => ({ ok: true, text: currentUrl }));
    command.mockImplementation(async (_i, cmd) => {
      if (cmd === 'get') return { ok: true, text: currentUrl };
      if (cmd === 'snapshot') return { ok: true, text: postSnapshot };
      return { ok: true, text: 'ok' };
    });
    screenshot.mockResolvedValue({
      ok: true,
      text: 'ok',
      path: path.join(dir, 'browser/shot-qr.png'),
      relPath: 'browser/shot-qr.png',
    } as never);

    const ext = createBrowserToolExtension({
      broker,
      taskId: () => 't-auth-1',
      threadId: () => 'th-auth-1',
      workerId: 'w-auth',
      userId: 'user',
      workspace: () => dir,
      requestTakeover,
    });

    // 1. browser_request_takeover is NOT deferred so models always see it upfront
    const takeoverDef = ext.tools?.find((t) => t.name === 'browser_request_takeover');
    expect(takeoverDef?.deferred).not.toBe(true);

    // 2. browser_open landing on /login automatically invokes takeover without waiting for LLM
    const openTool = getTool(ext, 'browser_open');
    const openRes = await openTool.execute({ url: 'https://www.xiaohongshu.com/explore' });
    expect(requestTakeover).toHaveBeenCalledTimes(1);
    expect(takeovers[0]?.kind).toBe('login');
    expect((openRes.output?.[0] as { text: string }).text).toContain('已完成扫码');

    // 3. browser_snapshot seeing QR login modal auto-triggers takeover; 2nd consecutive time on same origin stays at attempt #2; 3rd trips circuit breaker
    postSnapshot = '@e1 img "微信扫码二维码"\n@e2 button "刷新二维码"';
    currentUrl = 'https://www.xiaohongshu.com/explore';
    const snapTool = getTool(ext, 'browser_snapshot');
    const snapAuto1 = await snapTool.execute({});
    expect(requestTakeover).toHaveBeenCalledTimes(2);
    expect((snapAuto1.output?.[0] as { text: string }).text).toContain('已完成扫码');

    const snapCircuitBroken = await snapTool.execute({});
    expect(requestTakeover).toHaveBeenCalledTimes(2);
    expect(snapCircuitBroken.isError).toBe(true);
    expect((snapCircuitBroken.output?.[0] as { text: string }).text).toContain('已停止自动重试');

    // 4. browser_click with cross-domain authRedirectUrl triggers takeover on new origin; cancelling marks origin declined
    currentUrl = 'https://open.weixin.qq.com/connect/qrconnect';
    command.mockImplementationOnce(async () => ({
      ok: true,
      text: 'clicked',
      details: { authRedirectUrl: 'https://open.weixin.qq.com/connect/qrconnect' },
    }));
    takeoverCompleted = false;
    const clickTool = getTool(ext, 'browser_click');
    const clickDeclined = await clickTool.execute({ ref: '@e5' });
    expect(requestTakeover).toHaveBeenCalledTimes(3);
    expect((clickDeclined.output?.[0] as { text: string }).text).toContain('用户未继续本次浏览器接管');

    const snapAfterDecline = await snapTool.execute({});
    expect(requestTakeover).toHaveBeenCalledTimes(3);
    expect(snapAfterDecline.isError).toBe(true);
    expect((snapAfterDecline.output?.[0] as { text: string }).text).toContain('此前已取消');

    // 5. browser_fill / browser_type intercept password field even when sensitive flag is omitted
    takeoverCompleted = true;
    currentUrl = 'https://accounts.freshsite.test/signin';
    postSnapshot = '@e1 textbox "搜索"\n@e2 button "开始"';
    inputFieldRisk.mockResolvedValue({ sensitive: true, preview: '- textbox "请输入密码" [ref=e4]' } as never);
    const fillTool = getTool(ext, 'browser_fill');
    await fillTool.execute({ ref: '@e4', value: 'guess-123' });
    expect(command).not.toHaveBeenCalledWith(expect.anything(), 'fill', expect.anything());
    expect(requestTakeover).toHaveBeenCalledTimes(4);

    // 6. Screenshot failure adds explicit guidance note in instructions and focuses browser window
    currentUrl = 'https://passport.another-site.test/login';
    screenshot.mockResolvedValue({ ok: false, text: 'timeout', path: '' } as never);
    await openTool.execute({ url: 'https://www.xiaohongshu.com/other' });
    expect(show).toHaveBeenCalledWith('t-auth-1');
    expect(takeovers[4]?.instructions).toContain('未能自动截取页面二维码');
  });

  it('WorkService 对未放行域名发起阻塞审批并在用户仅本次放行（once）后立即放行当前调用且不持久化到下一次', async () => {
    const cards: Array<{ reportId: string; tool: string }> = [];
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
      onApprovalCard: ({ report, tool }) => {
        cards.push({ reportId: report.id, tool });
      },
    });

    const template = threads.createWorker({ name: '浏览助手', template: 'research' });
    const thread = threads.createThread({ title: '访问新站点', goal: '打开目标站点' });
    const first = work.createTask({
      title: thread.title,
      contract: {
        objective: thread.goal,
        deliverable: 'output/page.md',
        outputs: [{ kind: 'file', path: 'output/page.md', description: '页面摘要' }],
      },
      assigneeId: template.id,
      threadId: thread.id,
      estTokens: 5_000,
    });
    expect(first.ok).toBe(true);
    if (!first.ok) return;
    const created = first.task;
    tasks.setStatus(created.id, 'running');

    const { broker, open } = makeBrokerStub();
    const ext = createBrowserToolExtension({
      broker,
      taskId: () => created.id,
      threadId: () => thread.id,
      workerId: created.workerId!,
      userId: 'user',
      workspace: () => dir,
      authorize: (tool, title, metadata, signal) =>
        work.requestToolApproval({
          taskId: created.id,
          tool,
          title,
          ...(metadata ? { browser: metadata } : {}),
          ...(signal ? { signal } : {}),
        }),
    });

    const openTool = getTool(ext, 'browser_open');
    let settled = false;
    const firstOpenPromise = openTool.execute({ url: 'https://new-platform.example.com/home' }).then((res) => {
      settled = true;
      return res;
    });

    for (let i = 0; i < 20 && cards.length === 0; i += 1) {
      await new Promise((r) => setImmediate(r));
    }
    expect(settled).toBe(false);
    expect(cards).toHaveLength(1);
    expect(cards[0]?.tool).toBe('browser_open');
    expect(threads.getThread(thread.id)?.state).toBe('waiting');

    await work.answerFor({ reportId: cards[0]!.reportId, text: '', allow: true, scope: 'once' });
    const firstResult = await firstOpenPromise;
    expect(firstResult.isError).toBeUndefined();
    expect(open).toHaveBeenCalledWith(expect.anything(), 'https://new-platform.example.com/home', {
      allowUnlisted: true,
    });

    // Because scope was 'once', a second unlisted open prompts again instead of auto-passing
    const secondOpenPromise = openTool.execute({ url: 'https://another-platform.example.com' });
    for (let i = 0; i < 20 && cards.length < 2; i += 1) {
      await new Promise((r) => setImmediate(r));
    }
    expect(cards).toHaveLength(2);
    await work.answerFor({ reportId: cards[1]!.reportId, text: '不许打开', allow: false, scope: 'once' });
    const secondResult = await secondOpenPromise;
    expect(secondResult.isError).toBe(true);

    await work.dispose();
  });

  it('同页空转或无交互快照自动附带截图提示，点击同URL登录弹出接管，且状态按 taskId 隔离并支持复位', async () => {
    const pngPath = path.join(dir, 'stall-screen.png');
    writeFileSync(
      pngPath,
      Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64'),
    );

    const requestTakeover = vi.fn(async (_req: BrowserTakeoverRequest) => ({ completed: true, note: '已登录' }));
    const { broker, open, command, screenshot, clickRisk } = makeBrokerStub();
    let activeTaskId = 't-stall-1';
    let currentUrl = 'https://www.xiaohongshu.com/explore';
    let currentSnap = '@e1 link "登录"\n@e2 button "发现"';

    open.mockImplementation(async (_i, _u) => ({ ok: true, text: currentUrl }));
    command.mockImplementation(async (_i, cmd) => {
      if (cmd === 'get') return { ok: true, text: currentUrl };
      if (cmd === 'snapshot') return { ok: true, text: currentSnap };
      return { ok: true, text: 'ok' };
    });
    screenshot.mockResolvedValue({ ok: true, text: 'ok', path: pngPath, relPath: 'stall-screen.png' } as never);

    const ext = createBrowserToolExtension({
      broker,
      taskId: () => activeTaskId,
      threadId: () => 'th-shared',
      workerId: 'w-stall',
      userId: 'user',
      workspace: () => dir,
      requestTakeover,
    });

    const openTool = getTool(ext, 'browser_open');
    const snapTool = getTool(ext, 'browser_snapshot');
    const clickTool = getTool(ext, 'browser_click');
    const waitTool = getTool(ext, 'browser_wait');

    // 1. Empty / non-interactive snapshot (e.g. iframe/canvas modal) immediately attaches screenshot + stop-spinning guidance
    await openTool.execute({ url: 'https://www.xiaohongshu.com/explore' });
    currentSnap = '- document';
    const emptySnap = await snapTool.execute({});
    expect((emptySnap.output?.[0] as { text: string }).text).toContain('[防空转提示]');
    expect(emptySnap.output?.some((item) => item.type === 'image')).toBe(true);

    // 2. Normal page: 1st snapshot has no image; repeated click + unchanged snapshot on same URL triggers stall screenshot
    await openTool.execute({ url: 'https://www.xiaohongshu.com/explore' });
    screenshot.mockClear();
    currentSnap = '@e1 button "发现"\n@e2 link "笔记"';
    const snap1 = await snapTool.execute({});
    expect(snap1.output?.some((item) => item.type === 'image')).toBe(false);
    await waitTool.execute({ value: '1000' });
    expect(screenshot).not.toHaveBeenCalled();
    const snapStalled = await snapTool.execute({});
    expect(screenshot).toHaveBeenCalledTimes(1);
    expect((snapStalled.output?.[0] as { text: string }).text).toContain('[防空转提示]');
    expect(snapStalled.output?.some((item) => item.type === 'image')).toBe(true);

    // 3. Clicking a login button that pops a same-URL login modal triggers takeover even without authRedirectUrl
    clickRisk.mockResolvedValueOnce({ consequential: false, preview: '@e1 button "登录"' } as never);
    command.mockImplementationOnce(async () => ({ ok: true, text: 'clicked' }));
    command.mockImplementationOnce(async () => ({
      ok: true,
      text: '@e1 textbox "手机号"\n@e2 button "获取验证码"\n@e3 button "登录"',
    }));
    const clickModalRes = await clickTool.execute({ ref: '@e1' });
    expect(requestTakeover).toHaveBeenCalledTimes(1);
    expect((clickModalRes.output?.[0] as { text: string }).text).toContain('已登录');

    // 4. Clean logged-in snapshot resets auto-trigger counter; taskId switch isolates declinedOrigins across tasks in same threadId
    currentSnap = '@e10 textbox "搜索笔记"\n@e11 button "发布"';
    const cleanSnap = await snapTool.execute({});
    expect(cleanSnap.isError).toBeUndefined();

    // Cancel twice? First cancel in t-stall-1 only blocks t-stall-1, NOT t-stall-2 in same threadId
    requestTakeover.mockResolvedValueOnce({ completed: false, note: '暂不登录' });
    currentUrl = 'https://www.xiaohongshu.com/login';
    const declinedInTask1 = await openTool.execute({ url: 'https://www.xiaohongshu.com/login' });
    expect((declinedInTask1.output?.[0] as { text: string }).text).toContain('用户未继续');

    activeTaskId = 't-stall-2';
    requestTakeover.mockResolvedValueOnce({ completed: true, note: '新任务已扫码' });
    const allowedInTask2 = await openTool.execute({ url: 'https://www.xiaohongshu.com/login' });
    expect(allowedInTask2.isError).toBeUndefined();
    expect((allowedInTask2.output?.[0] as { text: string }).text).toContain('新任务已扫码');

    // 5. Retry after failed takeover screenshot reopens urlBefore when reset session falls back to about:blank
    activeTaskId = 't-stall-3';
    open.mockReset();
    open.mockImplementation(async (_i, url) => ({ ok: true, text: url }));
    command.mockImplementation(async (_i, cmd) => {
      if (cmd === 'get') return { ok: true, text: 'about:blank' };
      if (cmd === 'snapshot') return { ok: true, text: '@e1 img "扫码"' };
      return { ok: true, text: 'ok' };
    });
    screenshot.mockClear();
    screenshot
      .mockResolvedValueOnce({ ok: false, text: 'daemon reset', path: '' } as never)
      .mockResolvedValueOnce({ ok: true, text: 'ok', path: pngPath, relPath: 'stall-screen.png' } as never);
    requestTakeover.mockResolvedValueOnce({ completed: true, note: '恢复截屏完成' });
    const reopenRes = await openTool.execute({ url: 'https://www.xiaohongshu.com/login' });
    expect(reopenRes.isError).toBeUndefined();
    expect(open).toHaveBeenCalledWith(expect.anything(), 'https://www.xiaohongshu.com/login', {
      allowUnlisted: true,
    });
    expect(screenshot).toHaveBeenCalledTimes(2);
  });

  it('动作即观测(commandWithObserve)、SPA DOM 变更不误触发假空转、公开内容页页眉登录不误报，且支持 wait 结构化参数与新原子工具', async () => {
    const { broker, command, batch, screenshot } = makeBrokerStub();
    const requestTakeover = vi.fn(async () => ({ completed: true, note: 'ok' }));

    let clickStep = 0;
    const commandWithObserve = vi.fn(async (_input: unknown, cmd: string, args: readonly string[]) => {
      if (cmd === 'open') {
        return {
          ok: true,
          text: `当前页面 URL：${args[0]}\n\n当前页面交互快照：\n@e1 tab "概览"\n@e2 tab "详情"`,
          details: {
            url: args[0],
            snapshotText: '@e1 tab "概览"\n@e2 tab "详情"',
          },
        };
      }
      if (cmd === 'click') {
        clickStep += 1;
        // Same URL SPA, but DOM changes on every click
        const snap =
          clickStep === 1
            ? '@e1 tab "概览"\n@e2 tab "详情" [selected]\n@e3 button "展开参数"'
            : '@e1 tab "概览"\n@e2 tab "详情" [selected]\n@e4 heading "规格参数"';
        return {
          ok: true,
          text: `当前页面 URL：https://www.xiaohongshu.com/spa\n\n当前页面交互快照：\n${snap}`,
          details: {
            url: 'https://www.xiaohongshu.com/spa',
            snapshotText: snap,
          },
        };
      }
      return {
        ok: true,
        text: `done ${cmd} ${args.join(' ')}`,
        details: { url: 'https://www.xiaohongshu.com/spa', snapshotText: '@e1 button "ok"' },
      };
    });
    (broker as unknown as { commandWithObserve: typeof commandWithObserve }).commandWithObserve = commandWithObserve;

    const ext = createBrowserToolExtension({
      broker,
      taskId: () => 't-fast-1',
      threadId: () => 'th-fast-1',
      workerId: 'w-fast',
      userId: 'user',
      workspace: () => dir,
      requestTakeover,
    });

    // 1. browser_open uses commandWithObserve (1 call returns URL + snapshot)
    const openRes = await getTool(ext, 'browser_open').execute({ url: 'https://www.xiaohongshu.com/spa' });
    expect(openRes.isError).toBeUndefined();
    expect(commandWithObserve).toHaveBeenCalledWith(expect.anything(), 'open', ['https://www.xiaohongshu.com/spa'], {
      allowUnlisted: false,
    });
    expect((openRes.output?.[0] as { text: string }).text).toContain('@e2 tab "详情"');

    // 2. Consecutive SPA clicks with real DOM changes on same URL must NOT trigger false stall screenshot
    const clickTool = getTool(ext, 'browser_click');
    const c1 = await clickTool.execute({ ref: '@e2' });
    const c2 = await clickTool.execute({ ref: '@e3' });
    expect(c1.isError).toBeUndefined();
    expect(c2.isError).toBeUndefined();
    expect(screenshot).not.toHaveBeenCalled();

    // 3. Public content-rich page (>=25 refs) with header login box does NOT trigger false auth takeover
    const publicRichSnap = [
      ...Array.from({ length: 26 }, (_, i) => `@e${i + 1} link "文章 ${i + 1}"`),
      '@e30 textbox "手机号"',
      '@e31 button "登录"',
    ].join('\n');
    command.mockResolvedValueOnce({ ok: true, text: publicRichSnap });
    command.mockResolvedValueOnce({ ok: true, text: 'https://www.xiaohongshu.com/explore' });
    const richRes = await getTool(ext, 'browser_snapshot').execute({ delta: true, depth: 4, selector: '#app' });
    expect(richRes.isError).toBeUndefined();
    expect(requestTakeover).not.toHaveBeenCalled();
    expect(command).toHaveBeenCalledWith(expect.anything(), 'snapshot', ['-i', '-c', '-d', '4', '-s', '#app', '--delta']);

    // 4. Structured browser_wait args (--text / --load / selector --state / legacy flag split)
    command.mockClear();
    await getTool(ext, 'browser_wait').execute({ text: '加载完成' });
    expect(command).toHaveBeenCalledWith(expect.anything(), 'wait', ['--text', '加载完成']);
    await getTool(ext, 'browser_wait').execute({ load: 'networkidle' });
    expect(command).toHaveBeenCalledWith(expect.anything(), 'wait', ['--load', 'networkidle']);
    await getTool(ext, 'browser_wait').execute({ selector: '#spinner', state: 'hidden' });
    expect(command).toHaveBeenCalledWith(expect.anything(), 'wait', ['#spinner', '--state', 'hidden']);
    await getTool(ext, 'browser_wait').execute({ value: '--text "Ready"' });
    expect(command).toHaveBeenCalledWith(expect.anything(), 'wait', ['--text', 'Ready']);

    // 5. New atomic tools: navigate, dialog, frame, find, mouse
    await getTool(ext, 'browser_navigate').execute({ action: 'back' });
    expect(commandWithObserve).toHaveBeenCalledWith(expect.anything(), 'back', []);

    await getTool(ext, 'browser_dialog').execute({ action: 'accept', text: 'confirmed' });
    expect(command).toHaveBeenCalledWith(expect.anything(), 'dialog', ['accept', 'confirmed']);

    await getTool(ext, 'browser_frame').execute({ target: 'iframe#pay' });
    expect(commandWithObserve).toHaveBeenCalledWith(expect.anything(), 'frame', ['iframe#pay']);

    await getTool(ext, 'browser_find').execute({
      locator: 'role',
      value: 'button',
      action: 'click',
      name: 'Next',
      exact: true,
    });
    expect(command).toHaveBeenCalledWith(expect.anything(), 'find', [
      'role',
      'button',
      'click',
      '--name',
      'Next',
      '--exact',
    ]);

    await getTool(ext, 'browser_mouse').execute({ action: 'click', x: 320, y: 240 });
    expect(batch).toHaveBeenCalledWith(
      expect.anything(),
      [
        ['mouse', 'move', '320', '240'],
        ['mouse', 'down', 'left'],
        ['mouse', 'up', 'left'],
      ],
      { bail: true, observeAfter: false },
    );
  });
});

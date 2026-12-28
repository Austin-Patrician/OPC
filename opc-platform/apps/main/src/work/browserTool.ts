import { Type } from 'typebox';
import fs from 'node:fs';
import path from 'node:path';
import type { Context } from '@earendil-works/chord/context';
import { defineExtension, defineTool, section, type ToolExecutionResult } from '@earendil-works/pi-durable';
import {
  detectLoginGate,
  isLoginAuthUrl,
  type BrowserBroker,
  type BrowserSessionInput,
  type QrLoginSwitchResult,
} from '../browser/broker';
import { compressImageForToolOutput, createWorkerImageProcessor, type ImageProcessor } from './imageProcessor';

export type BrowserTakeoverKind = 'login' | 'captcha' | 'registration' | 'payment' | 'other';

export interface BrowserTakeoverRequest {
  taskId: string;
  title: string;
  instructions: string;
  kind: BrowserTakeoverKind;
  url?: string;
  sessionId?: string;
  screenshot?: { taskId: string; relPath: string };
  screenshotSelector?: string;
  signal?: AbortSignal;
}

export interface BrowserToolDeps {
  broker: BrowserBroker;
  taskId: (conversationId?: unknown) => string | undefined;
  threadId?: (conversationId?: unknown) => string | undefined;
  workerId: string | ((conversationId?: unknown) => string);
  userId: string;
  workspace: (conversationId?: unknown) => string | undefined;
  imageProcessor?: ImageProcessor;
  requestTakeover?: (input: BrowserTakeoverRequest) => Promise<{ completed: boolean; note?: string }>;
  authorize?: (
    tool: string,
    title: string,
    metadata?: { action: string; url?: string; preview?: string; sessionId?: string },
    signal?: AbortSignal,
    conversationId?: unknown,
  ) => boolean | Promise<boolean>;
}

const MAX_INLINE_SCREENSHOT_BYTES = 10 * 1024 * 1024;

function fail(text: string): ToolExecutionResult {
  return { isError: true, output: [{ type: 'text' as const, text }] };
}

function extractCurrentUrl(text: string | undefined): string | undefined {
  if (!text) return undefined;
  return text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .find((line) => /^https?:\/\//i.test(line) || line === 'about:blank');
}

function resolveOriginKey(url?: string): string {
  if (!url) return 'current-page';
  try {
    return new URL(url).hostname.toLowerCase() || 'current-page';
  } catch {
    return 'current-page';
  }
}

function snapshotFingerprint(text: string): string {
  return text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .slice(0, 60)
    .join('\n');
}

function hasInteractiveSnapshotRefs(text: string): boolean {
  return /@e\d+\b/.test(text) || /\[ref=e\d+\]/i.test(text);
}

function countInteractiveSnapshotRefs(text: string | undefined): number {
  if (!text) return 0;
  const matches = text.match(/@e\d+\b|\[ref=e\d+\]/gi);
  return matches ? matches.length : 0;
}

function buildWaitArgs(args: {
  value?: string;
  ms?: number;
  selector?: string;
  state?: 'visible' | 'hidden' | 'attached' | 'detached';
  text?: string;
  url?: string;
  load?: 'load' | 'domcontentloaded' | 'networkidle';
}): string[] {
  if (args.text?.trim()) return ['--text', args.text.trim()];
  if (args.url?.trim()) return ['--url', args.url.trim()];
  if (args.load) return ['--load', args.load];
  if (args.selector?.trim()) {
    return [args.selector.trim(), ...(args.state ? ['--state', args.state] : [])];
  }
  if (typeof args.ms === 'number' && Number.isFinite(args.ms) && args.ms > 0) {
    return [String(Math.floor(args.ms))];
  }
  const raw = args.value?.trim() ?? '';
  if (!raw) return ['1000'];
  const flagMatch = raw.match(/^(--(?:text|url|load|fn))\s+(.+)$/i);
  if (flagMatch?.[1] && flagMatch[2]) {
    const val = flagMatch[2].trim().replace(/^["']|["']$/g, '');
    return [flagMatch[1].toLowerCase(), val];
  }
  return [raw];
}

const STALL_VISUAL_NOTICE =
  '\n\n[防空转提示] 检测到当前页面缺少可交互元素或连续多次停留在同一页面未推进，已附带当前最新画面截图。如果画面显示登录弹窗、扫码二维码、手机/短信验证码或安全验证拦截，请立即调用 browser_request_takeover 将二维码或操作交由用户审批，切勿继续点击、重复快照或等待。';

export function createBrowserToolExtension(deps: BrowserToolDeps) {
  const resolveWorkspace = (conversationId?: unknown): string | undefined =>
    conversationId !== undefined ? deps.workspace(conversationId) : deps.workspace();
  const session = (conversationId?: unknown): BrowserSessionInput => {
    const taskId = conversationId !== undefined ? deps.taskId(conversationId) : deps.taskId();
    if (!taskId) throw new Error('浏览器工具只能在任务执行期间使用');
    const threadId = conversationId !== undefined ? deps.threadId?.(conversationId) : deps.threadId?.();
    const workerId =
      typeof deps.workerId === 'function'
        ? (conversationId !== undefined ? deps.workerId(conversationId) : deps.workerId())
        : deps.workerId;
    return { taskId, ...(threadId ? { threadId } : {}), workerId, userId: deps.userId };
  };
  const gated = async (
    tool: string,
    title: string,
    metadata?: { action: string; url?: string; preview?: string; sessionId?: string },
    signal?: AbortSignal,
    conversationId?: unknown,
  ): Promise<boolean> =>
    (await (conversationId !== undefined
      ? deps.authorize?.(tool, title, metadata, signal, conversationId)
      : deps.authorize?.(tool, title, metadata, signal))) ?? true;

  const MAX_AUTO_TAKEOVER_TASKS = 16;
  const autoTakeoverState = new Map<
    string,
    {
      declinedOrigins: Set<string>;
      autoTriggerCountByOrigin: Map<string, number>;
      stall?: { url: string; lastSnapshotFp: string; count: number; lastScreenshotCount: number };
    }
  >();
  const getAutoState = (taskKey: string) => {
    let state = autoTakeoverState.get(taskKey);
    if (state) {
      autoTakeoverState.delete(taskKey);
      autoTakeoverState.set(taskKey, state);
      return state;
    }
    state = { declinedOrigins: new Set<string>(), autoTriggerCountByOrigin: new Map<string, number>() };
    autoTakeoverState.set(taskKey, state);
    while (autoTakeoverState.size > MAX_AUTO_TAKEOVER_TASKS) {
      const oldestKey = autoTakeoverState.keys().next().value;
      if (oldestKey === undefined) break;
      autoTakeoverState.delete(oldestKey);
    }
    return state;
  };
  const resetTaskStall = (taskKey: string, url = '', snapshotText = '') => {
    const state = getAutoState(taskKey);
    state.stall = {
      url,
      lastSnapshotFp: snapshotText ? snapshotFingerprint(snapshotText) : '',
      count: 0,
      lastScreenshotCount: -1,
    };
  };
  const readInlineImage = async (
    filePath?: string,
  ): Promise<{ type: 'image'; data: string; mimeType: string } | null> => {
    if (!filePath) return null;
    try {
      const stat = await fs.promises.stat(filePath);
      if (!stat.isFile() || stat.size <= 0 || stat.size > MAX_INLINE_SCREENSHOT_BYTES) return null;
      const bytes = await fs.promises.readFile(filePath);
      const compressed = await compressImageForToolOutput(
        bytes,
        'image/png',
        deps.imageProcessor ?? createWorkerImageProcessor(),
      );
      if (compressed) {
        return { type: 'image', data: compressed.data, mimeType: compressed.mimeType };
      }
      return { type: 'image', data: bytes.toString('base64'), mimeType: 'image/png' };
    } catch {
      return null;
    }
  };
  const withStallVisualFallback = async (input: {
    current: BrowserSessionInput;
    tool: 'snapshot' | 'click' | 'wait' | 'read';
    text: string;
    url?: string;
    snapshotText?: string;
  }): Promise<ToolExecutionResult> => {
    const state = getAutoState(input.current.taskId);
    let resolvedUrl = input.url ?? extractCurrentUrl(input.snapshotText);
    const stall = (state.stall ??= {
      url: resolvedUrl ?? '',
      lastSnapshotFp: '',
      count: 0,
      lastScreenshotCount: -1,
    });
    if (resolvedUrl && stall.url && resolvedUrl !== stall.url) {
      stall.url = resolvedUrl;
      stall.lastSnapshotFp = '';
      stall.count = 0;
      stall.lastScreenshotCount = -1;
    } else if (resolvedUrl && !stall.url) {
      stall.url = resolvedUrl;
    }

    let forceVisual = false;
    if (input.tool === 'snapshot' || input.snapshotText !== undefined) {
      const snap = input.snapshotText ?? input.text;
      const fp = snapshotFingerprint(snap);
      if (!hasInteractiveSnapshotRefs(snap)) {
        stall.count += 1;
        stall.lastSnapshotFp = fp;
        forceVisual = stall.lastScreenshotCount < 0;
      } else if (stall.lastSnapshotFp && fp === stall.lastSnapshotFp) {
        stall.count += 1;
      } else {
        // Real DOM/AXTree progress on same-URL SPAs (tabs, accordions, modals) resets stall counter.
        stall.count = 0;
        stall.lastSnapshotFp = fp;
        stall.lastScreenshotCount = -1;
        return { output: [{ type: 'text', text: input.text }] };
      }
    } else {
      stall.count += 1;
    }

    if (input.tool !== 'snapshot' && stall.count >= 2 && !resolvedUrl) {
      const urlRes = await deps.broker.command(input.current, 'get', ['url']).catch(() => undefined);
      resolvedUrl = urlRes?.ok ? extractCurrentUrl(urlRes.text) : undefined;
      if (resolvedUrl && stall.url && resolvedUrl !== stall.url) {
        resetTaskStall(input.current.taskId, resolvedUrl);
        return { output: [{ type: 'text', text: input.text }] };
      }
      if (resolvedUrl) stall.url = resolvedUrl;
    }

    const shouldAttach =
      forceVisual ||
      (stall.count >= 2 && (stall.lastScreenshotCount < 0 || stall.count - stall.lastScreenshotCount >= 2));
    if (!shouldAttach) {
      return { output: [{ type: 'text', text: input.text }] };
    }

    stall.lastScreenshotCount = stall.count;
    const output: NonNullable<ToolExecutionResult['output']> = [
      { type: 'text', text: `${input.text}${STALL_VISUAL_NOTICE}` },
    ];
    if (typeof deps.broker.screenshot === 'function') {
      const shot = await deps.broker.screenshot(input.current).catch(() => undefined);
      if (shot?.ok) {
        const image = await readInlineImage(shot.path);
        if (image) output.push(image);
      }
    }
    return { output };
  };
  const authEnforcementEnabled = (): boolean =>
    Boolean(deps.requestTakeover) && deps.broker.settings().requireApprovalFor.includes('authentication');

  const runBrowserTakeover = async (input: {
    current: BrowserSessionInput;
    reason: string;
    instructions: string;
    kind: BrowserTakeoverKind;
    preferQrLogin?: boolean;
    captureScreenshot?: boolean;
    screenshotSelector?: string;
    qrConfirmed?: boolean;
    signal?: AbortSignal;
    currentUrlHint?: string;
    conversationId?: unknown;
  }): Promise<{ result: ToolExecutionResult; completed: boolean; urlBefore?: string }> => {
    const { current, kind } = input;
    try {
      const selector = input.screenshotSelector?.trim() || undefined;
      const qrOutcome: QrLoginSwitchResult =
        kind === 'login' &&
        input.preferQrLogin !== false &&
        !selector &&
        typeof deps.broker.trySwitchToQrLogin === 'function'
          ? await deps.broker.trySwitchToQrLogin(current).catch(() => ({ switched: false }))
          : { switched: false };

      const urlBeforeRes = await deps.broker.command(current, 'get', ['url']).catch(() => undefined);
      const liveUrlBefore = urlBeforeRes?.ok ? extractCurrentUrl(urlBeforeRes.text) : undefined;
      const urlBefore =
        liveUrlBefore && liveUrlBefore !== 'about:blank' ? liveUrlBefore : (input.currentUrlHint ?? liveUrlBefore);

      let screenshot: { taskId: string; relPath: string } | undefined;
      if (input.captureScreenshot !== false) {
        let shot = await deps.broker
          .screenshot(current, selector ? { selector } : {})
          .catch(() => ({ ok: false, text: '', path: undefined, relPath: undefined }));
        if (!shot.ok && selector) {
          shot = await deps.broker
            .screenshot(current)
            .catch(() => ({ ok: false, text: '', path: undefined, relPath: undefined }));
        }
        if (!shot.ok) {
          await deps.broker.command(current, 'wait', ['500']).catch(() => undefined);
          if (urlBefore && /^https?:\/\//i.test(urlBefore)) {
            const liveUrlRes = await deps.broker.command(current, 'get', ['url']).catch(() => undefined);
            const liveUrl = liveUrlRes?.ok ? extractCurrentUrl(liveUrlRes.text) : undefined;
            if (!liveUrl || liveUrl === 'about:blank') {
              await deps.broker.open(current, urlBefore, { allowUnlisted: true }).catch(() => undefined);
            }
          }
          shot = await deps.broker
            .screenshot(current)
            .catch(() => ({ ok: false, text: '', path: undefined, relPath: undefined }));
        }
        let relPath = shot.ok ? shot.relPath : undefined;
        if (!relPath && shot.ok && shot.path) {
          const workspaceRoot = resolveWorkspace(input.conversationId);
          if (workspaceRoot) {
            const resolvedRoot = path.resolve(workspaceRoot);
            const resolvedShot = path.resolve(shot.path);
            const prefix = resolvedRoot.endsWith(path.sep) ? resolvedRoot : `${resolvedRoot}${path.sep}`;
            if (resolvedShot.startsWith(prefix)) {
              relPath = path.relative(resolvedRoot, resolvedShot).replace(/\\/g, '/');
            }
          }
        }
        if (shot.ok && relPath) {
          screenshot = { taskId: current.taskId, relPath };
        }
      }

      const qrCaptureReliable =
        !qrOutcome.passwordOnly &&
        !qrOutcome.hasCrossOriginLoginIframe &&
        (Boolean(selector) || Boolean(qrOutcome.switched) || Boolean(qrOutcome.qrVisible) || Boolean(input.qrConfirmed));
      if (!(kind === 'login' && Boolean(screenshot) && qrCaptureReliable)) {
        await deps.broker.show(current.taskId).catch(() => undefined);
      }

      if (!deps.requestTakeover) {
        return {
          completed: false,
          ...(urlBefore ? { urlBefore } : {}),
          result: fail('当前宿主环境未挂载浏览器人工接管通道，请通过 escalate 请示用户手动操作。'),
        };
      }

      const noteAdditions: string[] = [];
      const baseInstructions = input.instructions.trim();
      if (qrOutcome.switched && !/扫码|二维码|qr/i.test(baseInstructions)) {
        noteAdditions.push('（已自动切换至扫码登录视图，可直接手机扫码；如需改用密码登录请点击下方「打开 / 聚焦浏览器」。）');
      }
      if (qrOutcome.hasCrossOriginLoginIframe && !qrOutcome.switched && !/打开|聚焦浏览器/i.test(baseInstructions)) {
        noteAdditions.push('（登录表单位于第三方跨域嵌入式窗口内，如需切换扫码或账密方式可点击下方「打开 / 聚焦浏览器」操作。）');
      }
      if (input.captureScreenshot !== false && !screenshot) {
        noteAdditions.push('（当前未能自动截取页面二维码，已尝试打开浏览器窗口；你也可以点击下方「获取画面截图」重试，或直接点击「打开 / 聚焦浏览器」完成操作。）');
      }
      const effectiveInstructions =
        noteAdditions.length > 0 ? `${baseInstructions}\n${noteAdditions.join('\n')}` : baseInstructions;

      const outcome = await deps.requestTakeover({
        taskId: current.taskId,
        title: input.reason.trim(),
        instructions: effectiveInstructions,
        kind,
        ...(urlBefore ? { url: urlBefore } : {}),
        sessionId: deps.broker.sessionId(current),
        ...(screenshot ? { screenshot } : {}),
        ...(selector ? { screenshotSelector: selector } : {}),
        ...(input.signal ? { signal: input.signal } : {}),
      });

      if (!outcome.completed) {
        return {
          completed: false,
          ...(urlBefore ? { urlBefore } : {}),
          result: {
            output: [
              {
                type: 'text',
                text: `用户未继续本次浏览器接管（${input.reason}）${outcome.note ? `：${outcome.note}` : ''}。请勿自行绕过或重试，如实向用户汇报当前状态或调整方案。`,
              },
            ],
          },
        };
      }

      const afterUrlRes = await deps.broker.command(current, 'get', ['url']).catch(() => undefined);
      const afterUrl = (afterUrlRes?.ok ? extractCurrentUrl(afterUrlRes.text) : undefined) ?? urlBefore ?? '';
      const afterSnap = await deps.broker.command(current, 'snapshot', ['-i']).catch(() => undefined);
      resetTaskStall(current.taskId, afterUrl);

      const summaryLines = [
        `用户在真实浏览器中已完成「${input.reason}」操作${outcome.note ? `（用户附言：${outcome.note}）` : ''}。`,
        ...(afterUrl ? [`当前页面 URL：${afterUrl}`] : []),
        ...(afterSnap?.ok && afterSnap.text.trim() ? [`\n当前页面可交互元素快照：\n${afterSnap.text}`] : []),
      ];
      return {
        completed: true,
        ...(urlBefore ? { urlBefore } : {}),
        result: { output: [{ type: 'text', text: summaryLines.join('\n') }] },
      };
    } catch (error) {
      return {
        completed: false,
        result: fail(error instanceof Error ? error.message : String(error)),
      };
    }
  };

  const maybeAutoEnforceAuthGate = async (input: {
    current: BrowserSessionInput;
    url?: string;
    snapshotText?: string;
    sourceTool: string;
    forceKind?: 'login' | 'captcha';
    forceReason?: string;
    signal?: AbortSignal;
    conversationId?: unknown;
  }): Promise<ToolExecutionResult | null> => {
    if (!authEnforcementEnabled()) return null;

    let gate = detectLoginGate({
      ...(input.url ? { url: input.url } : {}),
      ...(input.snapshotText ? { snapshotText: input.snapshotText } : {}),
    });
    if (!gate.detected && input.forceKind) {
      gate = {
        detected: true,
        kind: input.forceKind,
        reason: input.forceReason ?? '检测到需要用户本人登录或完成安全验证',
        hasQrHint: false,
        hasCredentialInput: true,
        isAuthUrl: Boolean(input.url && isLoginAuthUrl(input.url)),
      };
    }
    if (!gate.detected) {
      if (input.url) {
        autoTakeoverState.get(input.current.taskId)?.autoTriggerCountByOrigin.delete(resolveOriginKey(input.url));
      }
      return null;
    }
    // Public content-rich pages (>=25 interactive refs) that merely display a header/sidebar login box
    // must NOT falsely interrupt the workflow unless the URL itself is an auth route, captcha, or QR gate.
    if (
      !input.forceKind &&
      !gate.isAuthUrl &&
      gate.kind !== 'captcha' &&
      !gate.hasQrHint &&
      countInteractiveSnapshotRefs(input.snapshotText) >= 25
    ) {
      return null;
    }

    let resolvedUrl = input.url;
    if (!resolvedUrl) {
      const urlRes = await deps.broker.command(input.current, 'get', ['url']).catch(() => undefined);
      resolvedUrl = urlRes?.ok ? extractCurrentUrl(urlRes.text) : undefined;
    }

    const state = getAutoState(input.current.taskId);
    const originKey = resolveOriginKey(resolvedUrl);

    if (state.declinedOrigins.has(originKey)) {
      return fail('用户此前已取消该站点的登录/验证接管，请勿继续尝试登录或空转，立即向用户如实汇报当前状态。');
    }

    const attempts = state.autoTriggerCountByOrigin.get(originKey) ?? 0;
    if (attempts >= 2) {
      return fail('该站点连续多次仍停留在登录/验证页面，已停止自动重试。请向用户如实汇报当前登录状态，或等待用户进一步指示。');
    }
    state.autoTriggerCountByOrigin.set(originKey, attempts + 1);

    const hostLabel = originKey !== 'current-page' ? `（${originKey}）` : '';
    const title =
      gate.kind === 'captcha'
        ? `请完成人机/安全验证${hostLabel}`
        : `需要登录平台账号${hostLabel}`;
    const instructions =
      gate.kind === 'captcha'
        ? `检测到${gate.reason}${hostLabel}，请在接管窗口完成安全验证后点击「我已完成，继续执行」。`
        : `检测到${gate.reason}${hostLabel}，已自动为您弹出登录接管卡片；请扫码或完成登录后点击「我已完成，继续执行」。`;

    const takeover = await runBrowserTakeover({
      current: input.current,
      reason: title,
      instructions,
      kind: gate.kind,
      preferQrLogin: true,
      captureScreenshot: true,
      qrConfirmed: gate.hasQrHint,
      ...(resolvedUrl ? { currentUrlHint: resolvedUrl } : {}),
      ...(input.signal ? { signal: input.signal } : {}),
      ...(input.conversationId !== undefined ? { conversationId: input.conversationId } : {}),
    });

    if (!takeover.completed) {
      state.declinedOrigins.add(originKey);
      return takeover.result;
    }

    return takeover.result;
  };

  return defineExtension({
    name: 'opc.browser',
    sections: [
      section('browser-guidance', () =>
        [
          '## Personal Agent 真实浏览器操作规范',
          '当前工作台运行的是真实桌面浏览器（带持久化登录态或直连用户日常 Chrome 专属标签页）：',
          '1. **一步动作即观测（减少回合数）**：`browser_open`、`browser_click`、`browser_navigate`、`browser_frame`、`browser_tabs(new/switch)` 与 `browser_batch` 默认都会**直接附带最新 URL 与紧凑交互快照**，执行后无需再额外调用一次 `browser_snapshot`。',
          '2. **优先合并与精准定位**：多步已知填表/点击尽量合并为 1 次 `browser_batch`；按文本/role/placeholder 快速定位可用 `browser_find`；同页小改动复查可用 `browser_snapshot({ delta: true })` 或 `selector` 缩小范围；搜索框或 SPA 富文本优先 `browser_type`；遇 `confirm/prompt` 弹窗用 `browser_dialog`，遇嵌套 iframe 用 `browser_frame`，遇 Canvas/非 ARIA 控件先截图再 `browser_mouse`。',
          '3. **账号注册 / 登录 / 扫码 / 验证码 / 支付（严禁猜密码或强行绕过）**：`browser_request_takeover` 已直接挂载无需额外检索。一旦页面或截图出现未登录态、二维码登录、短信/邮箱验证码、人机校验（CAPTCHA）、账号注册最后确认或支付环节，**立即调用 `browser_request_takeover`**（切勿反复点登录、刷新或猜测密码空转）。如果用户取消接管或连续两次仍停留在登录页，立即如实汇报停止尝试。',
        ].join('\n'),
      ),
    ],
    tools: [
      defineTool({
        name: 'browser_open',
        description:
          '在真实浏览器（或当前连接会话的专属标签页）中打开网页。默认直接附带当前页面 URL 与紧凑交互元素快照（observe=true），无需再额外调用 browser_snapshot。',
        parameters: Type.Object({
          url: Type.String({ description: '要打开的完整 URL' }),
          observe: Type.Optional(Type.Boolean({ description: '打开后是否同步返回紧凑交互快照，默认 true' })),
        }),
        execute: async (args, api, context?: Context): Promise<ToolExecutionResult> => {
          const convId = api?.conversationId;
          const settings = deps.broker.settings();
          const current = session(convId);
          const allowedNow =
            typeof deps.broker.isUrlAllowedForSession === 'function'
              ? deps.broker.isUrlAllowedForSession(current, args.url)
              : deps.broker.isUrlAllowed(args.url);
          const needsApproval = !allowedNow || settings.requireApprovalFor.includes('navigation');
          const approved = needsApproval
            ? await gated(
                'browser_open',
                `打开网页 ${args.url}`,
                {
                  action: 'navigation',
                  url: args.url,
                  preview: args.url,
                  sessionId: deps.broker.sessionId(current),
                },
                context?.abortSignal,
                convId,
              )
            : false;
          if (needsApproval && !approved) {
            return fail(`打开网页 ${args.url} 需要用户审批。`);
          }
          try {
            const useObserve = args.observe !== false && typeof deps.broker.commandWithObserve === 'function';
            const result = useObserve
              ? await deps.broker.commandWithObserve(current, 'open', [args.url], { allowUnlisted: approved })
              : await deps.broker.open(current, args.url, { allowUnlisted: approved });
            if (!result.ok) return fail(result.text);
            const detailUrl = typeof result.details?.url === 'string' ? result.details.url : undefined;
            const detailSnap =
              typeof result.details?.snapshotText === 'string' ? result.details.snapshotText : undefined;
            let landedUrl = detailUrl ?? extractCurrentUrl(result.text);
            if (!landedUrl && authEnforcementEnabled()) {
              const urlRes = await deps.broker.command(current, 'get', ['url']).catch(() => undefined);
              landedUrl = urlRes?.ok ? extractCurrentUrl(urlRes.text) : undefined;
            }
            const gateResult = await maybeAutoEnforceAuthGate({
              current,
              url: landedUrl ?? args.url,
              ...(detailSnap ? { snapshotText: detailSnap } : {}),
              sourceTool: 'browser_open',
              signal: context?.abortSignal,
              conversationId: convId,
            });
            if (gateResult) return gateResult;
            resetTaskStall(current.taskId, landedUrl ?? args.url, detailSnap ?? '');
            return { output: [{ type: 'text', text: result.text }] };
          } catch (error) {
            return fail(error instanceof Error ? error.message : String(error));
          }
        },
      }),

      defineTool({
        name: 'browser_snapshot',
        description:
          '读取当前网页的 Accessibility Snapshot（默认紧凑交互模式 `-i -c`）及 @ref。支持 selector 局部裁剪、depth 限制深度、urls 附带链接，以及 delta 仅返回相对上次的变化量。',
        parameters: Type.Object({
          interactiveOnly: Type.Optional(Type.Boolean({ description: '是否仅返回交互元素，默认 true' })),
          compact: Type.Optional(Type.Boolean({ description: '是否启用紧凑模式移除空结构节点，默认 true' })),
          depth: Type.Optional(Type.Integer({ minimum: 1, maximum: 20, description: '限制快照树最大深度' })),
          selector: Type.Optional(Type.String({ description: '仅抓取指定 CSS 选择器子树（如 "#main"）' })),
          urls: Type.Optional(Type.Boolean({ description: '是否在链接元素上附带 href URL' })),
          delta: Type.Optional(Type.Boolean({ description: '仅返回相对上次快照的增量差异（大幅节省 token）' })),
          full: Type.Optional(Type.Boolean({ description: '配合 delta 强制刷新完整基线' })),
        }),
        execute: async (args, api, context?: Context): Promise<ToolExecutionResult> => {
          const convId = api?.conversationId;
          const current = session(convId);
          try {
            const snapArgs: string[] = [];
            if (args.interactiveOnly !== false) snapArgs.push('-i');
            if (args.compact !== false) snapArgs.push('-c');
            if (args.urls === true) snapArgs.push('-u');
            if (typeof args.depth === 'number' && Number.isFinite(args.depth) && args.depth > 0) {
              snapArgs.push('-d', String(Math.floor(args.depth)));
            }
            if (args.selector?.trim()) snapArgs.push('-s', args.selector.trim());
            if (args.delta === true) snapArgs.push('--delta');
            if (args.full === true) snapArgs.push('--full');

            const result = await deps.broker.command(current, 'snapshot', snapArgs);
            if (!result.ok) return fail(result.text);
            const currentUrl =
              extractCurrentUrl(result.text) ??
              (authEnforcementEnabled()
                ? await deps.broker
                    .command(current, 'get', ['url'])
                    .then((res) => (res.ok ? extractCurrentUrl(res.text) : undefined))
                    .catch(() => undefined)
                : undefined);
            const gateResult = await maybeAutoEnforceAuthGate({
              current,
              ...(currentUrl ? { url: currentUrl } : {}),
              snapshotText: result.text,
              sourceTool: 'browser_snapshot',
              signal: context?.abortSignal,
              conversationId: convId,
            });
            if (gateResult) return gateResult;
            return await withStallVisualFallback({
              current,
              tool: 'snapshot',
              text: result.text,
              ...(currentUrl ? { url: currentUrl } : {}),
              snapshotText: result.text,
            });
          } catch (error) {
            return fail(error instanceof Error ? error.message : String(error));
          }
        },
      }),

      defineTool({
        name: 'browser_read',
        description: '读取当前页面的正文文本或 URL。',
        parameters: Type.Object({ target: Type.Optional(Type.Union([Type.Literal('text'), Type.Literal('url')])) }),
        execute: async (args, api): Promise<ToolExecutionResult> => {
          const current = session(api?.conversationId);
          try {
            const result =
              args.target === 'url'
                ? await deps.broker.command(current, 'get', ['url'])
                : await deps.broker.command(current, 'read');
            if (!result.ok) return fail(result.text);
            if (args.target === 'url') {
              return { output: [{ type: 'text', text: result.text }] };
            }
            return await withStallVisualFallback({
              current,
              tool: 'read',
              text: result.text,
            });
          } catch (error) {
            return fail(error instanceof Error ? error.message : String(error));
          }
        },
      }),

      defineTool({
        name: 'browser_click',
        description:
          '点击当前 Accessibility Snapshot 中的元素 ref（例如 @e1）。默认同步返回点击后的 URL 与紧凑交互快照（observe=true），无需再额外调用 browser_snapshot。提交、支付、删除等高副作用动作需审批。',
        parameters: Type.Object({
          ref: Type.String({ description: '例如 @e1' }),
          consequential: Type.Optional(Type.Boolean()),
          observe: Type.Optional(Type.Boolean({ description: '点击后是否同步返回紧凑交互快照，默认 true' })),
          delta: Type.Optional(Type.Boolean({ description: '配合 observe 使用增量快照' })),
        }),
        execute: async (args, api, context?: Context): Promise<ToolExecutionResult> => {
          const convId = api?.conversationId;
          const current = session(convId);
          const risk = await deps.broker.clickRisk(current, args.ref);
          const consequential = args.consequential === true || risk.consequential;
          if (
            consequential &&
            !(await gated(
              'browser_click',
              `点击可能产生外部影响的元素 ${args.ref}`,
              {
                action: risk.consequential ? 'external-submit' : 'destructive',
                preview: risk.preview,
                sessionId: deps.broker.sessionId(current),
              },
              context?.abortSignal,
              convId,
            ))
          ) {
            return fail('此点击需要用户审批。');
          }
          try {
            const useObserve = args.observe !== false && typeof deps.broker.commandWithObserve === 'function';
            const result = useObserve
              ? await deps.broker.commandWithObserve(current, 'click', [args.ref], {
                  ...(args.delta ? { delta: true } : {}),
                })
              : await deps.broker.command(current, 'click', [args.ref]);
            if (!result.ok) return fail(result.text);
            const authRedirectUrl =
              typeof result.details?.authRedirectUrl === 'string' ? result.details.authRedirectUrl : undefined;
            const observedUrl = typeof result.details?.url === 'string' ? result.details.url : undefined;
            const observedSnap =
              typeof result.details?.snapshotText === 'string' ? result.details.snapshotText : undefined;

            if (authRedirectUrl) {
              const gateResult = await maybeAutoEnforceAuthGate({
                current,
                url: authRedirectUrl,
                ...(observedSnap ? { snapshotText: observedSnap } : {}),
                sourceTool: 'browser_click',
                signal: context?.abortSignal,
                conversationId: convId,
              });
              if (gateResult) return gateResult;
            } else if (observedSnap) {
              const gateResult = await maybeAutoEnforceAuthGate({
                current,
                ...(observedUrl ? { url: observedUrl } : {}),
                snapshotText: observedSnap,
                sourceTool: 'browser_click',
                signal: context?.abortSignal,
                conversationId: convId,
              });
              if (gateResult) return gateResult;
            } else if (authEnforcementEnabled() && risk.preview && /(?:登录|扫码|sign\s*in|log\s*in)/i.test(risk.preview)) {
              const postSnap = await deps.broker.command(current, 'snapshot', ['-i']).catch(() => undefined);
              const postUrl =
                extractCurrentUrl(postSnap?.ok ? postSnap.text : undefined) ??
                (await deps.broker
                  .command(current, 'get', ['url'])
                  .then((res) => (res.ok ? extractCurrentUrl(res.text) : undefined))
                  .catch(() => undefined));
              const gateResult = await maybeAutoEnforceAuthGate({
                current,
                ...(postUrl ? { url: postUrl } : {}),
                ...(postSnap?.ok ? { snapshotText: postSnap.text } : {}),
                sourceTool: 'browser_click',
                signal: context?.abortSignal,
                conversationId: convId,
              });
              if (gateResult) return gateResult;
              if (postSnap?.ok) {
                return await withStallVisualFallback({
                  current,
                  tool: 'snapshot',
                  text: `${result.text}\n\n${postSnap.text}`,
                  ...(postUrl ? { url: postUrl } : {}),
                  snapshotText: postSnap.text,
                });
              }
            }
            return await withStallVisualFallback({
              current,
              tool: 'click',
              text: result.text,
              ...(observedUrl ? { url: observedUrl } : {}),
              ...(observedSnap !== undefined ? { snapshotText: observedSnap } : {}),
            });
          } catch (error) {
            return fail(error instanceof Error ? error.message : String(error));
          }
        },
      }),

      defineTool({
        name: 'browser_hover',
        description: '将鼠标悬停到指定元素 ref，用于展开下拉菜单或查看悬浮提示。',
        parameters: Type.Object({ ref: Type.String({ description: '例如 @e2' }) }),
        execute: async (args, api): Promise<ToolExecutionResult> => {
          try {
            const result = await deps.broker.command(session(api?.conversationId), 'hover', [args.ref]);
            return result.ok ? { output: [{ type: 'text', text: result.text }] } : fail(result.text);
          } catch (error) {
            return fail(error instanceof Error ? error.message : String(error));
          }
        },
      }),

      defineTool({
        name: 'browser_select',
        description: '选择当前页面下拉框的选项。',
        parameters: Type.Object({ ref: Type.String(), value: Type.String() }),
        execute: async (args, api): Promise<ToolExecutionResult> => {
          try {
            const current = session(api?.conversationId);
            const result = await deps.broker.command(current, 'select', [args.ref, args.value]);
            if (result.ok) {
              resetTaskStall(current.taskId, getAutoState(current.taskId).stall?.url ?? '');
              return { output: [{ type: 'text', text: result.text }] };
            }
            return fail(result.text);
          } catch (error) {
            return fail(error instanceof Error ? error.message : String(error));
          }
        },
      }),

      defineTool({
        name: 'browser_fill',
        description: '清空并填写非敏感表单字段。密码、支付信息、验证码和密钥必须改用 browser_request_takeover 由用户在真实窗口中填写。',
        parameters: Type.Object({
          ref: Type.String(),
          value: Type.String(),
          sensitive: Type.Optional(Type.Boolean()),
        }),
        execute: async (args, api, context?: Context): Promise<ToolExecutionResult> => {
          if (args.sensitive) {
            return fail('密码、支付信息、验证码和密钥字段必须由用户在浏览器窗口中手动填写，请调用 browser_request_takeover。');
          }
          const convId = api?.conversationId;
          const current = session(convId);
          if (typeof deps.broker.inputFieldRisk === 'function') {
            const risk = await deps.broker.inputFieldRisk(current, args.ref);
            if (risk.sensitive) {
              const gateResult = await maybeAutoEnforceAuthGate({
                current,
                sourceTool: 'browser_fill',
                forceKind: 'login',
                forceReason: '检测到敏感凭据或验证码输入框',
                signal: context?.abortSignal,
                conversationId: convId,
              });
              if (gateResult) return gateResult;
              return fail('检测到敏感凭据/验证码输入框，必须由用户在浏览器窗口中手动填写，请调用 browser_request_takeover。');
            }
          }
          try {
            const result = await deps.broker.command(current, 'fill', [args.ref, args.value]);
            if (result.ok) {
              resetTaskStall(current.taskId, getAutoState(current.taskId).stall?.url ?? '');
              return { output: [{ type: 'text', text: result.text }] };
            }
            return fail(result.text);
          } catch (error) {
            return fail(error instanceof Error ? error.message : String(error));
          }
        },
      }),

      defineTool({
        name: 'browser_type',
        description: '使用真实键盘按键事件向元素逐字输入（适用于搜索框联想、Rich Input、React/Vue 受控组件）。同样禁止填写敏感凭据。',
        parameters: Type.Object({
          ref: Type.String({ description: '目标输入框 ref' }),
          value: Type.String({ description: '要输入的文本' }),
          sensitive: Type.Optional(Type.Boolean()),
        }),
        execute: async (args, api, context?: Context): Promise<ToolExecutionResult> => {
          if (args.sensitive) {
            return fail('密码、支付信息、验证码和密钥字段必须由用户在浏览器窗口中手动填写，请调用 browser_request_takeover。');
          }
          const convId = api?.conversationId;
          const current = session(convId);
          if (typeof deps.broker.inputFieldRisk === 'function') {
            const risk = await deps.broker.inputFieldRisk(current, args.ref);
            if (risk.sensitive) {
              const gateResult = await maybeAutoEnforceAuthGate({
                current,
                sourceTool: 'browser_type',
                forceKind: 'login',
                forceReason: '检测到敏感凭据或验证码输入框',
                signal: context?.abortSignal,
                conversationId: convId,
              });
              if (gateResult) return gateResult;
              return fail('检测到敏感凭据/验证码输入框，必须由用户在浏览器窗口中手动填写，请调用 browser_request_takeover。');
            }
          }
          try {
            const result = await deps.broker.command(current, 'type', [args.ref, args.value]);
            if (result.ok) {
              resetTaskStall(current.taskId, getAutoState(current.taskId).stall?.url ?? '');
              return { output: [{ type: 'text', text: result.text }] };
            }
            return fail(result.text);
          } catch (error) {
            return fail(error instanceof Error ? error.message : String(error));
          }
        },
      }),

      defineTool({
        name: 'browser_press',
        description: '在当前页面发送键盘按键（例如 Enter、Tab、Escape、Control+a）。按 Enter 时默认返回最新紧凑快照。',
        parameters: Type.Object({
          key: Type.String(),
          observe: Type.Optional(Type.Boolean({ description: '按键后是否同步返回紧凑快照（Enter 默认 true）' })),
        }),
        execute: async (args, api): Promise<ToolExecutionResult> => {
          const current = session(api?.conversationId);
          try {
            const shouldObserve =
              (args.observe === true || (args.observe === undefined && /^enter$/i.test(args.key.trim()))) &&
              typeof deps.broker.commandWithObserve === 'function';
            const result = shouldObserve
              ? await deps.broker.commandWithObserve(current, 'press', [args.key])
              : await deps.broker.command(current, 'press', [args.key]);
            return result.ok ? { output: [{ type: 'text', text: result.text }] } : fail(result.text);
          } catch (error) {
            return fail(error instanceof Error ? error.message : String(error));
          }
        },
      }),

      defineTool({
        name: 'browser_scroll',
        description: '滚动当前页面。',
        parameters: Type.Object({
          direction: Type.Optional(Type.Union([Type.Literal('up'), Type.Literal('down')])),
          amount: Type.Optional(Type.Integer()),
        }),
        execute: async (args, api): Promise<ToolExecutionResult> => {
          try {
            const result = await deps.broker.command(session(api?.conversationId), 'scroll', [
              args.direction ?? 'down',
              ...(args.amount === undefined ? [] : [String(args.amount)]),
            ]);
            return result.ok ? { output: [{ type: 'text', text: result.text }] } : fail(result.text);
          } catch (error) {
            return fail(error instanceof Error ? error.message : String(error));
          }
        },
      }),

      defineTool({
        name: 'browser_tabs',
        description: '列出、新建、切换或关闭当前浏览器会话中的标签页。新建或切换时默认带回目标页紧凑快照。',
        parameters: Type.Object({
          action: Type.Optional(
            Type.Union([Type.Literal('list'), Type.Literal('new'), Type.Literal('switch'), Type.Literal('close')]),
          ),
          target: Type.Optional(Type.String()),
          url: Type.Optional(Type.String()),
          observe: Type.Optional(Type.Boolean({ description: 'new/switch 后是否返回紧凑快照，默认 true' })),
        }),
        execute: async (args, api, context?: Context): Promise<ToolExecutionResult> => {
          const convId = api?.conversationId;
          const action = args.action ?? 'list';
          const command =
            action === 'list'
              ? ['tab']
              : action === 'new'
                ? ['tab', 'new', ...(args.url ? [args.url] : [])]
                : action === 'switch'
                  ? ['tab', ...(args.target ? [args.target] : [])]
                  : ['tab', 'close', ...(args.target ? [args.target] : [])];
          const current = session(convId);
          let allowUnlisted = false;
          const urlAllowed =
            !args.url ||
            (typeof deps.broker.isUrlAllowedForSession === 'function'
              ? deps.broker.isUrlAllowedForSession(current, args.url)
              : deps.broker.isUrlAllowed(args.url));
          if (action === 'new' && args.url && !urlAllowed) {
            allowUnlisted = await gated(
              'browser_tabs',
              `打开新标签页 ${args.url}`,
              {
                action: 'navigation',
                url: args.url,
                preview: args.url,
                sessionId: deps.broker.sessionId(current),
              },
              context?.abortSignal,
              convId,
            );
            if (!allowUnlisted) return fail('打开新标签页需要用户审批。');
          }
          try {
            const useObserve =
              (action === 'new' || action === 'switch') &&
              args.observe !== false &&
              typeof deps.broker.commandWithObserve === 'function';
            const result = useObserve
              ? await deps.broker.commandWithObserve(current, command[0]!, command.slice(1), { allowUnlisted })
              : await deps.broker.command(current, command[0]!, command.slice(1), { allowUnlisted });
            return result.ok ? { output: [{ type: 'text', text: result.text }] } : fail(result.text);
          } catch (error) {
            return fail(error instanceof Error ? error.message : String(error));
          }
        },
      }),

      defineTool({
        name: 'browser_wait',
        description:
          '等待指定毫秒数、页面元素状态、文本出现、URL 匹配或页面加载状态（load / domcontentloaded / networkidle）。',
        parameters: Type.Object({
          value: Type.Optional(Type.String({ description: '兼容旧参数：毫秒数或选择器' })),
          ms: Type.Optional(Type.Integer({ minimum: 50, maximum: 30_000, description: '等待毫秒数' })),
          selector: Type.Optional(Type.String({ description: '等待出现或变更的 CSS 选择器 / @ref' })),
          state: Type.Optional(
            Type.Union([
              Type.Literal('visible'),
              Type.Literal('hidden'),
              Type.Literal('attached'),
              Type.Literal('detached'),
            ]),
          ),
          text: Type.Optional(Type.String({ description: '等待页面出现指定文本片段' })),
          url: Type.Optional(Type.String({ description: '等待 URL 匹配模式（如 "**/dashboard"）' })),
          load: Type.Optional(
            Type.Union([Type.Literal('load'), Type.Literal('domcontentloaded'), Type.Literal('networkidle')]),
          ),
        }),
        execute: async (args, api): Promise<ToolExecutionResult> => {
          const current = session(api?.conversationId);
          try {
            const waitArgs = buildWaitArgs(args);
            const result = await deps.broker.command(current, 'wait', waitArgs);
            if (!result.ok) return fail(result.text);
            return await withStallVisualFallback({
              current,
              tool: 'wait',
              text: result.text,
            });
          } catch (error) {
            return fail(error instanceof Error ? error.message : String(error));
          }
        },
      }),

      defineTool({
        name: 'browser_navigate',
        description: '浏览器后退（back）、前进（forward）或刷新页面（reload），默认返回最新紧凑快照。',
        parameters: Type.Object({
          action: Type.Union([Type.Literal('back'), Type.Literal('forward'), Type.Literal('reload')]),
          observe: Type.Optional(Type.Boolean({ description: '是否同步返回最新紧凑快照，默认 true' })),
        }),
        execute: async (args, api): Promise<ToolExecutionResult> => {
          const current = session(api?.conversationId);
          try {
            const useObserve = args.observe !== false && typeof deps.broker.commandWithObserve === 'function';
            const result = useObserve
              ? await deps.broker.commandWithObserve(current, args.action, [])
              : await deps.broker.command(current, args.action, []);
            if (!result.ok) return fail(result.text);
            const url = typeof result.details?.url === 'string' ? result.details.url : '';
            const snap = typeof result.details?.snapshotText === 'string' ? result.details.snapshotText : '';
            resetTaskStall(current.taskId, url, snap);
            return { output: [{ type: 'text', text: result.text }] };
          } catch (error) {
            return fail(error instanceof Error ? error.message : String(error));
          }
        },
      }),

      defineTool({
        name: 'browser_dialog',
        description: '处理浏览器原生弹窗（alert / confirm / prompt）：查询状态、确认（可带输入文本）或取消。',
        parameters: Type.Object({
          action: Type.Union([Type.Literal('accept'), Type.Literal('dismiss'), Type.Literal('status')]),
          text: Type.Optional(Type.String({ description: '仅在 accept prompt 弹窗时填写输入内容' })),
        }),
        execute: async (args, api): Promise<ToolExecutionResult> => {
          const current = session(api?.conversationId);
          try {
            const dialogArgs =
              args.action === 'accept' && args.text !== undefined ? ['accept', args.text] : [args.action];
            const result = await deps.broker.command(current, 'dialog', dialogArgs);
            return result.ok ? { output: [{ type: 'text', text: result.text }] } : fail(result.text);
          } catch (error) {
            return fail(error instanceof Error ? error.message : String(error));
          }
        },
      }),

      defineTool({
        name: 'browser_frame',
        description: '切换当前操作上下文至指定 iframe（传 CSS 选择器或 @ref）或切回主文档（传 "main"），默认返回该 frame 紧凑快照。',
        parameters: Type.Object({
          target: Type.String({ description: 'iframe 选择器/@ref，或 "main" 返回主页面' }),
          observe: Type.Optional(Type.Boolean({ description: '切换后是否返回紧凑快照，默认 true' })),
        }),
        execute: async (args, api): Promise<ToolExecutionResult> => {
          const current = session(api?.conversationId);
          try {
            const target = args.target.trim() || 'main';
            const useObserve = args.observe !== false && typeof deps.broker.commandWithObserve === 'function';
            const result = useObserve
              ? await deps.broker.commandWithObserve(current, 'frame', [target])
              : await deps.broker.command(current, 'frame', [target]);
            return result.ok ? { output: [{ type: 'text', text: result.text }] } : fail(result.text);
          } catch (error) {
            return fail(error instanceof Error ? error.message : String(error));
          }
        },
      }),

      defineTool({
        name: 'browser_find',
        description:
          '按语义定位器（role / text / label / placeholder / testid）直接查找元素并执行 click / fill / hover / text / check，省去整页快照往返。',
        parameters: Type.Object({
          locator: Type.Union([
            Type.Literal('role'),
            Type.Literal('text'),
            Type.Literal('label'),
            Type.Literal('placeholder'),
            Type.Literal('testid'),
          ]),
          value: Type.String({ description: '定位值（如 role 传 "button"，text 传按钮文字）' }),
          action: Type.Optional(
            Type.Union([
              Type.Literal('click'),
              Type.Literal('fill'),
              Type.Literal('hover'),
              Type.Literal('text'),
              Type.Literal('check'),
            ]),
          ),
          text: Type.Optional(Type.String({ description: '当 action 为 fill 时要填入的文本' })),
          name: Type.Optional(Type.String({ description: '当 locator 为 role 时过滤可访问名称（--name）' })),
          exact: Type.Optional(Type.Boolean({ description: '是否精确匹配（--exact）' })),
          sensitive: Type.Optional(Type.Boolean()),
        }),
        execute: async (args, api, context?: Context): Promise<ToolExecutionResult> => {
          const convId = api?.conversationId;
          const current = session(convId);
          const action = args.action ?? 'click';
          if (args.sensitive && action === 'fill') {
            return fail('密码、支付信息、验证码和密钥字段必须由用户在浏览器窗口中手动填写，请调用 browser_request_takeover。');
          }
          const previewLabel = `${args.locator} "${args.name ?? args.value}"`;
          if (
            action === 'fill' &&
            /(?:密码|password|验证码|captcha|otp|cvv|卡号|支付密码)/i.test(previewLabel)
          ) {
            const gateResult = await maybeAutoEnforceAuthGate({
              current,
              sourceTool: 'browser_find',
              forceKind: 'login',
              forceReason: '检测到敏感凭据或验证码输入框',
              signal: context?.abortSignal,
              conversationId: convId,
            });
            if (gateResult) return gateResult;
            return fail('检测到敏感凭据/验证码输入框，请调用 browser_request_takeover。');
          }
          if (
            action === 'click' &&
            /(?:支付|付款|下单|结算|转账|删除|注销|purchase|checkout|pay|delete|submit\s+order)/i.test(previewLabel) &&
            !(await gated(
              'browser_click',
              `点击高影响元素 ${previewLabel}`,
              {
                action: 'external-submit',
                preview: previewLabel,
                sessionId: deps.broker.sessionId(current),
              },
              context?.abortSignal,
              convId,
            ))
          ) {
            return fail('此点击需要用户审批。');
          }
          try {
            const findArgs: string[] = [args.locator, args.value, action];
            if (action === 'fill' && args.text !== undefined) findArgs.push(args.text);
            if (args.name?.trim()) findArgs.push('--name', args.name.trim());
            if (args.exact === true) findArgs.push('--exact');
            const result = await deps.broker.command(current, 'find', findArgs);
            return result.ok ? { output: [{ type: 'text', text: result.text }] } : fail(result.text);
          } catch (error) {
            return fail(error instanceof Error ? error.message : String(error));
          }
        },
      }),

      defineTool({
        name: 'browser_mouse',
        description:
          '底层鼠标坐标操作（click / move / wheel），用于截图可见但无 Accessibility ref 的 Canvas、地图或自定义控件。',
        parameters: Type.Object({
          action: Type.Union([Type.Literal('click'), Type.Literal('move'), Type.Literal('wheel')]),
          x: Type.Optional(Type.Number({ description: '视口横坐标（像素）' })),
          y: Type.Optional(Type.Number({ description: '视口纵坐标（像素）' })),
          button: Type.Optional(Type.Union([Type.Literal('left'), Type.Literal('right'), Type.Literal('middle')])),
          deltaY: Type.Optional(Type.Number({ description: '滚轮垂直滚动量（正数向下）' })),
          deltaX: Type.Optional(Type.Number({ description: '滚轮水平滚动量' })),
          observe: Type.Optional(Type.Boolean({ description: 'click 后是否同步返回紧凑快照，默认 false' })),
        }),
        execute: async (args, api): Promise<ToolExecutionResult> => {
          const current = session(api?.conversationId);
          try {
            if (args.action === 'wheel') {
              const dy = String(Math.round(args.deltaY ?? 300));
              const dx = args.deltaX !== undefined ? [String(Math.round(args.deltaX))] : [];
              const res = await deps.broker.command(current, 'mouse', ['wheel', dy, ...dx]);
              return res.ok ? { output: [{ type: 'text', text: res.text }] } : fail(res.text);
            }
            if (typeof args.x !== 'number' || typeof args.y !== 'number') {
              return fail('browser_mouse click/move 需要提供数字坐标 x 和 y');
            }
            const x = String(Math.round(args.x));
            const y = String(Math.round(args.y));
            if (args.action === 'move') {
              const res = await deps.broker.command(current, 'mouse', ['move', x, y]);
              return res.ok ? { output: [{ type: 'text', text: res.text }] } : fail(res.text);
            }
            const btn = args.button ?? 'left';
            const res = await deps.broker.batch(
              current,
              [
                ['mouse', 'move', x, y],
                ['mouse', 'down', btn],
                ['mouse', 'up', btn],
              ],
              { bail: true, observeAfter: args.observe === true },
            );
            return res.ok ? { output: [{ type: 'text', text: res.text }] } : fail(res.text);
          } catch (error) {
            return fail(error instanceof Error ? error.message : String(error));
          }
        },
      }),

      defineTool({
        name: 'browser_batch',
        description:
          '在单次工具调用中顺序执行多步已知的浏览器操作（例如 填关键词 + 点击搜索 + 等待 + 自动返回最新交互快照），大幅减少模型回合数。',
        parameters: Type.Object({
          steps: Type.Array(
            Type.Object({
              action: Type.Union([
                Type.Literal('open'),
                Type.Literal('click'),
                Type.Literal('fill'),
                Type.Literal('type'),
                Type.Literal('press'),
                Type.Literal('select'),
                Type.Literal('hover'),
                Type.Literal('scroll'),
                Type.Literal('wait'),
              ]),
              url: Type.Optional(Type.String()),
              ref: Type.Optional(Type.String()),
              value: Type.Optional(Type.String()),
              direction: Type.Optional(Type.Union([Type.Literal('up'), Type.Literal('down')])),
              amount: Type.Optional(Type.Integer({ description: '滚动像素量（scroll）或等待毫秒数（wait）' })),
              sensitive: Type.Optional(Type.Boolean()),
            }),
            { minItems: 1, maxItems: 15 },
          ),
          snapshotAfter: Type.Optional(Type.Boolean({ description: '是否在批量操作结束后自动附带一次 snapshot -i，默认 true' })),
        }),
        execute: async (args, api, context?: Context): Promise<ToolExecutionResult> => {
          const convId = api?.conversationId;
          const current = session(convId);
          const settings = deps.broker.settings();
          let allowUnlisted = false;
          const commands: string[][] = [];

          for (const step of args.steps) {
            if (step.sensitive) {
              return fail('敏感字段（密码/验证码/支付）禁止传入 browser_batch，请改用 browser_request_takeover。');
            }
            if (step.action === 'open') {
              const targetUrl = step.url?.trim() ?? '';
              if (!targetUrl) return fail('batch 中 open 步骤缺少 url');
              const urlAllowed =
                typeof deps.broker.isUrlAllowedForSession === 'function'
                  ? deps.broker.isUrlAllowedForSession(current, targetUrl)
                  : deps.broker.isUrlAllowed(targetUrl);
              const needsApproval = !urlAllowed || settings.requireApprovalFor.includes('navigation');
              if (needsApproval) {
                const approved = await gated(
                  'browser_open',
                  `打开网页 ${targetUrl}`,
                  {
                    action: 'navigation',
                    url: targetUrl,
                    preview: targetUrl,
                    sessionId: deps.broker.sessionId(current),
                  },
                  context?.abortSignal,
                  convId,
                );
                if (!approved) return fail(`打开未允许域名 ${targetUrl} 需要用户审批。`);
                allowUnlisted = true;
              }
              commands.push(['open', targetUrl]);
            } else if (step.action === 'click') {
              const ref = step.ref?.trim() ?? '';
              if (!ref) return fail('batch 中 click 步骤缺少 ref');
              const risk = await deps.broker.clickRisk(current, ref);
              if (
                risk.consequential &&
                !(await gated(
                  'browser_click',
                  `点击可能产生外部影响的元素 ${ref}`,
                  {
                    action: 'external-submit',
                    preview: risk.preview,
                    sessionId: deps.broker.sessionId(current),
                  },
                  context?.abortSignal,
                  convId,
                ))
              ) {
                return fail(`批量操作中的高风险点击 ${ref} 需要用户审批。`);
              }
              commands.push(['click', ref]);
            } else if (step.action === 'fill') {
              const ref = step.ref?.trim() ?? '';
              if (!ref) return fail('batch 中 fill 步骤缺少 ref');
              if (typeof deps.broker.inputFieldRisk === 'function') {
                const risk = await deps.broker.inputFieldRisk(current, ref);
                if (risk.sensitive) {
                  const gateResult = await maybeAutoEnforceAuthGate({
                    current,
                    sourceTool: 'browser_batch',
                    forceKind: 'login',
                    forceReason: '检测到敏感凭据或验证码输入框',
                    signal: context?.abortSignal,
                    conversationId: convId,
                  });
                  if (gateResult) return gateResult;
                  return fail('检测到敏感凭据/验证码输入框，禁止传入 browser_batch，请改用 browser_request_takeover。');
                }
              }
              commands.push(['fill', ref, step.value ?? '']);
            } else if (step.action === 'type') {
              const ref = step.ref?.trim() ?? '';
              if (!ref) return fail('batch 中 type 步骤缺少 ref');
              if (typeof deps.broker.inputFieldRisk === 'function') {
                const risk = await deps.broker.inputFieldRisk(current, ref);
                if (risk.sensitive) {
                  const gateResult = await maybeAutoEnforceAuthGate({
                    current,
                    sourceTool: 'browser_batch',
                    forceKind: 'login',
                    forceReason: '检测到敏感凭据或验证码输入框',
                    signal: context?.abortSignal,
                    conversationId: convId,
                  });
                  if (gateResult) return gateResult;
                  return fail('检测到敏感凭据/验证码输入框，禁止传入 browser_batch，请改用 browser_request_takeover。');
                }
              }
              commands.push(['type', ref, step.value ?? '']);
            } else if (step.action === 'press') {
              commands.push(['press', step.value?.trim() || 'Enter']);
            } else if (step.action === 'select') {
              if (!step.ref?.trim()) return fail('batch 中 select 步骤缺少 ref');
              commands.push(['select', step.ref.trim(), step.value ?? '']);
            } else if (step.action === 'hover') {
              if (!step.ref?.trim()) return fail('batch 中 hover 步骤缺少 ref');
              commands.push(['hover', step.ref.trim()]);
            } else if (step.action === 'scroll') {
              commands.push([
                'scroll',
                step.direction ?? 'down',
                ...(step.amount !== undefined ? [String(step.amount)] : []),
              ]);
            } else if (step.action === 'wait') {
              const waitMs =
                step.value?.trim() ||
                (step.amount !== undefined && step.amount > 0 ? String(step.amount) : '1000');
              commands.push(['wait', waitMs]);
            }
          }

          try {
            const wantSnapshot = args.snapshotAfter !== false;
            const batchRes = await deps.broker.batch(current, commands, {
              allowUnlisted,
              bail: true,
              observeAfter: wantSnapshot,
            });
            if (!batchRes.ok) return fail(batchRes.text);
            const authRedirectUrl =
              typeof batchRes.details?.authRedirectUrl === 'string'
                ? batchRes.details.authRedirectUrl
                : undefined;
            const batchUrl = typeof batchRes.details?.url === 'string' ? batchRes.details.url : undefined;
            const bundledSnap =
              typeof batchRes.details?.snapshotText === 'string' ? batchRes.details.snapshotText : undefined;

            if (!wantSnapshot) {
              if (authRedirectUrl) {
                const gateResult = await maybeAutoEnforceAuthGate({
                  current,
                  url: authRedirectUrl,
                  sourceTool: 'browser_batch',
                  signal: context?.abortSignal,
                  conversationId: convId,
                });
                if (gateResult) return gateResult;
              }
              return { output: [{ type: 'text', text: batchRes.text || '批量操作执行完成。' }] };
            }

            // Use snapshot already bundled in the single batch CLI call when available; fall back to
            // a standalone snapshot command only for lightweight test stubs that omit `details.snapshotText`.
            const snapText =
              bundledSnap ??
              (await deps.broker
                .command(current, 'snapshot', ['-i'])
                .then((res) => (res.ok ? res.text : ''))
                .catch(() => ''));
            const gateResult = await maybeAutoEnforceAuthGate({
              current,
              ...(authRedirectUrl ? { url: authRedirectUrl } : batchUrl ? { url: batchUrl } : {}),
              ...(snapText ? { snapshotText: snapText } : {}),
              sourceTool: 'browser_batch',
              signal: context?.abortSignal,
              conversationId: convId,
            });
            if (gateResult) return gateResult;
            resetTaskStall(current.taskId, batchUrl ?? '', snapText);
            const parts = [
              batchUrl ? `当前页面 URL：${batchUrl}` : '',
              !bundledSnap ? batchRes.text || '批量操作执行完成。' : '批量操作执行完成。',
              snapText.trim() ? `最新页面快照：\n${snapText}` : '',
            ].filter(Boolean);
            return { output: [{ type: 'text', text: parts.join('\n\n') }] };
          } catch (error) {
            return fail(error instanceof Error ? error.message : String(error));
          }
        },
      }),

      defineTool({
        name: 'browser_request_takeover',
        description:
          '当遇到需要用户本人处理的环节（login / signin / auth / QR / captcha / 登录 / 扫码 / 二维码 / 微信扫码 / 手机短信验证码 / 人机验证 / 账号注册提交确认 / 支付）时调用。' +
          '工具会自动切换并截取当前页面或二维码在聊天接管卡片中展示以便用户直接扫码，必要时置顶真实浏览器窗口并暂停等待；用户点击「我已完成，继续执行」后立刻返回操作后的最新 URL 与交互快照。',
        parameters: Type.Object({
          reason: Type.String({ description: '简短标题，例如「需要登录小红书账号」或「请完成手机号注册验证」' }),
          instructions: Type.String({
            description: '给用户的明确操作指引（1-3句话，说明现在已经在浏览器打开了什么页面、需要用户完成哪几步，完成后点击卡片上的继续按钮）。',
          }),
          kind: Type.Optional(
            Type.Union([
              Type.Literal('login'),
              Type.Literal('captcha'),
              Type.Literal('registration'),
              Type.Literal('payment'),
              Type.Literal('other'),
            ]),
          ),
          preferQrLogin: Type.Optional(
            Type.Boolean({
              description:
                '当 kind 为 login 时是否优先自动将密码/短信登录页切换至扫码登录视图后再截图（默认 true）。仅当用户明确要求账密/邮箱登录时设为 false。',
            }),
          ),
          captureScreenshot: Type.Optional(
            Type.Boolean({
              description: '是否自动截取当前页面/二维码图片附带在接管卡片中（默认 true，扫码登录建议开启）。',
            }),
          ),
          screenshotSelector: Type.Optional(
            Type.String({
              description:
                '可选：二维码或弹窗区域元素 ref（如 @e12）或 CSS 选择器；传入后会优先截取元素特写以便清晰扫码，失败自动回退当前视口截图。',
            }),
          ),
        }),
        execute: async (args, api, context?: Context): Promise<ToolExecutionResult> => {
          const convId = api?.conversationId;
          const current = session(convId);
          const takeover = await runBrowserTakeover({
            current,
            reason: args.reason,
            instructions: args.instructions,
            kind: args.kind ?? 'other',
            ...(args.preferQrLogin !== undefined ? { preferQrLogin: args.preferQrLogin } : {}),
            ...(args.captureScreenshot !== undefined ? { captureScreenshot: args.captureScreenshot } : {}),
            ...(args.screenshotSelector ? { screenshotSelector: args.screenshotSelector } : {}),
            ...(context?.abortSignal ? { signal: context.abortSignal } : {}),
            ...(convId !== undefined ? { conversationId: convId } : {}),
          });
          if (!takeover.completed) {
            const originKey = resolveOriginKey(takeover.urlBefore);
            getAutoState(current.taskId).declinedOrigins.add(originKey);
          }
          return takeover.result;
        },
      }),

      defineTool({
        name: 'browser_screenshot',
        description: '截取当前浏览器页面并保存为任务产物，同时返回图像内容供模型查看。支持 annotate（带 @ref 编号框标注）和 fullPage（整页长截图）。',
        parameters: Type.Object({
          annotate: Type.Optional(Type.Boolean({ description: '是否在图上标注交互元素编号及图例，便于视觉定位' })),
          fullPage: Type.Optional(Type.Boolean({ description: '是否截取完整页面高度' })),
        }),
        execute: async (args, api): Promise<ToolExecutionResult> => {
          try {
            const current = session(api?.conversationId);
            const shotOptions =
              args.annotate !== undefined || args.fullPage !== undefined
                ? {
                    ...(args.annotate !== undefined ? { annotate: args.annotate } : {}),
                    ...(args.fullPage !== undefined ? { fullPage: args.fullPage } : {}),
                  }
                : undefined;
            const result = shotOptions
              ? await deps.broker.screenshot(current, shotOptions)
              : await deps.broker.screenshot(current);
            if (!result.ok) return fail(result.text);
            const output: NonNullable<ToolExecutionResult['output']> = [
              { type: 'text', text: `${result.text}\n产物：${result.path ?? ''}` },
            ];
            const image = await readInlineImage(result.path);
            if (image) output.unshift(image);
            return { output, details: { artifact: result.path ?? '' } };
          } catch (error) {
            return fail(error instanceof Error ? error.message : String(error));
          }
        },
      }),

      defineTool({
        name: 'browser_download',
        description: '下载当前页面文件到任务产物目录，需要用户审批。',
        parameters: Type.Object({ selector: Type.String({ description: '触发下载的链接或按钮选择器/ref' }), filename: Type.Optional(Type.String()) }),
        execute: async (args, api, context?: Context): Promise<ToolExecutionResult> => {
          const convId = api?.conversationId;
          const current = session(convId);
          if (
            deps.broker.settings().requireApprovalFor.includes('download') &&
            !(await gated(
              'browser_download',
              '下载网页文件',
              {
                action: 'download',
                preview: args.selector,
                sessionId: deps.broker.sessionId(current),
              },
              context?.abortSignal,
              convId,
            ))
          ) {
            return fail('下载需要用户审批。');
          }
          try {
            const result = await deps.broker.download(current, args.selector, args.filename);
            return result.ok
              ? { output: [{ type: 'text', text: `${result.text}\n产物：${result.path ?? ''}` }], details: { artifact: result.path ?? '' } }
              : fail(result.text);
          } catch (error) {
            return fail(error instanceof Error ? error.message : String(error));
          }
        },
      }),

      defineTool({
        name: 'browser_upload',
        description: '将当前任务工作区内的文件上传到网页，需要用户审批。不能访问工作区之外的路径。',
        parameters: Type.Object({ selector: Type.String(), path: Type.String() }),
        execute: async (args, api, context?: Context): Promise<ToolExecutionResult> => {
          const convId = api?.conversationId;
          const root = resolveWorkspace(convId);
          if (!root) return fail('当前任务没有可用工作区');
          const target = path.resolve(root, args.path);
          const prefix = root.endsWith(path.sep) ? root : `${root}${path.sep}`;
          if (target !== root && !target.startsWith(prefix)) return fail('上传路径必须位于当前任务工作区内');
          try {
            const [realRoot, realTarget] = await Promise.all([fs.promises.realpath(root), fs.promises.realpath(target)]);
            if (realTarget !== realRoot && !realTarget.startsWith(`${realRoot}${path.sep}`)) {
              return fail('上传路径不能通过符号链接离开当前任务工作区');
            }
            const stat = await fs.promises.stat(target);
            if (!stat.isFile()) return fail('上传路径不是文件');
            const current = session(convId);
            if (
              deps.broker.settings().requireApprovalFor.includes('upload') &&
              !(await gated(
                'browser_upload',
                `上传文件 ${args.path}`,
                {
                  action: 'upload',
                  preview: args.path,
                  sessionId: deps.broker.sessionId(current),
                },
                context?.abortSignal,
                convId,
              ))
            ) {
              return fail('上传需要用户审批。');
            }
            const result = await deps.broker.upload(current, args.selector, target);
            return result.ok ? { output: [{ type: 'text', text: result.text }] } : fail(result.text);
          } catch (error) {
            return fail(error instanceof Error ? error.message : String(error));
          }
        },
      }),
    ],
  });
}

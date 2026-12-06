import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type {
  DouyinAuthBeginResult,
  DouyinAuthCompleteResult,
  DouyinAuthState,
  DouyinSettings,
  DouyinStatus,
  DouyinTakeoverPreviewResult,
} from '@opc/shared/ipc';
import { execFilePlatform, type ExecFileTask } from '../process/execFilePlatform';
import { isInside, resolveRealPathOrAncestor, resolveToolPath } from '../sandbox/policy';
import type { DouyinInstallService } from './install';

const MAX_OUTPUT_CHARS = 48_000;
const MAX_QR_IMAGE_BYTES = 4 * 1024 * 1024;
const DEFAULT_RETRY_AFTER_SECONDS = 2;

const FORBIDDEN_FLAGS = new Set(['--debug-unsafe']);
const STRIPPED_CONTROL_FLAGS = new Set(['--yes', '-y', '--dry-run']);
const BLOCKED_QUERY_FLAGS = new Set(['--yes', '-y', '--force', '-f', '--dry-run', '--debug-unsafe']);
const BLOCKED_ROOT_GROUPS = new Set(['auth', 'self', 'help']);

const KNOWN_READ_COMMANDS = new Set([
  'video:list',
  'video:text',
  'video:parse',
  'user:favorites',
]);

const READ_ONLY_VERBS = new Set([
  'list',
  'get',
  'show',
  'info',
  'stats',
  'stat',
  'query',
  'search',
  'find',
  'favorites',
  'read',
  'text',
  'parse',
  'detail',
  'details',
  'count',
  'status',
]);

const MUTATING_VERBS = new Set([
  'create',
  'publish',
  'upload',
  'post',
  'delete',
  'remove',
  'del',
  'update',
  'edit',
  'modify',
  'reply',
  'send',
  'bind',
  'unbind',
  'set',
  'enable',
  'disable',
  'submit',
  'cancel',
  'approve',
  'reject',
  'pay',
  'transfer',
  'logout',
  'login',
  'comment',
]);

export type DouyinExecLike = (
  file: string,
  args: readonly string[],
  options?: Parameters<typeof execFilePlatform>[2],
) => ExecFileTask | Promise<{ stdout: string; stderr: string }>;

export interface DouyinBrokerOptions {
  exec?: DouyinExecLike;
  onSkillFilesUpdated?: () => void;
}

export interface DouyinCliRunResult {
  ok: boolean;
  exitCode: number;
  stdout: string;
  stderr: string;
  parsed?: Record<string, unknown>;
  authRequired: boolean;
  writeOutcomeUnknown: boolean;
  text: string;
}

export interface DouyinInternalBeginResult extends DouyinAuthBeginResult {
  qrImagePath?: string;
}

function hasControlChars(value: string): boolean {
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code <= 0x1f || code === 0x7f) return true;
  }
  return false;
}

function tryParseJsonRecord(raw: string): Record<string, unknown> | undefined {
  const trimmed = raw.trim();
  if (!trimmed) return undefined;
  try {
    const parsed = JSON.parse(trimmed) as unknown;
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : undefined;
  } catch {
    const lines = trimmed
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean);
    for (let i = lines.length - 1; i >= 0; i -= 1) {
      try {
        const parsed = JSON.parse(lines[i]!) as unknown;
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
          return parsed as Record<string, unknown>;
        }
      } catch {
        // Keep scanning lines.
      }
    }
    return undefined;
  }
}

function extractDataNode(parsed: Record<string, unknown> | undefined): Record<string, unknown> {
  if (!parsed) return {};
  const data = parsed.data;
  if (data && typeof data === 'object' && !Array.isArray(data)) {
    return data as Record<string, unknown>;
  }
  return parsed;
}

function extractFailureDetail(error: unknown): {
  exitCode: number;
  stdout: string;
  stderr: string;
} {
  if (error && typeof error === 'object') {
    const rec = error as { code?: unknown; stdout?: unknown; stderr?: unknown; message?: unknown };
    const stdout = typeof rec.stdout === 'string' ? rec.stdout : '';
    const stderr = typeof rec.stderr === 'string' ? rec.stderr : '';
    const exitCode = typeof rec.code === 'number' && Number.isFinite(rec.code) ? rec.code : 1;
    if (stdout || stderr) return { exitCode, stdout, stderr };
    return {
      exitCode,
      stdout: '',
      stderr: typeof rec.message === 'string' ? rec.message : String(error),
    };
  }
  return { exitCode: 1, stdout: '', stderr: String(error) };
}

function isAutoUpdateNotice(stderr: string): boolean {
  return /(?:self[- ]?update|updated?\s+(?:to|from)|new\s+version|已更新至|升级(?:成功|到)|自动更新)/i.test(
    stderr,
  );
}

export function isAuthRequiredOutput(
  parsed: Record<string, unknown> | undefined,
  stdout: string,
  stderr: string,
): boolean {
  const combined = `${stdout}\n${stderr}`;
  if (/\bAUTH_REQUIRED\b|\bcredentials_missing\b|\btoken_missing\b/i.test(combined)) {
    return true;
  }
  const data = extractDataNode(parsed);
  if (data.logged_in === false && data.credential_status !== 'valid') {
    return true;
  }
  const errObj =
    parsed?.error && typeof parsed.error === 'object'
      ? (parsed.error as Record<string, unknown>)
      : undefined;
  const errCode = typeof errObj?.code === 'string' ? errObj.code : '';
  return errCode === 'AUTH_REQUIRED' || errCode === 'AUTH_EXPIRED';
}

export function isWriteOutcomeUnknownOutput(
  parsed: Record<string, unknown> | undefined,
  stdout: string,
  stderr: string,
): boolean {
  const combined = `${stdout}\n${stderr}`;
  if (/\bWRITE_OUTCOME_UNKNOWN\b/i.test(combined)) return true;
  const errObj =
    parsed?.error && typeof parsed.error === 'object'
      ? (parsed.error as Record<string, unknown>)
      : undefined;
  return errObj?.code === 'WRITE_OUTCOME_UNKNOWN';
}

export function validateHelpSubcommands(subcommands: readonly string[]): string[] {
  if (subcommands.length > 4) {
    throw new Error('帮助查询子命令层级过多（最多 4 层）');
  }
  return subcommands.map((token) => {
    const trimmed = token.trim();
    if (!/^[a-z0-9][a-z0-9_-]*$/i.test(trimmed)) {
      throw new Error(`非法的帮助子命令参数：${token}`);
    }
    return trimmed;
  });
}

function positionalCommandTokens(argv: readonly string[]): string[] {
  const tokens: string[] = [];
  for (let i = 0; i < argv.length; i += 1) {
    const item = argv[i]!;
    if (item.startsWith('-')) {
      const eqIdx = item.indexOf('=');
      const flag = eqIdx >= 0 ? item.slice(0, eqIdx) : item;
      const takesValue =
        flag !== '--dry-run' &&
        flag !== '--yes' &&
        flag !== '-y' &&
        flag !== '--debug' &&
        flag !== '--help' &&
        flag !== '-h' &&
        flag !== '--begin' &&
        flag !== '--complete' &&
        flag !== '--force';
      if (eqIdx < 0 && takesValue && i + 1 < argv.length && !argv[i + 1]!.startsWith('-')) {
        i += 1;
      }
      continue;
    }
    tokens.push(item.toLowerCase());
  }
  return tokens;
}

export function isReadOnlyDouyinCommand(argv: readonly string[]): boolean {
  const positional = positionalCommandTokens(argv);
  if (positional.length === 0) return false;
  if (BLOCKED_ROOT_GROUPS.has(positional[0]!)) return false;
  if (positional.some((token) => MUTATING_VERBS.has(token))) return false;
  if (positional.length >= 2 && KNOWN_READ_COMMANDS.has(`${positional[0]}:${positional[1]}`)) {
    return true;
  }
  const leaf = positional[positional.length - 1]!;
  return READ_ONLY_VERBS.has(leaf);
}

function resolveWorkspaceFileStrict(workspaceDir: string, rawPath: string): string {
  const cleaned = rawPath.trim();
  if (!cleaned) throw new Error('文件路径不能为空');
  if (hasControlChars(cleaned)) throw new Error('文件路径包含非法控制字符');
  if (path.isAbsolute(cleaned) || path.win32.isAbsolute(cleaned) || cleaned.startsWith('~')) {
    throw new Error(`文件路径必须位于当前任务工作区相对路径内：${rawPath}`);
  }
  const resolved = resolveToolPath(workspaceDir, cleaned);
  const resolvedReal = resolveRealPathOrAncestor(resolved);
  const workspaceReal = resolveRealPathOrAncestor(workspaceDir);
  if (!isInside(workspaceDir, resolved) || !isInside(workspaceReal, resolvedReal)) {
    throw new Error(`拒绝访问任务工作区之外的路径：${rawPath}`);
  }
  if (!fs.existsSync(resolvedReal) || !fs.statSync(resolvedReal).isFile()) {
    throw new Error(`工作区文件不存在：${rawPath}`);
  }
  return resolvedReal;
}

function validateAndRewriteDataReferences(
  argv: string[],
  workspaceDir: string | undefined,
): string[] {
  const out: string[] = [];
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i]!;
    if (token === '--data' && i + 1 < argv.length) {
      const value = argv[i + 1]!;
      if (value === '-') {
        throw new Error('不支持 --data - 标准输入模式，请传入 JSON 对象或 payload 参数');
      }
      if (value.startsWith('@')) {
        if (!workspaceDir) throw new Error('当前会话缺少工作区，禁止读取 @file');
        const resolved = resolveWorkspaceFileStrict(workspaceDir, value.slice(1));
        out.push('--data', `@${resolved}`);
        i += 1;
        continue;
      }
      out.push(token, value);
      i += 1;
      continue;
    }
    if (token.startsWith('--data=')) {
      const value = token.slice('--data='.length);
      if (value === '-') {
        throw new Error('不支持 --data=- 标准输入模式，请传入 JSON 对象或 payload 参数');
      }
      if (value.startsWith('@')) {
        if (!workspaceDir) throw new Error('当前会话缺少工作区，禁止读取 @file');
        const resolved = resolveWorkspaceFileStrict(workspaceDir, value.slice(1));
        out.push(`--data=@${resolved}`);
        continue;
      }
    }
    if (token.startsWith('@')) {
      if (!workspaceDir) throw new Error('当前会话缺少工作区，禁止读取 @file');
      const resolved = resolveWorkspaceFileStrict(workspaceDir, token.slice(1));
      out.push(`@${resolved}`);
      continue;
    }
    out.push(token);
  }
  return out;
}

export function validateQueryArgv(
  rawArgv: readonly string[],
  workspaceDir?: string,
): string[] {
  if (!Array.isArray(rawArgv) || rawArgv.length === 0) {
    throw new Error('请提供要查询的抖音 CLI 子命令参数（例如 ["video", "list", "--count", "10"]）');
  }
  if (rawArgv.length > 32) {
    throw new Error('命令参数过多（最多 32 项）');
  }
  const cleaned = rawArgv.map((item) => {
    if (typeof item !== 'string' || !item.trim()) {
      throw new Error('命令参数必须为非空字符串');
    }
    if (hasControlChars(item)) {
      throw new Error('命令参数包含非法控制字符');
    }
    return item.trim();
  });

  for (const token of cleaned) {
    const flagName = token.split('=')[0]!.toLowerCase();
    if (BLOCKED_QUERY_FLAGS.has(flagName)) {
      throw new Error(`只读查询工具禁止传入参数：${flagName}`);
    }
  }

  const positional = positionalCommandTokens(cleaned);
  if (positional.length === 0 || BLOCKED_ROOT_GROUPS.has(positional[0]!)) {
    throw new Error('请使用专用工具执行认证、帮助或维护操作');
  }
  if (!isReadOnlyDouyinCommand(cleaned)) {
    throw new Error(
      `命令「${positional.join(' ')}」不属于只读查询，请改用 douyin_write 执行预览和人工确认`,
    );
  }

  const rewritten = validateAndRewriteDataReferences(cleaned, workspaceDir);
  if (!rewritten.some((item) => item === '--output' || item.startsWith('--output='))) {
    rewritten.push('--output', 'json');
  }
  return rewritten;
}

export function sanitizeWriteArgv(
  rawArgv: readonly string[],
  options: {
    workspaceDir?: string;
    hasPayload?: boolean;
    mediaFiles?: readonly string[];
  } = {},
): { argv: string[]; resolvedMediaFiles: string[] } {
  if (!Array.isArray(rawArgv) || rawArgv.length === 0) {
    throw new Error('请提供要执行的抖音 CLI 写入子命令参数');
  }
  if (rawArgv.length > 40) {
    throw new Error('命令参数过多（最多 40 项）');
  }

  const stripped: string[] = [];
  for (const item of rawArgv) {
    if (typeof item !== 'string' || !item.trim()) {
      throw new Error('命令参数必须为非空字符串');
    }
    if (hasControlChars(item)) {
      throw new Error('命令参数包含非法控制字符');
    }
    const trimmed = item.trim();
    const flagName = trimmed.split('=')[0]!.toLowerCase();
    if (FORBIDDEN_FLAGS.has(flagName)) {
      throw new Error(`出于凭据安全禁止传入参数：${flagName}`);
    }
    if (STRIPPED_CONTROL_FLAGS.has(flagName)) {
      continue;
    }
    stripped.push(trimmed);
  }

  const positional = positionalCommandTokens(stripped);
  if (positional.length === 0 || BLOCKED_ROOT_GROUPS.has(positional[0]!)) {
    throw new Error('认证、帮助或升级命令请使用对应专用入口');
  }

  if (
    options.hasPayload &&
    stripped.some((token) => token === '--data' || token.startsWith('--data='))
  ) {
    throw new Error('传入 payload 对象时不能同时指定 --data 参数');
  }

  const rewritten = validateAndRewriteDataReferences(stripped, options.workspaceDir);
  if (!rewritten.some((item) => item === '--output' || item.startsWith('--output='))) {
    rewritten.push('--output', 'json');
  }

  const resolvedMediaFiles: string[] = [];
  for (const rel of options.mediaFiles ?? []) {
    if (!options.workspaceDir) {
      throw new Error('当前会话缺少工作区，无法校验媒体文件路径');
    }
    resolvedMediaFiles.push(resolveWorkspaceFileStrict(options.workspaceDir, rel));
  }

  return { argv: rewritten, resolvedMediaFiles };
}

export function redactCommandPreview(argv: readonly string[]): string {
  const out: string[] = ['douyin-open-cli'];
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i]!;
    if (token === '--data' && i + 1 < argv.length && argv[i + 1]!.startsWith('@')) {
      out.push('--data', `@${path.basename(argv[i + 1]!.slice(1))}`);
      i += 1;
      continue;
    }
    out.push(token);
  }
  return out.join(' ');
}

function writeUtf8NoBomTempJson(payload: Record<string, unknown>): {
  filePath: string;
  cleanup: () => void;
} {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'opc-douyin-data-'));
  const filePath = path.join(dir, 'request.json');
  fs.writeFileSync(filePath, Buffer.from(JSON.stringify(payload), 'utf8'));
  return {
    filePath,
    cleanup: () => {
      fs.rmSync(dir, { recursive: true, force: true });
    },
  };
}

function clipText(raw: string): string {
  if (raw.length <= MAX_OUTPUT_CHARS) return raw;
  return `${raw.slice(0, MAX_OUTPUT_CHARS)}\n…（输出过长已截断，共 ${raw.length} 字符）`;
}

function readQrAsDataUrl(qrPath: string): string | undefined {
  try {
    const stat = fs.statSync(qrPath);
    if (!stat.isFile() || stat.size <= 0 || stat.size > MAX_QR_IMAGE_BYTES) return undefined;
    const ext = path.extname(qrPath).toLowerCase();
    const mime =
      ext === '.jpg' || ext === '.jpeg'
        ? 'image/jpeg'
        : ext === '.webp'
          ? 'image/webp'
          : 'image/png';
    return `data:${mime};base64,${fs.readFileSync(qrPath).toString('base64')}`;
  } catch {
    return undefined;
  }
}

export function parseAuthStatusRecord(parsed: Record<string, unknown> | undefined): {
  authState: DouyinAuthState;
  loggedIn: boolean;
  accountLabel?: string;
  message?: string;
} {
  const data = extractDataNode(parsed);
  const loggedIn = data.logged_in === true || data.credential_status === 'valid';
  const openId =
    typeof data.open_id === 'string' && data.open_id.trim() ? data.open_id.trim() : undefined;
  const nickname =
    typeof data.nickname === 'string' && data.nickname.trim()
      ? data.nickname.trim()
      : typeof data.nick_name === 'string' && data.nick_name.trim()
        ? data.nick_name.trim()
        : undefined;
  const accountLabel = nickname ?? (openId ? `抖音账号 (${openId.slice(0, 8)}…)` : undefined);

  if (loggedIn && data.scope_insufficient !== true && data.reauthorization_required !== true) {
    return {
      authState: 'authenticated',
      loggedIn: true,
      ...(accountLabel ? { accountLabel } : {}),
    };
  }
  if (data.status === 'pending') {
    return {
      authState: 'pending',
      loggedIn: false,
      ...(accountLabel ? { accountLabel } : {}),
      message: '等待扫码授权确认',
    };
  }
  const msg =
    typeof data.reason === 'string' && data.reason.trim()
      ? data.reason.trim()
      : data.token_expired === true
        ? '授权令牌已过期，请重新扫码登录'
        : data.scope_insufficient === true || data.reauthorization_required === true
          ? '当前授权权限范围不足，请重新扫码授权'
          : '尚未登录抖音账号';
  return {
    authState: 'logged_out',
    loggedIn: false,
    ...(accountLabel ? { accountLabel } : {}),
    message: msg,
  };
}

/**
 * Controlled Main-Process runner for `douyin-open-cli`.
 *
 * All execution bypasses `opc.sandbox`'s network-off `bash` sandbox safely:
 * - Invokes the verified binary via `execFilePlatform` with explicit `argv[]` (never a shell).
 * - Locks `DOUYIN_OPEN_CLI_CONFIG_DIR` to `<userData>/douyin/config`.
 * - Separates read-only queries from write operations (`--dry-run` -> user approval -> `--yes`).
 */
export class DouyinBroker {
  private readonly execFn: DouyinExecLike;
  private inFlightComplete: Promise<DouyinAuthCompleteResult> | null = null;
  private taskWorkspaceResolver?: (taskId: string) => string | undefined;
  private artifactRegistrar?: (taskId: string, absolutePath: string) => void;
  private lastKnownQrPath?: string;

  constructor(
    readonly installer: DouyinInstallService,
    private readonly options: DouyinBrokerOptions = {},
  ) {
    this.execFn = options.exec ?? execFilePlatform;
  }

  setTaskWorkspaceResolver(resolver: (taskId: string) => string | undefined): void {
    this.taskWorkspaceResolver = resolver;
  }

  setArtifactRegistrar(registrar: (taskId: string, absolutePath: string) => void): void {
    this.artifactRegistrar = registrar;
  }

  status = (): DouyinStatus => this.installer.status();
  settings = (): DouyinSettings => this.installer.settings();
  setSettings = (patch: Partial<DouyinSettings>): DouyinSettings => this.installer.setSettings(patch);
  install = (onProgress?: Parameters<DouyinInstallService['install']>[0]) =>
    this.installer.install(onProgress);
  upgrade = (onProgress?: Parameters<DouyinInstallService['upgrade']>[0]) =>
    this.installer.upgrade(onProgress);
  checkUpdate = () => this.installer.checkUpdate();
  uninstall = (deleteConfig?: boolean) => this.installer.uninstall(deleteConfig);
  onChanged = (listener: (status: DouyinStatus) => void) => this.installer.onChanged(listener);

  async initialize(): Promise<DouyinStatus> {
    await this.installer.initialize();
    if (this.installer.hasBinary()) {
      await this.refreshAuthStatus().catch(() => undefined);
    }
    return this.status();
  }

  async execCli(
    argv: readonly string[],
    opts: { allowWhenDisabled?: boolean; timeoutMs?: number } = {},
  ): Promise<DouyinCliRunResult> {
    if (!this.installer.hasBinary()) {
      throw new Error('douyin-open-cli 尚未安装，请先在「设置 → 技能与工具 → 技能」启用并安装。');
    }
    if (!opts.allowWhenDisabled && !this.installer.settings().enabled) {
      throw new Error('抖音技能当前处于停用状态，请先在「设置 → 技能与工具 → 技能」启用。');
    }

    let exitCode = 0;
    let stdout: string;
    let stderr: string;
    try {
      const res = await this.execFn(this.installer.binaryPath(), argv, {
        timeout: opts.timeoutMs ?? 60_000,
        maxBuffer: 4 * 1024 * 1024,
        windowsHide: true,
        env: this.installer.childEnv(),
      });
      stdout = res.stdout ?? '';
      stderr = res.stderr ?? '';
    } catch (caught) {
      const failure = extractFailureDetail(caught);
      exitCode = failure.exitCode;
      stdout = failure.stdout;
      stderr = failure.stderr;
    }

    if (stderr && isAutoUpdateNotice(stderr)) {
      void this.installer.refreshVersion().then(() => {
        this.options.onSkillFilesUpdated?.();
      });
    }

    const parsed = tryParseJsonRecord(stdout);
    const apiOk = parsed?.ok === undefined ? exitCode === 0 : parsed.ok === true && exitCode === 0;
    const authRequired = isAuthRequiredOutput(parsed, stdout, stderr);
    const writeOutcomeUnknown = isWriteOutcomeUnknownOutput(parsed, stdout, stderr);

    if (authRequired) {
      this.installer.setAuthSnapshot({ authState: 'logged_out' });
    }

    const rawBody = stdout.trim() || stderr.trim();
    const text = clipText(rawBody || (apiOk ? '执行成功（无输出）' : `命令失败（退出码 ${exitCode}）`));
    return {
      ok: apiOk,
      exitCode,
      stdout,
      stderr,
      ...(parsed ? { parsed } : {}),
      authRequired,
      writeOutcomeUnknown,
      text,
    };
  }

  async refreshAuthStatus(): Promise<DouyinStatus> {
    if (!this.installer.hasBinary()) return this.status();
    const res = await this.execCli(['auth', 'status', '--output', 'json'], {
      allowWhenDisabled: true,
      timeoutMs: 15_000,
    });
    const parsed = parseAuthStatusRecord(res.parsed);
    this.installer.setAuthSnapshot({
      authState: parsed.authState,
      ...(parsed.accountLabel ? { accountLabel: parsed.accountLabel } : {}),
    });
    return this.status();
  }

  async beginLogin(force = false): Promise<DouyinInternalBeginResult> {
    const argv = ['auth', 'login', '--begin', ...(force ? ['--force'] : []), '--output', 'json'];
    const res = await this.execCli(argv, { allowWhenDisabled: true, timeoutMs: 30_000 });
    const data = extractDataNode(res.parsed);
    const statusText = typeof data.status === 'string' ? data.status.toLowerCase() : '';

    if (statusText === 'success' || statusText === 'authenticated' || data.logged_in === true) {
      await this.refreshAuthStatus().catch(() => undefined);
      const current = this.status();
      return {
        status: 'authenticated',
        ...(current.accountLabel ? { accountLabel: current.accountLabel } : {}),
      };
    }

    const qrImagePath =
      typeof data.qr_image_path === 'string' && data.qr_image_path.trim()
        ? data.qr_image_path.trim()
        : undefined;
    const verificationUrl =
      typeof data.verification_url === 'string' && data.verification_url.trim()
        ? data.verification_url.trim()
        : undefined;
    const expiresAt =
      typeof data.expires_at === 'string' || typeof data.expires_at === 'number'
        ? String(data.expires_at)
        : undefined;
    const retryRaw = Number(data.retry_after_seconds);
    const retryAfterSeconds =
      Number.isFinite(retryRaw) && retryRaw > 0
        ? Math.min(30, Math.max(1, Math.round(retryRaw)))
        : DEFAULT_RETRY_AFTER_SECONDS;

    if (qrImagePath || verificationUrl || statusText === 'pending') {
      if (qrImagePath) this.lastKnownQrPath = qrImagePath;
      const qrDataUrl = qrImagePath ? readQrAsDataUrl(qrImagePath) : undefined;
      this.installer.setAuthSnapshot({ authState: 'pending' });
      return {
        status: 'pending',
        ...(qrDataUrl ? { qrDataUrl } : {}),
        ...(qrImagePath ? { qrImagePath } : {}),
        ...(verificationUrl ? { verificationUrl } : {}),
        ...(expiresAt ? { expiresAt } : {}),
        retryAfterSeconds,
      };
    }

    const errMessage =
      typeof (res.parsed?.error as Record<string, unknown> | undefined)?.message === 'string'
        ? String((res.parsed?.error as Record<string, unknown>).message)
        : res.text || '发起抖音扫码登录失败';
    return { status: 'error', message: errMessage };
  }

  /**
   * Serialized completion poll (`auth login --complete`), preventing concurrent
   * polls against the same login session as required by `references/auth.md`.
   */
  completeLogin(): Promise<DouyinAuthCompleteResult> {
    if (this.inFlightComplete) return this.inFlightComplete;
    this.inFlightComplete = this.runCompleteLogin().finally(() => {
      this.inFlightComplete = null;
    });
    return this.inFlightComplete;
  }

  private async runCompleteLogin(): Promise<DouyinAuthCompleteResult> {
    const res = await this.execCli(['auth', 'login', '--complete', '--output', 'json'], {
      allowWhenDisabled: true,
      timeoutMs: 30_000,
    });
    const data = extractDataNode(res.parsed);
    const statusText = typeof data.status === 'string' ? data.status.toLowerCase() : '';

    if (
      statusText === 'success' ||
      statusText === 'authenticated' ||
      (res.ok && statusText !== 'pending' && statusText !== 'failed' && statusText !== 'error')
    ) {
      await this.refreshAuthStatus().catch(() => undefined);
      const current = this.status();
      return {
        status: 'authenticated',
        ...(current.accountLabel ? { accountLabel: current.accountLabel } : {}),
      };
    }

    if (statusText === 'pending') {
      const retryRaw = Number(data.retry_after_seconds);
      const retryAfterSeconds =
        Number.isFinite(retryRaw) && retryRaw > 0
          ? Math.min(30, Math.max(1, Math.round(retryRaw)))
          : DEFAULT_RETRY_AFTER_SECONDS;
      return {
        status: 'pending',
        retryAfterSeconds,
        message: '等待用户在抖音 App 扫码并确认授权',
      };
    }

    const errObj =
      res.parsed?.error && typeof res.parsed.error === 'object'
        ? (res.parsed.error as Record<string, unknown>)
        : undefined;
    const message =
      (typeof errObj?.message === 'string' && errObj.message) ||
      res.text ||
      '确认抖音登录失败';
    return { status: 'error', message };
  }

  async logout(): Promise<DouyinStatus> {
    if (this.installer.hasBinary()) {
      await this.execCli(['auth', 'logout', '--output', 'json'], {
        allowWhenDisabled: true,
        timeoutMs: 15_000,
      }).catch(() => undefined);
    }
    this.lastKnownQrPath = undefined;
    this.installer.setAuthSnapshot({ authState: 'logged_out' });
    return this.status();
  }

  stageQrIntoTaskWorkspace(taskId: string, sourceQrPath: string): { relPath: string; absPath: string } {
    const workspace = this.taskWorkspaceResolver?.(taskId);
    if (!workspace) {
      throw new Error('当前任务缺少工作区，无法展示登录二维码');
    }
    const stat = fs.statSync(sourceQrPath, { throwIfNoEntry: false });
    if (!stat?.isFile() || stat.size <= 0 || stat.size > MAX_QR_IMAGE_BYTES) {
      throw new Error('抖音 CLI 返回的二维码文件不存在或无效');
    }
    const ext = path.extname(sourceQrPath).toLowerCase();
    const safeExt = ext === '.jpg' || ext === '.jpeg' || ext === '.webp' ? ext : '.png';
    const relPath = `.buddy/douyin-qr-${Date.now()}-${crypto.randomBytes(3).toString('hex')}${safeExt}`;
    const absPath = path.resolve(workspace, relPath);
    fs.mkdirSync(path.dirname(absPath), { recursive: true });
    fs.copyFileSync(sourceQrPath, absPath);
    this.artifactRegistrar?.(taskId, absPath);
    return { relPath, absPath };
  }

  async refreshTakeoverQr(taskId: string): Promise<DouyinTakeoverPreviewResult> {
    try {
      const begun = await this.beginLogin(false);
      if (begun.status === 'authenticated') {
        return {
          ok: true,
          authenticated: true,
          ...(begun.accountLabel ? { accountLabel: begun.accountLabel } : {}),
        };
      }
      if (begun.status !== 'pending') {
        return { ok: false, error: begun.message ?? '刷新二维码失败' };
      }
      const qrSource = begun.qrImagePath ?? this.lastKnownQrPath;
      if (!qrSource) {
        return {
          ok: true,
          ...(begun.verificationUrl ? { verificationUrl: begun.verificationUrl } : {}),
          ...(begun.expiresAt ? { expiresAt: begun.expiresAt } : {}),
          ...(begun.retryAfterSeconds ? { retryAfterSeconds: begun.retryAfterSeconds } : {}),
        };
      }
      const staged = this.stageQrIntoTaskWorkspace(taskId, qrSource);
      return {
        ok: true,
        taskId,
        relPath: staged.relPath,
        ...(begun.verificationUrl ? { verificationUrl: begun.verificationUrl } : {}),
        ...(begun.expiresAt ? { expiresAt: begun.expiresAt } : {}),
        ...(begun.retryAfterSeconds ? { retryAfterSeconds: begun.retryAfterSeconds } : {}),
      };
    } catch (caught) {
      return { ok: false, error: caught instanceof Error ? caught.message : String(caught) };
    }
  }

  async help(input: { subcommands?: readonly string[]; referencePath?: string }): Promise<DouyinCliRunResult> {
    if (input.referencePath?.trim()) {
      const skillRoot = this.installer.skillDir;
      const cleaned = input.referencePath.trim().replace(/\\/g, '/').replace(/^\/+/, '');
      const target = resolveToolPath(skillRoot, cleaned);
      const targetReal = resolveRealPathOrAncestor(target);
      const rootReal = resolveRealPathOrAncestor(skillRoot);
      if (!isInside(skillRoot, target) || !isInside(rootReal, targetReal)) {
        throw new Error(`拒绝读取抖音技能目录之外的文件：${input.referencePath}`);
      }
      if (!fs.existsSync(targetReal) || !fs.statSync(targetReal).isFile()) {
        throw new Error(`找不到抖音技能参考文档：${input.referencePath}`);
      }
      const content = clipText(fs.readFileSync(targetReal, 'utf8'));
      return {
        ok: true,
        exitCode: 0,
        stdout: content,
        stderr: '',
        authRequired: false,
        writeOutcomeUnknown: false,
        text: content,
      };
    }

    const tokens = validateHelpSubcommands(input.subcommands ?? []);
    return this.execCli([...tokens, '-h'], { allowWhenDisabled: true, timeoutMs: 15_000 });
  }

  async query(input: {
    argv: readonly string[];
    payload?: Record<string, unknown>;
    workspaceDir?: string;
  }): Promise<DouyinCliRunResult> {
    const validated = validateQueryArgv(input.argv, input.workspaceDir);
    if (
      input.payload &&
      validated.some((token) => token === '--data' || token.startsWith('--data='))
    ) {
      throw new Error('传入 payload 对象时不能同时指定 --data 参数');
    }
    const temp = input.payload ? writeUtf8NoBomTempJson(input.payload) : null;
    try {
      const finalArgv = temp ? [...validated, '--data', `@${temp.filePath}`] : validated;
      return await this.execCli(finalArgv, { timeoutMs: 45_000 });
    } finally {
      temp?.cleanup();
    }
  }

  async dryRunWrite(input: {
    argv: readonly string[];
    payload?: Record<string, unknown>;
    mediaFiles?: readonly string[];
    workspaceDir?: string;
  }): Promise<{
    commandPreview: string;
    dryRunSupported: boolean;
    result: DouyinCliRunResult;
    resolvedMediaFiles: string[];
  }> {
    const { argv, resolvedMediaFiles } = sanitizeWriteArgv(input.argv, {
      ...(input.workspaceDir ? { workspaceDir: input.workspaceDir } : {}),
      hasPayload: Boolean(input.payload),
      ...(input.mediaFiles ? { mediaFiles: input.mediaFiles } : {}),
    });
    const commandPreview = redactCommandPreview([...argv, '--yes']);
    const temp = input.payload ? writeUtf8NoBomTempJson(input.payload) : null;
    try {
      const dryArgv = [...argv, ...(temp ? ['--data', `@${temp.filePath}`] : []), '--dry-run'];
      const result = await this.execCli(dryArgv, { timeoutMs: 30_000 });
      const unknownDryRun =
        !result.ok && /unknown flag:\s*--dry-run/i.test(`${result.stderr}\n${result.stdout}`);
      return {
        commandPreview,
        dryRunSupported: !unknownDryRun,
        result,
        resolvedMediaFiles,
      };
    } finally {
      temp?.cleanup();
    }
  }

  async executeWrite(input: {
    argv: readonly string[];
    payload?: Record<string, unknown>;
    mediaFiles?: readonly string[];
    workspaceDir?: string;
  }): Promise<DouyinCliRunResult> {
    const { argv } = sanitizeWriteArgv(input.argv, {
      ...(input.workspaceDir ? { workspaceDir: input.workspaceDir } : {}),
      hasPayload: Boolean(input.payload),
      ...(input.mediaFiles ? { mediaFiles: input.mediaFiles } : {}),
    });
    const temp = input.payload ? writeUtf8NoBomTempJson(input.payload) : null;
    try {
      const finalArgv = [...argv, ...(temp ? ['--data', `@${temp.filePath}`] : []), '--yes'];
      return await this.execCli(finalArgv, { timeoutMs: 90_000 });
    } finally {
      temp?.cleanup();
    }
  }
}

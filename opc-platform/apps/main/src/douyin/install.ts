import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type {
  DouyinAuthState,
  DouyinInstallProgress,
  DouyinInstallState,
  DouyinSettings,
  DouyinStatus,
} from '@opc/shared/ipc';
import type { CompanyDatabase } from '../data/companyDatabase';
import type { NetworkClient } from '../network/networkClient';
import { execFilePlatform, type ExecFileTask } from '../process/execFilePlatform';
import { extractTarGz, extractZip } from '../skills/installer';

export const DOUYIN_RELEASE_BASE_URL = 'https://lf-aihub.douyinpic.com/obj/developer/douyin-open-cli';
export const DOUYIN_VERSION_URL = 'https://open.douyin.com/api/douyin/v1/cli/version/';
const SETTINGS_KEY = 'douyin.settings';
const SEMVER_RE = /^(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)(-[0-9A-Za-z.-]+)?(\+[0-9A-Za-z.-]+)?$/;
const MAX_VERSION_RESPONSE_BYTES = 16 * 1024;
const MAX_MANIFEST_BYTES = 256 * 1024;
const MAX_ARCHIVE_BYTES = 80 * 1024 * 1024;

const DEFAULT_SETTINGS: DouyinSettings = {
  enabled: false,
  requireApprovalForWrites: true,
};

export type FetchLike = typeof globalThis.fetch;
export type ExecLike = (
  file: string,
  args: readonly string[],
  options?: Parameters<typeof execFilePlatform>[2],
) => ExecFileTask | Promise<{ stdout: string; stderr: string }>;

export interface DouyinInstallServiceOptions {
  network?: Pick<NetworkClient, 'fetch' | 'childEnv'>;
  fetch?: FetchLike;
  exec?: ExecLike;
  platform?: NodeJS.Platform;
  arch?: string;
  releaseBaseUrl?: string;
  versionUrl?: string;
  onChanged?: (status: DouyinStatus) => void;
  onSkillsChanged?: () => void;
}

export function normalizeDouyinSettings(value: unknown): DouyinSettings {
  if (!value || typeof value !== 'object') return { ...DEFAULT_SETTINGS };
  const raw = value as Record<string, unknown>;
  return {
    enabled: raw.enabled === true,
    requireApprovalForWrites: raw.requireApprovalForWrites !== false,
  };
}

export function douyinReleaseAsset(
  platform: NodeJS.Platform,
  arch: string,
  version: string,
): { archiveName: string; kind: 'tar.gz' | 'zip'; binaryName: string } {
  if (!SEMVER_RE.test(version.trim())) {
    throw new Error(`无效的抖音 CLI 版本号：${version}`);
  }
  const normalizedArch =
    arch === 'arm64' || arch === 'aarch64'
      ? 'arm64'
      : arch === 'x64' || arch === 'amd64' || arch === 'x86_64'
        ? 'amd64'
        : undefined;
  if (!normalizedArch) {
    throw new Error(`douyin-open-cli 不支持当前 CPU 架构：${arch}`);
  }

  if (platform === 'darwin') {
    return {
      archiveName: `douyin-open-cli-${version}-darwin-${normalizedArch}.tar.gz`,
      kind: 'tar.gz',
      binaryName: 'douyin-open-cli',
    };
  }
  if (platform === 'linux') {
    return {
      archiveName: `douyin-open-cli-${version}-linux-${normalizedArch}.tar.gz`,
      kind: 'tar.gz',
      binaryName: 'douyin-open-cli',
    };
  }
  if (platform === 'win32') {
    return {
      archiveName: `douyin-open-cli-${version}-windows-${normalizedArch}.zip`,
      kind: 'zip',
      binaryName: 'douyin-open-cli.exe',
    };
  }
  throw new Error(`douyin-open-cli 不支持当前操作系统：${platform}`);
}

export function parseChecksumManifest(manifest: string, assetName: string): string | undefined {
  let matched: string | undefined;
  let count = 0;
  for (const line of manifest.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    const match = /^([0-9a-fA-F]{64})\s+[* ]?(.+)$/.exec(trimmed);
    if (!match) continue;
    const fileName = path.posix.basename(match[2]!.trim().replace(/\\/g, '/'));
    if (fileName !== assetName) continue;
    matched = match[1]!.toLowerCase();
    count += 1;
  }
  return count === 1 ? matched : undefined;
}

export function parseCliVersionOutput(raw: string): string | undefined {
  const trimmed = raw.trim();
  if (!trimmed) return undefined;
  const match = /(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?/.exec(
    trimmed,
  );
  return match?.[0];
}

export function compareSemver(left: string, right: string): number {
  const parse = (v: string) => {
    const clean = v.trim().replace(/^v/i, '').split(/[+-]/)[0] ?? '';
    return clean.split('.').map((n) => Number.parseInt(n, 10) || 0);
  };
  const a = parse(left);
  const b = parse(right);
  for (let i = 0; i < 3; i += 1) {
    const diff = (a[i] ?? 0) - (b[i] ?? 0);
    if (diff !== 0) return diff > 0 ? 1 : -1;
  }
  return 0;
}

function directoryBytes(root: string): number {
  if (!fs.existsSync(root)) return 0;
  let total = 0;
  const pending = [root];
  while (pending.length > 0) {
    const current = pending.pop()!;
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(current, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      const target = path.join(current, entry.name);
      try {
        if (entry.isDirectory()) pending.push(target);
        else if (entry.isFile()) total += fs.statSync(target).size;
      } catch {
        // Ignore transient entries while calculating disk usage.
      }
    }
  }
  return total;
}

function validateExtractedTree(stagingDir: string, binaryName: string): { binaryFile: string; skillSourceDir: string } {
  const binaryFile = path.join(stagingDir, binaryName);
  const binStat = fs.lstatSync(binaryFile, { throwIfNoEntry: false });
  if (!binStat || !binStat.isFile() || binStat.isSymbolicLink()) {
    throw new Error(`发行包缺少有效可执行文件：${binaryName}`);
  }
  const skillSourceDir = path.join(stagingDir, 'skills', 'douyin-open-cli');
  const skillFile = path.join(skillSourceDir, 'SKILL.md');
  const skillStat = fs.lstatSync(skillFile, { throwIfNoEntry: false });
  if (!skillStat || !skillStat.isFile() || skillStat.isSymbolicLink()) {
    throw new Error('发行包缺少 skills/douyin-open-cli/SKILL.md');
  }
  return { binaryFile, skillSourceDir };
}

/**
 * Manages the OPC-hosted `douyin-open-cli` binary, companion skill files,
 * and persistent locked `DOUYIN_OPEN_CLI_CONFIG_DIR` under `<userData>/douyin/`.
 */
export class DouyinInstallService {
  readonly rootDir: string;
  readonly binDir: string;
  readonly skillsRootDir: string;
  readonly skillDir: string;
  readonly configDir: string;

  private readonly platform: NodeJS.Platform;
  private readonly arch: string;
  private readonly releaseBaseUrl: string;
  private readonly versionUrl: string;
  private readonly execFn: ExecLike;
  private readonly listeners = new Set<(status: DouyinStatus) => void>();

  private state: DouyinInstallState = 'uninstalled';
  private authState: DouyinAuthState = 'unknown';
  private accountLabel?: string;
  private installedVersion?: string;
  private latestVersion?: string;
  private error?: string;
  private inFlightInstall: Promise<DouyinStatus> | null = null;
  private diskUsageCache: { checkedAt: number; bytes: number } = { checkedAt: 0, bytes: 0 };
  onSkillsChanged?: () => void;

  constructor(
    private readonly db: CompanyDatabase,
    readonly userDataDir: string,
    private readonly options: DouyinInstallServiceOptions = {},
  ) {
    this.platform = options.platform ?? process.platform;
    this.arch = options.arch ?? process.arch;
    this.releaseBaseUrl = (options.releaseBaseUrl ?? DOUYIN_RELEASE_BASE_URL).replace(/\/+$/, '');
    this.versionUrl = options.versionUrl ?? DOUYIN_VERSION_URL;
    this.execFn = options.exec ?? execFilePlatform;
    this.onSkillsChanged = options.onSkillsChanged;

    this.rootDir = path.join(userDataDir, 'douyin');
    this.binDir = path.join(this.rootDir, 'bin');
    this.skillsRootDir = path.join(this.rootDir, 'skills');
    this.skillDir = path.join(this.skillsRootDir, 'douyin-open-cli');
    this.configDir = path.join(this.rootDir, 'config');
    this.syncPresenceState();
  }

  binaryPath(): string {
    return path.join(this.binDir, this.platform === 'win32' ? 'douyin-open-cli.exe' : 'douyin-open-cli');
  }

  receiptPath(): string {
    return path.join(this.binDir, '.douyin-open-cli-install');
  }

  skillMarkerPath(): string {
    return path.join(this.skillDir, '.douyin-open-cli-managed');
  }

  isSkillReady(): boolean {
    return fs.existsSync(path.join(this.skillDir, 'SKILL.md'));
  }

  hasBinary(): boolean {
    const target = this.binaryPath();
    try {
      return fs.statSync(target).isFile();
    } catch {
      return false;
    }
  }

  childEnv(): NodeJS.ProcessEnv {
    const base = this.options.network ? this.options.network.childEnv() : { ...process.env };
    fs.mkdirSync(this.configDir, { recursive: true, mode: 0o700 });
    return {
      ...base,
      DOUYIN_OPEN_CLI_CONFIG_DIR: this.configDir,
      NO_COLOR: '1',
    };
  }

  onChanged(listener: (status: DouyinStatus) => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private emitChanged(): void {
    const snapshot = this.status();
    this.options.onChanged?.(snapshot);
    for (const listener of this.listeners) {
      try {
        listener(snapshot);
      } catch {
        // Ignore UI subscriber errors.
      }
    }
  }

  settings = (): DouyinSettings => {
    const row = this.db
      .prepare('SELECT value FROM app_setting WHERE key = ?')
      .get(SETTINGS_KEY) as { value?: string } | undefined;
    if (!row?.value) return { ...DEFAULT_SETTINGS };
    try {
      return normalizeDouyinSettings(JSON.parse(row.value));
    } catch {
      return { ...DEFAULT_SETTINGS };
    }
  };

  setSettings = (patch: Partial<DouyinSettings>): DouyinSettings => {
    const next = normalizeDouyinSettings({ ...this.settings(), ...patch });
    this.db
      .prepare(
        `INSERT INTO app_setting (key, value, updated_at) VALUES (?, ?, ?)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
      )
      .run(SETTINGS_KEY, JSON.stringify(next), Date.now());
    this.syncPresenceState();
    this.onSkillsChanged?.();
    this.emitChanged();
    return next;
  };

  private syncPresenceState(): void {
    if (this.inFlightInstall) return;
    if (!this.hasBinary()) {
      this.state = 'uninstalled';
      this.installedVersion = undefined;
      this.authState = 'unknown';
      this.accountLabel = undefined;
      this.error = undefined;
      return;
    }
    this.state = this.settings().enabled ? 'ready' : 'disabled';
    this.error = undefined;
  }

  setAuthSnapshot(snapshot: { authState: DouyinAuthState; accountLabel?: string }): void {
    const changed =
      this.authState !== snapshot.authState || this.accountLabel !== snapshot.accountLabel;
    this.authState = snapshot.authState;
    this.accountLabel = snapshot.accountLabel;
    if (changed) this.emitChanged();
  }

  async refreshVersion(): Promise<string | undefined> {
    if (!this.hasBinary()) {
      this.installedVersion = undefined;
      return undefined;
    }
    try {
      const res = await this.execFn(this.binaryPath(), ['--version'], {
        timeout: 10_000,
        maxBuffer: 256 * 1024,
        windowsHide: true,
        env: this.childEnv(),
      });
      const parsed = parseCliVersionOutput(res.stdout) ?? parseCliVersionOutput(res.stderr);
      if (parsed) {
        this.installedVersion = parsed;
      }
      return this.installedVersion;
    } catch {
      return this.installedVersion;
    }
  }

  async initialize(): Promise<DouyinStatus> {
    this.syncPresenceState();
    if (this.hasBinary()) {
      await this.refreshVersion();
      this.emitChanged();
    }
    return this.status();
  }

  status = (): DouyinStatus => {
    const current = this.settings();
    const binaryPresent = this.hasBinary();
    const skillReady = this.isSkillReady();
    const diskUsageBytes =
      binaryPresent || skillReady ? this.diskUsageBytes() : undefined;
    const updateAvailable =
      this.installedVersion && this.latestVersion
        ? compareSemver(this.latestVersion, this.installedVersion) > 0
        : undefined;

    return {
      installState: this.state,
      authState: this.authState,
      enabled: current.enabled,
      healthy: binaryPresent && skillReady && (this.state === 'ready' || this.state === 'disabled'),
      ...(binaryPresent ? { binary: this.binaryPath() } : {}),
      ...(this.installedVersion ? { version: this.installedVersion } : {}),
      ...(this.latestVersion ? { latestVersion: this.latestVersion } : {}),
      ...(updateAvailable !== undefined ? { updateAvailable } : {}),
      configDir: this.configDir,
      skillDir: this.skillDir,
      skillReady,
      ...(this.accountLabel ? { accountLabel: this.accountLabel } : {}),
      ...(diskUsageBytes !== undefined ? { diskUsageBytes } : {}),
      ...(this.error ? { error: this.error } : {}),
    };
  };

  private diskUsageBytes(): number {
    const now = Date.now();
    if (now - this.diskUsageCache.checkedAt < 30_000) return this.diskUsageCache.bytes;
    const bytes = directoryBytes(this.binDir) + directoryBytes(this.skillsRootDir);
    this.diskUsageCache = { checkedAt: now, bytes };
    return bytes;
  }

  private async httpFetch(url: string, timeoutMs: number): Promise<Response> {
    if (this.options.fetch) {
      return this.options.fetch(url, { redirect: 'follow', signal: AbortSignal.timeout(timeoutMs) });
    }
    if (this.options.network) {
      return this.options.network.fetch(url, { redirect: 'follow' }, { purpose: 'tool', timeoutMs });
    }
    return globalThis.fetch(url, { redirect: 'follow', signal: AbortSignal.timeout(timeoutMs) });
  }

  private async fetchLatestVersion(): Promise<string> {
    const res = await this.httpFetch(this.versionUrl, 15_000);
    if (!res.ok) {
      throw new Error(`查询抖音 CLI 最新版本失败：HTTP ${res.status}`);
    }
    const text = await res.text();
    if (text.length > MAX_VERSION_RESPONSE_BYTES) {
      throw new Error('抖音 CLI 版本接口响应超出预期大小');
    }
    let parsed: { data?: { latest_version?: unknown } };
    try {
      parsed = JSON.parse(text) as { data?: { latest_version?: unknown } };
    } catch {
      throw new Error('抖音 CLI 版本接口返回无效 JSON');
    }
    const version =
      typeof parsed?.data?.latest_version === 'string' ? parsed.data.latest_version.trim() : '';
    if (!SEMVER_RE.test(version)) {
      throw new Error(`抖音 CLI 版本号格式异常：${version || '空'}`);
    }
    this.latestVersion = version;
    return version;
  }

  private async downloadBuffer(
    url: string,
    maxBytes: number,
    timeoutMs: number,
    onChunk?: (downloaded: number, total?: number) => void,
  ): Promise<Buffer> {
    const res = await this.httpFetch(url, timeoutMs);
    if (!res.ok) {
      throw new Error(`下载失败（HTTP ${res.status}）：${path.basename(url)}`);
    }
    const lenHeader = Number(res.headers.get('content-length'));
    const total = Number.isFinite(lenHeader) && lenHeader > 0 ? lenHeader : undefined;
    if (total && total > maxBytes) {
      throw new Error(`文件超出体积上限：${path.basename(url)}`);
    }

    const reader = res.body?.getReader();
    if (!reader) {
      const buf = Buffer.from(await res.arrayBuffer());
      if (buf.byteLength > maxBytes) {
        throw new Error(`文件超出体积上限：${path.basename(url)}`);
      }
      onChunk?.(buf.byteLength, total ?? buf.byteLength);
      return buf;
    }

    const chunks: Buffer[] = [];
    let downloaded = 0;
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        const chunk = Buffer.from(value);
        downloaded += chunk.byteLength;
        if (downloaded > maxBytes) {
          throw new Error(`下载体积超出上限：${path.basename(url)}`);
        }
        chunks.push(chunk);
        onChunk?.(downloaded, total);
      }
    } finally {
      reader.releaseLock();
    }
    return Buffer.concat(chunks, downloaded);
  }

  async checkUpdate(): Promise<DouyinStatus> {
    await this.refreshVersion();
    try {
      await this.fetchLatestVersion();
      this.error = undefined;
    } catch (caught) {
      this.error = caught instanceof Error ? caught.message : String(caught);
    }
    this.emitChanged();
    return this.status();
  }

  install = async (
    onProgress?: (progress: DouyinInstallProgress) => void,
  ): Promise<DouyinStatus> => {
    if (this.inFlightInstall) return this.inFlightInstall;
    this.inFlightInstall = this.runInstall(onProgress).finally(() => {
      this.inFlightInstall = null;
    });
    return this.inFlightInstall;
  };

  private async runInstall(
    onProgress?: (progress: DouyinInstallProgress) => void,
  ): Promise<DouyinStatus> {
    this.state = 'installing';
    this.error = undefined;
    this.emitChanged();

    const report = (
      phase: DouyinInstallProgress['phase'],
      percent: number,
      message: string,
      extra?: { downloadedBytes?: number; totalBytes?: number },
    ) => {
      onProgress?.({ phase, percent, message, ...extra });
    };

    const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'opc-douyin-install-'));
    try {
      report('version', 6, '正在查询抖音开放 CLI 最新版本…');
      const version = await this.fetchLatestVersion();
      const asset = douyinReleaseAsset(this.platform, this.arch, version);

      report('download', 12, `正在获取校验清单 SHA256SUMS-${version}…`);
      const manifestBuf = await this.downloadBuffer(
        `${this.releaseBaseUrl}/SHA256SUMS-${version}`,
        MAX_MANIFEST_BYTES,
        30_000,
      );
      const expectedHash = parseChecksumManifest(manifestBuf.toString('utf8'), asset.archiveName);
      if (!expectedHash) {
        throw new Error(`校验清单中找不到唯一匹配的哈希项：${asset.archiveName}`);
      }

      report('download', 18, `正在下载 ${asset.archiveName}…`);
      const archiveBuf = await this.downloadBuffer(
        `${this.releaseBaseUrl}/${asset.archiveName}`,
        MAX_ARCHIVE_BYTES,
        180_000,
        (downloadedBytes, totalBytes) => {
          const ratio = totalBytes ? downloadedBytes / totalBytes : 0.5;
          const percent = Math.min(72, Math.max(18, Math.floor(18 + ratio * 54)));
          report('download', percent, `正在下载 ${asset.archiveName}…`, {
            downloadedBytes,
            ...(totalBytes ? { totalBytes } : {}),
          });
        },
      );

      report('verify', 76, '正在校验 SHA-256 完整性…');
      const actualHash = crypto.createHash('sha256').update(archiveBuf).digest('hex').toLowerCase();
      if (actualHash !== expectedHash) {
        throw new Error(`SHA-256 校验不匹配（期望 ${expectedHash.slice(0, 12)}…，实际 ${actualHash.slice(0, 12)}…）`);
      }

      report('extract', 84, '正在解压抖音 CLI 与配套技能…');
      const extractDir = path.join(tempRoot, 'extracted');
      fs.mkdirSync(extractDir, { recursive: true });
      if (asset.kind === 'zip') {
        extractZip(archiveBuf, extractDir);
      } else {
        extractTarGz(archiveBuf, extractDir);
      }
      const { binaryFile, skillSourceDir } = validateExtractedTree(extractDir, asset.binaryName);

      report('finalizing', 94, '正在写入 Buddy 托管目录…');
      fs.mkdirSync(this.rootDir, { recursive: true });
      fs.mkdirSync(this.configDir, { recursive: true, mode: 0o700 });

      const binStage = path.join(
        this.rootDir,
        `.bin.staging-${process.pid}-${crypto.randomBytes(4).toString('hex')}`,
      );
      const skillStage = path.join(
        this.rootDir,
        `.skill.staging-${process.pid}-${crypto.randomBytes(4).toString('hex')}`,
      );
      fs.mkdirSync(binStage, { recursive: true });
      fs.mkdirSync(skillStage, { recursive: true });

      const stagedBinary = path.join(binStage, asset.binaryName);
      fs.copyFileSync(binaryFile, stagedBinary);
      if (this.platform !== 'win32') {
        fs.chmodSync(stagedBinary, 0o755);
      }
      // Write official receipt so `douyin-open-cli self update` & 24h auto-update
      // keep the companion Skill inside `<userData>/douyin/skills` up to date.
      fs.writeFileSync(
        path.join(binStage, '.douyin-open-cli-install'),
        `${this.releaseBaseUrl}/\n${this.skillsRootDir}\n`,
        { encoding: 'utf8', ...(this.platform !== 'win32' ? { mode: 0o600 } : {}) },
      );

      const stagedSkillDest = path.join(skillStage, 'douyin-open-cli');
      fs.cpSync(skillSourceDir, stagedSkillDest, { recursive: true });
      fs.writeFileSync(
        path.join(stagedSkillDest, '.douyin-open-cli-managed'),
        'Managed by Buddy douyin-open-cli installer\nopc-managed\n',
        'utf8',
      );

      replaceDirAtomic(binStage, this.binDir);
      replaceDirAtomic(skillStage, this.skillsRootDir);

      this.installedVersion = version;
      await this.refreshVersion();
      this.diskUsageCache.checkedAt = 0;

      const currentSettings = this.settings();
      if (!currentSettings.enabled) {
        this.db
          .prepare(
            `INSERT INTO app_setting (key, value, updated_at) VALUES (?, ?, ?)
             ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
          )
          .run(
            SETTINGS_KEY,
            JSON.stringify({ ...currentSettings, enabled: true }),
            Date.now(),
          );
      }
      this.state = 'ready';
      this.error = undefined;
      report('finalizing', 100, `douyin-open-cli v${this.installedVersion ?? version} 已就绪`);
    } catch (caught) {
      this.state = 'error';
      this.error = caught instanceof Error ? caught.message : String(caught);
    } finally {
      fs.rmSync(tempRoot, { recursive: true, force: true });
    }

    this.onSkillsChanged?.();
    this.emitChanged();
    return this.status();
  }

  async upgrade(onProgress?: (progress: DouyinInstallProgress) => void): Promise<DouyinStatus> {
    if (!this.hasBinary() || this.platform === 'win32') {
      return this.install(onProgress);
    }
    this.state = 'installing';
    this.error = undefined;
    this.emitChanged();
    onProgress?.({ phase: 'download', percent: 35, message: '正在执行 douyin-open-cli self update…' });

    try {
      await this.execFn(this.binaryPath(), ['self', 'update'], {
        timeout: 180_000,
        maxBuffer: 2 * 1024 * 1024,
        windowsHide: true,
        env: this.childEnv(),
      });
      await this.refreshVersion();
      this.latestVersion = this.installedVersion ?? this.latestVersion;
      this.diskUsageCache.checkedAt = 0;
      this.state = this.settings().enabled ? 'ready' : 'disabled';
      this.onSkillsChanged?.();
      this.emitChanged();
      onProgress?.({ phase: 'finalizing', percent: 100, message: '抖音 CLI 已更新至最新版' });
      return this.status();
    } catch {
      // Fallback to clean re-install if receipt/binary metadata was incomplete.
      return this.install(onProgress);
    }
  }

  uninstall(deleteConfig = false): DouyinStatus {
    this.setSettings({ enabled: false });
    fs.rmSync(this.binDir, { recursive: true, force: true });
    fs.rmSync(this.skillsRootDir, { recursive: true, force: true });
    if (deleteConfig) {
      fs.rmSync(this.configDir, { recursive: true, force: true });
      this.authState = 'logged_out';
      this.accountLabel = undefined;
    } else {
      this.authState = 'unknown';
    }
    this.installedVersion = undefined;
    this.diskUsageCache.checkedAt = 0;
    this.state = 'uninstalled';
    this.error = undefined;
    this.onSkillsChanged?.();
    this.emitChanged();
    return this.status();
  }
}

function replaceDirAtomic(stagingDir: string, targetDir: string): void {
  const backupDir = `${targetDir}.previous-${process.pid}`;
  fs.rmSync(backupDir, { recursive: true, force: true });
  if (fs.existsSync(targetDir)) {
    fs.renameSync(targetDir, backupDir);
  }
  try {
    fs.renameSync(stagingDir, targetDir);
    fs.rmSync(backupDir, { recursive: true, force: true });
  } catch (error) {
    if (fs.existsSync(backupDir) && !fs.existsSync(targetDir)) {
      fs.renameSync(backupDir, targetDir);
    }
    fs.rmSync(stagingDir, { recursive: true, force: true });
    throw error;
  }
}

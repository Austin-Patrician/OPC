import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { Client as SshClient, type ConnectConfig, type SFTPWrapper } from 'ssh2';
import type {
  RelayDeployProfileView,
  RelayDeployProgressEvent,
  RelayDeployRequest,
  RelayDeployResult,
  RelayInstallGuideView,
  RelayProbeResult,
} from '@opc/shared/ipc';
import type { CompanyDatabase } from '../data/companyDatabase';

const PROFILE_SETTING_KEY = 'remote.relay_deploy_profile';
const NODE_RUNTIME_VERSION = 'v22.19.0';
const DEFAULT_RELAY_PORT = 8787;
const DEFAULT_SSH_PORT = 22;
const REPOSITORY_SLUG = 'Austin-Patrician/OPC';

export interface BundledRelayAsset {
  version: string;
  protocolVersion: number;
  bundlePath: string;
  bundleBytes: Buffer;
  sha256: string;
}

export interface SshExecResult {
  code: number;
  stdout: string;
  stderr: string;
}

export interface SshTransportSession {
  readonly hostKeyFingerprint: string;
  exec(command: string, timeoutMs?: number): Promise<SshExecResult>;
  uploadBuffer(remotePath: string, data: Buffer): Promise<void>;
  close(): void;
}

export type SshConnector = (options: {
  host: string;
  port: number;
  username: string;
  password?: string;
  privateKey?: string;
  passphrase?: string;
  expectedFingerprint?: string;
  trustChangedHostKey?: boolean;
}) => Promise<
  | { ok: true; session: SshTransportSession }
  | {
      ok: false;
      reason: 'host_key_changed' | 'connect_error';
      hostKeyFingerprint?: string;
      expectedFingerprint?: string;
      error: string;
    }
>;

export interface RelayDeployServiceDeps {
  db: CompanyDatabase;
  appVersion: string;
  /** Override search paths for bundled `buddy-relay.mjs` (used in tests and dev). */
  bundleSearchDirs?: readonly string[];
  getHostIdentity: () => Promise<{ hostId: string; hostSignPub: string }>;
  applyDeployedRelayUrl: (relayUrl: string) => Promise<void>;
  onProgress?: (event: RelayDeployProgressEvent) => void;
  sshConnector?: SshConnector;
  fetchImpl?: typeof globalThis.fetch;
}

export function shellQuote(value: string): string {
  return `'${value.replaceAll("'", "'\\''")}'`;
}

export function normalizeRelayDomain(raw: string | undefined): string {
  if (!raw) return '';
  const trimmed = raw
    .trim()
    .replace(/^https?:\/\//i, '')
    .replace(/^wss?:\/\//i, '')
    .replace(/\/.*$/, '')
    .trim();
  if (!trimmed) return '';
  if (!/^[a-zA-Z0-9.-]{1,253}$/.test(trimmed) || trimmed.includes('..')) {
    throw new Error('域名格式无效，请输入纯域名（例如 relay.example.com）');
  }
  return trimmed;
}

export function normalizeRelayHost(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) throw new Error('请输入服务器 IP 或主机名');
  if (!/^[a-zA-Z0-9._:\-[\]]{1,253}$/.test(trimmed)) {
    throw new Error('服务器地址格式无效');
  }
  return trimmed;
}

export function normalizeRelayUsername(raw: string): string {
  const trimmed = raw.trim() || 'root';
  if (!/^[a-zA-Z0-9._-]{1,64}$/.test(trimmed)) {
    throw new Error('SSH 用户名格式无效');
  }
  return trimmed;
}

export function buildRelayEndpointUrl(host: string, relayPort: number, domain: string): string {
  if (domain) {
    return `wss://${domain}`;
  }
  const hostLiteral = host.includes(':') && !host.startsWith('[') ? `[${host}]` : host;
  return `ws://${hostLiteral}:${relayPort}`;
}

export function relayUrlToHealthHttpUrl(rawRelayUrl: string): { relayUrl: string; healthUrl: string } {
  const trimmed = rawRelayUrl.trim().replace(/\/+$/, '');
  if (!trimmed) throw new Error('请输入中继服务地址');
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error('中继服务地址格式无效（示例：ws://1.2.3.4:8787 或 wss://relay.example.com）');
  }
  if (
    parsed.protocol !== 'ws:' &&
    parsed.protocol !== 'wss:' &&
    parsed.protocol !== 'http:' &&
    parsed.protocol !== 'https:'
  ) {
    throw new Error('中继地址必须以 ws://、wss://、http:// 或 https:// 开头');
  }
  const wsProto = parsed.protocol === 'https:' || parsed.protocol === 'wss:' ? 'wss:' : 'ws:';
  const httpProto = wsProto === 'wss:' ? 'https:' : 'http:';
  const cleanPath = parsed.pathname.replace(/\/+$/, '');
  return {
    relayUrl: `${wsProto}//${parsed.host}${cleanPath}`,
    healthUrl: `${httpProto}//${parsed.host}${cleanPath}/health`,
  };
}

function defaultSshConnector(options: {
  host: string;
  port: number;
  username: string;
  password?: string;
  privateKey?: string;
  passphrase?: string;
  expectedFingerprint?: string;
  trustChangedHostKey?: boolean;
}): Promise<
  | { ok: true; session: SshTransportSession }
  | {
      ok: false;
      reason: 'host_key_changed' | 'connect_error';
      hostKeyFingerprint?: string;
      expectedFingerprint?: string;
      error: string;
    }
> {
  return new Promise((resolve) => {
    const client = new SshClient();
    let settled = false;
    let capturedFingerprint = '';
    let hostKeyMismatch = false;

    const finish = (
      result:
        | { ok: true; session: SshTransportSession }
        | {
            ok: false;
            reason: 'host_key_changed' | 'connect_error';
            hostKeyFingerprint?: string;
            expectedFingerprint?: string;
            error: string;
          },
    ) => {
      if (settled) return;
      settled = true;
      resolve(result);
    };

    const config: ConnectConfig = {
      host: options.host,
      port: options.port,
      username: options.username,
      readyTimeout: 18_000,
      ...(options.password ? { password: options.password } : {}),
      ...(options.privateKey ? { privateKey: options.privateKey } : {}),
      ...(options.passphrase ? { passphrase: options.passphrase } : {}),
      hostVerifier: (key: Buffer | string) => {
        const keyBuf = Buffer.isBuffer(key) ? key : Buffer.from(key, 'binary');
        capturedFingerprint = `SHA256:${crypto.createHash('sha256').update(keyBuf).digest('base64').replace(/=+$/, '')}`;
        if (
          options.expectedFingerprint &&
          options.expectedFingerprint !== capturedFingerprint &&
          !options.trustChangedHostKey
        ) {
          hostKeyMismatch = true;
          return false;
        }
        return true;
      },
    };

    client.once('ready', () => {
      const session: SshTransportSession = {
        get hostKeyFingerprint() {
          return capturedFingerprint;
        },
        exec: (command: string, timeoutMs = 180_000) =>
          new Promise<SshExecResult>((execResolve, execReject) => {
            let done = false;
            const timer = setTimeout(() => {
              if (done) return;
              done = true;
              execReject(new Error(`远端命令执行超时（${Math.round(timeoutMs / 1000)}s）`));
            }, timeoutMs);
            timer.unref?.();

            client.exec(command, (err, stream) => {
              if (err) {
                clearTimeout(timer);
                if (!done) {
                  done = true;
                  execReject(err);
                }
                return;
              }
              let stdout = '';
              let stderr = '';
              stream.on('data', (chunk: Buffer | string) => {
                stdout += chunk.toString();
              });
              stream.stderr.on('data', (chunk: Buffer | string) => {
                stderr += chunk.toString();
              });
              stream.once('close', (code: number | null) => {
                clearTimeout(timer);
                if (!done) {
                  done = true;
                  execResolve({ code: typeof code === 'number' ? code : 1, stdout, stderr });
                }
              });
              stream.once('error', (streamErr: Error) => {
                clearTimeout(timer);
                if (!done) {
                  done = true;
                  execReject(streamErr);
                }
              });
            });
          }),
        uploadBuffer: (remotePath: string, data: Buffer) =>
          new Promise<void>((upResolve, upReject) => {
            client.sftp((sftpErr, sftp: SFTPWrapper) => {
              if (sftpErr) {
                upReject(sftpErr);
                return;
              }
              const ws = sftp.createWriteStream(remotePath, { mode: 0o644 });
              let finished = false;
              const complete = (error?: Error) => {
                if (finished) return;
                finished = true;
                try {
                  sftp.end();
                } catch {
                  // Ignore SFTP close error.
                }
                if (error) upReject(error);
                else upResolve();
              };
              ws.once('error', (err: Error) => complete(err));
              ws.once('close', () => complete());
              ws.end(data);
            });
          }),
        close: () => {
          try {
            client.end();
          } catch {
            // Ignore close error.
          }
        },
      };
      finish({ ok: true, session });
    });

    client.once('error', (error: Error & { level?: string }) => {
      try {
        client.end();
      } catch {
        // Ignore.
      }
      if (hostKeyMismatch) {
        finish({
          ok: false,
          reason: 'host_key_changed',
          hostKeyFingerprint: capturedFingerprint,
          expectedFingerprint: options.expectedFingerprint,
          error:
            '服务器 SSH 主机指纹与上次部署不一致。如非重装系统请勿继续；若已重装系统，请确认新指纹后重试。',
        });
        return;
      }
      const msg =
        error.level === 'client-authentication'
          ? 'SSH 认证失败：请检查用户名、密码或私钥是否正确'
          : `SSH 连接失败：${error.message}`;
      finish({ ok: false, reason: 'connect_error', error: msg });
    });

    client.connect(config);
  });
}

/**
 * Manages one-click SSH/SFTP deployment, hot-upgrade, health probing, and copyable
 * install guides for the self-hosted Buddy E2EE Relay on user Linux VPSs.
 */
export class RelayDeployService {
  private readonly sshConnector: SshConnector;
  private readonly fetchImpl: typeof globalThis.fetch;
  private activeDeploy = false;

  constructor(private readonly deps: RelayDeployServiceDeps) {
    this.sshConnector = deps.sshConnector ?? defaultSshConnector;
    this.fetchImpl = deps.fetchImpl ?? globalThis.fetch.bind(globalThis);
  }

  resolveBundledAsset(): BundledRelayAsset {
    const candidates = this.deps.bundleSearchDirs ?? [
      ...(process.resourcesPath ? [path.join(process.resourcesPath, 'relay')] : []),
      path.resolve(process.cwd(), 'resources', 'relay'),
      path.resolve(process.cwd(), 'opc-platform', 'resources', 'relay'),
    ];
    for (const dir of candidates) {
      const bundlePath = path.join(dir, 'buddy-relay.mjs');
      if (!fs.existsSync(bundlePath)) continue;
      const bundleBytes = fs.readFileSync(bundlePath);
      if (bundleBytes.byteLength === 0) continue;
      const sha256 = crypto.createHash('sha256').update(bundleBytes).digest('hex');
      let version = this.deps.appVersion;
      let protocolVersion = 1;
      const manifestPath = path.join(dir, 'manifest.json');
      if (fs.existsSync(manifestPath)) {
        try {
          const parsed = JSON.parse(fs.readFileSync(manifestPath, 'utf8')) as {
            version?: string;
            protocolVersion?: number;
          };
          if (typeof parsed.version === 'string' && parsed.version.trim()) {
            version = parsed.version.trim();
          }
          if (typeof parsed.protocolVersion === 'number' && parsed.protocolVersion > 0) {
            protocolVersion = parsed.protocolVersion;
          }
        } catch {
          // Use appVersion fallback.
        }
      }
      return { version, protocolVersion, bundlePath, bundleBytes, sha256 };
    }
    throw new Error(
      '未找到内置中继服务包（resources/relay/buddy-relay.mjs）。开发模式请先运行 pnpm relay:bundle。',
    );
  }

  getBundledVersion(): string {
    try {
      return this.resolveBundledAsset().version;
    } catch {
      return this.deps.appVersion;
    }
  }

  getSavedProfile(): RelayDeployProfileView | null {
    const row = this.deps.db
      .prepare('SELECT value FROM app_setting WHERE key = ?')
      .get(PROFILE_SETTING_KEY) as { value: string } | undefined;
    if (!row) return null;
    try {
      const parsed = JSON.parse(row.value) as Partial<RelayDeployProfileView>;
      if (typeof parsed.host !== 'string' || !parsed.host.trim()) return null;
      return {
        host: parsed.host.trim(),
        sshPort:
          typeof parsed.sshPort === 'number' && parsed.sshPort >= 1 && parsed.sshPort <= 65535
            ? parsed.sshPort
            : DEFAULT_SSH_PORT,
        username: typeof parsed.username === 'string' && parsed.username.trim() ? parsed.username.trim() : 'root',
        authMode: parsed.authMode === 'privateKey' ? 'privateKey' : 'password',
        relayPort:
          typeof parsed.relayPort === 'number' && parsed.relayPort >= 1024 && parsed.relayPort <= 65535
            ? parsed.relayPort
            : DEFAULT_RELAY_PORT,
        domain: typeof parsed.domain === 'string' ? parsed.domain.trim() : '',
        restrictToThisHost: parsed.restrictToThisHost !== false,
        ...(typeof parsed.hostKeyFingerprint === 'string'
          ? { hostKeyFingerprint: parsed.hostKeyFingerprint }
          : {}),
        ...(typeof parsed.lastDeployedVersion === 'string'
          ? { lastDeployedVersion: parsed.lastDeployedVersion }
          : {}),
        ...(typeof parsed.lastDeployedAt === 'number' ? { lastDeployedAt: parsed.lastDeployedAt } : {}),
      };
    } catch {
      return null;
    }
  }

  private saveProfile(profile: RelayDeployProfileView): void {
    // Strictly persist ONLY non-sensitive metadata (never passwords, private keys, or passphrases).
    const safeProfile: RelayDeployProfileView = {
      host: profile.host,
      sshPort: profile.sshPort,
      username: profile.username,
      authMode: profile.authMode,
      relayPort: profile.relayPort,
      domain: profile.domain,
      restrictToThisHost: profile.restrictToThisHost,
      ...(profile.hostKeyFingerprint ? { hostKeyFingerprint: profile.hostKeyFingerprint } : {}),
      ...(profile.lastDeployedVersion ? { lastDeployedVersion: profile.lastDeployedVersion } : {}),
      ...(profile.lastDeployedAt ? { lastDeployedAt: profile.lastDeployedAt } : {}),
    };
    this.deps.db
      .prepare(
        `INSERT INTO app_setting (key, value, updated_at) VALUES (?, ?, ?)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
      )
      .run(PROFILE_SETTING_KEY, JSON.stringify(safeProfile), Date.now());
  }

  async getInstallGuide(options?: {
    relayPort?: number;
    domain?: string;
    mirrorPrefix?: string;
  }): Promise<RelayInstallGuideView> {
    const relayPort =
      options?.relayPort && Number.isInteger(options.relayPort) && options.relayPort >= 1024 && options.relayPort <= 65535
        ? options.relayPort
        : DEFAULT_RELAY_PORT;
    const domain = normalizeRelayDomain(options?.domain);
    const { hostSignPub } = await this.deps.getHostIdentity();
    const mirror = options?.mirrorPrefix?.trim().replace(/\/+$/, '') ?? '';
    const scriptRawUrl = `https://github.com/${REPOSITORY_SLUG}/releases/download/relay-latest/buddy-relay-install.sh`;
    const scriptUrl = mirror ? `${mirror}/${scriptRawUrl}` : scriptRawUrl;

    const args = [`--port ${relayPort}`, `--allow-host-pub ${shellQuote(hostSignPub)}`];
    if (domain) args.push(`--domain ${shellQuote(domain)}`);
    if (mirror) args.push(`--mirror ${shellQuote(mirror)}`);

    const shellCommand = `curl -fsSL ${shellQuote(scriptUrl)} | sudo bash -s -- ${args.join(' ')}`;
    const dockerComposeYaml = [
      'services:',
      '  buddy-relay:',
      '    image: ghcr.io/austin-patrician/buddy-relay:latest',
      '    container_name: buddy-relay',
      '    restart: unless-stopped',
      '    environment:',
      '      RELAY_HOST: "0.0.0.0"',
      `      RELAY_PORT: "${relayPort}"`,
      `      RELAY_ALLOWED_HOST_PUBS: "${hostSignPub}"`,
      '    ports:',
      `      - "${relayPort}:${relayPort}"`,
    ].join('\n');

    return {
      shellCommand,
      dockerComposeYaml,
      bundledVersion: this.getBundledVersion(),
      relayPort,
    };
  }

  async probeRelay(rawRelayUrl: string): Promise<RelayProbeResult> {
    let relayUrl: string;
    let healthUrl: string;
    try {
      const normalized = relayUrlToHealthHttpUrl(rawRelayUrl);
      relayUrl = normalized.relayUrl;
      healthUrl = normalized.healthUrl;
    } catch (error) {
      return {
        ok: false,
        reachable: false,
        relayUrl: rawRelayUrl.trim(),
        error: error instanceof Error ? error.message : String(error),
      };
    }

    const startedAt = Date.now();
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5_000);
    timer.unref?.();

    try {
      const res = await this.fetchImpl(healthUrl, {
        method: 'GET',
        cache: 'no-store',
        signal: controller.signal,
      });
      const latencyMs = Math.max(1, Date.now() - startedAt);
      if (!res.ok) {
        return {
          ok: false,
          reachable: false,
          relayUrl,
          latencyMs,
          error: `中继健康检查返回 HTTP ${res.status}`,
        };
      }
      const json = (await res.json()) as {
        ok?: boolean;
        version?: string;
        protocolVersion?: number;
        restricted?: boolean;
      };
      if (!json.ok) {
        return {
          ok: false,
          reachable: false,
          relayUrl,
          latencyMs,
          error: '目标地址不是有效的 Buddy 中继服务',
        };
      }
      return {
        ok: true,
        reachable: true,
        relayUrl,
        ...(typeof json.version === 'string' ? { version: json.version } : {}),
        ...(typeof json.protocolVersion === 'number' ? { protocolVersion: json.protocolVersion } : {}),
        ...(typeof json.restricted === 'boolean' ? { restricted: json.restricted } : {}),
        latencyMs,
      };
    } catch (error) {
      const msg =
        error instanceof Error && error.name === 'AbortError'
          ? '连接超时（5秒），请检查服务器防火墙/安全组是否已放行对应 TCP 端口'
          : `无法访问中继服务：${error instanceof Error ? error.message : String(error)}`;
      return { ok: false, reachable: false, relayUrl, error: msg };
    } finally {
      clearTimeout(timer);
    }
  }

  async deploy(rawInput: RelayDeployRequest): Promise<RelayDeployResult> {
    if (this.activeDeploy) {
      return {
        ok: false,
        status: 'error',
        error: '已有正在进行的 VPS 部署任务，请等待完成',
        logs: [],
      };
    }
    this.activeDeploy = true;
    const logs: string[] = [];
    const emit = (stage: RelayDeployProgressEvent['stage'], percent: number, message: string, detail?: string) => {
      logs.push(`[${stage}] ${message}${detail ? ` (${detail})` : ''}`);
      this.deps.onProgress?.({ stage, percent, message, ...(detail ? { detail } : {}) });
    };

    let session: SshTransportSession | null = null;
    try {
      const host = normalizeRelayHost(rawInput.host);
      const sshPort = rawInput.sshPort ?? DEFAULT_SSH_PORT;
      if (!Number.isInteger(sshPort) || sshPort < 1 || sshPort > 65535) {
        throw new Error('SSH 端口必须在 1 - 65535 之间');
      }
      const username = normalizeRelayUsername(rawInput.username);
      const relayPort = rawInput.relayPort ?? DEFAULT_RELAY_PORT;
      if (!Number.isInteger(relayPort) || relayPort < 1024 || relayPort > 65535) {
        throw new Error('中继监听端口必须在 1024 - 65535 之间');
      }
      const domain = normalizeRelayDomain(rawInput.domain);
      const restrictToThisHost = rawInput.restrictToThisHost !== false;
      const authMode = rawInput.authMode === 'privateKey' ? 'privateKey' : 'password';
      if (authMode === 'password' && !rawInput.password) {
        throw new Error('请输入 SSH 登录密码');
      }
      if (authMode === 'privateKey' && !rawInput.privateKey?.trim()) {
        throw new Error('请粘贴 SSH 私钥内容');
      }

      const bundle = this.resolveBundledAsset();
      const { hostId, hostSignPub } = await this.deps.getHostIdentity();
      const saved = this.getSavedProfile();
      const expectedFingerprint =
        saved && saved.host === host && saved.sshPort === sshPort ? saved.hostKeyFingerprint : undefined;

      emit('connecting', 10, `正在连接 SSH (${username}@${host}:${sshPort})…`);
      const connected = await this.sshConnector({
        host,
        port: sshPort,
        username,
        ...(authMode === 'password' ? { password: rawInput.password } : {}),
        ...(authMode === 'privateKey'
          ? { privateKey: rawInput.privateKey, passphrase: rawInput.passphrase }
          : {}),
        ...(expectedFingerprint ? { expectedFingerprint } : {}),
        trustChangedHostKey: rawInput.trustChangedHostKey,
      });

      if (!connected.ok) {
        emit('error', 100, connected.error);
        return {
          ok: false,
          status: connected.reason === 'host_key_changed' ? 'host_key_changed' : 'error',
          ...(connected.hostKeyFingerprint ? { hostKeyFingerprint: connected.hostKeyFingerprint } : {}),
          ...(connected.expectedFingerprint ? { expectedFingerprint: connected.expectedFingerprint } : {}),
          error: connected.error,
          logs,
        };
      }
      session = connected.session;
      const hostKeyFingerprint = session.hostKeyFingerprint;

      emit('checking_env', 22, '正在检查服务器系统环境、架构与 Node.js 运行时…');
      const envCheck = await session.exec(
        [
          'set -e',
          'echo "ARCH=$(uname -m)"',
          'echo "UID=$(id -u)"',
          'echo "SYSTEMCTL=$(command -v systemctl || true)"',
          'echo "CURL=$(command -v curl || true)"',
          'NODE_CANDIDATE=""',
          'if [ -x /opt/buddy-relay/node/bin/node ]; then NODE_CANDIDATE=/opt/buddy-relay/node/bin/node; elif command -v node >/dev/null 2>&1; then NODE_CANDIDATE=$(command -v node); fi',
          'if [ -n "$NODE_CANDIDATE" ]; then NODE_MAJOR=$("$NODE_CANDIDATE" -p "process.versions.node.split(\'.\')[0]" 2>/dev/null || echo 0); else NODE_MAJOR=0; fi',
          'echo "NODE_BIN=$NODE_CANDIDATE"',
          'echo "NODE_MAJOR=$NODE_MAJOR"',
          'if [ "$(id -u)" -ne 0 ]; then sudo -n true >/dev/null 2>&1 && echo "SUDO=ok" || echo "SUDO=no"; else echo "SUDO=root"; fi',
        ].join('\n'),
        30_000,
      );
      if (envCheck.code !== 0) {
        throw new Error(`检测服务器环境失败：${envCheck.stderr.trim() || envCheck.stdout.trim()}`);
      }

      const envMap = parseKeyValueLines(envCheck.stdout);
      const sudoState = envMap.SUDO ?? 'no';
      if (sudoState === 'no') {
        throw new Error(
          `当前账号 ${username} 没有免密 sudo 权限，请改用 root 账号登录部署，或为该账号配置 NOPASSWD sudo。`,
        );
      }
      const sudo = sudoState === 'root' ? '' : 'sudo -n ';
      if (!envMap.SYSTEMCTL) {
        throw new Error('目标服务器未检测到 systemd，暂不支持自动托管；请改用 Docker 方式部署。');
      }

      const rawArch = envMap.ARCH ?? '';
      const nodeArch =
        rawArch === 'x86_64' || rawArch === 'amd64'
          ? 'x64'
          : rawArch === 'aarch64' || rawArch === 'arm64'
            ? 'arm64'
            : '';
      if (!nodeArch) {
        throw new Error(`暂不支持该服务器 CPU 架构：${rawArch || 'unknown'}`);
      }

      let nodeBin = envMap.NODE_BIN ?? '';
      const nodeMajor = Number.parseInt(envMap.NODE_MAJOR ?? '0', 10) || 0;
      if (nodeMajor >= 20 && nodeBin) {
        emit('installing_node', 42, `检测到可用 Node.js (v${nodeMajor})，跳过下载`);
      } else {
        if (!envMap.CURL) {
          throw new Error('目标服务器未安装 curl，请先安装 curl 或 Node.js >= 20 后重试。');
        }
        emit('installing_node', 38, `正在通过国内镜像安装轻量 Node.js ${NODE_RUNTIME_VERSION} (${nodeArch})…`);
        const tarball = `node-${NODE_RUNTIME_VERSION}-linux-${nodeArch}.tar.xz`;
        const installNodeCmd = [
          'set -eu',
          `${sudo}mkdir -p /opt/buddy-relay/node`,
          `TMP_TAR="/tmp/${tarball}"`,
          `if curl -fsSL --connect-timeout 10 --max-time 180 -o "$TMP_TAR" ${shellQuote(`https://npmmirror.com/mirrors/node/${NODE_RUNTIME_VERSION}/${tarball}`)}; then`,
          '  echo "SOURCE=npmmirror"',
          `elif curl -fsSL --connect-timeout 10 --max-time 180 -o "$TMP_TAR" ${shellQuote(`https://nodejs.org/dist/${NODE_RUNTIME_VERSION}/${tarball}`)}; then`,
          '  echo "SOURCE=nodejs.org"',
          'else',
          '  echo "下载 Node.js 失败（国内镜像与官方源均不可达）" >&2; exit 1',
          'fi',
          `${sudo}rm -rf /opt/buddy-relay/node/*`,
          `${sudo}tar -xJf "$TMP_TAR" -C /opt/buddy-relay/node --strip-components=1`,
          'rm -f "$TMP_TAR"',
        ].join('\n');
        const nodeRes = await session.exec(installNodeCmd, 210_000);
        if (nodeRes.code !== 0) {
          throw new Error(`安装 Node.js 运行时失败：${nodeRes.stderr.trim() || nodeRes.stdout.trim()}`);
        }
        nodeBin = '/opt/buddy-relay/node/bin/node';
      }

      const sizeKb = (bundle.bundleBytes.byteLength / 1024).toFixed(1);
      emit('uploading_bundle', 58, `正在直传中继单文件 v${bundle.version} (${sizeKb} KB，免访问 GitHub)…`);
      const stageRemotePath = `/tmp/buddy-relay-upload-${crypto.randomBytes(6).toString('hex')}.mjs`;
      await session.uploadBuffer(stageRemotePath, bundle.bundleBytes);

      const verifyUpload = await session.exec(
        `sha256sum ${shellQuote(stageRemotePath)} | awk '{print $1}'`,
        15_000,
      );
      const uploadedHash = verifyUpload.stdout.trim();
      if (verifyUpload.code !== 0 || uploadedHash !== bundle.sha256) {
        await session.exec(`rm -f ${shellQuote(stageRemotePath)}`).catch(() => undefined);
        throw new Error('上传后的中继文件 SHA-256 校验失败，已中止部署');
      }

      emit('configuring_service', 74, '正在写入配置、systemd 常驻守护服务并启动中继…');
      const envFileContent = [
        'NODE_ENV=production',
        'RELAY_HOST=0.0.0.0',
        `RELAY_PORT=${relayPort}`,
        `RELAY_ALLOWED_HOST_PUBS=${restrictToThisHost ? hostSignPub : ''}`,
        `RELAY_ALLOWED_HOST_IDS=${restrictToThisHost ? hostId : ''}`,
      ].join('\n');

      const unitContent = [
        '[Unit]',
        'Description=Buddy Stateless E2EE WebSocket Relay',
        'After=network-online.target',
        'Wants=network-online.target',
        '',
        '[Service]',
        'Type=simple',
        'WorkingDirectory=/opt/buddy-relay',
        'EnvironmentFile=/opt/buddy-relay/.env',
        `ExecStart=${nodeBin} /opt/buddy-relay/buddy-relay.mjs`,
        'Restart=always',
        'RestartSec=2',
        'MemoryMax=128M',
        'NoNewPrivileges=true',
        '',
        '[Install]',
        'WantedBy=multi-user.target',
      ].join('\n');

      const caddyBlock = domain
        ? [
            'if command -v caddy >/dev/null 2>&1; then',
            `  ${sudo}mkdir -p /etc/caddy/conf.d`,
            `  printf '%s\\n' ${shellQuote(`${domain} {\n  reverse_proxy 127.0.0.1:${relayPort}\n}`)} | ${sudo}tee /etc/caddy/conf.d/buddy-relay.caddy >/dev/null`,
            `  if ! grep -q "conf.d/\\*.caddy" /etc/caddy/Caddyfile 2>/dev/null; then printf '\\nimport /etc/caddy/conf.d/*.caddy\\n' | ${sudo}tee -a /etc/caddy/Caddyfile >/dev/null; fi`,
            `  ${sudo}systemctl reload caddy 2>/dev/null || ${sudo}systemctl restart caddy 2>/dev/null || true`,
            'fi',
          ].join('\n')
        : '';

      const configureCmd = [
        'set -eu',
        `${sudo}mkdir -p /opt/buddy-relay`,
        `if [ -f /opt/buddy-relay/buddy-relay.mjs ]; then ${sudo}cp -f /opt/buddy-relay/buddy-relay.mjs /opt/buddy-relay/buddy-relay.mjs.bak; fi`,
        `${sudo}mv -f ${shellQuote(stageRemotePath)} /opt/buddy-relay/buddy-relay.mjs`,
        `${sudo}chmod 644 /opt/buddy-relay/buddy-relay.mjs`,
        `printf '%s\\n' ${shellQuote(envFileContent)} | ${sudo}tee /opt/buddy-relay/.env >/dev/null`,
        `${sudo}chmod 600 /opt/buddy-relay/.env`,
        `printf '%s\\n' ${shellQuote(unitContent)} | ${sudo}tee /etc/systemd/system/buddy-relay.service >/dev/null`,
        `${sudo}systemctl daemon-reload`,
        `${sudo}systemctl enable buddy-relay >/dev/null 2>&1 || true`,
        `${sudo}systemctl restart buddy-relay`,
        `if command -v ufw >/dev/null 2>&1 && ${sudo}ufw status 2>/dev/null | grep -qi "Status: active"; then ${sudo}ufw allow ${relayPort}/tcp >/dev/null 2>&1 || true; fi`,
        `if command -v firewall-cmd >/dev/null 2>&1 && ${sudo}firewall-cmd --state >/dev/null 2>&1; then ${sudo}firewall-cmd --permanent --add-port=${relayPort}/tcp >/dev/null 2>&1 || true; ${sudo}firewall-cmd --reload >/dev/null 2>&1 || true; fi`,
        caddyBlock,
      ]
        .filter(Boolean)
        .join('\n');

      const configRes = await session.exec(configureCmd, 45_000);
      if (configRes.code !== 0) {
        throw new Error(`配置或启动 systemd 服务失败：${configRes.stderr.trim() || configRes.stdout.trim()}`);
      }

      emit('verifying_local', 86, '正在校验 VPS 本机健康接口 (/health)…');
      const localCheck = await session.exec(
        [
          'OK=0',
          'for _ in 1 2 3 4 5 6; do',
          `  OUT=$(curl -fsS --max-time 2 http://127.0.0.1:${relayPort}/health 2>/dev/null || true)`,
          '  if [ -n "$OUT" ]; then echo "$OUT"; OK=1; break; fi',
          '  sleep 0.5',
          'done',
          'if [ "$OK" -ne 1 ]; then',
          `  if [ -f /opt/buddy-relay/buddy-relay.mjs.bak ]; then ${sudo}cp -f /opt/buddy-relay/buddy-relay.mjs.bak /opt/buddy-relay/buddy-relay.mjs && ${sudo}systemctl restart buddy-relay || true; fi`,
          `  ${sudo}journalctl -u buddy-relay -n 20 --no-pager >&2 || true`,
          '  exit 1',
          'fi',
        ].join('\n'),
        20_000,
      );
      if (localCheck.code !== 0) {
        throw new Error(
          `中继服务启动自检未通过（如为升级已自动回滚至旧版本）：${localCheck.stderr.trim().slice(0, 320)}`,
        );
      }

      session.close();
      session = null;

      const relayUrl = buildRelayEndpointUrl(host, relayPort, domain);
      const profileToSave: RelayDeployProfileView = {
        host,
        sshPort,
        username,
        authMode,
        relayPort,
        domain,
        restrictToThisHost,
        ...(hostKeyFingerprint ? { hostKeyFingerprint } : {}),
        lastDeployedVersion: bundle.version,
        lastDeployedAt: Date.now(),
      };
      this.saveProfile(profileToSave);

      emit('verifying_external', 94, `正在从本机外网探测 ${relayUrl} 连通性…`);
      const externalProbe = await this.probeRelay(relayUrl);
      if (!externalProbe.reachable) {
        emit(
          'error',
          100,
          `服务已在 VPS 启动成功，但外网无法访问端口 ${relayPort}，请放行云服务器安全组/防火墙后点击「重新检测」`,
        );
        return {
          ok: false,
          status: 'firewall_blocked',
          relayUrl,
          version: bundle.version,
          ...(hostKeyFingerprint ? { hostKeyFingerprint } : {}),
          error: `中继服务已在 VPS 本机启动成功（v${bundle.version}），但外网无法访问端口 ${relayPort}。请在云服务器控制台安全组/防火墙放行 TCP ${relayPort} 后点击「重新检测」。`,
          logs,
        };
      }

      await this.deps.applyDeployedRelayUrl(relayUrl);
      emit('done', 100, `部署完成！已自动连接至 ${relayUrl}（v${externalProbe.version ?? bundle.version}）`);
      return {
        ok: true,
        status: 'deployed',
        relayUrl,
        version: externalProbe.version ?? bundle.version,
        ...(hostKeyFingerprint ? { hostKeyFingerprint } : {}),
        logs,
      };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      emit('error', 100, message);
      return { ok: false, status: 'error', error: message, logs };
    } finally {
      session?.close();
      this.activeDeploy = false;
    }
  }
}

function parseKeyValueLines(stdout: string): Record<string, string> {
  const map: Record<string, string> = {};
  for (const rawLine of stdout.split(/\r?\n/)) {
    const idx = rawLine.indexOf('=');
    if (idx <= 0) continue;
    const key = rawLine.slice(0, idx).trim();
    const val = rawLine.slice(idx + 1).trim();
    if (key) map[key] = val;
  }
  return map;
}

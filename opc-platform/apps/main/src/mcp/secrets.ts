import fs from 'node:fs';
import path from 'node:path';
import { decryptSecret, encryptSecret } from '../models/keyCipher';
import {
  MCP_SECRET_PLACEHOLDER_RE,
  isHttpServer,
  type McpServerConfig,
} from './contract';

/**
 * MCP 加密凭据库（`<userData>/mcp-secrets.json`）。
 *
 * 与 `mcp-auth.json` 并列，专门存放官方 API Key / Bearer Token / 自定义请求头与环境变量密钥。
 * `mcp.json` 中只留 `${KEY}` 占位符，真正密钥经系统密钥环（`safeStorage`）加密落盘，
 * 仅在建立连接那一刻在内存中展开，绝不明文写回 `mcp.json` 或返回给渲染层。
 */

export const secretsFile = (userDataDir: string): string =>
  path.join(userDataDir, 'mcp-secrets.json');

export interface McpSecretCipher {
  encrypt(plain: string): Buffer;
  decrypt(ciphertext: Buffer): string;
}

const systemCipher: McpSecretCipher = { encrypt: encryptSecret, decrypt: decryptSecret };

export class McpSecretMissingError extends Error {
  constructor(
    public readonly serverName: string,
    public readonly missingKeys: readonly string[],
  ) {
    super(
      `服务器 ${serverName} 缺少必要的加密凭据（${missingKeys.join('、')}），请先在设置页配置。`,
    );
    this.name = 'McpSecretMissingError';
  }
}

type RawSecretFile = Record<string, Record<string, string>>;

export class McpSecretStore {
  constructor(
    private readonly file: string,
    private readonly cipher: McpSecretCipher = systemCipher,
  ) {}

  listKeys(serverName: string): string[] {
    const all = this.readAll();
    return Object.keys(all[serverName] ?? {});
  }

  get(serverName: string, key: string): string | undefined {
    const encoded = this.readAll()[serverName]?.[key];
    if (!encoded) return undefined;
    try {
      return this.cipher.decrypt(Buffer.from(encoded, 'base64'));
    } catch {
      return undefined;
    }
  }

  getAll(serverName: string): Record<string, string> {
    const entries = this.readAll()[serverName] ?? {};
    const out: Record<string, string> = {};
    for (const [key, encoded] of Object.entries(entries)) {
      try {
        out[key] = this.cipher.decrypt(Buffer.from(encoded, 'base64'));
      } catch {
        // Ignore undecryptable entries after machine/keychain migration
      }
    }
    return out;
  }

  setMany(serverName: string, secrets: Record<string, string>): void {
    const entries = Object.entries(secrets)
      .map(([key, value]) => [key.trim(), value.trim()] as const)
      .filter(([key, value]) => key.length > 0 && value.length > 0);
    if (entries.length === 0) return;

    const all = this.readAll();
    const nextServer = { ...(all[serverName] ?? {}) };
    for (const [key, value] of entries) {
      nextServer[key] = this.cipher.encrypt(value).toString('base64');
    }
    all[serverName] = nextServer;
    this.writeAll(all);
  }

  deleteKey(serverName: string, key: string): void {
    const all = this.readAll();
    const bucket = all[serverName];
    if (!bucket || !(key in bucket)) return;
    delete bucket[key];
    if (Object.keys(bucket).length === 0) delete all[serverName];
    this.writeAll(all);
  }

  deleteServer(serverName: string): void {
    const all = this.readAll();
    if (!(serverName in all)) return;
    delete all[serverName];
    this.writeAll(all);
  }

  private readAll(): RawSecretFile {
    try {
      const raw = JSON.parse(fs.readFileSync(this.file, 'utf8')) as unknown;
      if (!raw || typeof raw !== 'object') return {};
      const out: RawSecretFile = {};
      for (const [server, bucket] of Object.entries(raw as Record<string, unknown>)) {
        if (!bucket || typeof bucket !== 'object') continue;
        const clean: Record<string, string> = {};
        for (const [key, val] of Object.entries(bucket as Record<string, unknown>)) {
          if (typeof val === 'string') clean[key] = val;
        }
        if (Object.keys(clean).length > 0) out[server] = clean;
      }
      return out;
    } catch {
      return {};
    }
  }

  private writeAll(all: RawSecretFile): void {
    if (Object.keys(all).length === 0) {
      fs.rmSync(this.file, { force: true });
      return;
    }
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    const target = `${this.file}.tmp`;
    fs.writeFileSync(target, `${JSON.stringify(all, null, 2)}\n`, { mode: 0o600 });
    fs.renameSync(target, this.file);
  }
}

/** 在内存中解析 `${SECRET_KEY}` 占位符，优先查该服务器加密凭据，其次回退 `process.env`。 */
export function resolveConfigSecrets(
  config: McpServerConfig,
  store?: McpSecretStore | null,
  env: NodeJS.ProcessEnv = process.env,
): McpServerConfig {
  const stored = store ? store.getAll(config.name) : {};
  const missing = new Set<string>();

  const expand = (raw: string, encodeForUrlQuery = false): string =>
    raw.replace(MCP_SECRET_PLACEHOLDER_RE, (_full, key: string) => {
      const value = stored[key] ?? env[key];
      if (!value) {
        missing.add(key);
        return '';
      }
      return encodeForUrlQuery ? encodeURIComponent(value) : value;
    });

  const expandRecord = (record: Record<string, string> | undefined): Record<string, string> | undefined => {
    if (!record) return undefined;
    const out: Record<string, string> = {};
    for (const [key, value] of Object.entries(record)) {
      out[key] = expand(value, false);
    }
    return out;
  };

  let resolved: McpServerConfig;
  if (isHttpServer(config)) {
    const queryIndex = config.url.indexOf('?');
    const url =
      queryIndex >= 0
        ? `${expand(config.url.slice(0, queryIndex), false)}${expand(config.url.slice(queryIndex), true)}`
        : expand(config.url, false);
    const headers = expandRecord(config.headers);
    const oauth = config.oauth
      ? {
          ...config.oauth,
          ...(config.oauth.clientSecret
            ? { clientSecret: expand(config.oauth.clientSecret, false) }
            : {}),
        }
      : undefined;
    resolved = {
      ...config,
      url,
      ...(headers ? { headers } : {}),
      ...(oauth ? { oauth } : {}),
    };
  } else {
    const resolvedEnv = expandRecord(config.env);
    resolved = {
      ...config,
      ...(resolvedEnv ? { env: resolvedEnv } : {}),
    };
  }

  if (missing.size > 0) {
    throw new McpSecretMissingError(config.name, [...missing]);
  }
  return resolved;
}

let defaultSecretsPath: string | null = null;

export function configureMcpSecrets(userDataDir: string): void {
  defaultSecretsPath = secretsFile(userDataDir);
}

export function defaultMcpSecretStore(): McpSecretStore | null {
  return defaultSecretsPath ? new McpSecretStore(defaultSecretsPath) : null;
}

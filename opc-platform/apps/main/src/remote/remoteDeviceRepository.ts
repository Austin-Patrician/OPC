import crypto from 'node:crypto';
import os from 'node:os';
import {
  generateSigningKeyPair,
  isCapabilityTier,
  type PortableJwk,
  type RemoteCapabilityTier,
  type RemotePairedDevice,
  type RemoteSettings,
  type RemoteSettingsPatch,
  type SerializedSigningKeyPair,
} from '@opc/remote-protocol';
import { ensureRemoteTables, type CompanyDatabase } from '../data/companyDatabase';
import { decryptSecret, encryptSecret } from '../models/keyCipher';

const SETTINGS_KEY = 'remote.settings';
const HOST_IDENTITY_KEY = 'remote.host_identity';

export const DEFAULT_REMOTE_SETTINGS: RemoteSettings = {
  enabled: false,
  lanPort: 18_790,
  allowLan: true,
  customEndpointUrl: '',
  relayUrl: '',
  preventAppSuspension: true,
  defaultTier: 'standard',
};

export interface HostIdentity {
  hostId: string;
  hostName: string;
  signKeyPair: SerializedSigningKeyPair;
}

interface DeviceRow {
  id: string;
  name: string;
  platform: 'android';
  sign_pub_b64: string;
  tier: RemoteCapabilityTier;
  created_at: number;
  last_seen_at: number | null;
  last_ip: string | null;
  revoked_at: number | null;
}

function toDevice(row: DeviceRow): RemotePairedDevice {
  return {
    id: row.id,
    name: row.name,
    platform: row.platform,
    signPubB64: row.sign_pub_b64,
    tier: isCapabilityTier(row.tier) ? row.tier : 'standard',
    createdAt: row.created_at,
    lastSeenAt: row.last_seen_at,
    lastIp: row.last_ip,
    revokedAt: row.revoked_at,
  };
}

function normalizeHttpUrl(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  const trimmed = raw.trim().replace(/\/+$/, '');
  if (!trimmed) return '';
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      throw new Error('自定义远程地址必须是 http:// 或 https://');
    }
    return parsed.origin + parsed.pathname.replace(/\/+$/, '');
  } catch {
    throw new Error('自定义远程地址格式无效（示例：https://buddy.tail1234.ts.net）');
  }
}

function normalizeWsUrl(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  const trimmed = raw.trim().replace(/\/+$/, '');
  if (!trimmed) return '';
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'ws:' && parsed.protocol !== 'wss:' && parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      throw new Error('中继地址必须是 ws://、wss://、http:// 或 https://');
    }
    const wsProtocol = parsed.protocol === 'https:' ? 'wss:' : parsed.protocol === 'http:' ? 'ws:' : parsed.protocol;
    return `${wsProtocol}//${parsed.host}${parsed.pathname.replace(/\/+$/, '')}`;
  } catch {
    throw new Error('中继服务地址格式无效（示例：wss://relay.example.com）');
  }
}

/** Discovers non-internal IPv4 LAN addresses sorted by likelihood (192.168 / 10 / 172 first). */
export function discoverLanIpv4Addresses(): string[] {
  const ifaces = os.networkInterfaces();
  const candidates: Array<{ address: string; priority: number }> = [];
  for (const [name, list] of Object.entries(ifaces)) {
    if (!list) continue;
    const lowerName = name.toLowerCase();
    // Deprioritize virtual adapters (Docker, WSL, Hyper-V, VMware, VirtualBox)
    const isVirtual = /(?:vethernet|wsl|docker|vbox|vmware|hyper-v|utun|tailscale|zerotier|loopback)/i.test(lowerName);
    for (const entry of list) {
      if (entry.family !== 'IPv4' || entry.internal) continue;
      if (entry.address.startsWith('169.254.')) continue; // link-local
      let priority = isVirtual ? 50 : 10;
      if (!isVirtual && entry.address.startsWith('192.168.')) priority = 1;
      else if (!isVirtual && entry.address.startsWith('10.')) priority = 2;
      else if (!isVirtual && /^172\.(1[6-9]|2\d|3[0-1])\./.test(entry.address)) priority = 3;
      candidates.push({ address: entry.address, priority });
    }
  }
  const seen = new Set<string>();
  return candidates
    .sort((a, b) => a.priority - b.priority)
    .map((item) => item.address)
    .filter((ip) => {
      if (seen.has(ip)) return false;
      seen.add(ip);
      return true;
    });
}

export class RemoteDeviceRepository {
  private hostIdentityCache: HostIdentity | null = null;

  constructor(
    private readonly db: CompanyDatabase,
    private readonly cipher: {
      encrypt: (plain: string) => Buffer;
      decrypt: (blob: Buffer) => string;
    } = {
      encrypt: encryptSecret,
      decrypt: decryptSecret,
    },
  ) {
    ensureRemoteTables(db);
  }

  getSettings(): RemoteSettings {
    const row = this.db
      .prepare('SELECT value FROM app_setting WHERE key = ?')
      .get(SETTINGS_KEY) as { value: string } | undefined;
    if (!row) return { ...DEFAULT_REMOTE_SETTINGS };
    try {
      const raw = JSON.parse(row.value) as Partial<RemoteSettings>;
      const lanPort =
        typeof raw.lanPort === 'number' && Number.isInteger(raw.lanPort) && raw.lanPort >= 1024 && raw.lanPort <= 65535
          ? raw.lanPort
          : DEFAULT_REMOTE_SETTINGS.lanPort;
      return {
        enabled: raw.enabled === true,
        lanPort,
        allowLan: raw.allowLan !== false,
        customEndpointUrl: typeof raw.customEndpointUrl === 'string' ? raw.customEndpointUrl : '',
        relayUrl: typeof raw.relayUrl === 'string' ? raw.relayUrl : '',
        preventAppSuspension: raw.preventAppSuspension !== false,
        defaultTier: isCapabilityTier(raw.defaultTier) ? raw.defaultTier : 'standard',
      };
    } catch {
      return { ...DEFAULT_REMOTE_SETTINGS };
    }
  }

  updateSettings(patch: RemoteSettingsPatch): RemoteSettings {
    const current = this.getSettings();
    const next: RemoteSettings = { ...current };
    if (typeof patch.enabled === 'boolean') next.enabled = patch.enabled;
    if (typeof patch.allowLan === 'boolean') next.allowLan = patch.allowLan;
    if (typeof patch.preventAppSuspension === 'boolean') {
      next.preventAppSuspension = patch.preventAppSuspension;
    }
    if (patch.lanPort !== undefined) {
      const port = Number(patch.lanPort);
      if (!Number.isInteger(port) || port < 1024 || port > 65535) {
        throw new Error('端口必须在 1024 到 65535 之间');
      }
      next.lanPort = port;
    }
    if (patch.customEndpointUrl !== undefined) {
      next.customEndpointUrl = normalizeHttpUrl(patch.customEndpointUrl);
    }
    if (patch.relayUrl !== undefined) {
      next.relayUrl = normalizeWsUrl(patch.relayUrl);
    }
    if (patch.defaultTier !== undefined) {
      if (!isCapabilityTier(patch.defaultTier)) {
        throw new Error('无效的默认权限等级');
      }
      next.defaultTier = patch.defaultTier;
    }
    this.db
      .prepare(
        `INSERT INTO app_setting (key, value, updated_at) VALUES (?, ?, ?)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
      )
      .run(SETTINGS_KEY, JSON.stringify(next), Date.now());
    return next;
  }

  async getOrCreateHostIdentity(): Promise<HostIdentity> {
    if (this.hostIdentityCache) return this.hostIdentityCache;
    const row = this.db
      .prepare('SELECT value FROM app_setting WHERE key = ?')
      .get(HOST_IDENTITY_KEY) as { value: string } | undefined;
    if (row) {
      try {
        const parsed = JSON.parse(row.value) as {
          hostId: string;
          hostName?: string;
          publicKeyB64: string;
          encryptedPrivateKeyB64: string;
        };
        const privateKeyJson = this.cipher.decrypt(Buffer.from(parsed.encryptedPrivateKeyB64, 'base64'));
        const privateKeyJwk = JSON.parse(privateKeyJson) as PortableJwk;
        if (parsed.hostId && parsed.publicKeyB64 && privateKeyJwk) {
          this.hostIdentityCache = {
            hostId: parsed.hostId,
            hostName: parsed.hostName || os.hostname() || 'Buddy Desktop',
            signKeyPair: {
              publicKeyB64: parsed.publicKeyB64,
              privateKeyJwk,
            },
          };
          return this.hostIdentityCache;
        }
      } catch {
        // Regenerate host identity if encrypted blob is corrupted or migrated from another OS keychain.
      }
    }

    const hostId = `host-${crypto.randomUUID()}`;
    const hostName = os.hostname() || 'Buddy Desktop';
    const signKeyPair = await generateSigningKeyPair();
    const encryptedPrivateKeyB64 = this.cipher
      .encrypt(JSON.stringify(signKeyPair.privateKeyJwk))
      .toString('base64');
    this.db
      .prepare(
        `INSERT INTO app_setting (key, value, updated_at) VALUES (?, ?, ?)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
      )
      .run(
        HOST_IDENTITY_KEY,
        JSON.stringify({
          hostId,
          hostName,
          publicKeyB64: signKeyPair.publicKeyB64,
          encryptedPrivateKeyB64,
        }),
        Date.now(),
      );
    this.hostIdentityCache = { hostId, hostName, signKeyPair };
    return this.hostIdentityCache;
  }

  listDevices(includeRevoked = false): RemotePairedDevice[] {
    const sql = includeRevoked
      ? 'SELECT * FROM remote_paired_device ORDER BY created_at DESC'
      : 'SELECT * FROM remote_paired_device WHERE revoked_at IS NULL ORDER BY COALESCE(last_seen_at, created_at) DESC';
    return (this.db.prepare(sql).all() as DeviceRow[]).map(toDevice);
  }

  getDevice(deviceId: string): RemotePairedDevice | null {
    const row = this.db
      .prepare('SELECT * FROM remote_paired_device WHERE id = ?')
      .get(deviceId) as DeviceRow | undefined;
    return row ? toDevice(row) : null;
  }

  upsertPairedDevice(input: {
    id: string;
    name: string;
    signPubB64: string;
    tier: RemoteCapabilityTier;
    lastIp?: string | null;
  }): RemotePairedDevice {
    const now = Date.now();
    const cleanName = input.name.trim().slice(0, 80) || 'Android 设备';
    this.db
      .prepare(
        `INSERT INTO remote_paired_device (id, name, platform, sign_pub_b64, tier, created_at, last_seen_at, last_ip, revoked_at)
         VALUES (@id, @name, 'android', @signPubB64, @tier, @now, @now, @lastIp, NULL)
         ON CONFLICT(id) DO UPDATE SET
           name = excluded.name,
           sign_pub_b64 = excluded.sign_pub_b64,
           tier = excluded.tier,
           last_seen_at = excluded.last_seen_at,
           last_ip = excluded.last_ip,
           revoked_at = NULL`,
      )
      .run({
        id: input.id,
        name: cleanName,
        signPubB64: input.signPubB64,
        tier: input.tier,
        now,
        lastIp: input.lastIp ?? null,
      });
    return this.getDevice(input.id)!;
  }

  touchDevice(deviceId: string, ip?: string | null): void {
    this.db
      .prepare('UPDATE remote_paired_device SET last_seen_at = ?, last_ip = COALESCE(?, last_ip) WHERE id = ?')
      .run(Date.now(), ip ?? null, deviceId);
  }

  setDeviceTier(deviceId: string, tier: RemoteCapabilityTier): RemotePairedDevice {
    if (!isCapabilityTier(tier)) throw new Error('无效的设备权限等级');
    const existing = this.getDevice(deviceId);
    if (!existing || existing.revokedAt !== null) {
      throw new Error('设备不存在或已被移除');
    }
    this.db.prepare('UPDATE remote_paired_device SET tier = ? WHERE id = ?').run(tier, deviceId);
    return this.getDevice(deviceId)!;
  }

  revokeDevice(deviceId: string): boolean {
    const result = this.db
      .prepare('UPDATE remote_paired_device SET revoked_at = ? WHERE id = ? AND revoked_at IS NULL')
      .run(Date.now(), deviceId);
    return result.changes > 0;
  }
}

import {
  generateSigningKeyPair,
  type RemoteCapabilityTier,
  type RemoteEndpoint,
  type SerializedSigningKeyPair,
} from '@opc/remote-protocol';
import {
  DEFAULT_MOBILE_PREFS,
  type MobilePrefs,
} from '../styles/mobileAppearance';

export type { MobilePrefs };

const IDENTITY_STORAGE_KEY = 'buddy.mobile.device_identity.v1';
const HOST_STORAGE_KEY = 'buddy.mobile.paired_host.v1';
const PREFS_STORAGE_KEY = 'buddy.mobile.prefs.v1';

export interface MobileDeviceIdentity {
  deviceId: string;
  deviceName: string;
  signKeyPair: SerializedSigningKeyPair;
}

export interface StoredPairedHost {
  hostId: string;
  hostName: string;
  hostSignPub: string;
  tier: RemoteCapabilityTier;
  endpoints: RemoteEndpoint[];
  pairedAt: number;
}

const VALID_FONTS = new Set(['inter', 'jakarta', 'serif', 'noto', 'mono', 'system']);
const VALID_SCALES = new Set(['sm', 'md', 'lg', 'xl']);
const VALID_PALETTES = new Set(['buddy', 'mist', 'obsidian']);

export function loadMobilePrefs(): MobilePrefs {
  const saved = readJson<Partial<MobilePrefs>>(PREFS_STORAGE_KEY);
  return {
    theme: saved?.theme === 'light' || saved?.theme === 'dark' ? saved.theme : DEFAULT_MOBILE_PREFS.theme,
    palette: saved?.palette && VALID_PALETTES.has(saved.palette) ? saved.palette : DEFAULT_MOBILE_PREFS.palette,
    fontFamily: saved?.fontFamily && VALID_FONTS.has(saved.fontFamily) ? saved.fontFamily : DEFAULT_MOBILE_PREFS.fontFamily,
    fontScale: saved?.fontScale && VALID_SCALES.has(saved.fontScale) ? saved.fontScale : DEFAULT_MOBILE_PREFS.fontScale,
    chatStyle: saved?.chatStyle === 'bubble' ? 'bubble' : DEFAULT_MOBILE_PREFS.chatStyle,
    buddyVisible: saved?.buddyVisible !== false,
    buddyAnimated: saved?.buddyAnimated !== false,
    buddyBubbles: saved?.buddyBubbles !== false,
    navMode: saved?.navMode === 'dock' ? 'dock' : DEFAULT_MOBILE_PREFS.navMode,
    enterBehavior: saved?.enterBehavior === 'newline' ? 'newline' : DEFAULT_MOBILE_PREFS.enterBehavior,
    hapticsEnabled: saved?.hapticsEnabled !== false,
    autoSendVoice: Boolean(saved?.autoSendVoice),
    keepAliveEnabled: saved?.keepAliveEnabled !== false,
  };
}

export function saveMobilePrefs(patch: Partial<MobilePrefs>): MobilePrefs {
  const next = { ...loadMobilePrefs(), ...patch };
  writeJson(PREFS_STORAGE_KEY, next);
  return next;
}

export interface ResolvedEndpoint {
  endpoint: RemoteEndpoint;
  httpBaseUrl: string | null;
  wsUrl: string;
  latencyMs: number;
}

function readJson<T>(key: string): T | null {
  try {
    const raw = globalThis.localStorage?.getItem(key);
    return raw ? (JSON.parse(raw) as T) : null;
  } catch {
    return null;
  }
}

function writeJson(key: string, value: unknown): void {
  try {
    globalThis.localStorage?.setItem(key, JSON.stringify(value));
  } catch {
    // Ignore storage quota / SSR errors.
  }
}

export async function getOrCreateDeviceIdentity(defaultName = 'Android 手机'): Promise<MobileDeviceIdentity> {
  const existing = readJson<MobileDeviceIdentity>(IDENTITY_STORAGE_KEY);
  if (existing?.deviceId && existing.signKeyPair?.publicKeyB64 && existing.signKeyPair?.privateKeyJwk) {
    return existing;
  }
  const randomSuffix =
    typeof globalThis.crypto?.randomUUID === 'function'
      ? globalThis.crypto.randomUUID()
      : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
  const created: MobileDeviceIdentity = {
    deviceId: `android-${randomSuffix}`,
    deviceName: defaultName,
    signKeyPair: await generateSigningKeyPair(),
  };
  writeJson(IDENTITY_STORAGE_KEY, created);
  return created;
}

export function updateDeviceName(name: string): void {
  const existing = readJson<MobileDeviceIdentity>(IDENTITY_STORAGE_KEY);
  if (!existing) return;
  writeJson(IDENTITY_STORAGE_KEY, { ...existing, deviceName: name.trim().slice(0, 60) || existing.deviceName });
}

export function loadPairedHost(): StoredPairedHost | null {
  return readJson<StoredPairedHost>(HOST_STORAGE_KEY);
}

export function savePairedHost(host: StoredPairedHost): void {
  writeJson(HOST_STORAGE_KEY, host);
}

export function clearPairedHost(): void {
  try {
    globalThis.localStorage?.removeItem(HOST_STORAGE_KEY);
  } catch {
    // Ignore.
  }
}

export function httpToWsUrl(httpUrl: string): string {
  const clean = httpUrl.trim().replace(/\/+$/, '');
  const parsed = new URL(clean);
  const protocol = parsed.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${protocol}//${parsed.host}${parsed.pathname.replace(/\/+$/, '')}/ws`;
}

export function relayClientWsUrl(relayBaseUrl: string, roomId: string): string {
  const clean = relayBaseUrl.trim().replace(/\/+$/, '');
  const parsed = new URL(clean);
  const protocol = parsed.protocol === 'https:' ? 'wss:' : parsed.protocol === 'http:' ? 'ws:' : parsed.protocol;
  return `${protocol}//${parsed.host}${parsed.pathname.replace(/\/+$/, '')}/client?hostId=${encodeURIComponent(roomId)}`;
}

async function probeHttpEndpoint(
  endpoint: Extract<RemoteEndpoint, { kind: 'lan' | 'custom' }>,
  expectedHostId?: string,
  timeoutMs = 1_800,
): Promise<ResolvedEndpoint | null> {
  const startedAt = Date.now();
  const base = endpoint.url.replace(/\/+$/, '');
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(`${base}/api/health`, {
      method: 'GET',
      signal: controller.signal,
      cache: 'no-store',
    });
    if (!res.ok) return null;
    const json = (await res.json()) as { ok?: boolean; hostId?: string };
    if (!json.ok) return null;
    if (expectedHostId && json.hostId && json.hostId !== expectedHostId) return null;
    return {
      endpoint,
      httpBaseUrl: base,
      wsUrl: httpToWsUrl(base),
      latencyMs: Math.max(1, Date.now() - startedAt),
    };
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Selects the best reachable endpoint for a paired desktop host:
 * 1. Probes all LAN and custom endpoints in parallel (1.8s budget).
 * 2. Prefers fastest healthy LAN endpoint (zero internet hop), then custom (Tailscale/Tunnel).
 * 3. Falls back to configured E2EE Relay endpoint when direct HTTP paths are unreachable.
 */
export async function resolveBestEndpoint(
  endpoints: readonly RemoteEndpoint[],
  expectedHostId?: string,
): Promise<ResolvedEndpoint | null> {
  const directEndpoints = endpoints.filter(
    (ep): ep is Extract<RemoteEndpoint, { kind: 'lan' | 'custom' }> => ep.kind === 'lan' || ep.kind === 'custom',
  );
  const results = await Promise.all(
    directEndpoints.map((ep) => probeHttpEndpoint(ep, expectedHostId)),
  );
  const healthy = results.filter((item): item is ResolvedEndpoint => item !== null);
  if (healthy.length > 0) {
    healthy.sort((a, b) => {
      if (a.endpoint.kind !== b.endpoint.kind) {
        return a.endpoint.kind === 'lan' ? -1 : 1;
      }
      return a.latencyMs - b.latencyMs;
    });
    return healthy[0]!;
  }

  const relay = endpoints.find((ep): ep is Extract<RemoteEndpoint, { kind: 'relay' }> => ep.kind === 'relay');
  if (relay) {
    return {
      endpoint: relay,
      httpBaseUrl: null,
      wsUrl: relayClientWsUrl(relay.url, relay.roomId),
      latencyMs: 0,
    };
  }

  // Last resort: if a custom endpoint exists (e.g. strict CORS or proxy blocking /api/health), try its WS directly.
  const custom = directEndpoints.find((ep) => ep.kind === 'custom') ?? directEndpoints[0];
  if (custom) {
    const base = custom.url.replace(/\/+$/, '');
    return {
      endpoint: custom,
      httpBaseUrl: base,
      wsUrl: httpToWsUrl(base),
      latencyMs: 0,
    };
  }
  return null;
}

import type { RemoteCapabilityTier, RemoteMethod } from './capabilities';

export type RemoteEndpointKind = 'lan' | 'custom' | 'relay';

export type RemoteEndpoint =
  | { kind: 'lan'; url: string }
  | { kind: 'custom'; url: string }
  | { kind: 'relay'; url: string; roomId: string };

/**
 * Encoded inside pairing QR codes as `buddy-pair://v1?data=<base64url(JSON)>`.
 * Pairing tokens expire in 60 seconds and are single-use.
 */
export interface PairingQrPayload {
  v: 1;
  hostId: string;
  hostName: string;
  pairingToken: string;
  /** Host ephemeral X25519 public key (raw 32 bytes, base64url). */
  hostEcdhPub: string;
  /** Host persistent Ed25519 identity public key (SPKI/raw 32 bytes, base64url). */
  hostSignPub: string;
  endpoints: RemoteEndpoint[];
  expiresAt: number;
}

export interface RemotePairedDevice {
  id: string;
  name: string;
  platform: 'android';
  signPubB64: string;
  tier: RemoteCapabilityTier;
  createdAt: number;
  lastSeenAt: number | null;
  lastIp: string | null;
  revokedAt: number | null;
  online?: boolean;
}

export interface RemoteSettings {
  enabled: boolean;
  lanPort: number;
  allowLan: boolean;
  customEndpointUrl: string;
  relayUrl: string;
  preventAppSuspension: boolean;
  defaultTier: RemoteCapabilityTier;
}

export type RemoteSettingsPatch = Partial<RemoteSettings>;

export interface RemotePairingSessionView {
  sessionId: string;
  qrUri: string;
  manualCode: string;
  payload: PairingQrPayload;
  expiresAt: number;
}

export interface RemotePairingRequestView {
  requestId: string;
  sessionId: string;
  deviceId: string;
  deviceName: string;
  platform: 'android';
  remoteIp: string;
  requestedAt: number;
  expiresAt: number;
}

export interface RemoteBrowserTakeoverState {
  active: boolean;
  deviceId?: string;
  deviceName?: string;
  targetId?: string;
  url?: string;
  title?: string;
  startedAt?: number;
}

export interface RemoteGatewayStatus {
  settings: RemoteSettings;
  running: boolean;
  hostId: string;
  hostName: string;
  hostSignPub: string;
  listenPort: number | null;
  lanUrls: string[];
  relayState: 'disabled' | 'disconnected' | 'connecting' | 'connected' | 'error';
  relayError?: string;
  /** Live version reported by the connected relay server (from `relay.ready` or `/health`). */
  relayVersion?: string;
  /** Version of the single-file relay bundle embedded in this Buddy Desktop build. */
  bundledRelayVersion?: string;
  /** True when the connected relay server is older than the bundled relay version. */
  relayUpdateAvailable?: boolean;
  devices: RemotePairedDevice[];
  onlineDeviceIds: string[];
  pendingPairings: RemotePairingRequestView[];
  browserTakeover: RemoteBrowserTakeoverState;
  lastError?: string;
}

export type RemoteBrowserInputEvent =
  | { kind: 'tap'; normX: number; normY: number }
  | { kind: 'mouse_down'; normX: number; normY: number; button?: 'left' | 'right' }
  | { kind: 'mouse_move'; normX: number; normY: number }
  | { kind: 'mouse_up'; normX: number; normY: number; button?: 'left' | 'right' }
  | { kind: 'wheel'; normX: number; normY: number; deltaX: number; deltaY: number }
  | { kind: 'insert_text'; text: string }
  | {
      kind: 'key';
      key:
        | 'Enter'
        | 'Backspace'
        | 'Escape'
        | 'Tab'
        | 'ArrowUp'
        | 'ArrowDown'
        | 'ArrowLeft'
        | 'ArrowRight';
    };

export interface RemoteBrowserTargetView {
  id: string;
  title: string;
  url: string;
  active: boolean;
}

export interface RemoteBrowserFramePayload {
  targetId: string;
  dataB64: string;
  mimeType: 'image/jpeg' | 'image/png';
  width: number;
  height: number;
  url: string;
  title: string;
  seq: number;
  timestamp: number;
}

export type RemoteEventTopic =
  | 'chat:snapshot'
  | 'company:changed'
  | 'work:taskChanged'
  | 'work:progress'
  | 'router:scheduleChanged'
  | 'remoteBrowser:frame'
  | 'remoteBrowser:state'
  | 'speech:stream'
  | 'host:status'
  | 'host:endpoints';

export type RemoteFrame =
  | { type: 'rpc.req'; id: string; method: RemoteMethod; params?: unknown }
  | { type: 'rpc.res'; id: string; ok: true; result: unknown }
  | { type: 'rpc.res'; id: string; ok: false; error: { code: string; message: string } }
  | { type: 'event'; topic: RemoteEventTopic; seq: number; payload: unknown }
  | { type: 'ping'; ts: number }
  | { type: 'pong'; ts: number };

/** Outer WebSocket wire messages before and after E2EE session establishment. */
export type RemoteWireMessage =
  | {
      type: 'auth.challenge';
      nonceB64: string;
      hostId: string;
      hostName: string;
      hostEcdhPub: string;
      hostSignPub: string;
    }
  | {
      type: 'auth.response';
      deviceId: string;
      clientEcdhPub: string;
      /** Ed25519 signature over `auth:${nonceB64}:${hostId}:${clientEcdhPub}:${hostEcdhPub}` */
      signatureB64: string;
    }
  | {
      type: 'auth.ok';
      deviceId: string;
      tier: RemoteCapabilityTier;
      hostSignatureB64: string;
      /** Short-lived bearer token for authenticated HTTP media/doc/upload requests on this connection. */
      httpToken: string;
      httpTokenExpiresAt: number;
      /** Latest host endpoints (LAN / custom / relay) so already-paired phones auto-learn new relay URLs. */
      endpoints?: RemoteEndpoint[];
    }
  | {
      type: 'auth.error';
      code: string;
      message: string;
    }
  | {
      type: 'enc';
      dir: 'c2s' | 's2c';
      seq: number;
      ctB64: string;
    };

export const PAIRING_URI_PREFIX = 'buddy-pair://v1?data=';

export function encodePairingQrUri(payload: PairingQrPayload): string {
  const bytes = new TextEncoder().encode(JSON.stringify(payload));
  return `${PAIRING_URI_PREFIX}${bytesToBase64Url(bytes)}`;
}

export function decodePairingQrUri(raw: string): PairingQrPayload | null {
  const trimmed = raw.trim();
  if (trimmed.startsWith('{')) {
    try {
      const parsed = JSON.parse(trimmed) as Partial<PairingQrPayload>;
      return validatePairingPayload(parsed);
    } catch {
      return null;
    }
  }
  if (!trimmed.startsWith(PAIRING_URI_PREFIX)) {
    return null;
  }
  const encoded = trimmed.slice(PAIRING_URI_PREFIX.length);

  try {
    const json = new TextDecoder().decode(base64UrlToBytes(encoded));
    return validatePairingPayload(JSON.parse(json) as Partial<PairingQrPayload>);
  } catch {
    return null;
  }
}

function validatePairingPayload(parsed: Partial<PairingQrPayload>): PairingQrPayload | null {
  if (!parsed || parsed.v !== 1) return null;
  if (
    typeof parsed.hostId !== 'string' ||
    !parsed.hostId.trim() ||
    typeof parsed.hostName !== 'string' ||
    typeof parsed.pairingToken !== 'string' ||
    !parsed.pairingToken.trim() ||
    typeof parsed.hostEcdhPub !== 'string' ||
    !parsed.hostEcdhPub.trim() ||
    typeof parsed.hostSignPub !== 'string' ||
    !parsed.hostSignPub.trim() ||
    typeof parsed.expiresAt !== 'number' ||
    !Array.isArray(parsed.endpoints)
  ) {
    return null;
  }
  const endpoints = parsed.endpoints.filter((ep): ep is RemoteEndpoint => {
    if (!ep || typeof ep !== 'object') return false;
    if (ep.kind === 'lan' || ep.kind === 'custom') {
      return typeof ep.url === 'string' && /^https?:\/\//i.test(ep.url);
    }
    if (ep.kind === 'relay') {
      return (
        typeof ep.url === 'string' &&
        /^wss?:\/\//i.test(ep.url) &&
        typeof ep.roomId === 'string' &&
        Boolean(ep.roomId.trim())
      );
    }
    return false;
  });
  if (endpoints.length === 0) return null;
  return {
    v: 1,
    hostId: parsed.hostId,
    hostName: parsed.hostName,
    pairingToken: parsed.pairingToken,
    hostEcdhPub: parsed.hostEcdhPub,
    hostSignPub: parsed.hostSignPub,
    endpoints,
    expiresAt: parsed.expiresAt,
  };
}

export function bytesToBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]!);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

export function base64UrlToBytes(input: string): Uint8Array {
  const padded = input.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (input.length % 4)) % 4);
  const binary = atob(padded);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

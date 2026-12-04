import { base64UrlToBytes, bytesToBase64Url, type RemoteFrame } from './frames';

/**
 * End-to-end encryption & device authentication primitives built strictly on
 * standard Web Crypto API (`crypto.subtle`) so the exact same implementation
 * runs identically on Node 22 (desktop host), Android WebView (Capacitor), and browsers.
 *
 * Uses ECDH P-256 + HKDF-SHA256 + AES-256-GCM for session confidentiality/integrity
 * and ECDSA P-256 (SHA-256) for long-term host/device identity signatures — universally
 * supported on all Android System WebView versions without native crypto bindings.
 */

/** Portable JWK representation so Node-only tsconfigs (without DOM lib) typecheck cleanly. */
export type PortableJwk = Record<string, unknown>;

export interface PortableCryptoKeyPair {
  publicKey: CryptoKey;
  privateKey: CryptoKey;
}

export interface SerializedSigningKeyPair {
  publicKeyB64: string; // SPKI DER (base64url)
  privateKeyJwk: PortableJwk;
}

export interface EphemeralEcdhPair {
  keyPair: PortableCryptoKeyPair;
  publicKeyB64: string; // raw 65-byte uncompressed P-256 point (base64url)
}

export interface DirectionalSessionKeys {
  c2s: CryptoKey;
  s2c: CryptoKey;
}

export type FrameDirection = 'c2s' | 's2c';

export interface EncryptedEnvelope {
  type: 'enc';
  dir: FrameDirection;
  seq: number;
  ctB64: string;
}

function getSubtle(): SubtleCrypto {
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) {
    throw new Error('Web Crypto subtle API 不可用（请确保运行在 HTTPS、localhost 或 Capacitor 安全上下文中）');
  }
  return subtle;
}

function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
}

export function randomBytesBase64Url(length = 32): string {
  const bytes = new Uint8Array(length);
  globalThis.crypto.getRandomValues(bytes);
  return bytesToBase64Url(bytes);
}

/** Generates a persistent ECDSA P-256 identity keypair for a host or Android device. */
export async function generateSigningKeyPair(): Promise<SerializedSigningKeyPair> {
  const subtle = getSubtle();
  const pair = await subtle.generateKey(
    { name: 'ECDSA', namedCurve: 'P-256' },
    true,
    ['sign', 'verify'],
  );
  const spki = new Uint8Array(await subtle.exportKey('spki', pair.publicKey));
  const privateKeyJwk = (await subtle.exportKey('jwk', pair.privateKey)) as unknown as PortableJwk;
  return {
    publicKeyB64: bytesToBase64Url(spki),
    privateKeyJwk,
  };
}

export async function signText(privateKeyJwk: PortableJwk, message: string): Promise<string> {
  const subtle = getSubtle();
  const key = await subtle.importKey(
    'jwk',
    privateKeyJwk as never,
    { name: 'ECDSA', namedCurve: 'P-256' },
    false,
    ['sign'],
  );
  const sig = new Uint8Array(
    await subtle.sign(
      { name: 'ECDSA', hash: 'SHA-256' },
      key,
      toArrayBuffer(new TextEncoder().encode(message)),
    ),
  );
  return bytesToBase64Url(sig);
}

export async function verifyTextSignature(
  publicKeyB64: string,
  message: string,
  signatureB64: string,
): Promise<boolean> {
  try {
    const subtle = getSubtle();
    const pubKey = await subtle.importKey(
      'spki',
      toArrayBuffer(base64UrlToBytes(publicKeyB64)),
      { name: 'ECDSA', namedCurve: 'P-256' },
      false,
      ['verify'],
    );
    return await subtle.verify(
      { name: 'ECDSA', hash: 'SHA-256' },
      pubKey,
      toArrayBuffer(base64UrlToBytes(signatureB64)),
      toArrayBuffer(new TextEncoder().encode(message)),
    );
  } catch {
    return false;
  }
}

/** Generates a fresh per-connection ECDH P-256 keypair (Forward Secrecy). */
export async function generateEcdhKeyPair(): Promise<EphemeralEcdhPair> {
  const subtle = getSubtle();
  const keyPair = await subtle.generateKey(
    { name: 'ECDH', namedCurve: 'P-256' },
    true,
    ['deriveBits'],
  );
  const rawPub = new Uint8Array(await subtle.exportKey('raw', keyPair.publicKey));
  return {
    keyPair,
    publicKeyB64: bytesToBase64Url(rawPub),
  };
}

export const REMOTE_HKDF_INFO_C2S = 'buddy-remote-v1:c2s';
export const REMOTE_HKDF_INFO_S2C = 'buddy-remote-v1:s2c';
export const REMOTE_GCM_TAG_BYTES = 16;

/**
 * Derives independent 256-bit AES-GCM keys for client→server (`c2s`) and
 * server→client (`s2c`) traffic from ECDH shared secret + handshake transcript salt.
 */
export async function deriveDirectionalSessionKeys(input: {
  ownPrivateKey: CryptoKey;
  peerPublicKeyB64: string;
  saltText: string;
}): Promise<DirectionalSessionKeys> {
  const subtle = getSubtle();
  const peerKey = await subtle.importKey(
    'raw',
    toArrayBuffer(base64UrlToBytes(input.peerPublicKeyB64)),
    { name: 'ECDH', namedCurve: 'P-256' },
    false,
    [],
  );
  const sharedBits = await subtle.deriveBits(
    { name: 'ECDH', public: peerKey },
    input.ownPrivateKey,
    256,
  );
  const hkdfKey = await subtle.importKey('raw', sharedBits, 'HKDF', false, ['deriveKey']);
  const salt = new TextEncoder().encode(input.saltText);

  const [c2s, s2c] = await Promise.all([
    subtle.deriveKey(
      {
        name: 'HKDF',
        hash: 'SHA-256',
        salt: toArrayBuffer(salt),
        info: toArrayBuffer(new TextEncoder().encode(REMOTE_HKDF_INFO_C2S)),
      },
      hkdfKey,
      { name: 'AES-GCM', length: 256 },
      false,
      ['encrypt', 'decrypt'],
    ),
    subtle.deriveKey(
      {
        name: 'HKDF',
        hash: 'SHA-256',
        salt: toArrayBuffer(salt),
        info: toArrayBuffer(new TextEncoder().encode(REMOTE_HKDF_INFO_S2C)),
      },
      hkdfKey,
      { name: 'AES-GCM', length: 256 },
      false,
      ['encrypt', 'decrypt'],
    ),
  ]);

  return { c2s, s2c };
}

/** Deterministic 12-byte GCM IV: [dirByte(1), 0, 0, 0, seqBigEndian(8)]. */
export function buildNonce(dir: FrameDirection, seq: number): Uint8Array {
  if (!Number.isSafeInteger(seq) || seq < 1) {
    throw new Error(`非法的帧序号：${seq}`);
  }
  const iv = new Uint8Array(12);
  iv[0] = dir === 'c2s' ? 0x01 : 0x02;
  const view = new DataView(iv.buffer);
  view.setBigUint64(4, BigInt(seq), false);
  return iv;
}

/** Builds canonical AES-GCM additional authenticated data binding direction and sequence number. */
export function buildAad(dir: FrameDirection, seq: number): Uint8Array {
  return new TextEncoder().encode(`buddy-enc-v1:${dir}:${seq}`);
}

/** Encodes plaintext and derives deterministic IV/AAD for encrypting an E2EE frame. */
export function prepareEncryptFrameParams(
  dir: FrameDirection,
  seq: number,
  frame: RemoteFrame,
): { iv: Uint8Array; aad: Uint8Array; plaintext: Uint8Array } {
  return {
    iv: buildNonce(dir, seq),
    aad: buildAad(dir, seq),
    plaintext: new TextEncoder().encode(JSON.stringify(frame)),
  };
}

/** Wraps raw AES-GCM output (`ciphertext || tag`) into a wire `EncryptedEnvelope`. */
export function buildEncryptedEnvelope(
  dir: FrameDirection,
  seq: number,
  ciphertext: Uint8Array,
): EncryptedEnvelope {
  return {
    type: 'enc',
    dir,
    seq,
    ctB64: bytesToBase64Url(ciphertext),
  };
}

/** Validates direction/sequence ordering and extracts IV, AAD, and ciphertext bytes for decryption. */
export function prepareDecryptFrameParams(
  expectedDir: FrameDirection,
  expectedMinSeq: number,
  envelope: EncryptedEnvelope,
): { iv: Uint8Array; aad: Uint8Array; ciphertext: Uint8Array } {
  if (envelope.dir !== expectedDir) {
    throw new Error(`密文方向不匹配：期望 ${expectedDir}，收到 ${envelope.dir}`);
  }
  if (!Number.isSafeInteger(envelope.seq) || envelope.seq < expectedMinSeq) {
    throw new Error(`检测到重放或乱序帧：seq=${envelope.seq} < ${expectedMinSeq}`);
  }
  return {
    iv: buildNonce(expectedDir, envelope.seq),
    aad: buildAad(expectedDir, envelope.seq),
    ciphertext: base64UrlToBytes(envelope.ctB64),
  };
}

/** Decodes UTF-8 JSON frame plaintext produced by AES-GCM decryption. */
export function decodeRemoteFramePlaintext(plaintext: Uint8Array | ArrayBuffer): RemoteFrame {
  const bytes = plaintext instanceof Uint8Array ? plaintext : new Uint8Array(plaintext);
  return JSON.parse(new TextDecoder().decode(bytes)) as RemoteFrame;
}

export async function encryptRemoteFrame(
  keys: DirectionalSessionKeys,
  dir: FrameDirection,
  seq: number,
  frame: RemoteFrame,
): Promise<EncryptedEnvelope> {
  const subtle = getSubtle();
  const key = dir === 'c2s' ? keys.c2s : keys.s2c;
  const { iv, aad, plaintext } = prepareEncryptFrameParams(dir, seq, frame);
  const ciphertext = new Uint8Array(
    await subtle.encrypt(
      {
        name: 'AES-GCM',
        iv: toArrayBuffer(iv),
        additionalData: toArrayBuffer(aad),
      },
      key,
      toArrayBuffer(plaintext),
    ),
  );
  return buildEncryptedEnvelope(dir, seq, ciphertext);
}

export async function decryptRemoteFrame(
  keys: DirectionalSessionKeys,
  expectedDir: FrameDirection,
  expectedMinSeq: number,
  envelope: EncryptedEnvelope,
): Promise<RemoteFrame> {
  const { iv, aad, ciphertext } = prepareDecryptFrameParams(expectedDir, expectedMinSeq, envelope);
  const subtle = getSubtle();
  const key = expectedDir === 'c2s' ? keys.c2s : keys.s2c;
  const plaintext = await subtle.decrypt(
    {
      name: 'AES-GCM',
      iv: toArrayBuffer(iv),
      additionalData: toArrayBuffer(aad),
    },
    key,
    toArrayBuffer(ciphertext),
  );
  return decodeRemoteFramePlaintext(plaintext);
}

/** Builds canonical signed transcript for client auth handshake. */
export function buildClientAuthTranscript(input: {
  nonceB64: string;
  hostId: string;
  clientEcdhPub: string;
  hostEcdhPub: string;
}): string {
  return `buddy-auth-client-v1:${input.nonceB64}:${input.hostId}:${input.clientEcdhPub}:${input.hostEcdhPub}`;
}

/** Builds canonical signed transcript for host mutual authentication. */
export function buildHostAuthTranscript(input: {
  nonceB64: string;
  deviceId: string;
  clientEcdhPub: string;
  hostEcdhPub: string;
}): string {
  return `buddy-auth-host-v1:${input.nonceB64}:${input.deviceId}:${input.clientEcdhPub}:${input.hostEcdhPub}`;
}

/** Builds canonical salt for session key derivation. */
export function buildSessionSalt(input: {
  nonceB64: string;
  hostId: string;
  deviceId: string;
  clientEcdhPub: string;
  hostEcdhPub: string;
}): string {
  return `buddy-session-v1:${input.nonceB64}:${input.hostId}:${input.deviceId}:${input.clientEcdhPub}:${input.hostEcdhPub}`;
}

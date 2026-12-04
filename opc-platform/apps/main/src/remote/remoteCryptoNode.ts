import crypto from 'node:crypto';
import {
  REMOTE_GCM_TAG_BYTES,
  REMOTE_HKDF_INFO_C2S,
  REMOTE_HKDF_INFO_S2C,
  base64UrlToBytes,
  buildEncryptedEnvelope,
  decodeRemoteFramePlaintext,
  prepareDecryptFrameParams,
  prepareEncryptFrameParams,
  bytesToBase64Url,
  type EncryptedEnvelope,
  type FrameDirection,
  type RemoteFrame,
} from '@opc/remote-protocol';

/**
 * Node-native E2EE session primitives for the Electron main process.
 *
 * Uses `node:crypto` (`createECDH`, `hkdfSync`, `createCipheriv`/`createDecipheriv`
 * with `aes-256-gcm`) instead of `crypto.subtle` so the Electron host never
 * triggers Node's async `CipherJob<AESCipherTraits>::ToResult` (`errors->Empty()`)
 * assertion on Electron 43 / Node 24.18, while staying byte-for-byte compatible
 * with `@opc/remote-protocol` WebCrypto on mobile clients.
 */

export interface NodeEphemeralEcdhPair {
  ecdh: crypto.ECDH;
  /** Uncompressed 65-byte P-256 point encoded as base64url. */
  publicKeyB64: string;
}

export interface NodeDirectionalSessionKeys {
  c2s: Uint8Array;
  s2c: Uint8Array;
}

/** Generates a fresh ephemeral P-256 ECDH keypair for a single WebSocket connection. */
export function generateNodeEcdhKeyPair(): NodeEphemeralEcdhPair {
  const ecdh = crypto.createECDH('prime256v1');
  ecdh.generateKeys();
  return {
    ecdh,
    publicKeyB64: bytesToBase64Url(new Uint8Array(ecdh.getPublicKey())),
  };
}

/** Derives directional 256-bit AES-GCM keys via P-256 ECDH + HKDF-SHA256. */
export function deriveNodeDirectionalSessionKeys(input: {
  ecdh: crypto.ECDH;
  peerPublicKeyB64: string;
  saltText: string;
}): NodeDirectionalSessionKeys {
  const peerPubBytes = base64UrlToBytes(input.peerPublicKeyB64);
  if (peerPubBytes.byteLength !== 65 || peerPubBytes[0] !== 0x04) {
    throw new Error('非法的对端 ECDH 公钥格式');
  }
  const sharedSecret = input.ecdh.computeSecret(peerPubBytes);
  try {
    const salt = Buffer.from(input.saltText, 'utf8');
    const c2s = new Uint8Array(
      crypto.hkdfSync('sha256', sharedSecret, salt, Buffer.from(REMOTE_HKDF_INFO_C2S, 'utf8'), 32),
    );
    const s2c = new Uint8Array(
      crypto.hkdfSync('sha256', sharedSecret, salt, Buffer.from(REMOTE_HKDF_INFO_S2C, 'utf8'), 32),
    );
    return { c2s, s2c };
  } finally {
    sharedSecret.fill(0);
  }
}

/** Encrypts a remote protocol frame using AES-256-GCM (`ciphertext || 16B tag`). */
export function encryptNodeRemoteFrame(
  keys: NodeDirectionalSessionKeys,
  dir: FrameDirection,
  seq: number,
  frame: RemoteFrame,
): EncryptedEnvelope {
  const key = dir === 'c2s' ? keys.c2s : keys.s2c;
  const { iv, aad, plaintext } = prepareEncryptFrameParams(dir, seq, frame);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv, {
    authTagLength: REMOTE_GCM_TAG_BYTES,
  });
  cipher.setAAD(aad);
  const body = cipher.update(plaintext);
  const tail = cipher.final();
  const tag = cipher.getAuthTag();
  const combined = Buffer.concat([body, tail, tag]);
  return buildEncryptedEnvelope(dir, seq, combined);
}

/** Decrypts and authenticates an `EncryptedEnvelope` produced by WebCrypto or Node AES-256-GCM. */
export function decryptNodeRemoteFrame(
  keys: NodeDirectionalSessionKeys,
  expectedDir: FrameDirection,
  expectedMinSeq: number,
  envelope: EncryptedEnvelope,
): RemoteFrame {
  const { iv, aad, ciphertext } = prepareDecryptFrameParams(expectedDir, expectedMinSeq, envelope);
  if (ciphertext.byteLength < REMOTE_GCM_TAG_BYTES) {
    throw new Error('密文长度非法');
  }
  const splitAt = ciphertext.byteLength - REMOTE_GCM_TAG_BYTES;
  const body = ciphertext.subarray(0, splitAt);
  const authTag = ciphertext.subarray(splitAt);
  const key = expectedDir === 'c2s' ? keys.c2s : keys.s2c;
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv, {
    authTagLength: REMOTE_GCM_TAG_BYTES,
  });
  decipher.setAAD(aad);
  decipher.setAuthTag(authTag);
  const plaintext = Buffer.concat([decipher.update(body), decipher.final()]);
  return decodeRemoteFramePlaintext(plaintext);
}

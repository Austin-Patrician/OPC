import { describe, expect, it } from 'vitest';
import {
  buildClientAuthTranscript,
  buildSessionSalt,
  decryptRemoteFrame,
  deriveDirectionalSessionKeys,
  encryptRemoteFrame,
  generateEcdhKeyPair,
  generateSigningKeyPair,
  randomBytesBase64Url,
  signText,
  verifyTextSignature,
} from './crypto';
import { decodePairingQrUri, encodePairingQrUri, type PairingQrPayload, type RemoteFrame } from './frames';

describe('remote-protocol crypto', () => {
  it('completes mutual ECDSA signing + ECDH AES-GCM roundtrip and blocks tamper/replay', async () => {
    const hostIdentity = await generateSigningKeyPair();
    const clientIdentity = await generateSigningKeyPair();
    const hostEcdh = await generateEcdhKeyPair();
    const clientEcdh = await generateEcdhKeyPair();
    const nonceB64 = randomBytesBase64Url(24);

    const transcript = buildClientAuthTranscript({
      nonceB64,
      hostId: 'host-1',
      clientEcdhPub: clientEcdh.publicKeyB64,
      hostEcdhPub: hostEcdh.publicKeyB64,
    });
    const sig = await signText(clientIdentity.privateKeyJwk, transcript);
    expect(await verifyTextSignature(clientIdentity.publicKeyB64, transcript, sig)).toBe(true);
    expect(await verifyTextSignature(hostIdentity.publicKeyB64, transcript, sig)).toBe(false);
    expect(await verifyTextSignature(clientIdentity.publicKeyB64, `${transcript}!`, sig)).toBe(false);

    const saltText = buildSessionSalt({
      nonceB64,
      hostId: 'host-1',
      deviceId: 'dev-1',
      clientEcdhPub: clientEcdh.publicKeyB64,
      hostEcdhPub: hostEcdh.publicKeyB64,
    });

    const clientKeys = await deriveDirectionalSessionKeys({
      ownPrivateKey: clientEcdh.keyPair.privateKey,
      peerPublicKeyB64: hostEcdh.publicKeyB64,
      saltText,
    });
    const hostKeys = await deriveDirectionalSessionKeys({
      ownPrivateKey: hostEcdh.keyPair.privateKey,
      peerPublicKeyB64: clientEcdh.publicKeyB64,
      saltText,
    });

    const frame: RemoteFrame = {
      type: 'rpc.req',
      id: 'req-1',
      method: 'chat.sendMessage',
      params: { conversationId: 'assistant', text: '你好 Buddy' },
    };
    const enc = await encryptRemoteFrame(clientKeys, 'c2s', 1, frame);
    const dec = await decryptRemoteFrame(hostKeys, 'c2s', 1, enc);
    expect(dec).toEqual(frame);

    // Replay with lower seq must fail
    await expect(decryptRemoteFrame(hostKeys, 'c2s', 2, enc)).rejects.toThrow(/重放|乱序/);
    // Wrong direction must fail
    await expect(decryptRemoteFrame(hostKeys, 's2c', 1, enc)).rejects.toThrow(/方向不匹配/);
    // Tampered ciphertext must fail GCM authentication
    const tampered = { ...enc, ctB64: `${enc.ctB64.slice(0, -2)}AA` };
    await expect(decryptRemoteFrame(hostKeys, 'c2s', 1, tampered)).rejects.toThrow();
  });

  it('round-trips pairing QR URI and rejects malformed payloads', () => {
    const payload: PairingQrPayload = {
      v: 1,
      hostId: 'host-abc',
      hostName: 'Office-PC',
      pairingToken: 'tok-123',
      hostEcdhPub: 'ecdh-pub',
      hostSignPub: 'sign-pub',
      endpoints: [
        { kind: 'lan', url: 'http://192.168.1.20:18790' },
        { kind: 'custom', url: 'https://buddy.example.ts.net' },
      ],
      expiresAt: Date.now() + 60_000,
    };

    const uri = encodePairingQrUri(payload);
    expect(uri.startsWith('buddy-pair://v1?data=')).toBe(true);
    expect(decodePairingQrUri(uri)).toEqual(payload);
    expect(decodePairingQrUri('https://example.com')).toBeNull();
    expect(decodePairingQrUri('buddy-pair://v1?data=not-valid')).toBeNull();
  });
});

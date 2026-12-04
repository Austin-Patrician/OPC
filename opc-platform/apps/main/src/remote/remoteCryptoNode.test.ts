import { describe, expect, it } from 'vitest';
import {
  buildSessionSalt,
  bytesToBase64Url,
  decryptRemoteFrame,
  deriveDirectionalSessionKeys,
  encryptRemoteFrame,
  generateEcdhKeyPair,
  randomBytesBase64Url,
  type RemoteFrame,
} from '@opc/remote-protocol';
import {
  decryptNodeRemoteFrame,
  deriveNodeDirectionalSessionKeys,
  encryptNodeRemoteFrame,
  generateNodeEcdhKeyPair,
} from './remoteCryptoNode';

describe('remoteCryptoNode WebCrypto interop', () => {
  it('interoperates cleanly between node:crypto host and WebCrypto mobile client', async () => {
    const hostEcdh = generateNodeEcdhKeyPair();
    const clientEcdh = await generateEcdhKeyPair();
    const saltText = buildSessionSalt({
      nonceB64: randomBytesBase64Url(24),
      hostId: 'host-node-1',
      deviceId: 'android-dev-1',
      clientEcdhPub: clientEcdh.publicKeyB64,
      hostEcdhPub: hostEcdh.publicKeyB64,
    });

    const hostKeys = deriveNodeDirectionalSessionKeys({
      ecdh: hostEcdh.ecdh,
      peerPublicKeyB64: clientEcdh.publicKeyB64,
      saltText,
    });
    const clientKeys = await deriveDirectionalSessionKeys({
      ownPrivateKey: clientEcdh.keyPair.privateKey,
      peerPublicKeyB64: hostEcdh.publicKeyB64,
      saltText,
    });

    const clientFrame: RemoteFrame = {
      type: 'rpc.req',
      id: 'req-1',
      method: 'chat.sendMessage',
      params: { conversationId: 'assistant', text: '你好 Buddy 👋 E2EE 测试' },
    };
    const encFromClient = await encryptRemoteFrame(clientKeys, 'c2s', 1, clientFrame);
    expect(decryptNodeRemoteFrame(hostKeys, 'c2s', 1, encFromClient)).toEqual(clientFrame);

    const hostFrame: RemoteFrame = {
      type: 'event',
      topic: 'chat:snapshot',
      seq: 1,
      payload: {
        conversations: [{ id: 'assistant', messages: [{ id: 'm1', text: '桌面消息已同步到手机' }] }],
      },
    };
    const encFromHost = encryptNodeRemoteFrame(hostKeys, 's2c', 1, hostFrame);
    await expect(decryptRemoteFrame(clientKeys, 's2c', 1, encFromHost)).resolves.toEqual(hostFrame);
  });

  it('rejects replay, direction mismatch, tampered frames, short ciphertext, and invalid ECDH keys', async () => {
    const hostEcdh = generateNodeEcdhKeyPair();
    const clientEcdh = await generateEcdhKeyPair();
    const saltText = 'salt-validation-v1';

    const hostKeys = deriveNodeDirectionalSessionKeys({
      ecdh: hostEcdh.ecdh,
      peerPublicKeyB64: clientEcdh.publicKeyB64,
      saltText,
    });
    const clientKeys = await deriveDirectionalSessionKeys({
      ownPrivateKey: clientEcdh.keyPair.privateKey,
      peerPublicKeyB64: hostEcdh.publicKeyB64,
      saltText,
    });

    const frame: RemoteFrame = { type: 'ping', ts: 123456 };
    const env = await encryptRemoteFrame(clientKeys, 'c2s', 2, frame);

    expect(() => decryptNodeRemoteFrame(hostKeys, 'c2s', 3, env)).toThrow(/重放|乱序/);
    expect(() => decryptNodeRemoteFrame(hostKeys, 's2c', 2, env)).toThrow(/方向不匹配/);
    expect(() => decryptNodeRemoteFrame(hostKeys, 'c2s', 2, { ...env, seq: 3 })).toThrow();
    expect(() =>
      decryptNodeRemoteFrame(hostKeys, 'c2s', 2, { ...env, ctB64: `${env.ctB64.slice(0, -2)}AA` }),
    ).toThrow();
    expect(() =>
      decryptNodeRemoteFrame(hostKeys, 'c2s', 2, { ...env, ctB64: bytesToBase64Url(new Uint8Array(8)) }),
    ).toThrow(/密文长度非法/);

    expect(() =>
      deriveNodeDirectionalSessionKeys({
        ecdh: hostEcdh.ecdh,
        peerPublicKeyB64: bytesToBase64Url(new Uint8Array(32)),
        saltText,
      }),
    ).toThrow(/ECDH 公钥/);

    const offCurve = new Uint8Array(65);
    offCurve[0] = 0x04;
    expect(() =>
      deriveNodeDirectionalSessionKeys({
        ecdh: hostEcdh.ecdh,
        peerPublicKeyB64: bytesToBase64Url(offCurve),
        saltText,
      }),
    ).toThrow();
  });
});

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import WebSocket from 'ws';
import {
  buildClientAuthTranscript,
  buildSessionSalt,
  decryptRemoteFrame,
  deriveDirectionalSessionKeys,
  encryptRemoteFrame,
  generateEcdhKeyPair,
  generateSigningKeyPair,
  signText,
  type EncryptedEnvelope,
  type RemoteFrame,
  type RemoteWireMessage,
} from '@opc/remote-protocol';
import { openCompanyDatabase } from '../data/companyDatabase';
import { CoreRpcRouter } from './coreRpcRouter';
import { RemoteEventHub } from './eventHub';
import { RemoteDeviceRepository } from './remoteDeviceRepository';
import { RemoteGatewayServer } from './remoteGatewayServer';

const passthroughCipher = {
  encrypt: (plain: string) => Buffer.from(plain, 'utf8'),
  decrypt: (blob: Buffer) => blob.toString('utf8'),
};

describe('RemoteGatewayServer end-to-end E2EE + HTTP', () => {
  const cleanups: Array<() => Promise<void> | void> = [];

  afterEach(async () => {
    while (cleanups.length > 0) {
      await cleanups.pop()?.();
    }
  });

  it('supports QR pairing, mutual auth, E2EE RPC/events, file upload, and instant revocation', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'buddy-remote-test-'));
    cleanups.push(() => fs.rmSync(tmpDir, { recursive: true, force: true }));

    const db = openCompanyDatabase(':memory:');
    cleanups.push(() => { db.close(); });

    const repo = new RemoteDeviceRepository(db, passthroughCipher);
    repo.updateSettings({ enabled: true, allowLan: false, lanPort: 18_790 });
    const eventHub = new RemoteEventHub(0);
    cleanups.push(() => eventHub.dispose());

    const sendMessageSpy = vi.fn();
    const gatewayRef: { current: RemoteGatewayServer | null } = { current: null };
    const rpcRouter = new CoreRpcRouter(
      {
        chat: {
          getSnapshot: () => ({
            agents: [],
            conversations: [{ id: 'assistant', title: 'Buddy', messages: [] }],
            hasOlderMessagesByConversation: {},
            typingByConversation: {},
            activityByConversation: {},
          }),
          ensureAssistant: () => 'assistant',
          sendMessage: sendMessageSpy,
          markRead: vi.fn(),
          loadOlderMessages: vi.fn(),
          searchMessages: vi.fn(),
        } as never,
        work: {
          listTasks: () => [],
          listSubtasks: () => [],
          listTrace: () => [],
          getTask: () => undefined,
          abortActiveThreads: async () => ({ abortedThreads: 0 }),
          abortThread: async () => ({ ok: true }),
          decideThread: () => ({ ok: true, thread: {} }),
          answerFor: async () => ({ ok: true, delivered: 'live' }),
        } as never,
        threads: {
          listThreads: () => [],
          markReportRead: vi.fn(),
          setState: vi.fn(),
        } as never,
        schedules: {
          list: () => [],
          occurrences: () => [],
          create: vi.fn(),
          update: vi.fn(),
          cancel: vi.fn(),
        } as never,
        company: { get: () => ({ companyName: 'Buddy', assistantName: 'Buddy' }) } as never,
        speech: { transcribe: vi.fn(), synthesize: vi.fn() } as never,
        workspaceRoot: tmpDir,
        getAppInfo: () => ({
          name: 'Buddy',
          version: '0.1.0-test',
          platform: 'win32',
          versions: { electron: '0', chrome: '0', node: process.version },
          userDataPath: tmpDir,
        }),
        startGoal: vi.fn(),
        signRemoteAssetPath: (p, dev) => gatewayRef.current!.signRemoteAssetPath(p, dev),
        issueHttpToken: (dev) => gatewayRef.current!.issueHttpTokenForDevice(dev),
        saveUploadedAttachment: (bytes, name, mime) => gatewayRef.current!.saveUploadedAttachment(bytes, name, mime),
      },
      [tmpDir],
    );

    const onPairingRequest = vi.fn();
    const onPairingCompleted = vi.fn();
    const gateway = new RemoteGatewayServer({
      repository: repo,
      rpcRouter,
      eventHub,
      uploadDir: tmpDir,
      appVersion: '0.1.0-test',
      onPairingRequest,
      onPairingCompleted,
    });
    gatewayRef.current = gateway;
    cleanups.push(() => gateway.dispose());

    const port = await gateway.start(0);
    const baseUrl = `http://127.0.0.1:${port}`;

    // 1. Health endpoint
    const healthRes = await fetch(`${baseUrl}/api/health`);
    expect(healthRes.status).toBe(200);
    const health = (await healthRes.json()) as { ok: boolean; version: string };
    expect(health.ok).toBe(true);
    expect(health.version).toBe('0.1.0-test');

    // 2. Create pairing session & pair an Android device
    const pairing = await gateway.createPairingSession();
    const deviceKeyPair = await generateSigningKeyPair();
    const deviceId = 'android-test-1';

    const requestPairing = (credentials: { pairingToken: string } | { manualCode: string }) => fetch(`${baseUrl}/api/pair/request`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        ...credentials,
        deviceId,
        deviceName: 'Xiaomi 15 Test',
        signPubB64: deviceKeyPair.publicKeyB64,
      }),
    });
    const rejectedPairing = await gateway.createPairingSession();
    const pendingRejection = requestPairing({ manualCode: rejectedPairing.manualCode });
    await vi.waitFor(() => expect(onPairingRequest).toHaveBeenCalledTimes(1));
    expect(gateway.rejectPairing(onPairingRequest.mock.calls[0]![0].requestId)).toBe(true);
    expect((await pendingRejection).status).toBe(403);
    expect(onPairingCompleted).not.toHaveBeenCalled();
    expect(repo.getDevice(deviceId)).toBeNull();

    const pendingApproval = requestPairing({ pairingToken: pairing.payload.pairingToken });
    await vi.waitFor(() => expect(onPairingRequest).toHaveBeenCalledTimes(2));
    expect(onPairingCompleted).not.toHaveBeenCalled();
    expect(gateway.approvePairing(onPairingRequest.mock.calls[1]![0].requestId)).toBe(true);
    const pairRes = await pendingApproval;
    expect(pairRes.status).toBe(200);
    const pairJson = (await pairRes.json()) as { ok: boolean; hostId: string };
    expect(pairJson.ok).toBe(true);
    expect(onPairingCompleted).toHaveBeenCalledExactlyOnceWith(pairing.sessionId);
    expect(repo.getDevice(deviceId)?.id).toBe(deviceId);

    // Reusing single-use pairing token must fail with 401
    const replayPair = await fetch(`${baseUrl}/api/pair/request`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        pairingToken: pairing.payload.pairingToken,
        deviceId: 'android-evil',
        deviceName: 'Evil',
        signPubB64: deviceKeyPair.publicKeyB64,
      }),
    });
    expect(replayPair.status).toBe(401);

    // 3. Connect WSS + complete E2EE handshake
    const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`);
    cleanups.push(() => {
      if (ws.readyState === WebSocket.OPEN) ws.close();
    });

    const wireQueue: RemoteWireMessage[] = [];
    const wireWaiters: Array<(msg: RemoteWireMessage) => void> = [];
    ws.on('message', (raw) => {
      const msg = JSON.parse(String(raw)) as RemoteWireMessage;
      const waiter = wireWaiters.shift();
      if (waiter) waiter(msg);
      else wireQueue.push(msg);
    });
    const nextWire = (): Promise<RemoteWireMessage> => {
      if (wireQueue.length > 0) return Promise.resolve(wireQueue.shift()!);
      return new Promise((resolve) => wireWaiters.push(resolve));
    };

    const challenge = await nextWire();
    expect(challenge.type).toBe('auth.challenge');
    if (challenge.type !== 'auth.challenge') throw new Error('expected challenge');

    const clientEcdh = await generateEcdhKeyPair();
    const sig = await signText(
      deviceKeyPair.privateKeyJwk,
      buildClientAuthTranscript({
        nonceB64: challenge.nonceB64,
        hostId: challenge.hostId,
        clientEcdhPub: clientEcdh.publicKeyB64,
        hostEcdhPub: challenge.hostEcdhPub,
      }),
    );
    ws.send(
      JSON.stringify({
        type: 'auth.response',
        deviceId,
        clientEcdhPub: clientEcdh.publicKeyB64,
        signatureB64: sig,
      } satisfies RemoteWireMessage),
    );

    const authOk = await nextWire();
    expect(authOk.type).toBe('auth.ok');
    if (authOk.type !== 'auth.ok') throw new Error('expected auth.ok');

    const keys = await deriveDirectionalSessionKeys({
      ownPrivateKey: clientEcdh.keyPair.privateKey,
      peerPublicKeyB64: challenge.hostEcdhPub,
      saltText: buildSessionSalt({
        nonceB64: challenge.nonceB64,
        hostId: challenge.hostId,
        deviceId,
        clientEcdhPub: clientEcdh.publicKeyB64,
        hostEcdhPub: challenge.hostEcdhPub,
      }),
    });

    // 4. Encrypted RPC call: chat.getSnapshot
    let c2sSeq = 1;
    let s2cMinSeq = 1;
    const req1: RemoteFrame = { type: 'rpc.req', id: 'r1', method: 'chat.getSnapshot' };
    ws.send(JSON.stringify(await encryptRemoteFrame(keys, 'c2s', c2sSeq++, req1)));
    const encRes1 = (await nextWire()) as EncryptedEnvelope;
    const decRes1 = await decryptRemoteFrame(keys, 's2c', s2cMinSeq, encRes1);
    s2cMinSeq = encRes1.seq + 1;
    expect(decRes1.type).toBe('rpc.res');
    if (decRes1.type === 'rpc.res') {
      expect(decRes1.ok).toBe(true);
    }

    // 5. Blocked desktop secret method returns structured RPC error
    const reqBlocked = { type: 'rpc.req', id: 'r2', method: 'models.getKey' } as unknown as RemoteFrame;
    ws.send(JSON.stringify(await encryptRemoteFrame(keys, 'c2s', c2sSeq++, reqBlocked)));
    const encRes2 = (await nextWire()) as EncryptedEnvelope;
    const decRes2 = await decryptRemoteFrame(keys, 's2c', s2cMinSeq, encRes2);
    s2cMinSeq = encRes2.seq + 1;
    expect(decRes2.type === 'rpc.res' && decRes2.ok === false).toBe(true);

    // 6. EventHub broadcasts reach mobile over E2EE
    eventHub.publish('company:changed', null);
    const encEvt = (await nextWire()) as EncryptedEnvelope;
    const decEvt = await decryptRemoteFrame(keys, 's2c', s2cMinSeq, encEvt);
    s2cMinSeq = encEvt.seq + 1;
    expect(decEvt.type).toBe('event');
    if (decEvt.type === 'event') {
      expect(decEvt.topic).toBe('company:changed');
    }

    // 7. Authenticated attachment upload + sendMessage
    const uploadRes = await fetch(`${baseUrl}/api/attachments/upload`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${authOk.httpToken}`,
        'X-File-Name': encodeURIComponent('photo.png'),
        'X-File-Mime': 'image/png',
      },
      body: Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    });
    expect(uploadRes.status).toBe(200);
    const uploadJson = (await uploadRes.json()) as { ok: boolean; attachment: { path: string; name: string; id: string; size: number; source: 'file' } };
    expect(uploadJson.ok).toBe(true);
    expect(fs.existsSync(uploadJson.attachment.path)).toBe(true);

    const reqSend: RemoteFrame = {
      type: 'rpc.req',
      id: 'r3',
      method: 'chat.sendMessage',
      params: { conversationId: 'assistant', text: '看看这张图', attachments: [uploadJson.attachment] },
    };
    ws.send(JSON.stringify(await encryptRemoteFrame(keys, 'c2s', c2sSeq++, reqSend)));
    const encRes3 = (await nextWire()) as EncryptedEnvelope;
    const decRes3 = await decryptRemoteFrame(keys, 's2c', s2cMinSeq, encRes3);
    s2cMinSeq = encRes3.seq + 1;
    expect(decRes3.type === 'rpc.res' && decRes3.ok === true).toBe(true);
    expect(sendMessageSpy).toHaveBeenCalledTimes(1);

    // 7b. Refresh HTTP token and upload attachment over E2EE RPC (Relay fallback)
    const reqRefresh: RemoteFrame = { type: 'rpc.req', id: 'r4', method: 'auth.refreshHttpToken' };
    ws.send(JSON.stringify(await encryptRemoteFrame(keys, 'c2s', c2sSeq++, reqRefresh)));
    const encRes4 = (await nextWire()) as EncryptedEnvelope;
    const decRes4 = await decryptRemoteFrame(keys, 's2c', s2cMinSeq, encRes4);
    s2cMinSeq = encRes4.seq + 1;
    expect(decRes4.type === 'rpc.res' && decRes4.ok).toBe(true);
    const refreshedToken =
      decRes4.type === 'rpc.res' && decRes4.ok
        ? (decRes4.result as { httpToken: string }).httpToken
        : '';
    expect(refreshedToken.length).toBeGreaterThan(10);

    const reqRpcUpload: RemoteFrame = {
      type: 'rpc.req',
      id: 'r5',
      method: 'attachments.upload',
      params: {
        name: 'relay-doc.md',
        mimeType: 'text/markdown',
        dataBase64: Buffer.from('# Relay Doc\n\nOK', 'utf8').toString('base64'),
      },
    };
    ws.send(JSON.stringify(await encryptRemoteFrame(keys, 'c2s', c2sSeq, reqRpcUpload)));
    const encRes5 = (await nextWire()) as EncryptedEnvelope;
    const decRes5 = await decryptRemoteFrame(keys, 's2c', s2cMinSeq, encRes5);
    expect(decRes5.type === 'rpc.res' && decRes5.ok).toBe(true);
    if (decRes5.type === 'rpc.res' && decRes5.ok) {
      const rpcAtt = (decRes5.result as { ok: boolean; attachment: { name: string; path: string; size: number } }).attachment;
      expect(rpcAtt.name).toBe('relay-doc.md');
      expect(rpcAtt.size).toBeGreaterThan(0);
      expect(fs.existsSync(rpcAtt.path)).toBe(true);
    }

    // 8. Transient socket close does NOT invalidate active HTTP upload tokens until revocation
    const tempWsClose = new Promise<void>((resolve) => {
      ws.once('close', () => resolve());
    });
    ws.close(1000, 'android_picker_pause');
    await tempWsClose;

    const uploadAfterClose = await fetch(`${baseUrl}/api/attachments/upload`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${refreshedToken}`,
        'X-File-Name': encodeURIComponent('after-picker.png'),
        'X-File-Mime': 'image/png',
      },
      body: Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    });
    expect(uploadAfterClose.status).toBe(200);

    // 9. Revoking device invalidates all issued HTTP tokens immediately
    await gateway.revokeDevice(deviceId);
    const uploadAfterRevoke = await fetch(`${baseUrl}/api/attachments/upload`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${refreshedToken}`,
        'X-File-Name': encodeURIComponent('revoked.png'),
        'X-File-Mime': 'image/png',
      },
      body: Buffer.from([137, 80, 78, 71]),
    });
    expect(uploadAfterRevoke.status).toBe(401);
  });

  it('negotiates chat:delta streaming, preserves sessions during disconnect grace window, and keeps legacy clients compatible', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'buddy-remote-delta-'));
    cleanups.push(() => fs.rmSync(tmpDir, { recursive: true, force: true }));

    const db = openCompanyDatabase(':memory:');
    cleanups.push(() => { db.close(); });

    const repo = new RemoteDeviceRepository(db, passthroughCipher);
    repo.updateSettings({ enabled: true, allowLan: false, lanPort: 18_791 });
    const eventHub = new RemoteEventHub(0);
    cleanups.push(() => eventHub.dispose());

    const deviceKeyPair = await generateSigningKeyPair();
    const deviceId = 'android-delta-1';
    repo.upsertPairedDevice({
      id: deviceId,
      name: 'Pixel 9',
      signPubB64: deviceKeyPair.publicKeyB64,
      tier: 'standard',
      lastIp: '127.0.0.1',
    });

    const onDeviceDisconnected = vi.fn();
    const rpcRouter = new CoreRpcRouter(
      {
        chat: { getSnapshot: () => ({ agents: [], conversations: [], hasOlderMessagesByConversation: {}, typingByConversation: {}, activityByConversation: {} }) } as never,
        work: {} as never,
        threads: {} as never,
        schedules: {} as never,
        company: {} as never,
        speech: {} as never,
        eventHub,
        workspaceRoot: tmpDir,
        getAppInfo: () => ({ name: 'Buddy', version: '0.2.7', platform: 'darwin' }) as never,
        startGoal: vi.fn() as never,
        signRemoteAssetPath: (p) => p,
      },
      [tmpDir],
    );

    const gateway = new RemoteGatewayServer({
      repository: repo,
      rpcRouter,
      eventHub,
      uploadDir: tmpDir,
      appVersion: '0.2.7',
      deviceDisconnectGraceMs: 120,
      onDeviceDisconnected,
    });
    cleanups.push(() => gateway.dispose());
    const port = await gateway.start(0);

    const openClient = async (offerDelta: boolean) => {
      const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`);
      cleanups.push(() => {
        if (ws.readyState === WebSocket.OPEN) ws.close();
      });
      const wireQueue: RemoteWireMessage[] = [];
      const wireWaiters: Array<(msg: RemoteWireMessage) => void> = [];
      ws.on('message', (raw) => {
        const msg = JSON.parse(String(raw)) as RemoteWireMessage;
        const waiter = wireWaiters.shift();
        if (waiter) waiter(msg);
        else wireQueue.push(msg);
      });
      const nextWire = (): Promise<RemoteWireMessage> => {
        if (wireQueue.length > 0) return Promise.resolve(wireQueue.shift()!);
        return new Promise((resolve) => wireWaiters.push(resolve));
      };
      const challenge = await nextWire();
      if (challenge.type !== 'auth.challenge') throw new Error('expected challenge');
      const clientEcdh = await generateEcdhKeyPair();
      const sig = await signText(
        deviceKeyPair.privateKeyJwk,
        buildClientAuthTranscript({
          nonceB64: challenge.nonceB64,
          hostId: challenge.hostId,
          clientEcdhPub: clientEcdh.publicKeyB64,
          hostEcdhPub: challenge.hostEcdhPub,
        }),
      );
      ws.send(
        JSON.stringify({
          type: 'auth.response',
          deviceId,
          clientEcdhPub: clientEcdh.publicKeyB64,
          signatureB64: sig,
          ...(offerDelta ? { capabilities: { chatDelta: true, snapshotRevision: true, idempotentSend: true } } : {}),
        } satisfies RemoteWireMessage),
      );
      const authOk = await nextWire();
      if (authOk.type !== 'auth.ok') throw new Error('expected auth.ok');
      const keys = await deriveDirectionalSessionKeys({
        ownPrivateKey: clientEcdh.keyPair.privateKey,
        peerPublicKeyB64: challenge.hostEcdhPub,
        saltText: buildSessionSalt({
          nonceB64: challenge.nonceB64,
          hostId: challenge.hostId,
          deviceId,
          clientEcdhPub: clientEcdh.publicKeyB64,
          hostEcdhPub: challenge.hostEcdhPub,
        }),
      });
      let s2cSeq = 1;
      const nextFrame = async (): Promise<RemoteFrame> => {
        const enc = (await nextWire()) as EncryptedEnvelope;
        const frame = await decryptRemoteFrame(keys, 's2c', s2cSeq, enc);
        s2cSeq = enc.seq + 1;
        return frame;
      };
      return { ws, authOk, nextFrame };
    };

    const deltaClient = await openClient(true);
    expect(deltaClient.authOk.capabilities).toEqual({
      chatDelta: true,
      snapshotRevision: true,
      idempotentSend: true,
    });
    expect(deltaClient.authOk.sessionGraceMs).toBe(120);

    // Publish initial snapshot + streaming token tick.
    const snap1 = {
      agents: [],
      conversations: [
        {
          id: 'dm-router',
          title: '助手',
          kind: 'dm',
          memberIds: ['router'],
          lastMessage: '助手: 你好',
          timestamp: '10:00',
          messages: [
            {
              id: 'm1',
              kind: 'text',
              senderId: 'router',
              senderName: '助手',
              timestamp: '10:00',
              text: '你好',
              content: [{ type: 'markdown', text: '你好' }],
              streaming: true,
            },
          ],
        },
      ],
      hasOlderMessagesByConversation: { 'dm-router': false },
      typingByConversation: {},
      activityByConversation: { 'dm-router': { phase: 'typing', updatedAt: 1 } },
    };
    eventHub.publish('chat:snapshot', snap1);
    const evt1 = await deltaClient.nextFrame();
    expect(evt1.type === 'event' && evt1.topic === 'chat:delta').toBe(true);

    const snap2 = {
      ...snap1,
      conversations: [
        {
          ...snap1.conversations[0]!,
          lastMessage: '助手: 你好世界',
          messages: [
            {
              ...snap1.conversations[0]!.messages[0]!,
              text: '你好世界',
              content: [{ type: 'markdown', text: '你好世界' }],
            },
          ],
        },
      ],
    };
    eventHub.publish('chat:snapshot', snap2);
    const evt2 = await deltaClient.nextFrame();
    expect(evt2.type).toBe('event');
    if (evt2.type === 'event') {
      expect(evt2.topic).toBe('chat:delta');
      expect((evt2.payload as { conversation?: { textAppend?: { delta: string } } }).conversation?.textAppend?.delta).toBe('世界');
    }

    // Close deltaClient briefly and reconnect within 120ms grace window -> onDeviceDisconnected must NOT fire!
    deltaClient.ws.close();
    await new Promise((r) => setTimeout(r, 40));
    expect(onDeviceDisconnected).not.toHaveBeenCalled();

    const reconnected = await openClient(false);
    expect(reconnected.authOk.capabilities).toEqual({});
    await new Promise((r) => setTimeout(r, 140));
    expect(onDeviceDisconnected).not.toHaveBeenCalled();

    // Closing the last connection and letting the 120ms grace expire triggers cleanup.
    reconnected.ws.close();
    await vi.waitFor(() => expect(onDeviceDisconnected).toHaveBeenCalledWith(deviceId), { timeout: 600 });
  });
});

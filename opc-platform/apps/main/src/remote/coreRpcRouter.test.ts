import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { CoreRpcRouter } from './coreRpcRouter';
import { RemoteEventHub } from './eventHub';

function makeRouter(speechOverrides: Record<string, unknown> = {}) {
  const emitDeviceEvent = vi.fn();
  const owners = new Map<string, number | string>();
  const speech = {
    startStream: vi.fn(async (ownerId: number | string, _input: unknown, emit: (e: unknown) => void) => {
      owners.set('sess-1', ownerId);
      emit({ sessionId: 'sess-1', type: 'partial', itemId: 's1', text: 'hello' });
      return { ok: true, sessionId: 'sess-1', mode: 'realtime', sampleRate: 16000, model: 'test-asr' };
    }),
    getStreamOwnerId: vi.fn((sessionId: string) => owners.get(sessionId)),
    pushAudio: vi.fn(),
    stopStream: vi.fn(async () => ({ ok: true })),
    cancelStream: vi.fn(),
    ...speechOverrides,
  };

  const router = new CoreRpcRouter(
    {
      chat: {} as never,
      work: {} as never,
      threads: {} as never,
      schedules: {} as never,
      company: {} as never,
      speech: speech as never,
      workspaceRoot: '/tmp',
      getAppInfo: () => ({ name: 'Buddy', version: '0.1.0', platform: 'darwin' }) as never,
      startGoal: vi.fn() as never,
      signRemoteAssetPath: (p) => p,
      issueHttpToken: (dev) => ({ httpToken: `tok-${dev}`, expiresAt: Date.now() + 60_000 }),
      saveUploadedAttachment: (bytes, name, mimeType) => ({
        id: 'att-up-1',
        name,
        path: `/tmp/${name}`,
        size: bytes.length,
        ...(mimeType ? { mimeType } : {}),
        source: 'file',
        availability: 'available',
      }),
      emitDeviceEvent,
    },
    ['/tmp'],
  );

  return { router, speech, emitDeviceEvent };
}

describe('CoreRpcRouter remote speech streaming', () => {
  it('routes speech.startStream events to the owning device and enforces stream ownership', async () => {
    const { router, speech, emitDeviceEvent } = makeRouter();
    const devA = { deviceId: 'dev-a', deviceName: 'Phone A', tier: 'standard' as const };
    const devB = { deviceId: 'dev-b', deviceName: 'Phone B', tier: 'standard' as const };

    const startRes = await router.dispatch('speech.startStream', { language: 'auto' }, devA);
    expect(startRes).toMatchObject({ ok: true, sessionId: 'sess-1', sampleRate: 16000 });
    expect(emitDeviceEvent).toHaveBeenCalledWith('dev-a', 'speech:stream', {
      sessionId: 'sess-1',
      type: 'partial',
      itemId: 's1',
      text: 'hello',
    });

    const pcmB64 = Buffer.from([10, 20, 30, 40]).toString('base64');
    await expect(
      router.dispatch('speech.pushAudio', { sessionId: 'sess-1', pcm16Base64: pcmB64 }, devB),
    ).resolves.toEqual({ ok: false });
    expect(speech.pushAudio).not.toHaveBeenCalled();

    await expect(
      router.dispatch('speech.pushAudio', { sessionId: 'sess-1', pcm16Base64: pcmB64 }, devA),
    ).resolves.toEqual({ ok: true });
    expect(speech.pushAudio).toHaveBeenCalledWith('sess-1', new Uint8Array([10, 20, 30, 40]));

    await expect(router.dispatch('speech.cancelStream', { sessionId: 'sess-1' }, devB)).resolves.toEqual({ ok: true });
    expect(speech.cancelStream).not.toHaveBeenCalled();

    await expect(router.dispatch('speech.stopStream', { sessionId: 'sess-1' }, devA)).resolves.toEqual({ ok: true });
    expect(speech.stopStream).toHaveBeenCalledWith('sess-1');
  });

  it('supports auth.refreshHttpToken, attachments.upload, and chatMedia.read for Relay/WebView fallback', async () => {
    const devA = { deviceId: 'dev-a', deviceName: 'Phone A', tier: 'standard' as const };
    const { router } = makeRouter();

    await expect(router.dispatch('auth.refreshHttpToken', {}, devA)).resolves.toMatchObject({
      httpToken: 'tok-dev-a',
    });

    const uploadRes = await router.dispatch(
      'attachments.upload',
      {
        name: 'note.md',
        mimeType: 'text/markdown',
        dataBase64: Buffer.from('# Hello', 'utf8').toString('base64'),
      },
      devA,
    );
    expect(uploadRes).toMatchObject({
      ok: true,
      attachment: {
        id: 'att-up-1',
        name: 'note.md',
        size: 7,
      },
    });

    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'buddy-media-read-'));
    try {
      const taskRel = path.join('tasks', 't1');
      const mediaFile = path.join(tmpRoot, taskRel, 'out.png');
      fs.mkdirSync(path.dirname(mediaFile), { recursive: true });
      const pngBytes = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
      fs.writeFileSync(mediaFile, pngBytes);

      const mediaRouter = new CoreRpcRouter(
        {
          chat: {} as never,
          work: {
            getTask: (id: string) =>
              id === 't1'
                ? { id: 't1', workspaceRelPath: taskRel, artifacts: [{ id: 'a1', relPath: 'out.png', bytes: pngBytes.length, sha256: 'x' }] }
                : undefined,
          } as never,
          threads: {} as never,
          schedules: {} as never,
          company: {} as never,
          speech: {} as never,
          workspaceRoot: tmpRoot,
          getAppInfo: () => ({ name: 'Buddy', version: '0.1.0', platform: 'darwin' }) as never,
          startGoal: vi.fn() as never,
          signRemoteAssetPath: (p) => p,
        },
        [tmpRoot],
      );

      const readRes = await mediaRouter.dispatch(
        'chatMedia.read',
        { kind: 'image', taskId: 't1', relPath: './out.png' },
        devA,
      );
      expect(readRes).toEqual({
        ok: true,
        mimeType: 'image/png',
        dataUrl: `data:image/png;base64,${pngBytes.toString('base64')}`,
      });

      const docRouter = new CoreRpcRouter(
        {
          chat: {} as never,
          work: {} as never,
          threads: {} as never,
          schedules: {} as never,
          company: {} as never,
          speech: {} as never,
          workspaceRoot: tmpRoot,
          docPreview: {
            resolveProtocolFile: (id: string) =>
              id === 'doc-sess-1' ? { filePath: mediaFile, mimeType: 'image/png' } : undefined,
          } as never,
          getAppInfo: () => ({ name: 'Buddy', version: '0.1.0', platform: 'darwin' }) as never,
          startGoal: vi.fn() as never,
          signRemoteAssetPath: (p) => p,
        },
        [tmpRoot],
      );
      await expect(
        docRouter.dispatch('docPreview.readAsset', { sessionId: 'doc-sess-1' }, devA),
      ).resolves.toEqual({
        ok: true,
        mimeType: 'image/png',
        base64: pngBytes.toString('base64'),
      });
    } finally {
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    }
  });

  it('routes artifacts.delete and artifacts.deleteBatch with validation and trashFile support', async () => {
    const devA = { deviceId: 'dev-a', deviceName: 'Phone A', tier: 'standard' as const };
    const trashArtifactFile = vi.fn(async () => undefined);
    const deleteArtifacts = vi.fn(async (items: ReadonlyArray<{ taskId: string; relPath: string }>) => ({
      ok: true,
      deleted: items.length,
      failed: [],
    }));
    const router = new CoreRpcRouter(
      {
        chat: {} as never,
        work: { deleteArtifacts } as never,
        threads: {} as never,
        schedules: {} as never,
        company: {} as never,
        speech: {} as never,
        workspaceRoot: '/tmp',
        getAppInfo: () => ({ name: 'Buddy', version: '0.1.0', platform: 'darwin' }) as never,
        startGoal: vi.fn() as never,
        signRemoteAssetPath: (p) => p,
        trashArtifactFile,
      },
      ['/tmp'],
    );

    await expect(
      router.dispatch('artifacts.delete', { taskId: 't-1', relPath: 'out/report.pdf' }, devA),
    ).resolves.toEqual({ ok: true, trashed: true });
    expect(deleteArtifacts).toHaveBeenLastCalledWith(
      [{ taskId: 't-1', relPath: 'out/report.pdf' }],
      { trashFile: trashArtifactFile },
    );

    await expect(
      router.dispatch(
        'artifacts.deleteBatch',
        {
          items: [
            { taskId: 't-1', relPath: 'out/a.png' },
            { taskId: 't-2', relPath: 'out/b.pdf' },
          ],
        },
        devA,
      ),
    ).resolves.toEqual({ ok: true, deleted: 2, failed: [] });

    await expect(router.dispatch('artifacts.delete', { taskId: 123 }, devA)).rejects.toThrow(
      'artifacts.delete 参数非法',
    );
    await expect(
      router.dispatch('artifacts.deleteBatch', { items: [{ taskId: 't-1' }] }, devA),
    ).rejects.toThrow('artifacts.deleteBatch 条目格式非法');
  });

  it('deduplicates chat.sendMessage by clientMessageId and serves revision-aware chat.getSnapshot', async () => {
    const devA = { deviceId: 'dev-a', deviceName: 'Phone A', tier: 'standard' as const };
    const devB = { deviceId: 'dev-b', deviceName: 'Phone B', tier: 'standard' as const };
    const eventHub = new RemoteEventHub(0);
    const sendMessage = vi.fn();

    let snapshot = {
      agents: [],
      conversations: [
        {
          id: 'dm-router',
          title: '助手',
          kind: 'dm',
          memberIds: ['router'],
          lastMessage: '你好',
          timestamp: '10:00',
          messages: [
            { id: 'm1', kind: 'text', senderId: 'router', senderName: '助手', timestamp: '10:00', text: '你好' },
          ],
        },
      ],
      hasOlderMessagesByConversation: { 'dm-router': false },
      typingByConversation: {},
      activityByConversation: { 'dm-router': { phase: 'idle', updatedAt: 1 } },
    };

    const router = new CoreRpcRouter(
      {
        chat: {
          getSnapshot: () => snapshot,
          ensureAssistant: () => 'dm-router',
          sendMessage,
        } as never,
        work: {} as never,
        threads: {} as never,
        schedules: {} as never,
        company: {} as never,
        speech: {} as never,
        eventHub,
        workspaceRoot: '/tmp',
        getAppInfo: () => ({ name: 'Buddy', version: '0.1.0', platform: 'darwin' }) as never,
        startGoal: vi.fn() as never,
        signRemoteAssetPath: (p) => p,
      },
      ['/tmp'],
    );

    // 1. Idempotent chat.sendMessage per device
    await expect(
      router.dispatch(
        'chat.sendMessage',
        { conversationId: 'dm-router', text: '帮我查天气', clientMessageId: 'cmsg-1' },
        devA,
      ),
    ).resolves.toEqual({ ok: true });
    await expect(
      router.dispatch(
        'chat.sendMessage',
        { conversationId: 'dm-router', text: '帮我查天气', clientMessageId: 'cmsg-1' },
        devA,
      ),
    ).resolves.toEqual({ ok: true, deduplicated: true });
    // Another device using the same id string is scoped independently.
    await expect(
      router.dispatch(
        'chat.sendMessage',
        { conversationId: 'dm-router', text: '帮我查天气', clientMessageId: 'cmsg-1' },
        devB,
      ),
    ).resolves.toEqual({ ok: true });
    expect(sendMessage).toHaveBeenCalledTimes(2);

    // 2. Revision-aware chat.getSnapshot: full -> unchanged -> deltas
    eventHub.publish('chat:snapshot', snapshot);
    const fullRes = (await router.dispatch('chat.getSnapshot', { knownRev: 0 }, devA)) as {
      mode: string;
      rev: number;
      snapshot?: unknown;
    };
    expect(fullRes.mode).toBe('full');
    expect(fullRes.rev).toBe(1);

    const unchangedRes = (await router.dispatch('chat.getSnapshot', { knownRev: fullRes.rev }, devA)) as {
      mode: string;
      rev: number;
    };
    expect(unchangedRes).toEqual({ mode: 'unchanged', rev: 1 });

    // Append a streaming delta while phone is roaming.
    snapshot = {
      ...snapshot,
      conversations: [
        {
          ...snapshot.conversations[0]!,
          lastMessage: '助手: 你好世界',
          messages: [
            {
              ...snapshot.conversations[0]!.messages[0]!,
              text: '你好世界',
            },
          ],
        },
      ],
    };
    eventHub.publish('chat:snapshot', snapshot);

    const deltaRes = (await router.dispatch('chat.getSnapshot', { knownRev: 1 }, devA)) as {
      mode: string;
      rev: number;
      deltas?: Array<{ conversation?: { textAppend?: { delta: string } } }>;
    };
    expect(deltaRes.mode).toBe('deltas');
    expect(deltaRes.rev).toBe(2);
    expect(deltaRes.deltas?.[0]?.conversation?.textAppend?.delta).toBe('世界');

    // Legacy call without `knownRev` still returns plain ChatSnapshot.
    const legacy = await router.dispatch('chat.getSnapshot', {}, devA);
    expect(legacy).toEqual(snapshot);
    eventHub.dispose();
  });

  it('dispatches chat.toggleReaction for paired mobile clients as user actor', async () => {
    const devA = { deviceId: 'dev-a', deviceName: 'Phone A', tier: 'standard' as const };
    const toggleReaction = vi.fn(() => ({ ok: true, action: 'added' as const, emoji: '👌' }));
    const router = new CoreRpcRouter(
      {
        chat: {
          ensureAssistant: () => 'dm-router',
          toggleReaction,
        } as never,
        work: {} as never,
        threads: {} as never,
        schedules: {} as never,
        company: {} as never,
        speech: {} as never,
        workspaceRoot: '/tmp',
        getAppInfo: () => ({ name: 'Buddy', version: '0.1.0', platform: 'darwin' }) as never,
        startGoal: vi.fn() as never,
        signRemoteAssetPath: (p) => p,
      },
      ['/tmp'],
    );

    const res = await router.dispatch(
      'chat.toggleReaction',
      { conversationId: 'dm-router', messageId: 'msg-1', emoji: '👌' },
      devA,
    );
    expect(res).toEqual({ ok: true, action: 'added', emoji: '👌' });
    expect(toggleReaction).toHaveBeenCalledWith({
      conversationId: 'dm-router',
      messageId: 'msg-1',
      emoji: '👌',
      actor: 'user',
      mode: 'toggle',
    });

    await expect(
      router.dispatch('chat.toggleReaction', { conversationId: 'dm-router', messageId: '', emoji: '👌' }, devA),
    ).rejects.toThrow('表情表态参数无效');
  });
});

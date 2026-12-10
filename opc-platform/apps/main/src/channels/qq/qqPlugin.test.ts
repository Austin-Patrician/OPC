import Database from 'better-sqlite3';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ChannelStore } from '../store';
import type { ChannelInboundMessage } from '../types';
import { QQPlugin } from './qqPlugin';

const testCipher = {
  encrypt: (plain: string) => Buffer.from(`enc:${plain}`, 'utf8'),
  decrypt: (buf: Buffer) => {
    const raw = buf.toString('utf8');
    return raw.startsWith('enc:') ? raw.slice(4) : raw;
  },
};

function makeInMemoryDb(): Database.Database {
  const db = new Database(':memory:');
  db.exec(`
    CREATE TABLE app_setting (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL,
      updated_at INTEGER NOT NULL
    );
  `);
  return db;
}

describe('QQPlugin', () => {
  const dbs: Database.Database[] = [];

  afterEach(() => {
    while (dbs.length) {
      dbs.pop()?.close();
    }
    vi.restoreAllMocks();
  });

  it('deduplicates inbound C2C and Group @ events and tracks passive reply msg_seq', async () => {
    const db = makeInMemoryDb();
    dbs.push(db);
    const store = new ChannelStore(db, testCipher);
    store.updateQQConfig({
      enabled: true,
      appId: '102030',
      appSecret: 'secret_123',
      markdownEnabled: true,
    });

    const plugin = new QQPlugin(store);
    const received: ChannelInboundMessage[] = [];
    const sendMock = vi.fn().mockResolvedValue({ id: 'out_1' });

    // Inject context and mocked QQApi without opening a live socket.
    Object.assign(plugin, {
      ctx: {
        onInboundMessage: async (msg: ChannelInboundMessage) => {
          received.push(msg);
        },
        getAttachmentsDir: () => 'C:\\temp\\qq-att',
        onStatusChange: () => undefined,
      },
      api: {
        sendMessage: sendMock,
        uploadAndSendMedia: vi.fn(),
        downloadAttachment: vi.fn(),
      },
    });

    await plugin.handleDispatchEvent('C2C_MESSAGE_CREATE', {
      id: 'c2c_msg_1',
      content: '你好 Buddy',
      timestamp: '2026-12-10T05:00:00Z',
      author: { user_openid: 'user_open_1', username: 'Alice' },
    });
    // Duplicate messageId must be ignored.
    await plugin.handleDispatchEvent('C2C_MESSAGE_CREATE', {
      id: 'c2c_msg_1',
      content: '你好 Buddy',
      author: { user_openid: 'user_open_1' },
    });

    await plugin.handleDispatchEvent('GROUP_AT_MESSAGE_CREATE', {
      id: 'grp_msg_1',
      content: '<@!999> 帮我看一下日志',
      group_openid: 'grp_open_9',
      author: { member_openid: 'member_open_2' },
    });

    expect(received).toHaveLength(2);
    expect(received[0]).toMatchObject({
      channelId: 'qq',
      chatKind: 'p2p',
      chatId: 'user_open_1',
      senderId: 'user_open_1',
      senderName: 'Alice',
      text: '你好 Buddy',
      replyTarget: {
        adapterId: 'qq',
        source: 'im',
        address: 'qq:dm:user_open_1',
        messageId: 'c2c_msg_1',
      },
    });
    expect(received[1]).toMatchObject({
      channelId: 'qq',
      chatKind: 'group',
      chatId: 'grp_open_9',
      senderId: 'member_open_2',
      text: '帮我看一下日志',
      replyTarget: {
        address: 'qq:group:grp_open_9',
        messageId: 'grp_msg_1',
      },
    });

    // Passive replies increment msg_seq up to C2C cap (4), then fall back without msg_id.
    for (let i = 0; i < 5; i += 1) {
      await plugin.sendMessage({
        address: 'qq:dm:user_open_1',
        text: `第 ${i + 1} 段`,
        replyToMessageId: 'c2c_msg_1',
      });
    }

    expect(sendMock).toHaveBeenCalledTimes(5);
    expect(sendMock.mock.calls[0]?.[1]).toMatchObject({ msgId: 'c2c_msg_1', msgSeq: 1 });
    expect(sendMock.mock.calls[3]?.[1]).toMatchObject({ msgId: 'c2c_msg_1', msgSeq: 4 });
    expect(sendMock.mock.calls[4]?.[1]).not.toHaveProperty('msgId');
  });

  it('returns clear error when testConnection lacks credentials', async () => {
    const db = makeInMemoryDb();
    dbs.push(db);
    const store = new ChannelStore(db, testCipher);
    const plugin = new QQPlugin(store);

    const res = await plugin.testConnection({});
    expect(res.ok).toBe(false);
    expect(res.error).toContain('AppID');
  });
});

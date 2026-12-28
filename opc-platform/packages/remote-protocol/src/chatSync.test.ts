import { describe, expect, it } from 'vitest';
import {
  applyChatDelta,
  computeChatDelta,
  type SyncableChatSnapshot,
  type SyncableConversation,
  type SyncableMessage,
} from './chatSync';

interface TestMessage extends SyncableMessage {
  kind?: string;
  senderId?: string;
  senderName?: string;
  timestamp?: string;
}

function makeSnapshot(
  messages: TestMessage[],
  overrides: Partial<SyncableChatSnapshot<TestMessage>> = {},
  convOverrides: Partial<SyncableConversation<TestMessage>> = {},
): SyncableChatSnapshot<TestMessage> {
  const latest = messages.at(-1);
  return {
    agents: [],
    conversations: [
      {
        id: 'dm-router',
        lastMessage: latest ? `${latest.senderName ?? '助手'}: ${latest.text ?? ''}` : '还没有对话',
        timestamp: latest?.timestamp ? String(latest.timestamp) : '10:00',
        messages,
        ...convOverrides,
      },
    ],
    hasOlderMessagesByConversation: { 'dm-router': false },
    typingByConversation: {},
    activityByConversation: { 'dm-router': { phase: 'idle', updatedAt: 1000 } },
    ...overrides,
  };
}

describe('@opc/remote-protocol chatSync delta engine', () => {
  it('emits ultra-compact textAppend deltas during AI streaming and round-trips identically', () => {
    // Seed 99 historical messages (~50 KB snapshot) + 1 active streaming message.
    const history: TestMessage[] = Array.from({ length: 99 }, (_, i) => ({
      id: `hist-${i}`,
      kind: 'text',
      senderId: i % 2 === 0 ? 'user' : 'router',
      senderName: i % 2 === 0 ? '我' : '助手',
      timestamp: '09:00',
      text: `历史消息内容 #${i} `.repeat(20),
    }));
    const streamStart: TestMessage = {
      id: 'stream-1',
      kind: 'text',
      senderId: 'router',
      senderName: '助手',
      timestamp: '10:01',
      text: '你好，',
      content: [{ type: 'markdown', text: '你好，' }],
      streaming: true,
    };
    const prev = makeSnapshot([...history, streamStart], {
      activityByConversation: { 'dm-router': { phase: 'typing', updatedAt: 2000 } },
    });

    const fullText = '你好，这是流式新增的一小段文字。';
    const streamNext: TestMessage = {
      ...streamStart,
      text: fullText,
      content: [{ type: 'markdown', text: fullText }],
      streaming: true,
    };
    const next = makeSnapshot([...history, streamNext], {
      activityByConversation: prev.activityByConversation,
    });

    const delta = computeChatDelta(prev, next, 10, 11);
    expect(delta).not.toBeNull();
    expect(delta?.conversation?.textAppend).toEqual({
      messageId: 'stream-1',
      delta: '这是流式新增的一小段文字。',
      syncMarkdownContent: true,
      appendLastMessage: true,
    });
    expect(delta?.conversation?.upsertedMessages).toBeUndefined();
    expect(delta?.conversation?.lastMessage).toBeUndefined();

    // Verify wire size drops from ~50 KB full snapshot to < 250 bytes.
    const encoder = new TextEncoder();
    const fullBytes = encoder.encode(JSON.stringify(next)).byteLength;
    const deltaBytes = encoder.encode(JSON.stringify(delta)).byteLength;
    expect(fullBytes).toBeGreaterThan(25_000);
    expect(deltaBytes).toBeLessThan(260);

    const applied = applyChatDelta(prev, delta!);
    expect(applied).toEqual(next);

    // Finish stream (`streaming: true -> false` with no extra text) also uses compact textAppend.
    const finishedMsg: TestMessage = { ...streamNext, streaming: false };
    const finishedSnap = makeSnapshot([...history, finishedMsg], {
      activityByConversation: { 'dm-router': { phase: 'completed', updatedAt: 3000 } },
    });
    const finishDelta = computeChatDelta(next, finishedSnap, 11, 12);
    expect(finishDelta?.conversation?.textAppend).toEqual({
      messageId: 'stream-1',
      delta: '',
      streaming: false,
    });
    expect(applyChatDelta(next, finishDelta!)).toEqual(finishedSnap);
  });

  it('emits pure activity deltas without touching conversation messages', () => {
    const msgs: TestMessage[] = [
      { id: 'm1', kind: 'text', senderId: 'user', senderName: '我', timestamp: '10:00', text: 'hi' },
    ];
    const prev = makeSnapshot(msgs, {
      activityByConversation: { 'dm-router': { phase: 'thinking', updatedAt: 1 } },
    });
    const next = makeSnapshot(msgs, {
      conversations: prev.conversations,
      activityByConversation: { 'dm-router': { phase: 'working', updatedAt: 2, toolName: 'web_search' } },
    });

    const delta = computeChatDelta(prev, next, 1, 2);
    expect(delta).toEqual({
      baseRev: 1,
      rev: 2,
      activityPatch: { 'dm-router': { phase: 'working', updatedAt: 2, toolName: 'web_search' } },
    });
    expect(applyChatDelta(prev, delta!)).toEqual(next);
  });

  it('handles rolling head trim while preserving client-prepended older history when preserveHead is true', () => {
    const m1: TestMessage = { id: 'm1', text: 'one', timestamp: '10:01', senderName: '我' };
    const m2: TestMessage = { id: 'm2', text: 'two', timestamp: '10:02', senderName: '助手' };
    const m3: TestMessage = { id: 'm3', text: 'three', timestamp: '10:03', senderName: '我' };
    const prev = makeSnapshot([m1, m2]);
    const next = makeSnapshot([m2, m3], {
      hasOlderMessagesByConversation: { 'dm-router': true },
    });

    const delta = computeChatDelta(prev, next, 4, 5);
    expect(delta?.conversation?.trimmedHeadCount).toBe(1);
    expect(delta?.conversation?.upsertedMessages).toEqual([m3]);
    expect(applyChatDelta(prev, delta!)).toEqual(next);

    // Client with prepended older history keeps `m0` and `m1` intact when `preserveHead` is true.
    const m0: TestMessage = { id: 'm0', text: 'older', timestamp: '09:50', senderName: '我' };
    const clientWithOlder = makeSnapshot([m0, m1, m2]);
    const preserved = applyChatDelta(clientWithOlder, delta!, { preserveHead: true });
    expect(preserved?.conversations[0]?.messages.map((m) => m.id)).toEqual(['m0', 'm1', 'm2', 'm3']);
  });

  it('falls back to null on conversation clear and when target textAppend message is missing', () => {
    const m1: TestMessage = { id: 'm1', text: 'hello', timestamp: '10:01', senderName: '我' };
    const prev = makeSnapshot([m1]);
    const cleared = makeSnapshot([]);
    expect(computeChatDelta(prev, cleared, 1, 2)).toBeNull();

    // Missing target message in applyChatDelta safely returns null so client triggers full resync.
    const badDelta = {
      baseRev: 1,
      rev: 2,
      conversation: {
        conversationId: 'dm-router',
        textAppend: { messageId: 'nonexistent', delta: 'abc' },
      },
    };
    expect(applyChatDelta(prev, badDelta)).toBeNull();
  });

  it('syncs message reaction updates via incremental upsertedMessages delta', () => {
    type ReactableMsg = TestMessage & {
      reactions?: Array<{ emoji: string; actor: string; createdAt: number }>;
    };
    const baseMsg: ReactableMsg = {
      id: 'm1',
      text: '帮我整理下文档',
      timestamp: '10:01',
      senderName: '我',
    };
    const reactedMsg: ReactableMsg = {
      ...baseMsg,
      reactions: [{ emoji: '🫡', actor: 'router', createdAt: 1700000000000 }],
    };
    const prev = makeSnapshot([baseMsg]);
    const next = makeSnapshot([reactedMsg]);

    const delta = computeChatDelta(prev, next, 1, 2);
    expect(delta).not.toBeNull();
    expect(delta?.conversation?.textAppend).toBeUndefined();
    expect(delta?.conversation?.upsertedMessages).toEqual([reactedMsg]);
    expect(applyChatDelta(prev, delta!)).toEqual(next);
  });
});

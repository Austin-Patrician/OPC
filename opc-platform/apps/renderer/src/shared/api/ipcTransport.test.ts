import { describe, expect, it, vi } from 'vitest';
import type { ChatSnapshot, ChatStreamDelta, OpcBridge } from '@opc/shared/ipc';
import {
  computeAdaptiveRevealCount,
  IpcChatTransport,
  type StreamFrameScheduler,
} from './ipcTransport';

function makeSnapshot(text: string, streaming = true): ChatSnapshot {
  return {
    agents: [
      {
        id: 'router',
        name: '助手',
        role: '调度',
        level: 'L1',
        departmentId: 'core',
        model: 'default',
        status: 'online',
        skills: [],
        briefMd: '',
      },
    ],
    conversations: [
      {
        id: 'conv-1',
        title: '助手',
        kind: 'dm',
        memberIds: ['router'],
        lastMessage: `助手: ${text}`,
        timestamp: '10:00',
        messages: [
          {
            id: 'm-user',
            kind: 'text',
            senderId: 'user',
            senderName: '我',
            timestamp: '10:00',
            text: '你好',
          },
          {
            id: 'm-stream',
            kind: 'text',
            senderId: 'router',
            senderName: '助手',
            timestamp: '10:00',
            text,
            content: [{ type: 'markdown', text }],
            streaming,
          },
        ],
      },
    ],
    hasOlderMessagesByConversation: {},
    typingByConversation: {},
    activityByConversation: {},
  };
}

function createFakeScheduler() {
  let nextId = 1;
  let hidden = false;
  const callbacks = new Map<number, () => void>();
  const scheduler: StreamFrameScheduler = {
    request(cb) {
      const id = nextId++;
      callbacks.set(id, cb);
      return id;
    },
    cancel(id) {
      callbacks.delete(id);
    },
    isHidden() {
      return hidden;
    },
  };
  return {
    scheduler,
    setHidden(value: boolean) {
      hidden = value;
    },
    pendingCount: () => callbacks.size,
    flushOneFrame() {
      const entries = [...callbacks.entries()];
      callbacks.clear();
      for (const [, cb] of entries) cb();
    },
  };
}

function createMockBridge() {
  let snapshotHandler: ((s: ChatSnapshot) => void) | null = null;
  let deltaHandler: ((d: ChatStreamDelta) => void) | null = null;
  const bridge = {
    chat: {
      onSnapshot: (fn: (s: ChatSnapshot) => void) => {
        snapshotHandler = fn;
        return () => {
          snapshotHandler = null;
        };
      },
      onStreamDelta: (fn: (d: ChatStreamDelta) => void) => {
        deltaHandler = fn;
        return () => {
          deltaHandler = null;
        };
      },
      getSnapshot: () => new Promise<ChatSnapshot>(() => undefined),
      loadOlderMessages: vi.fn(),
      searchMessages: vi.fn(),
      sendMessage: vi.fn(),
      toggleReaction: vi.fn(),
      markRead: vi.fn(),
    },
  } as unknown as OpcBridge;

  return {
    bridge,
    pushSnapshot: (s: ChatSnapshot) => snapshotHandler?.(s),
    pushDelta: (d: ChatStreamDelta) => deltaHandler?.(d),
  };
}

describe('computeAdaptiveRevealCount', () => {
  it('flushes small token arrivals immediately with zero delay', () => {
    expect(computeAdaptiveRevealCount('a')).toBe(1);
    expect(computeAdaptiveRevealCount('你好呀')).toBe(3);
    expect(computeAdaptiveRevealCount('abcd')).toBe(4);
  });

  it('smoothly paces large bursts and never splits UTF-16 surrogate pairs (emojis)', () => {
    expect(computeAdaptiveRevealCount('a'.repeat(30))).toBe(10);
    // 4 ASCII chars + 1 emoji (2 UTF-16 units) + 6 ASCII chars = 12 UTF-16 units -> ceil(12/3)=4.
    // Put high surrogate right at index 3 (4th code unit) so count=4 would split the emoji:
    const tricky = `abc😀${'x'.repeat(8)}`; // length 13, ceil(13/3)=5; use length 12 where index 3 is high surrogate:
    const boundary = `abc😀${'x'.repeat(7)}`; // length 12, ceil(12/3)=4 -> charCodeAt(3) is 0xD83D!
    const reveal = computeAdaptiveRevealCount(boundary);
    expect(reveal).toBe(5);
    expect(boundary.slice(0, reveal)).toBe('abc😀');
    expect(tricky.slice(0, computeAdaptiveRevealCount(tricky))).toBe('abc😀');
  });
});

describe('IpcChatTransport', () => {
  it('coalesces streaming deltas per rAF, paces bursts smoothly, and preserves settled message refs', () => {
    const { bridge, pushSnapshot, pushDelta } = createMockBridge();
    const fakeRaf = createFakeScheduler();
    const transport = new IpcChatTransport(bridge, fakeRaf.scheduler);
    const updates: string[] = [];
    transport.subscribe(() => {
      updates.push(transport.getSnapshot().conversations[0]?.messages[1]?.text ?? '');
    });

    pushSnapshot(makeSnapshot('你'));
    const settledUserMsgBefore = transport.getSnapshot().conversations[0]!.messages[0]!;
    const agentsBefore = transport.getSnapshot().agents;

    // Two bursts arrive inside the same frame -> coalesced into one rAF queue
    pushDelta({ conversationId: 'conv-1', messageId: 'm-stream', delta: '好，这是一段' });
    pushDelta({ conversationId: 'conv-1', messageId: 'm-stream', delta: '较长的模型突发输出内容。' });
    expect(updates).toEqual(['你']);
    expect(fakeRaf.pendingCount()).toBe(1);

    // First frame reveals a smooth slice (not the whole burst in one jump)
    fakeRaf.flushOneFrame();
    expect(updates.length).toBe(2);
    expect(updates[1]!.length).toBeGreaterThan(1);
    expect(updates[1]!.length).toBeLessThan('你好，这是一段较长的模型突发输出内容。'.length);
    // Settled message & agents references stay identical (zero churn)
    expect(transport.getSnapshot().conversations[0]!.messages[0]).toBe(settledUserMsgBefore);
    expect(transport.getSnapshot().agents).toBe(agentsBefore);

    // Drain remaining frames until queue finishes
    let safety = 0;
    while (fakeRaf.pendingCount() > 0 && safety < 20) {
      fakeRaf.flushOneFrame();
      safety += 1;
    }
    expect(updates.at(-1)).toBe('你好，这是一段较长的模型突发输出内容。');
    expect(safety).toBeLessThanOrEqual(8);

    // Authoritative finish snapshot cancels any buffered work and keeps settled refs
    pushDelta({ conversationId: 'conv-1', messageId: 'm-stream', delta: '尾' });
    pushSnapshot(makeSnapshot('你好，这是一段较长的模型突发输出内容。尾', false));
    expect(fakeRaf.pendingCount()).toBe(0);
    expect(transport.getSnapshot().conversations[0]!.messages[0]).toBe(settledUserMsgBefore);
    expect(transport.getSnapshot().conversations[0]!.messages[1]!.streaming).toBe(false);

    transport.dispose();
  });

  it('flushes immediately when document is hidden so background tabs never stall', () => {
    const { bridge, pushSnapshot, pushDelta } = createMockBridge();
    const fakeRaf = createFakeScheduler();
    fakeRaf.setHidden(true);
    const transport = new IpcChatTransport(bridge, fakeRaf.scheduler);

    pushSnapshot(makeSnapshot('A'));
    pushDelta({ conversationId: 'conv-1', messageId: 'm-stream', delta: 'BCDEFGHIJK' });
    expect(fakeRaf.pendingCount()).toBe(0);
    expect(transport.getSnapshot().conversations[0]?.messages[1]?.text).toBe('ABCDEFGHIJK');
    transport.dispose();
  });
});

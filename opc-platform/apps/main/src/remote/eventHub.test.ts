import { describe, expect, it, vi } from 'vitest';
import type { SyncableChatSnapshot } from '@opc/remote-protocol';
import { RemoteEventHub, type ChatHubUpdate } from './eventHub';

function makeSnapshot(text: string): SyncableChatSnapshot {
  return {
    agents: [],
    conversations: [
      {
        id: 'conv-1',
        lastMessage: `助手: ${text}`,
        timestamp: '10:00',
        messages: [
          {
            id: 'msg-1',
            text,
            content: [{ type: 'markdown', text }],
            streaming: true,
          },
        ],
      },
    ],
    hasOlderMessagesByConversation: {},
    typingByConversation: {},
    activityByConversation: {},
  };
}

describe('RemoteEventHub streaming interest gating', () => {
  it('skips streaming diffing and notifications when no mobile clients have streaming interest', () => {
    const hub = new RemoteEventHub(0);
    const updates: ChatHubUpdate[] = [];
    hub.subscribeChatUpdates((update) => updates.push(update));

    hub.setStreamingInterest(false);
    expect(hub.hasStreamingInterest()).toBe(false);

    const s1 = makeSnapshot('A');
    const s2 = makeSnapshot('AB');
    hub.publish('chat:snapshot', s1);
    hub.publishStreamSnapshot(s2);

    expect(updates).toHaveLength(0);
    // Structural snapshots still bump chatRev monotonically so newly connected clients sync cleanly.
    expect(hub.getChatRevision()).toBe(1);
    expect(hub.getChatSyncSince(0, s2).mode).toBe('full');
  });

  it('computes and emits incremental deltas when streaming interest is enabled', () => {
    vi.useFakeTimers();
    try {
      const hub = new RemoteEventHub(90);
      const updates: ChatHubUpdate[] = [];
      hub.subscribeChatUpdates((update) => updates.push(update));

      hub.setStreamingInterest(true);
      hub.publish('chat:snapshot', makeSnapshot('A'));
      hub.publishStreamSnapshot(makeSnapshot('AB'));
      hub.publishStreamSnapshot(makeSnapshot('ABC'));
      expect(updates).toHaveLength(1);

      vi.advanceTimersByTime(100);
      expect(updates).toHaveLength(2);
      expect(updates[1]?.delta).not.toBeNull();
      hub.dispose();
    } finally {
      vi.useRealTimers();
    }
  });
});

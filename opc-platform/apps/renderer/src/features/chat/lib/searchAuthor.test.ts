import { describe, expect, it } from 'vitest';
import { resolveSearchMessageAuthor } from './searchAuthor';

describe('resolveSearchMessageAuthor', () => {
  it('uses live assistant nickname instead of stored hardcoded name', () => {
    expect(
      resolveSearchMessageAuthor({
        message: { senderId: 'router', senderName: '助手' },
        currentUserName: 'Austin',
        currentAssistantName: '小宝',
        userAvatar: 'data:image/png;base64,abc',
        systemLabel: '系统消息',
      }),
    ).toEqual({
      isAssistant: true,
      displayName: '小宝',
      avatarUrl: undefined,
    });
  });

  it('applies personal userName and live userAvatar to local user messages', () => {
    expect(
      resolveSearchMessageAuthor({
        message: { senderId: 'user', senderName: '我', senderAvatarUrl: undefined },
        currentUserName: 'Austin',
        currentAssistantName: 'Buddy',
        userAvatar: 'data:image/png;base64,user-avatar',
        systemLabel: '系统消息',
      }),
    ).toEqual({
      isAssistant: false,
      displayName: 'Austin',
      avatarUrl: 'data:image/png;base64,user-avatar',
    });
  });

  it('preserves external p2p sender label while applying local userAvatar', () => {
    expect(
      resolveSearchMessageAuthor({
        message: {
          senderId: 'user',
          senderName: '外部消息',
          channelMeta: {
            chatKind: 'p2p',
            senderName: '飞书手机端',
            direction: 'inbound',
          },
        },
        currentUserName: 'Austin',
        currentAssistantName: 'Buddy',
        userAvatar: 'data:image/png;base64,me',
        systemLabel: '系统消息',
      }),
    ).toEqual({
      isAssistant: false,
      displayName: '飞书手机端',
      avatarUrl: 'data:image/png;base64,me',
    });
  });

  it('avoids overriding external group participant avatar with local userAvatar', () => {
    expect(
      resolveSearchMessageAuthor({
        message: {
          senderId: 'user',
          senderName: 'Alice',
          channelMeta: {
            chatKind: 'group',
            senderName: 'Alice',
            direction: 'inbound',
          },
        },
        currentUserName: 'Austin',
        currentAssistantName: 'Buddy',
        userAvatar: 'data:image/png;base64,me',
        systemLabel: '系统消息',
      }),
    ).toEqual({
      isAssistant: false,
      displayName: 'Alice',
      avatarUrl: undefined,
    });
  });

  it('falls back to systemLabel when stored senderName is empty', () => {
    expect(
      resolveSearchMessageAuthor({
        message: { senderId: 'system', senderName: '' },
        currentUserName: 'Austin',
        currentAssistantName: 'Buddy',
        systemLabel: '系统消息',
      }),
    ).toEqual({
      isAssistant: false,
      displayName: '系统消息',
      avatarUrl: undefined,
    });
  });
});

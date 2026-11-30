export interface SearchAuthorMessage {
  senderId: string;
  senderName: string;
  senderAvatarUrl?: string;
  channelMeta?: {
    chatKind: 'p2p' | 'group';
    senderName?: string;
    direction: 'inbound' | 'outbound';
  };
}

export interface SearchAuthorInput {
  message: SearchAuthorMessage;
  currentUserName: string;
  currentAssistantName: string;
  userAvatar?: string;
  systemLabel: string;
}

export interface SearchAuthorMeta {
  isAssistant: boolean;
  displayName: string;
  avatarUrl?: string;
}

/**
 * Resolves live display name and avatar for a search result row so changes in
 * personal preferences immediately reflect across historical messages.
 */
export function resolveSearchMessageAuthor({
  message,
  currentUserName,
  currentAssistantName,
  userAvatar,
  systemLabel,
}: SearchAuthorInput): SearchAuthorMeta {
  if (message.senderId === 'router') {
    return {
      isAssistant: true,
      displayName: currentAssistantName,
      avatarUrl: message.senderAvatarUrl || undefined,
    };
  }
  if (message.senderId === 'user') {
    const channelSender = message.channelMeta?.senderName?.trim();
    const isGroupInbound =
      message.channelMeta?.direction === 'inbound' &&
      message.channelMeta?.chatKind === 'group' &&
      Boolean(channelSender);
    return {
      isAssistant: false,
      displayName: channelSender || currentUserName,
      avatarUrl:
        (isGroupInbound ? message.senderAvatarUrl : userAvatar || message.senderAvatarUrl) ||
        undefined,
    };
  }
  return {
    isAssistant: false,
    displayName: message.senderName || systemLabel,
    avatarUrl: message.senderAvatarUrl || undefined,
  };
}

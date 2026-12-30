import type {
  Agent,
  ChatAttachmentRef,
  ChatContentBlock,
  Conversation,
  Message,
  MessageInlineQuote,
  MessageQuoteMeta,
  MessageReaction,
} from '@opc/shared/domain';
import type { ChatSnapshot, ChatStreamDelta } from '@opc/shared/ipc';

function areAttachmentsEqual(
  a?: readonly ChatAttachmentRef[],
  b?: readonly ChatAttachmentRef[],
): boolean {
  if (a === b) return true;
  if (!a || !b) return !a?.length && !b?.length;
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    const left = a[i]!;
    const right = b[i]!;
    if (
      left.id !== right.id ||
      left.name !== right.name ||
      left.size !== right.size ||
      left.availability !== right.availability
    ) {
      return false;
    }
  }
  return true;
}

function deepEqualRecordValue(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (a === null || b === null || typeof a !== 'object' || typeof b !== 'object') {
    return false;
  }
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
    for (let i = 0; i < a.length; i += 1) {
      if (!deepEqualRecordValue(a[i], b[i])) return false;
    }
    return true;
  }
  const left = a as Record<string, unknown>;
  const right = b as Record<string, unknown>;
  const leftKeys = Object.keys(left);
  const rightKeys = Object.keys(right);
  if (leftKeys.length !== rightKeys.length) return false;
  for (let i = 0; i < leftKeys.length; i += 1) {
    const key = leftKeys[i]!;
    if (!Object.prototype.hasOwnProperty.call(right, key)) return false;
    if (!deepEqualRecordValue(left[key], right[key])) return false;
  }
  return true;
}

function areContentBlocksEqual(
  a?: readonly ChatContentBlock[],
  b?: readonly ChatContentBlock[],
): boolean {
  if (a === b) return true;
  if (!a || !b) return !a?.length && !b?.length;
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    const left = a[i]!;
    const right = b[i]!;
    if (left === right) continue;
    if (left.type !== right.type) return false;
    if (left.type === 'markdown' && right.type === 'markdown') {
      if (left.text !== right.text) return false;
      continue;
    }
    if (!deepEqualRecordValue(left, right)) return false;
  }
  return true;
}

function areReactionsEqual(
  a?: readonly MessageReaction[],
  b?: readonly MessageReaction[],
): boolean {
  if (a === b) return true;
  if (!a || !b) return !a?.length && !b?.length;
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    const left = a[i]!;
    const right = b[i]!;
    if (
      left.emoji !== right.emoji ||
      left.actor !== right.actor ||
      left.createdAt !== right.createdAt
    ) {
      return false;
    }
  }
  return true;
}

function areQuoteMetaEqual(a?: MessageQuoteMeta, b?: MessageQuoteMeta): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  return (
    a.actor === b.actor &&
    a.sourceLabel === b.sourceLabel &&
    a.messageId === b.messageId
  );
}

function areInlineQuotesEqual(
  a?: readonly MessageInlineQuote[],
  b?: readonly MessageInlineQuote[],
): boolean {
  if (a === b) return true;
  if (!a || !b) return !a?.length && !b?.length;
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    const left = a[i]!;
    const right = b[i]!;
    if (
      left.start !== right.start ||
      left.end !== right.end ||
      left.text !== right.text ||
      left.actor !== right.actor ||
      left.sourceLabel !== right.sourceLabel ||
      left.messageId !== right.messageId
    ) {
      return false;
    }
  }
  return true;
}

export function areMessagesEqual(a: Message, b: Message): boolean {
  if (a === b) return true;
  return (
    a.id === b.id &&
    a.kind === b.kind &&
    a.senderId === b.senderId &&
    a.senderName === b.senderName &&
    a.senderRole === b.senderRole &&
    a.senderAvatarUrl === b.senderAvatarUrl &&
    a.timestamp === b.timestamp &&
    a.timeHeader === b.timeHeader &&
    a.text === b.text &&
    a.streaming === b.streaming &&
    areAttachmentsEqual(a.attachments, b.attachments) &&
    areContentBlocksEqual(a.content, b.content) &&
    areReactionsEqual(a.reactions, b.reactions) &&
    areQuoteMetaEqual(a.quoteMeta, b.quoteMeta) &&
    areInlineQuotesEqual(a.inlineQuotes, b.inlineQuotes)
  );
}

function areAgentsEqual(a: readonly Agent[], b: readonly Agent[]): boolean {
  if (a === b) return true;
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    const left = a[i]!;
    const right = b[i]!;
    if (
      left.id !== right.id ||
      left.name !== right.name ||
      left.role !== right.role ||
      left.avatarUrl !== right.avatarUrl
    ) {
      return false;
    }
  }
  return true;
}

function preserveConversationReferences(
  previous: Conversation | undefined,
  incoming: Conversation,
): Conversation {
  if (!previous) return incoming;
  const prevById = new Map(previous.messages.map((message) => [message.id, message]));
  let messagesChanged = previous.messages.length !== incoming.messages.length;
  const nextMessages = incoming.messages.map((message, index) => {
    const existing = prevById.get(message.id);
    if (existing && areMessagesEqual(existing, message)) {
      if (!messagesChanged && previous.messages[index] !== existing) {
        messagesChanged = true;
      }
      return existing;
    }
    messagesChanged = true;
    return message;
  });
  const stableMessages = messagesChanged ? nextMessages : previous.messages;
  if (
    stableMessages === previous.messages &&
    previous.title === incoming.title &&
    previous.lastMessage === incoming.lastMessage &&
    previous.timestamp === incoming.timestamp &&
    previous.unreadCount === incoming.unreadCount &&
    previous.status === incoming.status
  ) {
    return previous;
  }
  return { ...incoming, messages: stableMessages };
}

/**
 * Reuses unchanged `Agent`, `Conversation`, and `Message` object identities
 * across structured-cloned Electron IPC `chat:snapshot` deliveries.
 */
export function preserveSnapshotReferences(
  previous: ChatSnapshot,
  incoming: ChatSnapshot,
): ChatSnapshot {
  if (previous === incoming) return incoming;
  const agents = areAgentsEqual(previous.agents, incoming.agents)
    ? previous.agents
    : incoming.agents;
  const prevConvById = new Map(previous.conversations.map((conv) => [conv.id, conv]));
  let conversationsChanged = previous.conversations.length !== incoming.conversations.length;
  const nextConversations = incoming.conversations.map((conv, index) => {
    const stabilized = preserveConversationReferences(prevConvById.get(conv.id), conv);
    if (!conversationsChanged && previous.conversations[index] !== stabilized) {
      conversationsChanged = true;
    }
    return stabilized;
  });
  return {
    ...incoming,
    agents,
    conversations: conversationsChanged ? nextConversations : previous.conversations,
  };
}

/**
 * O(1) targeted structural-sharing patch for an incremental `chat:stream` delta.
 * Preserves every untouched conversation, agent, and historical message reference.
 */
export function applyStreamDeltaToSnapshot(
  snapshot: ChatSnapshot,
  event: ChatStreamDelta,
): ChatSnapshot {
  if (!event.delta) return snapshot;
  const convIndex = snapshot.conversations.findIndex(
    (conversation) => conversation.id === event.conversationId,
  );
  if (convIndex < 0) return snapshot;
  const conversation = snapshot.conversations[convIndex]!;
  // Streaming message is almost always the tail item — check the end first.
  let msgIndex = conversation.messages.length - 1;
  if (msgIndex < 0 || conversation.messages[msgIndex]!.id !== event.messageId) {
    msgIndex = conversation.messages.findIndex((message) => message.id === event.messageId);
  }
  if (msgIndex < 0) return snapshot;

  const target = conversation.messages[msgIndex]!;
  const nextText = event.replace ? event.delta : `${target.text ?? ''}${event.delta}`;
  if (nextText === target.text && target.streaming === true) {
    return snapshot;
  }

  const nextMessage: Message = {
    ...target,
    text: nextText,
    content: [{ type: 'markdown', text: nextText }],
    streaming: true,
  };
  const nextMessages = conversation.messages.slice();
  nextMessages[msgIndex] = nextMessage;
  const nextConversations = snapshot.conversations.slice();
  nextConversations[convIndex] = {
    ...conversation,
    messages: nextMessages,
  };
  return {
    ...snapshot,
    conversations: nextConversations,
  };
}

/**
 * Fast O(N) pointer check for the hot streaming case where only the tail
 * message changed and every preceding message reference is already identical.
 */
export function isTailOnlyReferenceUpdate(
  base: readonly Message[],
  incoming: readonly Message[],
): boolean {
  const len = incoming.length;
  if (base.length !== len || len === 0) return false;
  if (base[len - 1]!.id !== incoming[len - 1]!.id) return false;
  for (let i = 0; i < len - 1; i += 1) {
    if (base[i] !== incoming[i]) return false;
  }
  return true;
}

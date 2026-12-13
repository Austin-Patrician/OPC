/**
 * Transport-agnostic incremental chat synchronization primitives shared between
 * Buddy Desktop (`RemoteEventHub` / `RemoteGatewayServer`) and Buddy Mobile
 * (`RemoteContext`).
 *
 * Design goals:
 * - Zero dependency on `@opc/shared` (structural typing over `ChatSnapshot`).
 * - O(1) wire payloads during AI token streaming (`textAppend`: ~130 bytes/tick
 *   instead of re-broadcasting a 100-message 150 KB full snapshot).
 * - Exact round-trip fidelity: whenever a mutation is too complex (conversation
 *   reset/clear, structural reorder, >5 modified messages), returns `null` so
 *   callers fall back seamlessly to a full `chat:snapshot`.
 */

export interface SyncableMessage {
  id: string;
  text?: string;
  content?: ReadonlyArray<{ type: string; text?: string }>;
  streaming?: boolean;
}

export interface SyncableConversation<M extends SyncableMessage = SyncableMessage> {
  id: string;
  lastMessage: string;
  timestamp: string;
  unreadCount?: number;
  status?: string;
  statusChangedAt?: number;
  turnCount?: number;
  archivedAt?: number;
  messages: M[];
}

export interface SyncableChatSnapshot<
  M extends SyncableMessage = SyncableMessage,
  C extends SyncableConversation<M> = SyncableConversation<M>,
> {
  agents: readonly unknown[];
  conversations: C[];
  hasOlderMessagesByConversation: Readonly<Record<string, boolean>>;
  typingByConversation: Readonly<Record<string, readonly string[]>>;
  activityByConversation: Readonly<Record<string, unknown>>;
}

export interface ChatTextAppendPatch {
  messageId: string;
  /** Newly appended UTF-16 suffix for `message.text`. */
  delta: string;
  /** True when `message.content` mirrors `[{ type: 'markdown', text }]`. */
  syncMarkdownContent?: boolean;
  /** Optional updated `streaming` flag (e.g. `true` -> `false` on finish). */
  streaming?: boolean;
  /** True when `conversation.lastMessage` also grew by the exact same suffix. */
  appendLastMessage?: boolean;
}

export interface ChatConversationPatch<M extends SyncableMessage = SyncableMessage> {
  conversationId: string;
  /** Number of oldest messages trimmed from the head of the server page window. */
  trimmedHeadCount?: number;
  /** Message IDs removed from the conversation (e.g. cancelled transient stream or resolved card). */
  removedMessageIds?: string[];
  /** Messages appended or replaced in place (matched by `id`). */
  upsertedMessages?: M[];
  /** Ultra-compact streaming text append for the active tail message. */
  textAppend?: ChatTextAppendPatch;
  /** Explicit conversation metadata fields only included when changed. */
  lastMessage?: string;
  timestamp?: string;
  unreadCount?: number | null;
  status?: string | null;
  statusChangedAt?: number | null;
  turnCount?: number | null;
  archivedAt?: number | null;
}

export interface ChatDeltaPayload<
  M extends SyncableMessage = SyncableMessage,
  S extends SyncableChatSnapshot = SyncableChatSnapshot,
> {
  baseRev: number;
  rev: number;
  /** Present when structural changes (e.g. conversation clear/reset) require replacing the snapshot atomically with a new rev. */
  fullSnapshot?: S;
  conversation?: ChatConversationPatch<M>;
  activityPatch?: Readonly<Record<string, unknown | null>>;
  typingPatch?: Readonly<Record<string, readonly string[] | null>>;
  hasOlderPatch?: Readonly<Record<string, boolean | null>>;
}

export interface ChatFullSnapshotPayload<
  S extends SyncableChatSnapshot = SyncableChatSnapshot,
> {
  rev: number;
  snapshot: S;
}

export type ChatSnapshotSyncResponse<
  S extends SyncableChatSnapshot = SyncableChatSnapshot,
  M extends SyncableMessage = SyncableMessage,
> =
  | { mode: 'unchanged'; rev: number }
  | { mode: 'deltas'; rev: number; deltas: ChatDeltaPayload<M, S>[] }
  | { mode: 'full'; rev: number; snapshot: S };

const MAX_UPSERTED_MESSAGES_PER_DELTA = 5;

function shallowRecordDiff<T>(
  prev: Readonly<Record<string, T>>,
  next: Readonly<Record<string, T>>,
  isEqual: (a: T | undefined, b: T | undefined) => boolean,
): Record<string, T | null> | undefined {
  if (prev === next) return undefined;
  let patch: Record<string, T | null> | undefined;
  const keys = new Set([...Object.keys(prev), ...Object.keys(next)]);
  for (const key of keys) {
    const hadNext = Object.prototype.hasOwnProperty.call(next, key);
    const prevVal = prev[key];
    const nextVal = next[key];
    if (!hadNext) {
      if (Object.prototype.hasOwnProperty.call(prev, key)) {
        patch ??= {};
        patch[key] = null;
      }
      continue;
    }
    if (!Object.prototype.hasOwnProperty.call(prev, key) || !isEqual(prevVal, nextVal)) {
      patch ??= {};
      patch[key] = nextVal!;
    }
  }
  return patch;
}

function shallowEqualValue(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) {
    return false;
  }
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
    for (let i = 0; i < a.length; i += 1) {
      if (!Object.is(a[i], b[i])) return false;
    }
    return true;
  }
  const recA = a as Record<string, unknown>;
  const recB = b as Record<string, unknown>;
  const keysA = Object.keys(recA);
  const keysB = Object.keys(recB);
  if (keysA.length !== keysB.length) return false;
  for (const k of keysA) {
    if (!Object.prototype.hasOwnProperty.call(recB, k) || !Object.is(recA[k], recB[k])) {
      return false;
    }
  }
  return true;
}

function isSingleMarkdownMirror(msg: SyncableMessage): boolean {
  const blocks = msg.content;
  if (!Array.isArray(blocks) || blocks.length !== 1) return false;
  const only = blocks[0];
  if (!only) return false;
  return (
    only.type === 'markdown' &&
    typeof only.text === 'string' &&
    only.text === (msg.text ?? '') &&
    Object.keys(only).length === 2
  );
}

function tryBuildTextAppendPatch<M extends SyncableMessage>(
  prevMsg: M,
  nextMsg: M,
  prevConv: SyncableConversation<M>,
  nextConv: SyncableConversation<M>,
): ChatTextAppendPatch | null {
  if (prevMsg.id !== nextMsg.id) return null;
  if (typeof prevMsg.text !== 'string' || typeof nextMsg.text !== 'string') return null;
  if (!nextMsg.text.startsWith(prevMsg.text)) return null;

  const delta = nextMsg.text.slice(prevMsg.text.length);
  const streamingChanged = prevMsg.streaming !== nextMsg.streaming;
  if (delta.length === 0 && !streamingChanged) return null;

  // Verify every other property on the message besides `text`, `content`, and `streaming` is identical.
  const prevRec = prevMsg as unknown as Record<string, unknown>;
  const nextRec = nextMsg as unknown as Record<string, unknown>;
  const allKeys = new Set([...Object.keys(prevRec), ...Object.keys(nextRec)]);
  for (const key of allKeys) {
    if (key === 'text' || key === 'content' || key === 'streaming') continue;
    if (!Object.is(prevRec[key], nextRec[key])) {
      return null;
    }
  }

  let syncMarkdownContent = false;
  if (prevMsg.content !== nextMsg.content) {
    if (nextMsg.content === undefined && prevMsg.content === undefined) {
      syncMarkdownContent = false;
    } else if (isSingleMarkdownMirror(nextMsg) && (prevMsg.content === undefined || isSingleMarkdownMirror(prevMsg))) {
      syncMarkdownContent = true;
    } else {
      return null;
    }
  }

  const appendLastMessage =
    delta.length > 0 &&
    prevConv.lastMessage !== nextConv.lastMessage &&
    nextConv.lastMessage === `${prevConv.lastMessage}${delta}`;

  return {
    messageId: nextMsg.id,
    delta,
    ...(syncMarkdownContent ? { syncMarkdownContent: true } : {}),
    ...(streamingChanged ? { streaming: Boolean(nextMsg.streaming) } : {}),
    ...(appendLastMessage ? { appendLastMessage: true } : {}),
  };
}

function diffConversation<M extends SyncableMessage>(
  prevConv: SyncableConversation<M>,
  nextConv: SyncableConversation<M>,
): ChatConversationPatch<M> | null {
  // Bail out to full snapshot if non-patchable structural conversation fields changed.
  const STRUCTURAL_KEYS = ['title', 'kind', 'avatarUrl', 'lastMessageHighlight', 'muted', 'departmentId', 'memberIds', 'primaryAgentId'];
  const prevConvRec = prevConv as unknown as Record<string, unknown>;
  const nextConvRec = nextConv as unknown as Record<string, unknown>;
  for (const key of STRUCTURAL_KEYS) {
    if (!shallowEqualValue(prevConvRec[key], nextConvRec[key])) return null;
  }

  const patch: ChatConversationPatch<M> = { conversationId: nextConv.id };
  let hasAnyChange = false;

  const prevMsgs = prevConv.messages;
  const nextMsgs = nextConv.messages;
  let usedTextAppend = false;

  if (prevMsgs !== nextMsgs) {
    // Fast path 1: same length with aligned head & only 1..5 messages updated in place (streaming tick / finish).
    if (
      prevMsgs.length > 0 &&
      prevMsgs.length === nextMsgs.length &&
      prevMsgs[0]!.id === nextMsgs[0]!.id
    ) {
      let diffCount = 0;
      let diffIdx = -1;
      for (let i = 0; i < nextMsgs.length; i += 1) {
        if (prevMsgs[i] !== nextMsgs[i]) {
          diffCount += 1;
          diffIdx = i;
          if (diffCount > MAX_UPSERTED_MESSAGES_PER_DELTA) return null;
        }
      }
      if (diffCount === 1 && diffIdx === nextMsgs.length - 1) {
        const textAppend = tryBuildTextAppendPatch(prevMsgs[diffIdx]!, nextMsgs[diffIdx]!, prevConv, nextConv);
        if (textAppend) {
          patch.textAppend = textAppend;
          usedTextAppend = true;
          hasAnyChange = true;
        }
      }
      if (!usedTextAppend && diffCount > 0) {
        const upserted: M[] = [];
        for (let i = 0; i < nextMsgs.length; i += 1) {
          if (prevMsgs[i] !== nextMsgs[i]) {
            if (prevMsgs[i]!.id !== nextMsgs[i]!.id) return null;
            upserted.push(nextMsgs[i]!);
          }
        }
        patch.upsertedMessages = upserted;
        hasAnyChange = true;
      }
    } else if (nextMsgs.length === 0 && prevMsgs.length > 0) {
      // Conversation cleared — full snapshot is tiny and clearer.
      return null;
    } else {
      // General bounded diff: supports head trimming (rolling 100-msg page window),
      // tail append, in-place updates, and single/few removals while preserving order.
      let trimmedHeadCount = 0;
      if (prevMsgs.length > 0 && nextMsgs.length > 0) {
        const firstNextId = nextMsgs[0]!.id;
        const matchIdx = prevMsgs.findIndex((m) => m.id === firstNextId);
        if (matchIdx > 0) {
          trimmedHeadCount = matchIdx;
        }
      }
      const prevSlice = trimmedHeadCount > 0 ? prevMsgs.slice(trimmedHeadCount) : prevMsgs;
      const nextIdSet = new Set(nextMsgs.map((m) => m.id));
      const prevById = new Map<string, M>();
      for (const m of prevSlice) prevById.set(m.id, m);

      const removedIds: string[] = [];
      const remainingPrevOrder: string[] = [];
      for (const m of prevSlice) {
        if (!nextIdSet.has(m.id)) {
          removedIds.push(m.id);
        } else {
          remainingPrevOrder.push(m.id);
        }
      }

      // Existing surviving messages must preserve relative order, and new messages must appear at the tail.
      let orderIdx = 0;
      const upserted: M[] = [];
      let sawNewTail = false;
      for (const msg of nextMsgs) {
        const old = prevById.get(msg.id);
        if (old) {
          if (sawNewTail) return null; // Mid-list insertion -> fall back to full snapshot
          if (remainingPrevOrder[orderIdx] !== msg.id) return null; // Reordered -> full snapshot
          orderIdx += 1;
          if (old !== msg) upserted.push(msg);
        } else {
          sawNewTail = true;
          upserted.push(msg);
        }
      }
      if (orderIdx !== remainingPrevOrder.length) return null;
      if (upserted.length > MAX_UPSERTED_MESSAGES_PER_DELTA || removedIds.length > MAX_UPSERTED_MESSAGES_PER_DELTA) {
        return null;
      }
      if (trimmedHeadCount > 0) {
        patch.trimmedHeadCount = trimmedHeadCount;
        hasAnyChange = true;
      }
      if (removedIds.length > 0) {
        patch.removedMessageIds = removedIds;
        hasAnyChange = true;
      }
      if (upserted.length > 0) {
        patch.upsertedMessages = upserted;
        hasAnyChange = true;
      }
    }
  }

  // Metadata fields
  if (prevConv.lastMessage !== nextConv.lastMessage && !patch.textAppend?.appendLastMessage) {
    patch.lastMessage = nextConv.lastMessage;
    hasAnyChange = true;
  }
  if (prevConv.timestamp !== nextConv.timestamp) {
    patch.timestamp = nextConv.timestamp;
    hasAnyChange = true;
  }
  if (prevConv.unreadCount !== nextConv.unreadCount) {
    patch.unreadCount = nextConv.unreadCount ?? null;
    hasAnyChange = true;
  }
  if (prevConv.status !== nextConv.status) {
    patch.status = (nextConv.status as string | undefined) ?? null;
    hasAnyChange = true;
  }
  if (prevConv.statusChangedAt !== nextConv.statusChangedAt) {
    patch.statusChangedAt = (nextConv.statusChangedAt as number | undefined) ?? null;
    hasAnyChange = true;
  }
  if (prevConv.turnCount !== nextConv.turnCount) {
    patch.turnCount = (nextConv.turnCount as number | undefined) ?? null;
    hasAnyChange = true;
  }
  if (prevConv.archivedAt !== nextConv.archivedAt) {
    patch.archivedAt = (nextConv.archivedAt as number | undefined) ?? null;
    hasAnyChange = true;
  }

  return hasAnyChange ? patch : null;
}

/**
 * Computes a minimal incremental delta between `prev` and `next` snapshots.
 * Returns `null` when structural changes make a full snapshot safer or smaller.
 */
export function computeChatDelta<
  M extends SyncableMessage,
  C extends SyncableConversation<M>,
  S extends SyncableChatSnapshot<M, C>,
>(prev: S, next: S, baseRev: number, rev: number): ChatDeltaPayload<M> | null {
  if (prev.agents !== next.agents && !shallowEqualValue(prev.agents, next.agents)) {
    return null;
  }
  if (prev.conversations.length !== next.conversations.length) {
    return null;
  }

  let changedConvIdx = -1;
  for (let i = 0; i < next.conversations.length; i += 1) {
    if (prev.conversations[i]!.id !== next.conversations[i]!.id) {
      return null;
    }
    if (prev.conversations[i] !== next.conversations[i]) {
      if (changedConvIdx !== -1) return null; // More than 1 conversation changed -> full snapshot
      changedConvIdx = i;
    }
  }

  let conversationPatch: ChatConversationPatch<M> | undefined;
  if (changedConvIdx !== -1) {
    const computed = diffConversation(prev.conversations[changedConvIdx]!, next.conversations[changedConvIdx]!);
    if (!computed) return null;
    conversationPatch = computed;
  }

  const activityPatch = shallowRecordDiff(
    prev.activityByConversation,
    next.activityByConversation,
    shallowEqualValue,
  );
  const typingPatch = shallowRecordDiff(
    prev.typingByConversation,
    next.typingByConversation,
    shallowEqualValue,
  );
  const hasOlderPatch = shallowRecordDiff(
    prev.hasOlderMessagesByConversation,
    next.hasOlderMessagesByConversation,
    Object.is,
  );

  if (!conversationPatch && !activityPatch && !typingPatch && !hasOlderPatch) {
    return { baseRev, rev };
  }

  return {
    baseRev,
    rev,
    ...(conversationPatch ? { conversation: conversationPatch } : {}),
    ...(activityPatch ? { activityPatch } : {}),
    ...(typingPatch ? { typingPatch } : {}),
    ...(hasOlderPatch ? { hasOlderPatch } : {}),
  };
}

function applyRecordPatch<T>(
  base: Readonly<Record<string, T>>,
  patch: Readonly<Record<string, T | null>> | undefined,
): Record<string, T> {
  if (!patch) return base as Record<string, T>;
  const next: Record<string, T> = { ...base };
  for (const [key, val] of Object.entries(patch)) {
    if (val === null) {
      delete next[key];
    } else {
      next[key] = val;
    }
  }
  return next;
}

/**
 * Applies a `ChatDeltaPayload` onto a client snapshot.
 * Returns `null` if the target conversation/message is missing so the client
 * can immediately fall back to a full `chat.getSnapshot` sync.
 */
export function applyChatDelta<
  M extends SyncableMessage,
  C extends SyncableConversation<M>,
  S extends SyncableChatSnapshot<M, C>,
>(current: S, delta: ChatDeltaPayload<M, S>, options?: { preserveHead?: boolean }): S | null {
  if (delta.fullSnapshot) {
    return delta.fullSnapshot;
  }
  let nextConversations = current.conversations;

  if (delta.conversation) {
    const patch = delta.conversation;
    const convIdx = current.conversations.findIndex((c) => c.id === patch.conversationId);
    if (convIdx === -1) return null;

    const prevConv = current.conversations[convIdx]!;
    let nextMessages = prevConv.messages;
    let nextLastMessage = prevConv.lastMessage;

    if (patch.textAppend) {
      const { messageId, delta: suffix, syncMarkdownContent, streaming, appendLastMessage } = patch.textAppend;
      const msgIdx = prevConv.messages.findIndex((m) => m.id === messageId);
      if (msgIdx === -1) return null;
      const prevMsg = prevConv.messages[msgIdx]!;
      const nextText = `${prevMsg.text ?? ''}${suffix}`;
      const updatedMsg: M = {
        ...prevMsg,
        text: nextText,
        ...(syncMarkdownContent ? { content: [{ type: 'markdown', text: nextText }] } : {}),
        ...(streaming !== undefined ? { streaming } : {}),
      };
      nextMessages = prevConv.messages.slice();
      nextMessages[msgIdx] = updatedMsg;
      if (appendLastMessage) {
        nextLastMessage = `${prevConv.lastMessage}${suffix}`;
      }
    } else if (
      (patch.trimmedHeadCount && patch.trimmedHeadCount > 0) ||
      (patch.removedMessageIds && patch.removedMessageIds.length > 0) ||
      (patch.upsertedMessages && patch.upsertedMessages.length > 0)
    ) {
      let working = prevConv.messages.slice();
      // Preserve any client-prepended older history beyond server page size:
      // only drop the trimmed entries if no extra prepended messages exist, or let caller handle prepended cache cleanly.
      if (!options?.preserveHead && patch.trimmedHeadCount && patch.trimmedHeadCount > 0) {
        if (working.length >= patch.trimmedHeadCount) {
          working = working.slice(patch.trimmedHeadCount);
        }
      }
      if (patch.removedMessageIds && patch.removedMessageIds.length > 0) {
        const removeSet = new Set(patch.removedMessageIds);
        working = working.filter((m) => !removeSet.has(m.id));
      }
      if (patch.upsertedMessages && patch.upsertedMessages.length > 0) {
        const idxById = new Map<string, number>();
        for (let i = 0; i < working.length; i += 1) idxById.set(working[i]!.id, i);
        for (const msg of patch.upsertedMessages) {
          const existingIdx = idxById.get(msg.id);
          if (existingIdx !== undefined) {
            working[existingIdx] = msg;
          } else {
            idxById.set(msg.id, working.length);
            working.push(msg);
          }
        }
      }
      nextMessages = working;
    }

    if (patch.lastMessage !== undefined) {
      nextLastMessage = patch.lastMessage;
    }

    const updatedConv: C = {
      ...prevConv,
      messages: nextMessages,
      lastMessage: nextLastMessage,
      ...(patch.timestamp !== undefined ? { timestamp: patch.timestamp } : {}),
    };

    const mutableConv = updatedConv as SyncableConversation<M>;
    if (patch.unreadCount !== undefined) {
      if (patch.unreadCount === null) delete mutableConv.unreadCount;
      else mutableConv.unreadCount = patch.unreadCount;
    }
    if (patch.status !== undefined) {
      if (patch.status === null) delete mutableConv.status;
      else mutableConv.status = patch.status;
    }
    if (patch.statusChangedAt !== undefined) {
      if (patch.statusChangedAt === null) delete mutableConv.statusChangedAt;
      else mutableConv.statusChangedAt = patch.statusChangedAt;
    }
    if (patch.turnCount !== undefined) {
      if (patch.turnCount === null) delete mutableConv.turnCount;
      else mutableConv.turnCount = patch.turnCount;
    }
    if (patch.archivedAt !== undefined) {
      if (patch.archivedAt === null) delete mutableConv.archivedAt;
      else mutableConv.archivedAt = patch.archivedAt;
    }

    nextConversations = current.conversations.slice();
    nextConversations[convIdx] = updatedConv;
  }

  return {
    ...current,
    conversations: nextConversations,
    activityByConversation: applyRecordPatch(current.activityByConversation, delta.activityPatch),
    typingByConversation: applyRecordPatch(current.typingByConversation, delta.typingPatch),
    hasOlderMessagesByConversation: applyRecordPatch(
      current.hasOlderMessagesByConversation,
      delta.hasOlderPatch,
    ),
  };
}

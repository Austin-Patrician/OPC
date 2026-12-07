import type { BuddyActionKind } from '@opc/shared/buddyActions';
import type { AssistantActivityPhase } from '@opc/shared/ipc';

export const BUSY_PHASES: ReadonlySet<AssistantActivityPhase> = new Set([
  'thinking',
  'organizing',
  'delegating',
  'working',
  'typing',
  'waiting_user',
]);

const ACTION_BUBBLE_KEY: Partial<Record<BuddyActionKind, string>> = {
  video_gen: 'buddy.bubble.videoGen',
  image_gen: 'buddy.bubble.imageGen',
  searching: 'buddy.bubble.searching',
  reading_docs: 'buddy.bubble.readingDocs',
  coding: 'buddy.bubble.coding',
  speaking: 'buddy.bubble.speaking',
  listening: 'buddy.bubble.listening',
  waiting_user: 'buddy.bubble.waitingUser',
  sleeping: 'buddy.bubble.sleeping',
  organizing: 'buddy.bubble.organizing',
  thinking: 'buddy.bubble.thinking',
  delegating: 'buddy.bubble.working',
  typing: 'buddy.bubble.working',
  error: 'buddy.bubble.error',
};

export function formatBuddyActionBubbleText(
  kind: BuddyActionKind,
  workerCount: number,
  t: (key: string, params?: Record<string, string | number>) => string,
): string | null {
  if (kind === 'working') {
    return workerCount > 1
      ? t('buddy.bubble.workingCount', { count: workerCount })
      : t('buddy.bubble.working');
  }
  const key = ACTION_BUBBLE_KEY[kind];
  return key ? t(key) : null;
}

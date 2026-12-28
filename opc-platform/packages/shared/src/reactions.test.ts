import { describe, expect, it } from 'vitest';
import {
  MAX_REACTIONS_PER_MESSAGE,
  QUICK_REACTION_EMOJIS,
  REACTION_EMOJI_CATEGORIES,
  applyMessageReactionChange,
  groupMessageReactions,
  normalizeReactionEmoji,
} from './reactions';

describe('shared message reactions utilities', () => {
  it('accepts standard Unicode emojis, ZWJ sequences, keycaps, flags, and common shortcodes', () => {
    expect(normalizeReactionEmoji('👌')).toBe('👌');
    expect(normalizeReactionEmoji('  🫡  ')).toBe('🫡');
    expect(normalizeReactionEmoji('❤️‍🔥')).toBe('❤️‍🔥');
    expect(normalizeReactionEmoji('👍🏽')).toBe('👍🏽');
    expect(normalizeReactionEmoji('1️⃣')).toBe('1️⃣');
    expect(normalizeReactionEmoji('🇨🇳')).toBe('🇨🇳');
    expect(normalizeReactionEmoji(':+1:')).toBe('👍');
    expect(normalizeReactionEmoji('ok_hand')).toBe('👌');
    expect(normalizeReactionEmoji(':saluting_face:')).toBe('🫡');
  });

  it('rejects empty strings, plain words, numbers, and multi-emoji sentences', () => {
    expect(normalizeReactionEmoji('')).toBeNull();
    expect(normalizeReactionEmoji('   ')).toBeNull();
    expect(normalizeReactionEmoji('收到')).toBeNull();
    expect(normalizeReactionEmoji('123')).toBeNull();
    expect(normalizeReactionEmoji('👍👌')).toBeNull();
    expect(normalizeReactionEmoji('太棒了 🎉')).toBeNull();
  });

  it('groups reactions by earliest appearance and deduplicates identical (emoji, actor)', () => {
    const grouped = groupMessageReactions([
      { emoji: '👌', actor: 'router', createdAt: 200 },
      { emoji: '👍', actor: 'user', createdAt: 100 },
      { emoji: '👌', actor: 'user', createdAt: 300 },
      { emoji: '👌', actor: 'user', createdAt: 350 },
    ]);

    expect(grouped).toEqual([
      {
        emoji: '👍',
        count: 1,
        actors: ['user'],
        reactedByUser: true,
        reactedByRouter: false,
        firstCreatedAt: 100,
      },
      {
        emoji: '👌',
        count: 2,
        actors: ['router', 'user'],
        reactedByUser: true,
        reactedByRouter: true,
        firstCreatedAt: 200,
      },
    ]);
  });

  it('supports toggle, idempotent add, remove, and enforces MAX_REACTIONS_PER_MESSAGE', () => {
    const added = applyMessageReactionChange(undefined, {
      emoji: '👌',
      actor: 'router',
      mode: 'add',
      now: 10,
    });
    expect(added.ok).toBe(true);
    expect(added.action).toBe('added');
    expect(added.reactions).toEqual([{ emoji: '👌', actor: 'router', createdAt: 10 }]);

    // Idempotent add by same actor
    const dup = applyMessageReactionChange(added.reactions, {
      emoji: '👌',
      actor: 'router',
      mode: 'add',
      now: 20,
    });
    expect(dup.ok).toBe(true);
    expect(dup.action).toBe('unchanged');
    expect(dup.reactions).toHaveLength(1);

    // User toggles +1 onto Router's emoji, then toggles it off
    const plusOne = applyMessageReactionChange(added.reactions, {
      emoji: '👌',
      actor: 'user',
      mode: 'toggle',
      now: 30,
    });
    expect(plusOne.action).toBe('added');
    expect(plusOne.reactions).toHaveLength(2);

    const toggledOff = applyMessageReactionChange(plusOne.reactions, {
      emoji: '👌',
      actor: 'user',
      mode: 'toggle',
    });
    expect(toggledOff.action).toBe('removed');
    expect(toggledOff.reactions).toEqual([{ emoji: '👌', actor: 'router', createdAt: 10 }]);

    // Cap enforcement
    const emojis = REACTION_EMOJI_CATEGORIES.flatMap((c) => c.items.map((i) => i.emoji));
    let list = added.reactions;
    for (let i = 0; i < MAX_REACTIONS_PER_MESSAGE; i += 1) {
      const next = applyMessageReactionChange(list, {
        emoji: emojis[i]!,
        actor: 'user',
        mode: 'add',
        now: 100 + i,
      });
      if (next.ok) list = next.reactions;
    }
    expect(list).toHaveLength(MAX_REACTIONS_PER_MESSAGE);
    const overflow = applyMessageReactionChange(list, {
      emoji: '🦄',
      actor: 'user',
      mode: 'add',
    });
    expect(overflow.ok).toBe(false);
    expect(QUICK_REACTION_EMOJIS.length).toBeGreaterThanOrEqual(8);
  });
});

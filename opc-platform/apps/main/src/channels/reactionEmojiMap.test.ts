import { describe, expect, it } from 'vitest';
import {
  toFeishuEmojiType,
  toGitHubReactionContent,
  toSlackEmojiName,
  toTelegramEmoji,
} from './reactionEmojiMap';

describe('external IM reaction emoji mapping', () => {
  it('maps canonical emojis to Feishu official emoji_type identifiers', () => {
    expect(toFeishuEmojiType('👌')).toBe('OK');
    expect(toFeishuEmojiType('👍')).toBe('THUMBSUP');
    expect(toFeishuEmojiType('🫡')).toBe('Salute');
    expect(toFeishuEmojiType('❤️')).toBe('HEART');
    expect(toFeishuEmojiType('🎉')).toBe('PARTY');
    expect(toFeishuEmojiType('🙏')).toBe('THANKS');
    expect(toFeishuEmojiType('✅')).toBe('DONE');
    expect(toFeishuEmojiType('🦄')).toBeNull();
  });

  it('maps canonical emojis to Slack reaction shortcodes', () => {
    expect(toSlackEmojiName('👌')).toBe('ok_hand');
    expect(toSlackEmojiName('👍')).toBe('+1');
    expect(toSlackEmojiName('🫡')).toBe('saluting_face');
    expect(toSlackEmojiName('👀')).toBe('eyes');
    expect(toSlackEmojiName('🚀')).toBe('rocket');
    expect(toSlackEmojiName('❤️‍🔥')).toBe('heart_on_fire');
  });

  it('normalizes Telegram reactions by stripping U+FE0F and falling back when needed', () => {
    expect(toTelegramEmoji('❤️')).toBe('❤');
    expect(toTelegramEmoji('✍️')).toBe('✍');
    expect(toTelegramEmoji('👌')).toBe('👌');
    expect(toTelegramEmoji('🫡')).toBe('🫡');
    expect(toTelegramEmoji('😂')).toBe('🤣');
    expect(toTelegramEmoji('✅')).toBe('👍');
    expect(toTelegramEmoji('🥑')).toBeNull();
  });

  it('maps semantic emojis to GitHub fixed 8 reaction types', () => {
    expect(toGitHubReactionContent('👌')).toBe('+1');
    expect(toGitHubReactionContent('🫡')).toBe('+1');
    expect(toGitHubReactionContent('👎')).toBe('-1');
    expect(toGitHubReactionContent('😂')).toBe('laugh');
    expect(toGitHubReactionContent('🤔')).toBe('confused');
    expect(toGitHubReactionContent('❤️')).toBe('heart');
    expect(toGitHubReactionContent('🎉')).toBe('hooray');
    expect(toGitHubReactionContent('🚀')).toBe('rocket');
    expect(toGitHubReactionContent('👀')).toBe('eyes');
  });
});

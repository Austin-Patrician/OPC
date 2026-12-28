import { normalizeReactionEmoji } from '@opc/shared/reactions';

/**
 * Maps canonical Unicode emoji graphemes to native platform reaction identifiers
 * across Feishu / Lark, Slack, Telegram, and GitHub.
 */

function stripVariationSelector(emoji: string): string {
  return emoji.replace(/\uFE0F/g, '');
}

/**
 * Feishu / Lark official `reaction_type.emoji_type` enum mapping.
 * Reference: Feishu Open Platform `im.v1.messageReaction.create` emoji list.
 */
const FEISHU_EMOJI_MAP: Readonly<Record<string, string>> = {
  '👍': 'THUMBSUP',
  '👎': 'ThumbsDown',
  '👌': 'OK',
  '🫡': 'Salute',
  '👀': 'GLANCE',
  '❤️': 'HEART',
  '❤': 'HEART',
  '💔': 'BROKENHEART',
  '🙏': 'THANKS',
  '🎉': 'PARTY',
  '🎊': 'PARTY',
  '🥳': 'PARTY',
  '🔥': 'FIRE',
  '✅': 'DONE',
  '✔️': 'CheckMark',
  '✔': 'CheckMark',
  '❌': 'CrossMark',
  '👏': 'APPLAUSE',
  '🙌': 'HIGHFIVE',
  '💪': 'MUSCLE',
  '🤝': 'SHAKE',
  '💯': 'Hundred',
  '😄': 'SMILE',
  '😊': 'BLUSH',
  '😂': 'LAUGH',
  '🤣': 'ROFL',
  '🥰': 'LOVE',
  '😍': 'OBSESSED',
  '🤩': 'WOW',
  '😎': 'PROUD',
  '🤗': 'HUG',
  '😉': 'WINK',
  '🤔': 'THINKING',
  '😮': 'SHOCKED',
  '🤯': 'SHOCKED',
  '😅': 'SWEAT',
  '😢': 'CRY',
  '😭': 'SOB',
  '😴': 'SLEEP',
  '🙈': 'SHY',
  '👋': 'WAVE',
  '👊': 'FISTBUMP',
  '✌️': 'YEAH',
  '✌': 'YEAH',
  '🤷': 'SPEECHLESS',
  '🤦': 'FACEPALM',
  '🏆': 'Trophy',
  '🎁': 'GIFT',
  '🎂': 'CAKE',
  '🥂': 'BEER',
  '☕': 'Coffee',
  '🧋': 'BubbleTea',
  '🌹': 'ROSE',
  '📌': 'Pin',
  '⏰': 'Alarm',
  '🎵': 'Music',
  '💡': 'SMART',
  '🚀': 'STRIVE',
  '✨': 'PRAISE',
  '🌟': 'AWESOMEN',
  '⭐': 'AWESOMEN',
  '➕': 'ADD_ONE',
  '✍️': 'Typing',
  '✍': 'Typing',
  '🫶': 'FINGERHEART',
};

/**
 * Slack `reactions.add` standard emoji shortcodes (without surrounding colons).
 */
const SLACK_EMOJI_MAP: Readonly<Record<string, string>> = {
  '👍': '+1',
  '👎': '-1',
  '👌': 'ok_hand',
  '🫡': 'saluting_face',
  '👀': 'eyes',
  '❤️': 'heart',
  '❤': 'heart',
  '💖': 'sparkling_heart',
  '💙': 'blue_heart',
  '💚': 'green_heart',
  '💛': 'yellow_heart',
  '💜': 'purple_heart',
  '🧡': 'orange_heart',
  '❤️‍🔥': 'heart_on_fire',
  '💔': 'broken_heart',
  '🙏': 'pray',
  '🎉': 'tada',
  '🎊': 'confetti_ball',
  '🥳': 'partying_face',
  '🔥': 'fire',
  '✅': 'white_check_mark',
  '✔️': 'heavy_check_mark',
  '✔': 'heavy_check_mark',
  '❌': 'x',
  '🚀': 'rocket',
  '💡': 'bulb',
  '🤝': 'handshake',
  '💯': '100',
  '👏': 'clap',
  '🙌': 'raised_hands',
  '💪': 'muscle',
  '✨': 'sparkles',
  '😄': 'smile',
  '😊': 'blush',
  '😂': 'joy',
  '🤣': 'rofl',
  '🥰': 'smiling_face_with_3_hearts',
  '😍': 'heart_eyes',
  '🤩': 'star-struck',
  '😎': 'sunglasses',
  '🤗': 'hugging_face',
  '😌': 'relieved',
  '😉': 'wink',
  '🤔': 'thinking_face',
  '🧐': 'face_with_monocle',
  '😮': 'open_mouth',
  '🤯': 'exploding_head',
  '😅': 'sweat_smile',
  '😬': 'grimacing',
  '🥺': 'pleading_face',
  '😢': 'cry',
  '😭': 'sob',
  '😤': 'triumph',
  '😴': 'sleeping',
  '🙈': 'see_no_evil',
  '✌️': 'v',
  '✌': 'v',
  '🤞': 'crossed_fingers',
  '🤙': 'call_me_hand',
  '🫶': 'heart_hands',
  '👊': 'facepunch',
  '👋': 'wave',
  '✍️': 'writing_hand',
  '✍': 'writing_hand',
  '☝️': 'point_up',
  '👉': 'point_right',
  '🤷': 'shrug',
  '🤦': 'facepalm',
  '🙇': 'bow',
  '🏆': 'trophy',
  '🥇': 'first_place_medal',
  '🌟': 'star2',
  '⭐': 'star',
  '🎯': 'dart',
  '🎁': 'gift',
  '🎂': 'birthday',
  '🥂': 'clinking_glasses',
  '☕': 'coffee',
  '🧋': 'bubble_tea',
  '🌹': 'rose',
  '🌸': 'cherry_blossom',
  '🌈': 'rainbow',
  '☀️': 'sunny',
  '🌙': 'crescent_moon',
  '⚡': 'zap',
  '🔍': 'mag',
  '📌': 'pushpin',
  '📝': 'memo',
  '🛠️': 'hammer_and_wrench',
  '⚙️': 'gear',
  '📦': 'package',
  '🧪': 'test_tube',
  '🐛': 'bug',
  '⏳': 'hourglass_flowing_sand',
  '⏰': 'alarm_clock',
  '📅': 'date',
  '📊': 'bar_chart',
  '🧠': 'brain',
  '🤖': 'robot_face',
  '🛡️': 'shield',
  '⚠️': 'warning',
  '❗': 'exclamation',
  '❓': 'question',
  '➕': 'heavy_plus_sign',
  '🔔': 'bell',
  '🎵': 'musical_note',
};

/**
 * Official Telegram Bot API `ReactionTypeEmoji` allowlist (currently 73 emojis).
 * Note: Telegram requires `❤`, `🕊`, `✍`, `❤‍🔥` WITHOUT `\uFE0F` variation selectors.
 */
const TELEGRAM_ALLOWED_EMOJIS = new Set<string>([
  '👍', '👎', '❤', '🔥', '🥰', '👏', '😁', '🤔', '🤯', '😱', '🤬', '😢',
  '🎉', '🤩', '🤮', '💩', '🙏', '👌', '🕊', '🤡', '🥱', '🥴', '😍', '🐳',
  '❤‍🔥', '🌚', '🌭', '💯', '🤣', '⚡', '🍌', '🏆', '💔', '🤨', '😐', '🍓',
  '🍾', '💋', '🖕', '😈', '😴', '😭', '🤓', '👻', '👨‍💻', '👀', '🎃', '🙈',
  '😇', '😨', '🤝', '✍', '🤗', '🫡', '🎅', '🎄', '☃', '💅', '🤪', '🗿',
  '🆒', '💘', '🙉', '🦄', '😘', '💊', '🙊', '😎', '👾', '🤷‍♂', '🤷', '🤷‍♀',
  '😡',
]);

/** Safe semantic closest-match fallbacks for popular emojis absent from Telegram's fixed list. */
const TELEGRAM_FALLBACK_MAP: Readonly<Record<string, string>> = {
  '😂': '🤣',
  '😄': '😁',
  '😊': '🥰',
  '✅': '👍',
  '✔️': '👍',
  '✔': '👍',
  '🚀': '⚡',
  '🥳': '🎉',
  '🎊': '🎉',
  '🙌': '👏',
  '💪': '🔥',
  '✨': '🤩',
  '🌟': '🤩',
  '⭐': '🤩',
  '💖': '❤',
  '🫶': '❤',
};

export type GitHubReactionContent =
  | '+1'
  | '-1'
  | 'laugh'
  | 'confused'
  | 'heart'
  | 'hooray'
  | 'rocket'
  | 'eyes';

const GITHUB_REACTION_MAP: Readonly<Record<string, GitHubReactionContent>> = {
  '👍': '+1',
  '👌': '+1',
  '🫡': '+1',
  '✅': '+1',
  '✔️': '+1',
  '✔': '+1',
  '🙏': '+1',
  '🤝': '+1',
  '💪': '+1',
  '👎': '-1',
  '❌': '-1',
  '😂': 'laugh',
  '🤣': 'laugh',
  '😄': 'laugh',
  '😊': 'laugh',
  '😁': 'laugh',
  '😅': 'laugh',
  '🤔': 'confused',
  '🧐': 'confused',
  '🤷': 'confused',
  '❓': 'confused',
  '❤️': 'heart',
  '❤': 'heart',
  '💖': 'heart',
  '❤️‍🔥': 'heart',
  '🥰': 'heart',
  '😍': 'heart',
  '🫶': 'heart',
  '🔥': 'heart',
  '🎉': 'hooray',
  '🎊': 'hooray',
  '🥳': 'hooray',
  '👏': 'hooray',
  '🙌': 'hooray',
  '💯': 'hooray',
  '🏆': 'hooray',
  '✨': 'hooray',
  '🌟': 'hooray',
  '🚀': 'rocket',
  '⚡': 'rocket',
  '👀': 'eyes',
  '🔍': 'eyes',
};

export function toFeishuEmojiType(rawEmoji: string): string | null {
  const emoji = normalizeReactionEmoji(rawEmoji);
  if (!emoji) return null;
  return FEISHU_EMOJI_MAP[emoji] ?? FEISHU_EMOJI_MAP[stripVariationSelector(emoji)] ?? null;
}

export function toSlackEmojiName(rawEmoji: string): string | null {
  const emoji = normalizeReactionEmoji(rawEmoji);
  if (!emoji) return null;
  return SLACK_EMOJI_MAP[emoji] ?? SLACK_EMOJI_MAP[stripVariationSelector(emoji)] ?? null;
}

export function toTelegramEmoji(rawEmoji: string): string | null {
  const emoji = normalizeReactionEmoji(rawEmoji);
  if (!emoji) return null;
  const stripped = stripVariationSelector(emoji);
  if (TELEGRAM_ALLOWED_EMOJIS.has(stripped)) return stripped;
  if (TELEGRAM_ALLOWED_EMOJIS.has(emoji)) return emoji;
  return TELEGRAM_FALLBACK_MAP[emoji] ?? TELEGRAM_FALLBACK_MAP[stripped] ?? null;
}

export function toGitHubReactionContent(rawEmoji: string): GitHubReactionContent | null {
  const emoji = normalizeReactionEmoji(rawEmoji);
  if (!emoji) return null;
  return GITHUB_REACTION_MAP[emoji] ?? GITHUB_REACTION_MAP[stripVariationSelector(emoji)] ?? null;
}

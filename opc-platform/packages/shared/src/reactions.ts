import type { MessageReaction, MessageReactionActor } from './domain';

/** Upper bound on distinct `(emoji, actor)` reaction entries persisted per message. */
export const MAX_REACTIONS_PER_MESSAGE = 12;

/** High-frequency one-click reaction strip shown at the top of the reaction picker. */
export const QUICK_REACTION_EMOJIS = [
  '👍',
  '👌',
  '❤️',
  '😂',
  '🎉',
  '🔥',
  '👀',
  '🙏',
] as const;

export interface ReactionEmojiItem {
  emoji: string;
  keywords: string;
}

export interface ReactionEmojiCategory {
  id: 'common' | 'faces' | 'gestures' | 'celebration' | 'work' | 'symbols';
  labelZh: string;
  labelEn: string;
  icon: string;
  items: readonly ReactionEmojiItem[];
}

export const REACTION_EMOJI_CATEGORIES: readonly ReactionEmojiCategory[] = [
  {
    id: 'common',
    labelZh: '常用回应',
    labelEn: 'Common',
    icon: '👌',
    items: [
      { emoji: '👍', keywords: '赞 好的 可以 thumbsup +1 ok yes good' },
      { emoji: '👌', keywords: '收到 没问题 好的 ok hand got it' },
      { emoji: '🫡', keywords: '收到 明白 敬礼 执行 salute roger on it' },
      { emoji: '👀', keywords: '在看 关注 收到 看看 eyes looking watch' },
      { emoji: '❤️', keywords: '喜欢 爱 感谢 暖心 heart love like' },
      { emoji: '🙏', keywords: '谢谢 感谢 拜托 辛苦 thanks pray please' },
      { emoji: '🎉', keywords: '恭喜 庆祝 太棒了 撒花 party tada congrats' },
      { emoji: '🔥', keywords: '厉害 牛 燃 火热 fire lit awesome' },
      { emoji: '✅', keywords: '完成 搞定 已办 对勾 done check complete' },
      { emoji: '🚀', keywords: '起飞 启动 冲 加速 rocket launch ship' },
      { emoji: '💡', keywords: '好主意 灵感 想到 idea bulb insight' },
      { emoji: '🤝', keywords: '成交 合作 同意 握手 handshake deal agree' },
      { emoji: '💯', keywords: '满分 完美 100 perfect' },
      { emoji: '👏', keywords: '鼓掌 佩服 棒 clap applause bravo' },
      { emoji: '💪', keywords: '加油 冲 努力 强 muscle strong fighting' },
      { emoji: '✨', keywords: '闪亮 漂亮 精致 sparkles magic nice' },
    ],
  },
  {
    id: 'faces',
    labelZh: '情绪表情',
    labelEn: 'Smileys',
    icon: '😄',
    items: [
      { emoji: '😄', keywords: '开心 微笑 高兴 smile happy joy' },
      { emoji: '😊', keywords: '微笑 温柔 开心 blush warm happy' },
      { emoji: '😂', keywords: '笑哭 哈哈 搞笑 laugh joy haha lol' },
      { emoji: '🤣', keywords: '大笑 笑死 哈哈 rofl laugh funny' },
      { emoji: '🥰', keywords: '暖心 喜爱 幸福 love smiling hearts' },
      { emoji: '😍', keywords: '喜欢 惊艳 心动 heart eyes love' },
      { emoji: '🤩', keywords: '崇拜 惊艳 哇 star struck wow' },
      { emoji: '😎', keywords: '酷 稳 厉害 cool sunglasses' },
      { emoji: '🥳', keywords: '庆祝 开心 派对 party celebrate' },
      { emoji: '🤗', keywords: '抱抱 温暖 欢迎 hug warm' },
      { emoji: '😌', keywords: '安心 舒心 放松 relieved calm' },
      { emoji: '😉', keywords: '眨眼 懂的 wink' },
      { emoji: '🤔', keywords: '思考 想想 疑惑 thinking hmm wonder' },
      { emoji: '🧐', keywords: '仔细看 研究 检查 monocle inspect' },
      { emoji: '😮', keywords: '惊讶 哇 哦 surprised wow oh' },
      { emoji: '🤯', keywords: '震撼 炸裂 厉害 mind blown exploding head' },
      { emoji: '😅', keywords: '尴尬 擦汗 哈哈 sweat smile awkward' },
      { emoji: '😬', keywords: '嘶 尴尬 grimace' },
      { emoji: '🥺', keywords: '委屈 拜托 可怜 pleading' },
      { emoji: '😢', keywords: '难过 抱抱 哭 cry sad' },
      { emoji: '😭', keywords: '大哭 感动 破防 sob cry' },
      { emoji: '😤', keywords: '生气 哼 斗志 triumph' },
      { emoji: '😴', keywords: '困 晚安 睡觉 sleep tired' },
      { emoji: '🙈', keywords: '捂眼 害羞 没眼看 see no evil shy' },
    ],
  },
  {
    id: 'gestures',
    labelZh: '手势动作',
    labelEn: 'Gestures',
    icon: '🙌',
    items: [
      { emoji: '👎', keywords: '踩 不赞同 thumbsdown -1 no' },
      { emoji: '🙌', keywords: '太好了 欢呼 万岁 raised hands yay' },
      { emoji: '✌️', keywords: '耶 胜利 peace victory yeah' },
      { emoji: '🤞', keywords: '祈祷 好运 希望能成 crossed fingers luck' },
      { emoji: '🤙', keywords: '六六六 666 酷 call me shaka' },
      { emoji: '🫶', keywords: '比心 感谢 爱 heart hands' },
      { emoji: '👊', keywords: '碰拳 干得好 fist bump' },
      { emoji: '👋', keywords: '你好 再见 挥手 wave hi hello bye' },
      { emoji: '✍️', keywords: '记下了 在写 记录 writing note' },
      { emoji: '☝️', keywords: '重点 提醒 point up note' },
      { emoji: '👉', keywords: '看这里 指向 point right' },
      { emoji: '🫶', keywords: '比心 heart' },
      { emoji: '🤷', keywords: '摊手 无奈 shrug' },
      { emoji: '🤦', keywords: '捂脸 无语 facepalm' },
      { emoji: '🙇', keywords: '感谢 鞠躬 抱歉 bow sorry thanks' },
      { emoji: '💃', keywords: '开心 跳舞 dance' },
    ].filter((item, idx, arr) => arr.findIndex((other) => other.emoji === item.emoji) === idx),
  },
  {
    id: 'celebration',
    labelZh: '氛围礼物',
    labelEn: 'Celebration',
    icon: '🎊',
    items: [
      { emoji: '🎊', keywords: '彩带 庆祝 confetti celebrate' },
      { emoji: '🏆', keywords: '冠军 奖杯 第一 trophy win' },
      { emoji: '🥇', keywords: '第一 金牌 优秀 gold medal first' },
      { emoji: '🌟', keywords: '优秀 星星 亮点 star glow' },
      { emoji: '⭐', keywords: '收藏 星星 star' },
      { emoji: '🎯', keywords: '精准 命中 目标 target bullseye' },
      { emoji: '🎁', keywords: '礼物 惊喜 gift present' },
      { emoji: '🎂', keywords: '生日 蛋糕 庆祝 cake birthday' },
      { emoji: '🥂', keywords: '干杯 庆祝 cheers toast' },
      { emoji: '☕', keywords: '咖啡 提神 辛苦 coffee break' },
      { emoji: '🧋', keywords: '奶茶 快乐 bubble tea' },
      { emoji: '🌹', keywords: '玫瑰 感谢 浪漫 rose flower' },
      { emoji: '🌸', keywords: '樱花 美好 cherry blossom' },
      { emoji: '🌈', keywords: '彩虹 好运 顺利 rainbow' },
      { emoji: '☀️', keywords: '晴朗 早安 阳光 sun morning' },
      { emoji: '🌙', keywords: '晚安 月亮 moon night' },
    ],
  },
  {
    id: 'work',
    labelZh: '效率状态',
    labelEn: 'Work',
    icon: '⚡',
    items: [
      { emoji: '⚡', keywords: '快速 闪电 高效 zap fast' },
      { emoji: '🔍', keywords: '查找 调研 搜索 search investigate' },
      { emoji: '📌', keywords: '记下 置顶 重点 pin memo' },
      { emoji: '📝', keywords: '记录 笔记 备忘 memo note' },
      { emoji: '🛠️', keywords: '修复 开发 处理 tools fix build' },
      { emoji: '⚙️', keywords: '运行 配置 处理 gear running' },
      { emoji: '📦', keywords: '打包 交付 发布 package ship' },
      { emoji: '🧪', keywords: '测试 实验 验证 test experiment' },
      { emoji: '🐛', keywords: '虫子 bug 排查 bug debug' },
      { emoji: '⏳', keywords: '等待 进行中 稍等 hourglass waiting' },
      { emoji: '⏰', keywords: '提醒 定时 闹钟 alarm reminder' },
      { emoji: '📅', keywords: '日程 安排 日历 calendar schedule' },
      { emoji: '📊', keywords: '数据 图表 分析 chart data' },
      { emoji: '🧠', keywords: '思考 聪明 记住 brain smart' },
      { emoji: '🤖', keywords: '机器人 自动化 bot ai' },
      { emoji: '🛡️', keywords: '安全 保护 放心 shield safe' },
    ],
  },
  {
    id: 'symbols',
    labelZh: '心形符号',
    labelEn: 'Symbols',
    icon: '💖',
    items: [
      { emoji: '💖', keywords: '闪亮 爱心 sparkling heart' },
      { emoji: '💙', keywords: '蓝心 支持 blue heart' },
      { emoji: '💚', keywords: '绿心 健康 green heart' },
      { emoji: '💛', keywords: '黄心 友谊 yellow heart' },
      { emoji: '💜', keywords: '紫心 purple heart' },
      { emoji: '🧡', keywords: '橙心 温暖 orange heart' },
      { emoji: '❤️‍🔥', keywords: '热忱 燃 heart on fire' },
      { emoji: '💔', keywords: '心碎 遗憾 broken heart' },
      { emoji: '✔️', keywords: '确认 对勾 check ok' },
      { emoji: '❌', keywords: '取消 错 否 cross no' },
      { emoji: '⚠️', keywords: '注意 警告 小心 warning caution' },
      { emoji: '❗', keywords: '重要 提醒 exclamation important' },
      { emoji: '❓', keywords: '疑问 问题 question' },
      { emoji: '➕', keywords: '加一 追加 plus' },
      { emoji: '🔔', keywords: '通知 提醒 bell notify' },
      { emoji: '🎵', keywords: '音乐 轻松 music' },
    ],
  },
];

/**
 * Common text-shortcode aliases defensively accepted if an LLM passes a Slack-style
 * shortcode (e.g. `:thumbsup:`, `ok_hand`, `+1`) instead of a raw Unicode emoji.
 */
const SHORTCODE_TO_EMOJI: Readonly<Record<string, string>> = {
  '+1': '👍',
  thumbsup: '👍',
  thumbs_up: '👍',
  '-1': '👎',
  thumbsdown: '👎',
  thumbs_down: '👎',
  ok: '👌',
  ok_hand: '👌',
  salute: '🫡',
  saluting_face: '🫡',
  eyes: '👀',
  heart: '❤️',
  red_heart: '❤️',
  pray: '🙏',
  thanks: '🙏',
  tada: '🎉',
  party: '🎉',
  partying_face: '🥳',
  fire: '🔥',
  rocket: '🚀',
  check: '✅',
  white_check_mark: '✅',
  done: '✅',
  clap: '👏',
  applause: '👏',
  muscle: '💪',
  sparkles: '✨',
  bulb: '💡',
  lightbulb: '💡',
  handshake: '🤝',
  '100': '💯',
  smile: '😄',
  blush: '😊',
  joy: '😂',
  laugh: '😂',
  rofl: '🤣',
  thinking: '🤔',
  thinking_face: '🤔',
  exploding_head: '🤯',
  mind_blown: '🤯',
  sweat_smile: '😅',
  cry: '😢',
  sob: '😭',
  wave: '👋',
  coffee: '☕',
  zap: '⚡',
  star: '⭐',
  trophy: '🏆',
  raised_hands: '🙌',
  sunglasses: '😎',
  hooray: '🎉',
  confused: '🤔',
  pinned: '📌',
  pushpin: '📌',
  mag: '🔍',
  wrench: '🛠️',
  bug: '🐛',
};

const EXTENDED_PICTOGRAPHIC_RE = /\p{Extended_Pictographic}/u;
const KEYCAP_EMOJI_RE = /^[#*0-9]\uFE0F?\u20E3$/u;
const REGIONAL_INDICATOR_PAIR_RE = /^[\u{1F1E6}-\u{1F1FF}]{2}$/u;

const graphemeSegmenter =
  typeof Intl !== 'undefined' && typeof Intl.Segmenter === 'function'
    ? new Intl.Segmenter(undefined, { granularity: 'grapheme' })
    : null;

function firstGrapheme(value: string): string {
  if (graphemeSegmenter) {
    for (const seg of graphemeSegmenter.segment(value)) {
      return seg.segment;
    }
    return '';
  }
  return Array.from(value)[0] ?? '';
}

function isEmojiGrapheme(grapheme: string): boolean {
  if (!grapheme || grapheme.length > 32) return false;
  return (
    EXTENDED_PICTOGRAPHIC_RE.test(grapheme) ||
    KEYCAP_EMOJI_RE.test(grapheme) ||
    REGIONAL_INDICATOR_PAIR_RE.test(grapheme)
  );
}

/**
 * Validates and normalizes an emoji reaction input into a single canonical Unicode
 * emoji grapheme. Rejects plain prose/numbers/punctuation while tolerating common
 * Slack/GitHub shortcodes as a resilience guard.
 */
export function normalizeReactionEmoji(raw: string): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;

  // Accept bare or colon-wrapped shortcodes like `:thumbsup:` or `ok_hand`.
  const shortcodeKey = trimmed.replace(/^:+|:+$/g, '').toLowerCase();
  if (shortcodeKey && Object.prototype.hasOwnProperty.call(SHORTCODE_TO_EMOJI, shortcodeKey)) {
    return SHORTCODE_TO_EMOJI[shortcodeKey]!;
  }

  // Must be a single emoji grapheme (avoid turning arbitrary prose containing an emoji into a reaction).
  if (graphemeSegmenter) {
    const segments: string[] = [];
    for (const seg of graphemeSegmenter.segment(trimmed)) {
      segments.push(seg.segment);
      if (segments.length > 1) return null;
    }
    const only = segments[0] ?? '';
    return isEmojiGrapheme(only) ? only : null;
  }

  const candidate = firstGrapheme(trimmed);
  if (candidate !== trimmed) return null;
  return isEmojiGrapheme(candidate) ? candidate : null;
}

export interface GroupedMessageReaction {
  emoji: string;
  count: number;
  actors: MessageReactionActor[];
  reactedByUser: boolean;
  reactedByRouter: boolean;
  firstCreatedAt: number;
}

/**
 * Aggregates raw `(emoji, actor)` reaction entries into display-ready pills ordered
 * by earliest appearance, merging duplicate actors defensively.
 */
export function groupMessageReactions(
  reactions?: readonly MessageReaction[],
): GroupedMessageReaction[] {
  if (!reactions?.length) return [];
  const byEmoji = new Map<string, GroupedMessageReaction>();

  for (const entry of reactions) {
    if (!entry?.emoji) continue;
    const existing = byEmoji.get(entry.emoji);
    if (!existing) {
      byEmoji.set(entry.emoji, {
        emoji: entry.emoji,
        count: 1,
        actors: [entry.actor],
        reactedByUser: entry.actor === 'user',
        reactedByRouter: entry.actor === 'router',
        firstCreatedAt: entry.createdAt,
      });
      continue;
    }
    if (!existing.actors.includes(entry.actor)) {
      existing.actors.push(entry.actor);
      existing.count = existing.actors.length;
      if (entry.actor === 'user') existing.reactedByUser = true;
      if (entry.actor === 'router') existing.reactedByRouter = true;
    }
    if (entry.createdAt < existing.firstCreatedAt) {
      existing.firstCreatedAt = entry.createdAt;
    }
  }

  return [...byEmoji.values()].sort((a, b) => a.firstCreatedAt - b.firstCreatedAt);
}

/**
 * Pure immutable state transition for adding, removing, or toggling a single
 * `(emoji, actor)` reaction on a message's reaction array.
 */
export function applyMessageReactionChange(
  current: readonly MessageReaction[] | undefined,
  input: {
    emoji: string;
    actor: MessageReactionActor;
    mode?: 'toggle' | 'add' | 'remove';
    now?: number;
  },
): {
  ok: boolean;
  action: 'added' | 'removed' | 'unchanged';
  reactions: MessageReaction[];
  emoji?: string;
  reason?: string;
} {
  const emoji = normalizeReactionEmoji(input.emoji);
  const existing = current ? [...current] : [];
  if (!emoji) {
    return {
      ok: false,
      action: 'unchanged',
      reactions: existing,
      reason: '无效的表情符号：请提供单个有效的 Unicode Emoji',
    };
  }

  const mode = input.mode ?? 'toggle';
  const matchIdx = existing.findIndex(
    (item) => item.emoji === emoji && item.actor === input.actor,
  );

  if (matchIdx >= 0) {
    if (mode === 'add') {
      return { ok: true, action: 'unchanged', reactions: existing, emoji };
    }
    existing.splice(matchIdx, 1);
    return { ok: true, action: 'removed', reactions: existing, emoji };
  }

  if (mode === 'remove') {
    return { ok: true, action: 'unchanged', reactions: existing, emoji };
  }

  if (existing.length >= MAX_REACTIONS_PER_MESSAGE) {
    return {
      ok: false,
      action: 'unchanged',
      reactions: existing,
      emoji,
      reason: `单条消息最多支持 ${MAX_REACTIONS_PER_MESSAGE} 个表情回应`,
    };
  }

  existing.push({
    emoji,
    actor: input.actor,
    createdAt: input.now ?? Date.now(),
  });
  return { ok: true, action: 'added', reactions: existing, emoji };
}

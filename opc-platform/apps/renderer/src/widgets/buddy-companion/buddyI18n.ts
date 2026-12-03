import type { Locale } from '@/shared/i18n/types';

/**
 * Dedicated ~2 KB localization catalog for the floating Buddy overlay window
 * (`buddy.html`), avoiding loading both complete 325 KB app locale bundles and
 * `i18next` inside the lightweight overlay renderer.
 */
const BUDDY_MESSAGES: Record<Locale, Record<string, string>> = {
  'zh-CN': {
    'buddy.controls.peek': '贴边探头收纳',
    'buddy.controls.wake': '叫回桌面',
    'buddy.controls.cycleSize': '切换大小',
    'buddy.controls.resetPos': '回到默认位置',
    'buddy.controls.focusMain': '显示工作台',
    'buddy.controls.dragHint': '点一点打招呼，按住可拖动位置',
    'buddy.bubble.thinking': '我想想怎么安排最顺手…',
    'buddy.bubble.organizing': '正在梳理结果…',
    'buddy.bubble.working': '正在敲键盘处理中…',
    'buddy.bubble.workingCount': '正在并发推进 {{count}} 项任务…',
    'buddy.bubble.waitingUser': '等你确认一下哦~',
    'buddy.bubble.completed': '搞定啦！',
    'buddy.bubble.completedAway': '刚才的任务搞定啦，点我查看 →',
    'buddy.bubble.error': '哎呀，遇到点小状况…',
    'buddy.bubble.fileDrop': '收到附件啦，交给我~',
    'buddy.bubble.wakeUp': '我回来啦！',
    'buddy.bubble.triplePoke': '别戳啦别戳啦 🐾',
    'buddy.bubble.poke1': '在呢在呢！',
    'buddy.bubble.poke2': '嘿嘿，痒~',
    'buddy.bubble.poke3': '随时待命 🐾',
    'buddy.bubble.poke4': '今天也要元气满满~',
    'buddy.bubble.ambient1': '随时叫我哦~',
    'buddy.bubble.ambient2': '我在这儿陪着你呢',
    'buddy.bubble.ambient3': '有什么想法都可以丢给我',
    'chat.activity.idle': '在线',
    'chat.activity.delivered': '已送达',
    'chat.activity.thinking': '正在思考',
    'chat.activity.delegating': '任务已委派',
    'chat.activity.working': '执行体正在处理',
    'chat.activity.organizing': '正在整理结果',
    'chat.activity.typing': '正在输入',
    'chat.activity.waiting_user': '等你确认',
    'chat.activity.completed': '已完成',
    'chat.activity.error': '处理遇到问题',
    'chat.activity.listening': '正在聆听',
    'chat.activity.transcribing': '正在转写语音',
    'chat.activity.speaking': '正在朗读',
  },
  'en-US': {
    'buddy.controls.peek': 'Dock to edge',
    'buddy.controls.wake': 'Bring back',
    'buddy.controls.cycleSize': 'Switch size',
    'buddy.controls.resetPos': 'Reset position',
    'buddy.controls.focusMain': 'Show workspace',
    'buddy.controls.dragHint': 'Click to say hi, drag to move',
    'buddy.bubble.thinking': 'Let me think through this…',
    'buddy.bubble.organizing': 'Putting the pieces together…',
    'buddy.bubble.working': 'Typing away on this…',
    'buddy.bubble.workingCount': 'Running {{count}} tasks for you…',
    'buddy.bubble.waitingUser': 'Waiting on your call~',
    'buddy.bubble.completed': 'All done!',
    'buddy.bubble.completedAway': 'Finished! Click to view →',
    'buddy.bubble.error': 'Oops, hit a little snag…',
    'buddy.bubble.fileDrop': 'Got your file~',
    'buddy.bubble.wakeUp': "I'm back!",
    'buddy.bubble.triplePoke': 'Okay okay, stop poking 🐾',
    'buddy.bubble.poke1': 'Right here!',
    'buddy.bubble.poke2': 'Hehe, that tickles~',
    'buddy.bubble.poke3': 'Ready whenever you are 🐾',
    'buddy.bubble.poke4': "Let's make today awesome~",
    'buddy.bubble.ambient1': 'Ping me anytime~',
    'buddy.bubble.ambient2': 'Keeping you company',
    'buddy.bubble.ambient3': "Drop an idea whenever you're ready",
    'chat.activity.idle': 'Online',
    'chat.activity.delivered': 'Delivered',
    'chat.activity.thinking': 'Thinking',
    'chat.activity.delegating': 'Task delegated',
    'chat.activity.working': 'Worker is processing',
    'chat.activity.organizing': 'Organizing the result',
    'chat.activity.typing': 'Typing',
    'chat.activity.waiting_user': 'Waiting for you',
    'chat.activity.completed': 'Done',
    'chat.activity.error': 'Something went wrong',
    'chat.activity.listening': 'Listening',
    'chat.activity.transcribing': 'Transcribing',
    'chat.activity.speaking': 'Speaking',
  },
};

export function translateBuddy(
  locale: string | undefined,
  key: string,
  params?: Record<string, string | number>,
): string {
  const dict = BUDDY_MESSAGES[locale === 'en-US' ? 'en-US' : 'zh-CN'];
  let text = dict[key] ?? BUDDY_MESSAGES['zh-CN'][key] ?? key;
  if (params) {
    for (const [paramKey, value] of Object.entries(params)) {
      text = text.replaceAll(`{{${paramKey}}}`, String(value));
    }
  }
  return text;
}

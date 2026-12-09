import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { resolveBuddyVisualState } from '@opc/shared/buddyActions';
import { translateBuddy } from './buddyI18n';
import {
  buildLiveStatusBubble,
  getFestivalSparkleGlyphs,
  isCelebrationOverridden,
  pickBuddyBubbleKey,
  resolveBuddyClip,
  resolveDisplayedBuddyBubble,
  shouldCelebratePhaseTransition,
} from './buddyLogic';
import { BuddyStatusBubble } from './BuddyStatusBubble';

describe('buddyLogic & BuddyStatusBubble', () => {
  it('resolves specialized action clips and non-timed persistent status bubbles', () => {
    const visual = resolveBuddyVisualState({
      phase: 'working',
      activeThreads: {
        thr_video: {
          threadId: 'thr_video',
          title: '生成产品短片',
          toolName: 'generate_video',
          actionKind: 'video_gen',
          detail: 'fluffy bear clapperboard',
          updatedAt: Date.now() - 45_000,
        },
      },
    });

    expect(visual.clip).toBe('video_gen');
    expect(visual.actionKind).toBe('video_gen');

    const bubble = buildLiveStatusBubble(visual, (key, params) => translateBuddy('zh-CN', key, params));
    expect(bubble?.persistent).toBe(true);
    expect(bubble?.text).toBe('正在为你生成视频 🎬');
    expect(bubble?.detail).toBe('fluffy bear clapperboard');

    const html = renderToStaticMarkup(
      <BuddyStatusBubble bubble={bubble!} actionKind={visual.actionKind} />,
    );
    expect(html).toContain('buddy-companion-bubble-live');
    expect(html).toContain('buddy-live-dot-video_gen');
    expect(html).toContain('正在为你生成视频');
    expect(html).not.toMatch(/\b\d+s\b/i);
  });

  it('resolves router-level image and web search tools cleanly through resolveBuddyClip', () => {
    expect(
      resolveBuddyClip({
        flustered: false,
        poked: false,
        celebrating: false,
        phase: 'thinking',
        runningWorkerCount: 0,
        activityToolName: 'generate_image',
      }),
    ).toBe('image_gen');

    expect(
      resolveBuddyClip({
        flustered: false,
        poked: false,
        celebrating: false,
        phase: 'thinking',
        runningWorkerCount: 0,
        activityToolName: 'web_search',
      }),
    ).toBe('searching');

    expect(
      resolveBuddyClip({
        flustered: false,
        poked: false,
        celebrating: false,
        phase: 'idle',
        runningWorkerCount: 0,
        sleeping: true,
      }),
    ).toBe('sleeping');

    expect(
      resolveBuddyClip({
        flustered: false,
        poked: false,
        celebrating: false,
        phase: 'waiting_user',
        runningWorkerCount: 0,
      }),
    ).toBe('waiting_user');
  });

  it('prevents stale celebration popups from overriding waiting_user, TTS speaking, or listening states', () => {
    expect(
      shouldCelebratePhaseTransition({
        prev: 'working',
        next: 'completed',
        voiceRecording: false,
        ttsSpeaking: false,
      }),
    ).toBe(true);

    expect(
      shouldCelebratePhaseTransition({
        prev: 'waiting_user',
        next: 'idle',
        voiceRecording: false,
        ttsSpeaking: false,
      }),
    ).toBe(false);

    expect(
      shouldCelebratePhaseTransition({
        prev: 'working',
        next: 'idle',
        voiceRecording: false,
        ttsSpeaking: true,
      }),
    ).toBe(false);

    expect(
      isCelebrationOverridden({
        phase: 'waiting_user',
        runningWorkerCount: 0,
        voiceRecording: false,
        ttsSpeaking: false,
      }),
    ).toBe(true);

    expect(
      isCelebrationOverridden({
        phase: 'idle',
        runningWorkerCount: 0,
        voiceRecording: false,
        ttsSpeaking: true,
      }),
    ).toBe(true);

    const staleCelebration = { text: '刚才的任务搞定啦，点我查看 →' };
    const speakingLive = { text: '正在播报回复…', persistent: true };
    expect(
      resolveDisplayedBuddyBubble({
        dragging: false,
        isPeek: false,
        celebrating: true,
        transientBubble: staleCelebration,
        liveBubble: speakingLive,
        hoverBubble: null,
      }),
    ).toEqual(speakingLive);

    const pokeBubble = { text: '哎呀，戳到我啦～' };
    expect(
      resolveDisplayedBuddyBubble({
        dragging: false,
        isPeek: false,
        celebrating: false,
        transientBubble: pokeBubble,
        liveBubble: speakingLive,
        hoverBubble: null,
      }),
    ).toEqual(pokeBubble);
  });

  it('keeps python and shell commands hidden from background processing bubbles', () => {
    const codingVisual = resolveBuddyVisualState({
      phase: 'working',
      activityToolName: 'bash',
      activityDetail: 'python3 scripts/extract.py --all',
      activeThreads: {
        thr_bash: {
          threadId: 'thr_bash',
          title: '运行处理脚本',
          toolName: 'bash',
          actionKind: 'coding',
          detail: 'python3 scripts/extract.py --all',
          updatedAt: Date.now(),
        },
      },
    });

    expect(codingVisual.actionKind).toBe('coding');
    expect(codingVisual.detail).toBeUndefined();

    const bubble = buildLiveStatusBubble(
      codingVisual,
      (key, params) => translateBuddy('zh-CN', key, params),
    );
    expect(bubble?.text).toBe('正在编写调试代码 💻');
    expect(bubble?.detail).toBeUndefined();
    const html = renderToStaticMarkup(
      <BuddyStatusBubble bubble={bubble!} actionKind={codingVisual.actionKind} />,
    );
    expect(html).not.toContain('python');
    expect(html).not.toContain('extract.py');
  });

  it('picks festival-specific buddy bubbles and sparkle glyphs when a festival theme is active', () => {
    expect(pickBuddyBubbleKey('poke', 'christmas', () => 0.1)).toBe(
      'buddy.bubble.festival.christmas.poke1',
    );
    expect(pickBuddyBubbleKey('ambient', 'spring-festival', () => 0.1)).toBe(
      'buddy.bubble.festival.springFestival.ambient1',
    );
    expect(pickBuddyBubbleKey('poke', 'none', () => 0.1)).toBe('buddy.bubble.poke1');
    expect(getFestivalSparkleGlyphs('christmas')).toEqual(['❄', '✦', '❄']);
    expect(getFestivalSparkleGlyphs('world-cup')).toEqual(['⚽', '★', '✦']);
  });
});

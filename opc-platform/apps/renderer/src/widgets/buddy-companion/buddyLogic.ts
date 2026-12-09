import { useEffect, useRef, useState } from 'react';
import {
  BUSY_PHASES as SHARED_BUSY_PHASES,
  formatBuddyActionBubbleText,
} from './buddyBubbleHelper';
import {
  createBuddyVisualSmoother,
  resolveBuddyVisualState,
  type ActiveThreadProgress,
  type BuddyClipKey,
  type BuddyVisualSmoother,
  type BuddyVisualState,
} from '@opc/shared/buddyActions';
import type { AssistantActivityPhase } from '@opc/shared/ipc';
import type { FestivalThemeId } from '@opc/shared/themePresets';
import type { BuddySizeId } from '@/shared/theme/types';

export interface BuddyBubble {
  text: string;
  detail?: string;
  persistent?: boolean;
  actionRoute?: string;
}

export const SIZE_PIXELS: Record<BuddySizeId, number> = {
  sm: 116,
  md: 156,
  lg: 196,
};

export const NEXT_SIZE: Record<BuddySizeId, BuddySizeId> = {
  sm: 'md',
  md: 'lg',
  lg: 'sm',
};

export const BUSY_PHASES: ReadonlySet<AssistantActivityPhase> = SHARED_BUSY_PHASES;

export const POKE_BUBBLE_KEYS = [
  'buddy.bubble.poke1',
  'buddy.bubble.poke2',
  'buddy.bubble.poke3',
  'buddy.bubble.poke4',
] as const;

export const AMBIENT_BUBBLE_KEYS = [
  'buddy.bubble.ambient1',
  'buddy.bubble.ambient2',
  'buddy.bubble.ambient3',
] as const;

const FESTIVAL_POKE_BUBBLE_KEYS: Partial<Record<FestivalThemeId, readonly string[]>> = {
  christmas: ['buddy.bubble.festival.christmas.poke1', 'buddy.bubble.festival.christmas.poke2'],
  'new-year': ['buddy.bubble.festival.newYear.poke1', 'buddy.bubble.festival.newYear.poke2'],
  'spring-festival': [
    'buddy.bubble.festival.springFestival.poke1',
    'buddy.bubble.festival.springFestival.poke2',
  ],
  'spring-equinox': [
    'buddy.bubble.festival.springEquinox.poke1',
    'buddy.bubble.festival.springEquinox.poke2',
  ],
  'dragon-boat': [
    'buddy.bubble.festival.dragonBoat.poke1',
    'buddy.bubble.festival.dragonBoat.poke2',
  ],
  'summer-solstice': [
    'buddy.bubble.festival.summerSolstice.poke1',
    'buddy.bubble.festival.summerSolstice.poke2',
  ],
  'mid-autumn': [
    'buddy.bubble.festival.midAutumn.poke1',
    'buddy.bubble.festival.midAutumn.poke2',
  ],
  'autumn-equinox': [
    'buddy.bubble.festival.autumnEquinox.poke1',
    'buddy.bubble.festival.autumnEquinox.poke2',
  ],
  'winter-solstice': [
    'buddy.bubble.festival.winterSolstice.poke1',
    'buddy.bubble.festival.winterSolstice.poke2',
  ],
  'world-cup': ['buddy.bubble.festival.worldCup.poke1', 'buddy.bubble.festival.worldCup.poke2'],
};

const FESTIVAL_AMBIENT_BUBBLE_KEYS: Partial<Record<FestivalThemeId, readonly string[]>> = {
  christmas: ['buddy.bubble.festival.christmas.ambient1'],
  'new-year': ['buddy.bubble.festival.newYear.ambient1'],
  'spring-festival': ['buddy.bubble.festival.springFestival.ambient1'],
  'spring-equinox': ['buddy.bubble.festival.springEquinox.ambient1'],
  'dragon-boat': ['buddy.bubble.festival.dragonBoat.ambient1'],
  'summer-solstice': ['buddy.bubble.festival.summerSolstice.ambient1'],
  'mid-autumn': ['buddy.bubble.festival.midAutumn.ambient1'],
  'autumn-equinox': ['buddy.bubble.festival.autumnEquinox.ambient1'],
  'winter-solstice': ['buddy.bubble.festival.winterSolstice.ambient1'],
  'world-cup': ['buddy.bubble.festival.worldCup.ambient1'],
};

export function pickBuddyBubbleKey(
  kind: 'poke' | 'ambient',
  festivalTheme: FestivalThemeId = 'none',
  random = Math.random,
): string {
  const base = kind === 'poke' ? POKE_BUBBLE_KEYS : AMBIENT_BUBBLE_KEYS;
  const extra =
    festivalTheme === 'none'
      ? undefined
      : (kind === 'poke'
          ? FESTIVAL_POKE_BUBBLE_KEYS[festivalTheme]
          : FESTIVAL_AMBIENT_BUBBLE_KEYS[festivalTheme]);
  if (extra && extra.length > 0 && random() < 0.6) {
    return extra[Math.floor(random() * extra.length)]!;
  }
  return base[Math.floor(random() * base.length)]!;
}

export function getFestivalSparkleGlyphs(
  festivalTheme: FestivalThemeId = 'none',
): readonly [string, string, string] {
  switch (festivalTheme) {
    case 'christmas':
      return ['❄', '✦', '❄'];
    case 'new-year':
      return ['✦', '★', '✧'];
    case 'spring-festival':
      return ['✦', '福', '✧'];
    case 'spring-equinox':
      return ['🌸', '✦', '🌿'];
    case 'dragon-boat':
      return ['🍃', '✦', '✧'];
    case 'summer-solstice':
      return ['🪷', '✦', '💧'];
    case 'mid-autumn':
      return ['🌕', '✦', '✨'];
    case 'autumn-equinox':
      return ['🍁', '✦', '🍂'];
    case 'winter-solstice':
      return ['❄', '✿', '✦'];
    case 'world-cup':
      return ['⚽', '★', '✦'];
    default:
      return ['✦', '✦', '✧'];
  }
}

export function resolveBuddyClip({
  flustered,
  poked,
  celebrating,
  phase,
  runningWorkerCount,
  activityToolName,
  activityDetail,
  activeThreads,
  listening,
  speaking,
  sleeping,
}: {
  flustered: boolean;
  poked: boolean;
  celebrating: boolean;
  phase: AssistantActivityPhase;
  runningWorkerCount: number;
  activityToolName?: string;
  activityDetail?: string;
  activeThreads?: Readonly<Record<string, ActiveThreadProgress>>;
  listening?: boolean;
  speaking?: boolean;
  sleeping?: boolean;
}): BuddyClipKey {
  const effectiveThreads: Readonly<Record<string, ActiveThreadProgress>> =
    activeThreads ??
    (runningWorkerCount > 0
      ? {
          _count: {
            threadId: '_count',
            title: '',
            actionKind: 'working',
            updatedAt: 0,
          },
        }
      : {});
  return resolveBuddyVisualState({
    flustered,
    poked,
    celebrating,
    phase,
    activityToolName,
    activityDetail,
    activeThreads: effectiveThreads,
    listening,
    speaking,
    sleeping,
  }).clip;
}

export function buildLiveStatusBubble(
  visual: BuddyVisualState,
  t: (key: string, params?: Record<string, string | number>) => string,
  actionRoute?: string,
): BuddyBubble | null {
  if (!visual.persistentBubble) return null;
  const text = formatBuddyActionBubbleText(visual.actionKind, visual.workerCount, t);
  if (!text) return null;
  const detail =
    visual.detail && visual.detail !== text && !visual.detail.includes(text)
      ? visual.detail
      : undefined;
  return {
    text,
    ...(detail ? { detail } : {}),
    persistent: true,
    ...(actionRoute ? { actionRoute } : {}),
  };
}

/** True while an active live Buddy mode must suppress or clear any stale celebration popup. */
export function isCelebrationOverridden({
  phase,
  runningWorkerCount,
  voiceRecording,
  ttsSpeaking,
}: {
  phase: AssistantActivityPhase;
  runningWorkerCount: number;
  voiceRecording: boolean;
  ttsSpeaking: boolean;
}): boolean {
  return (
    voiceRecording ||
    ttsSpeaking ||
    phase === 'waiting_user' ||
    phase === 'error' ||
    runningWorkerCount > 0
  );
}

/** True only on genuine completion transitions, never when backing out of waiting_user or during live audio. */
export function shouldCelebratePhaseTransition({
  prev,
  next,
  voiceRecording,
  ttsSpeaking,
}: {
  prev: AssistantActivityPhase;
  next: AssistantActivityPhase;
  voiceRecording: boolean;
  ttsSpeaking: boolean;
}): boolean {
  if (prev === next || voiceRecording || ttsSpeaking || !BUSY_PHASES.has(prev)) {
    return false;
  }
  return (
    next === 'completed' ||
    next === 'delivered' ||
    (next === 'idle' && prev !== 'waiting_user')
  );
}

/** Selects the visible Buddy bubble, giving active live-status states priority over stale celebration popups. */
export function resolveDisplayedBuddyBubble({
  dragging,
  isPeek,
  celebrating,
  transientBubble,
  liveBubble,
  hoverBubble,
}: {
  dragging: boolean;
  isPeek: boolean;
  celebrating: boolean;
  transientBubble: BuddyBubble | null;
  liveBubble: BuddyBubble | null;
  hoverBubble: BuddyBubble | null;
}): BuddyBubble | null {
  if (dragging || isPeek) return null;
  if (celebrating && liveBubble) return liveBubble;
  return transientBubble ?? liveBubble ?? hoverBubble;
}

/**
 * Smooths rapid tool-to-tool transitions in React UI using the shared temporal
 * smoother while preserving immediate response for pokes and urgent interactions.
 */
export function useSmoothedBuddyVisualState(
  rawState: BuddyVisualState,
  urgentInteraction = false,
): BuddyVisualState {
  const [smoothed, setSmoothed] = useState(rawState);
  const smootherRef = useRef<BuddyVisualSmoother | null>(null);

  useEffect(() => {
    if (!smootherRef.current) {
      smootherRef.current = createBuddyVisualSmoother(rawState, setSmoothed);
    } else {
      smootherRef.current.update(rawState, { urgentInteraction });
    }
  }, [rawState, urgentInteraction]);

  useEffect(() => {
    return () => {
      smootherRef.current?.dispose();
      smootherRef.current = null;
    };
  }, []);

  return smoothed;
}

import { memo, useEffect, useRef, useState } from 'react';
import {
  createBuddyClipCrossfadeController,
  resolveAvailableBuddyClip,
  type BuddyActionKind,
  type BuddyClipCrossfadeController,
  type BuddyClipKey,
  type BuddyCrossfadeSnapshot,
} from '@opc/shared/buddyActions';
import type { AssistantActivityPhase } from '@opc/shared/ipc';
import codingClip from '@opc/shared/buddy/coding.webp';
import completedClip from '@opc/shared/buddy/completed.webp';
import errorClip from '@opc/shared/buddy/error.webp';
import idleClip from '@opc/shared/buddy/idle.webp';
import imageGenClip from '@opc/shared/buddy/image_gen.webp';
import listeningClip from '@opc/shared/buddy/listening.webp';
import readingDocsClip from '@opc/shared/buddy/reading_docs.webp';
import searchingClip from '@opc/shared/buddy/searching.webp';
import sleepingClip from '@opc/shared/buddy/sleeping.webp';
import speakingClip from '@opc/shared/buddy/speaking.webp';
import staticBear from '@opc/shared/buddy/static.webp';
import thinkingClip from '@opc/shared/buddy/thinking.webp';
import videoGenClip from '@opc/shared/buddy/video_gen.webp';
import waitingUserClip from '@opc/shared/buddy/waiting_user.webp';
import workingClip from '@opc/shared/buddy/working.webp';
import { hapticTap } from '../native/androidBridge';

export type MobileBuddyClipKey = BuddyClipKey;

const CLIP_SOURCES: Record<BuddyClipKey, string> = {
  idle: idleClip,
  thinking: thinkingClip,
  working: workingClip,
  completed: completedClip,
  error: errorClip,
  video_gen: videoGenClip,
  image_gen: imageGenClip,
  searching: searchingClip,
  reading_docs: readingDocsClip,
  coding: codingClip,
  speaking: speakingClip,
  listening: listeningClip,
  waiting_user: waitingUserClip,
  sleeping: sleepingClip,
};

const LOADED_CLIP_KEYS = new Set<BuddyClipKey>(Object.keys(CLIP_SOURCES) as BuddyClipKey[]);

function resolveClip(phase: AssistantActivityPhase, poked: boolean): BuddyClipKey {
  if (poked) return 'completed';
  switch (phase) {
    case 'thinking':
    case 'organizing':
    case 'waiting_user':
      return 'thinking';
    case 'delegating':
    case 'working':
    case 'typing':
      return 'working';
    case 'delivered':
    case 'completed':
      return 'completed';
    case 'error':
      return 'error';
    case 'idle':
    default:
      return 'idle';
  }
}

function usePrefersReducedMotion(): boolean {
  const [reduced, setReduced] = useState(() =>
    typeof window !== 'undefined' &&
    Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)').matches),
  );

  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return undefined;
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    const update = () => setReduced(mq.matches);
    update();
    mq.addEventListener('change', update);
    return () => mq.removeEventListener('change', update);
  }, []);

  return reduced;
}

function useCrossfadeClipMedia(targetSrc: string, isAnimated: boolean) {
  const [snap, setSnap] = useState<BuddyCrossfadeSnapshot>(() => ({
    displayedSrc: targetSrc,
    exitingLayer: null,
    transitionId: 0,
    stage: 'steady',
  }));
  const initialSrcRef = useRef(targetSrc);
  const ctrlRef = useRef<BuddyClipCrossfadeController | null>(null);
  const fgImgRef = useRef<HTMLImageElement | null>(null);

  useEffect(() => {
    if (!isAnimated) {
      ctrlRef.current?.cancel();
      return undefined;
    }
    let cancelled = false;
    void Promise.resolve().then(() => {
      if (cancelled) return;
      if (!ctrlRef.current) {
        ctrlRef.current = createBuddyClipCrossfadeController(initialSrcRef.current, setSnap);
      }
      ctrlRef.current.requestSwap(targetSrc);
    });
    return () => {
      cancelled = true;
    };
  }, [targetSrc, isAnimated]);

  useEffect(() => {
    if (isAnimated && snap.stage === 'loading' && fgImgRef.current?.complete) {
      const raf = window.requestAnimationFrame(() => {
        ctrlRef.current?.markLoaded(snap.transitionId);
      });
      return () => window.cancelAnimationFrame(raf);
    }
    return undefined;
  }, [isAnimated, snap.stage, snap.transitionId]);

  useEffect(() => {
    return () => {
      ctrlRef.current?.dispose();
      ctrlRef.current = null;
    };
  }, []);

  return {
    displayedSrc: isAnimated ? snap.displayedSrc : targetSrc,
    exitingLayer: isAnimated ? snap.exitingLayer : null,
    transitionId: isAnimated ? snap.transitionId : 0,
    stage: isAnimated ? snap.stage : ('steady' as const),
    fgImgRef,
    markLoaded: (transitionId: number) => ctrlRef.current?.markLoaded(transitionId),
  };
}

const SIZE_CLASSES: Record<'xs' | 'sm' | 'md' | 'lg' | 'xl', string> = {
  xs: 'size-7',
  sm: 'size-9',
  md: 'size-11',
  lg: 'size-16',
  xl: 'size-28',
};

interface MobileBuddyMarkProps {
  size?: 'xs' | 'sm' | 'md' | 'lg' | 'xl';
  fill?: boolean;
  phase?: AssistantActivityPhase;
  actionKind?: BuddyActionKind;
  clipOverride?: BuddyClipKey;
  listening?: boolean;
  animated?: boolean;
  interactive?: boolean;
  showShadow?: boolean;
  showAura?: boolean;
  ariaLabel?: string;
  onPoke?: () => void;
}

/**
 * Mobile companion rendering desktop Buddy's 3D transparent polar-bear WebP clips
 * with touch-friendly poke bounce, listening tilt, semantic action clips, and reduced-motion support.
 */
export const MobileBuddyMark = memo(function MobileBuddyMark({
  size = 'sm',
  fill = false,
  phase = 'idle',
  actionKind,
  clipOverride,
  listening = false,
  animated = true,
  interactive = false,
  showShadow = true,
  showAura,
  ariaLabel = '轻戳 Buddy 桌宠互动',
  onPoke,
}: MobileBuddyMarkProps) {
  const [poked, setPoked] = useState(false);
  const [pokeCount, setPokeCount] = useState(0);
  const prefersReducedMotion = usePrefersReducedMotion();
  const isAnimated = animated && !prefersReducedMotion;
  const renderAura = showAura ?? size !== 'xs';

  useEffect(() => {
    if (!poked) return undefined;
    const timer = window.setTimeout(() => setPoked(false), 3200);
    return () => window.clearTimeout(timer);
  }, [poked, pokeCount]);

  const handleClick = () => {
    if (!interactive) return;
    setPoked(true);
    setPokeCount((n) => n + 1);
    void hapticTap('light');
    onPoke?.();
  };

  const desiredClip = poked ? 'completed' : (clipOverride ?? resolveClip(phase, false));
  const clip = resolveAvailableBuddyClip(desiredClip, LOADED_CLIP_KEYS);
  const activeSrc = isAnimated ? (CLIP_SOURCES[clip] ?? staticBear) : staticBear;
  const { displayedSrc, exitingLayer, transitionId, stage, fgImgRef, markLoaded } =
    useCrossfadeClipMedia(activeSrc, isAnimated);
  const phaseClass = isAnimated ? `buddy-mark-${phase}` : 'buddy-mark-static';
  const actionClass = isAnimated && actionKind ? `buddy-mark-action-${actionKind}` : '';
  const imgKey = isAnimated ? `fg-${transitionId}-${poked ? pokeCount : 0}` : 'static';

  const body = (
    <>
      {renderAura ? <span className="buddy-mark-aura" aria-hidden="true" /> : null}
      {showShadow ? <span className="buddy-mark-shadow" aria-hidden="true" /> : null}
      <span
        className={`buddy-mark-stage relative z-10 flex size-full items-center justify-center ${
          fill ? 'scale-[1.12]' : ''
        }`}
      >
        <img
          ref={fgImgRef}
          key={imgKey}
          src={displayedSrc}
          alt=""
          draggable={false}
          decoding="sync"
          onLoad={() => markLoaded(transitionId)}
          onError={() => markLoaded(transitionId)}
          className={[
            'buddy-mark-media relative z-10 size-full object-contain',
            stage === 'fading' ? 'buddy-mark-media-enter' : '',
          ]
            .filter(Boolean)
            .join(' ')}
        />
        {exitingLayer ? (
          <img
            key={`exit-${exitingLayer.id}`}
            src={exitingLayer.src}
            alt=""
            aria-hidden="true"
            draggable={false}
            className={[
              'buddy-mark-media pointer-events-none absolute inset-0 z-20 size-full object-contain',
              stage === 'fading' ? 'buddy-mark-media-exit' : '',
            ]
              .filter(Boolean)
              .join(' ')}
          />
        ) : null}
      </span>
    </>
  );

  const classes = [
    'buddy-mark',
    phaseClass,
    actionClass,
    listening ? 'buddy-mark-listening' : '',
    poked ? 'buddy-mark-poked' : '',
    'relative inline-flex shrink-0 items-center justify-center select-none',
    fill ? 'size-full' : SIZE_CLASSES[size],
  ]
    .filter(Boolean)
    .join(' ');

  if (interactive) {
    return (
      <button
        type="button"
        aria-label={ariaLabel}
        onClick={handleClick}
        className={`${classes} cursor-pointer rounded-full border-0 bg-transparent p-0`}
      >
        {body}
      </button>
    );
  }

  return (
    <span className={classes} aria-hidden="true">
      {body}
    </span>
  );
});

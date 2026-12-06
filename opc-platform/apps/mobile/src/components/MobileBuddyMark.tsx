import { memo, useEffect, useState } from 'react';
import type { AssistantActivityPhase } from '@opc/shared/ipc';
import completedClip from '@opc/shared/buddy/completed.webp';
import errorClip from '@opc/shared/buddy/error.webp';
import idleClip from '@opc/shared/buddy/idle.webp';
import staticBear from '@opc/shared/buddy/static.webp';
import thinkingClip from '@opc/shared/buddy/thinking.webp';
import workingClip from '@opc/shared/buddy/working.webp';
import { hapticTap } from '../native/androidBridge';

export type MobileBuddyClipKey = 'idle' | 'thinking' | 'working' | 'completed' | 'error';

const CLIP_SOURCES: Record<MobileBuddyClipKey, string> = {
  idle: idleClip,
  thinking: thinkingClip,
  working: workingClip,
  completed: completedClip,
  error: errorClip,
};

function resolveClip(phase: AssistantActivityPhase, poked: boolean): MobileBuddyClipKey {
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
 * with touch-friendly poke bounce, listening tilt, and reduced-motion support.
 */
export const MobileBuddyMark = memo(function MobileBuddyMark({
  size = 'sm',
  fill = false,
  phase = 'idle',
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

  const clip = resolveClip(phase, poked);
  const activeSrc = isAnimated ? CLIP_SOURCES[clip] : staticBear;
  const phaseClass = isAnimated ? `buddy-mark-${phase}` : 'buddy-mark-static';
  const imgKey = isAnimated ? `${clip}-${poked ? pokeCount : 0}` : 'static';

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
          key={imgKey}
          src={activeSrc}
          alt=""
          draggable={false}
          decoding="async"
          className="buddy-mark-media size-full object-contain"
        />
      </span>
    </>
  );

  const classes = [
    'buddy-mark',
    phaseClass,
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

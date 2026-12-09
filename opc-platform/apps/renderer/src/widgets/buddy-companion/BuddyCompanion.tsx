import { useCallback, useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { ChevronRight, Maximize2, Minimize2, RotateCcw } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router-dom';
import {
  applyWorkerProgressToThreads,
  resolveBuddyVisualState,
  type ActiveThreadProgress,
} from '@opc/shared/buddyActions';
import type { AssistantActivity, AssistantActivityPhase } from '@opc/shared/ipc';
import { useUiPrefs } from '@/shared/prefs/useUiPrefs';
import { useResolvedFestivalTheme } from '@/shared/theme/useResolvedFestivalTheme';
import type { BuddyPosition } from '@/shared/theme/types';
import { subscribeBuddySignal } from '@/shared/ui/buddyEvents';
import { BuddyMark } from '@/shared/ui/BuddyMark';
import { BuddyStatusBubble } from './BuddyStatusBubble';
import {
  buildLiveStatusBubble,
  BUSY_PHASES,
  getFestivalSparkleGlyphs,
  isCelebrationOverridden,
  NEXT_SIZE,
  pickBuddyBubbleKey,
  resolveDisplayedBuddyBubble,
  shouldCelebratePhaseTransition,
  SIZE_PIXELS,
  useSmoothedBuddyVisualState,
  type BuddyBubble,
} from './buddyLogic';

interface BuddyCompanionProps {
  activity?: AssistantActivity;
  /** Hide while WelcomeCanvas renders the centered 180px hero bear. */
  hidden?: boolean;
  /** True when the user is viewing the chat workspace. */
  isOnChatPage: boolean;
}

const DEFAULT_POSITION: BuddyPosition = { right: 24, bottom: 24 };

function clampPosition(
  pos: BuddyPosition,
  sizePx: number,
  viewportW: number,
  viewportH: number,
): BuddyPosition {
  const minRight = 16;
  const minBottom = 16;
  const maxRight = Math.max(minRight, viewportW - 64 - sizePx - 16);
  const maxBottom = Math.max(minBottom, viewportH - 44 - sizePx - 24);
  return {
    right: Math.round(Math.min(maxRight, Math.max(minRight, pos.right))),
    bottom: Math.round(Math.min(maxBottom, Math.max(minBottom, pos.bottom))),
  };
}

/**
 * Persistent borderless polar-bear desktop companion living across all pages.
 * Reacts to chat activity, background workers, user typing/file drops, pointer
 * dragging, edge peeking, and poke easter eggs.
 */
export function BuddyCompanion({ activity, hidden = false, isOnChatPage }: BuddyCompanionProps) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const companion = useUiPrefs((state) => state.buddyCompanion);
  const festivalTheme = useResolvedFestivalTheme();
  const updateBuddyCompanion = useUiPrefs((state) => state.updateBuddyCompanion);
  const resetBuddyPosition = useUiPrefs((state) => state.resetBuddyPosition);

  const [viewport, setViewport] = useState(() => ({
    w: typeof window !== 'undefined' ? window.innerWidth : 1280,
    h: typeof window !== 'undefined' ? window.innerHeight : 800,
  }));
  const [activeThreads, setActiveThreads] = useState<Record<string, ActiveThreadProgress>>({});
  const [listening, setListening] = useState(false);
  const [voiceRecording, setVoiceRecording] = useState(false);
  const [ttsSpeaking, setTtsSpeaking] = useState(false);
  const [sleeping, setSleeping] = useState(false);
  const [fileDragging, setFileDragging] = useState(false);
  const [hovered, setHovered] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [dragPos, setDragPos] = useState<BuddyPosition | null>(null);
  const [poked, setPoked] = useState(false);
  const [flustered, setFlustered] = useState(false);
  const [celebrating, setCelebrating] = useState(false);
  const [replayNonce, setReplayNonce] = useState(0);
  const [bubble, setBubble] = useState<BuddyBubble | null>(null);

  const bubbleTimerRef = useRef<number | null>(null);
  const pokeTimerRef = useRef<number | null>(null);
  const flusterTimerRef = useRef<number | null>(null);
  const celebrateTimerRef = useRef<number | null>(null);
  const listenTimerRef = useRef<number | null>(null);
  const tapTimestampsRef = useRef<number[]>([]);
  const lastAmbientAtRef = useRef<number>(0);
  const prevPhaseRef = useRef<AssistantActivityPhase>(activity?.phase ?? 'idle');
  const prevWorkerCountRef = useRef(0);
  const dragSessionRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    startRight: number;
    startBottom: number;
    moved: boolean;
  } | null>(null);

  const phase: AssistantActivityPhase = activity?.phase ?? 'idle';
  const runningWorkerCount = Object.keys(activeThreads).length;
  const isPeek = companion.dock === 'peek';
  const busyNowRef = useRef(false);
  busyNowRef.current = flustered || runningWorkerCount > 0 || BUSY_PHASES.has(phase);
  const phaseRef = useRef<AssistantActivityPhase>(phase);
  phaseRef.current = phase;
  const voiceRecordingRef = useRef(voiceRecording);
  voiceRecordingRef.current = voiceRecording;
  const ttsSpeakingRef = useRef(ttsSpeaking);
  ttsSpeakingRef.current = ttsSpeaking;
  const baseSize = SIZE_PIXELS[companion.size];
  const effectiveSize = viewport.w < 960 ? Math.min(baseSize, 120) : baseSize;

  const dockedPos = useMemo(
    () =>
      clampPosition(
        companion.position ?? DEFAULT_POSITION,
        effectiveSize,
        viewport.w,
        viewport.h,
      ),
    [companion.position, effectiveSize, viewport.w, viewport.h],
  );

  const showBubble = useCallback(
    (next: BuddyBubble, durationMs = 3400) => {
      if (!useUiPrefs.getState().buddyCompanion.bubbles) return;
      if (bubbleTimerRef.current !== null) {
        window.clearTimeout(bubbleTimerRef.current);
      }
      setBubble(next);
      bubbleTimerRef.current = window.setTimeout(() => {
        bubbleTimerRef.current = null;
        setBubble(null);
      }, durationMs);
    },
    [],
  );

  const triggerCelebration = useCallback(
    (message?: BuddyBubble, durationMs = 3600) => {
      if (celebrateTimerRef.current !== null) {
        window.clearTimeout(celebrateTimerRef.current);
      }
      setCelebrating(true);
      setReplayNonce((n) => n + 1);
      if (message) showBubble(message, durationMs);
      celebrateTimerRef.current = window.setTimeout(() => {
        celebrateTimerRef.current = null;
        setCelebrating(false);
      }, durationMs);
    },
    [showBubble],
  );

  // Clean up timers on unmount.
  useEffect(() => {
    return () => {
      if (bubbleTimerRef.current !== null) window.clearTimeout(bubbleTimerRef.current);
      if (pokeTimerRef.current !== null) window.clearTimeout(pokeTimerRef.current);
      if (flusterTimerRef.current !== null) window.clearTimeout(flusterTimerRef.current);
      if (celebrateTimerRef.current !== null) window.clearTimeout(celebrateTimerRef.current);
      if (listenTimerRef.current !== null) window.clearTimeout(listenTimerRef.current);
    };
  }, []);

  // Track viewport size for responsive scaling & safe coordinate clamping.
  useEffect(() => {
    const onResize = () => {
      setViewport({ w: window.innerWidth, h: window.innerHeight });
    };
    window.addEventListener('resize', onResize, { passive: true });
    return () => window.removeEventListener('resize', onResize);
  }, []);

  const clearCelebration = useCallback(() => {
    if (celebrateTimerRef.current !== null) {
      window.clearTimeout(celebrateTimerRef.current);
      celebrateTimerRef.current = null;
    }
    setCelebrating(false);
    if (bubbleTimerRef.current !== null) {
      window.clearTimeout(bubbleTimerRef.current);
      bubbleTimerRef.current = null;
    }
    setBubble(null);
  }, []);

  // Track live background worker tasks + active tool semantics.
  useEffect(() => {
    const onProgress = window.opc?.work?.onProgress;
    if (!onProgress) return undefined;
    return onProgress((event) => {
      if (event.state === 'running' && event.phase === 'tool_start') {
        clearCelebration();
      }
      setActiveThreads((current) => applyWorkerProgressToThreads(current, event));
    });
  }, [clearCelebration]);

  // Celebrate when background workers finish a batch unless Buddy already entered a higher-priority live state.
  useEffect(() => {
    const prev = prevWorkerCountRef.current;
    prevWorkerCountRef.current = runningWorkerCount;
    if (
      prev > 0 &&
      runningWorkerCount === 0 &&
      !isCelebrationOverridden({
        phase: phaseRef.current,
        runningWorkerCount: 0,
        voiceRecording: voiceRecordingRef.current,
        ttsSpeaking: ttsSpeakingRef.current,
      })
    ) {
      triggerCelebration({
        text: t(isOnChatPage ? 'buddy.bubble.completed' : 'buddy.bubble.completedAway'),
        actionRoute: isOnChatPage ? undefined : '/chat',
      });
    }
  }, [runningWorkerCount, isOnChatPage, t, triggerCelebration]);

  // Listen to Composer typing & file drag/drop signals.
  useEffect(() => {
    return subscribeBuddySignal((signal) => {
      if (signal.kind === 'typing') {
        setListening(true);
        if (listenTimerRef.current !== null) window.clearTimeout(listenTimerRef.current);
        listenTimerRef.current = window.setTimeout(() => {
          listenTimerRef.current = null;
          setListening(false);
        }, 1400);
        return;
      }
      if (signal.kind === 'file-drag') {
        setFileDragging(signal.active);
        return;
      }
      if (signal.kind === 'file-drop') {
        setFileDragging(false);
        setListening(true);
        if (listenTimerRef.current !== null) window.clearTimeout(listenTimerRef.current);
        listenTimerRef.current = window.setTimeout(() => {
          listenTimerRef.current = null;
          setListening(false);
        }, 700);
        showBubble({ text: t('buddy.bubble.fileDrop') }, 2400);
        return;
      }
      if (signal.kind === 'sent') {
        setListening(false);
        setFileDragging(false);
        return;
      }
      if (signal.kind === 'voice') {
        const rec = signal.state === 'recording';
        setVoiceRecording(rec);
        if (rec) clearCelebration();
        return;
      }
      if (signal.kind === 'tts') {
        setTtsSpeaking(signal.speaking);
        if (signal.speaking) clearCelebration();
        return;
      }
      if (signal.kind === 'brand-summon') {
        setSleeping(false);
        const wasPeek = useUiPrefs.getState().buddyCompanion.dock === 'peek';
        if (wasPeek) {
          updateBuddyCompanion({ dock: 'floating' });
        }
        if (wasPeek || !busyNowRef.current) {
          if (pokeTimerRef.current !== null) window.clearTimeout(pokeTimerRef.current);
          setPoked(true);
          setReplayNonce((n) => n + 1);
          showBubble({ text: t(wasPeek ? 'buddy.bubble.wakeUp' : 'buddy.bubble.poke1') }, 2600);
          pokeTimerRef.current = window.setTimeout(() => {
            pokeTimerRef.current = null;
            setPoked(false);
          }, 2600);
        }
      }
    });
  }, [clearCelebration, showBubble, t, updateBuddyCompanion]);

  // Immediately clear any lingering completion celebration when a higher-priority live state begins.
  useEffect(() => {
    if (
      celebrating &&
      isCelebrationOverridden({
        phase,
        runningWorkerCount,
        voiceRecording,
        ttsSpeaking,
      })
    ) {
      clearCelebration();
    }
  }, [celebrating, phase, runningWorkerCount, voiceRecording, ttsSpeaking, clearCelebration]);

  // React to assistant completion / error phase transitions; live working states stay persistent via `visualState`.
  useEffect(() => {
    const prev = prevPhaseRef.current;
    prevPhaseRef.current = phase;
    if (prev === phase) return;

    if (phase === 'waiting_user') {
      clearCelebration();
    } else if (
      shouldCelebratePhaseTransition({
        prev,
        next: phase,
        voiceRecording: voiceRecordingRef.current,
        ttsSpeaking: ttsSpeakingRef.current,
      })
    ) {
      triggerCelebration({
        text: t(isOnChatPage ? 'buddy.bubble.completed' : 'buddy.bubble.completedAway'),
        actionRoute: isOnChatPage ? undefined : '/chat',
      });
    } else if (phase === 'error') {
      clearCelebration();
      setReplayNonce((n) => n + 1);
      showBubble(
        {
          text: t('buddy.bubble.error'),
          actionRoute: isOnChatPage ? undefined : '/chat',
        },
        4200,
      );
    }
  }, [phase, isOnChatPage, clearCelebration, showBubble, triggerCelebration, t]);

  const rawVisualState = useMemo(
    () =>
      resolveBuddyVisualState({
        phase,
        activityToolName: activity?.toolName,
        activityDetail: activity?.detail,
        activeThreads,
        flustered,
        poked,
        celebrating,
        listening: listening || fileDragging || voiceRecording,
        speaking: ttsSpeaking,
        sleeping,
      }),
    [
      phase,
      activity?.toolName,
      activity?.detail,
      activeThreads,
      flustered,
      poked,
      celebrating,
      listening,
      fileDragging,
      voiceRecording,
      ttsSpeaking,
      sleeping,
    ],
  );
  const visualState = useSmoothedBuddyVisualState(rawVisualState, flustered || poked);
  const resolvedClip = visualState.clip;

  // Transition into calm standing sleep after extended unbroken idle (~3 min).
  useEffect(() => {
    const canSleep =
      companion.enabled &&
      !hidden &&
      !isPeek &&
      !dragging &&
      !hovered &&
      !listening &&
      !fileDragging &&
      !voiceRecording &&
      !ttsSpeaking &&
      !poked &&
      !flustered &&
      !celebrating &&
      phase === 'idle' &&
      runningWorkerCount === 0;

    if (!canSleep) {
      setSleeping(false);
      return undefined;
    }
    if (sleeping) return undefined;

    const timer = window.setTimeout(() => {
      if (typeof document !== 'undefined' && document.hidden) return;
      setSleeping(true);
      if (useUiPrefs.getState().buddyCompanion.bubbles) {
        showBubble({ text: t('buddy.bubble.sleeping') }, 3600);
      }
    }, 180_000);

    return () => window.clearTimeout(timer);
  }, [
    companion.enabled,
    hidden,
    isPeek,
    dragging,
    hovered,
    listening,
    fileDragging,
    voiceRecording,
    ttsSpeaking,
    poked,
    flustered,
    celebrating,
    phase,
    runningWorkerCount,
    sleeping,
    showBubble,
    t,
  ]);

  // Low-frequency ambient greeting when staying idle for a while.
  useEffect(() => {
    if (
      !companion.enabled ||
      hidden ||
      isPeek ||
      dragging ||
      !companion.bubbles ||
      resolvedClip !== 'idle'
    ) {
      return undefined;
    }

    const timer = window.setTimeout(() => {
      if (typeof document !== 'undefined' && document.hidden) return;
      const now = Date.now();
      if (now - lastAmbientAtRef.current < 180_000) return;
      lastAmbientAtRef.current = now;
      const key = pickBuddyBubbleKey('ambient', festivalTheme);
      showBubble({ text: t(key) }, 3400);
    }, 60_000);

    return () => window.clearTimeout(timer);
  }, [companion.enabled, companion.bubbles, festivalTheme, hidden, isPeek, dragging, resolvedClip, showBubble, t]);

  const handleTap = useCallback(() => {
    const wasSleeping = sleeping;
    if (wasSleeping) {
      setSleeping(false);
    }
    if (isPeek) {
      updateBuddyCompanion({ dock: 'floating' });
      if (pokeTimerRef.current !== null) window.clearTimeout(pokeTimerRef.current);
      setPoked(true);
      setReplayNonce((n) => n + 1);
      showBubble({ text: t('buddy.bubble.wakeUp') }, 3000);
      pokeTimerRef.current = window.setTimeout(() => {
        pokeTimerRef.current = null;
        setPoked(false);
      }, 2400);
      return;
    }

    const now = Date.now();
    const recent = tapTimestampsRef.current.filter((ts) => now - ts < 1800);
    recent.push(now);
    tapTimestampsRef.current = recent;

    if (recent.length >= 3) {
      tapTimestampsRef.current = [];
      setPoked(false);
      if (pokeTimerRef.current !== null) {
        window.clearTimeout(pokeTimerRef.current);
        pokeTimerRef.current = null;
      }
      if (flusterTimerRef.current !== null) window.clearTimeout(flusterTimerRef.current);
      setFlustered(true);
      setReplayNonce((n) => n + 1);
      showBubble({ text: t('buddy.bubble.triplePoke') }, 3000);
      flusterTimerRef.current = window.setTimeout(() => {
        flusterTimerRef.current = null;
        setFlustered(false);
      }, 2600);
      return;
    }

    setFlustered(false);
    if (pokeTimerRef.current !== null) window.clearTimeout(pokeTimerRef.current);
    setPoked(true);
    setReplayNonce((n) => n + 1);
    const key = wasSleeping
      ? 'buddy.bubble.wakeFromSleep'
      : pickBuddyBubbleKey('poke', festivalTheme);
    showBubble({ text: t(key) }, 3200);
    pokeTimerRef.current = window.setTimeout(() => {
      pokeTimerRef.current = null;
      setPoked(false);
    }, 3500);
  }, [festivalTheme, isPeek, showBubble, sleeping, t, updateBuddyCompanion]);

  const onPointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    if ((event.target as HTMLElement).closest('[data-buddy-control]')) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    dragSessionRef.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      startRight: dockedPos.right,
      startBottom: dockedPos.bottom,
      moved: false,
    };
  };

  const onPointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    const session = dragSessionRef.current;
    if (!session || session.pointerId !== event.pointerId || isPeek) return;
    const dx = event.clientX - session.startX;
    const dy = event.clientY - session.startY;
    if (!session.moved && Math.hypot(dx, dy) < 6) return;
    session.moved = true;
    setDragging(true);
    const nextPos = clampPosition(
      {
        right: session.startRight - dx,
        bottom: session.startBottom - dy,
      },
      effectiveSize,
      viewport.w,
      viewport.h,
    );
    setDragPos(nextPos);
  };

  const finishPointer = (event: ReactPointerEvent<HTMLDivElement>, cancelled = false) => {
    const session = dragSessionRef.current;
    if (!session || session.pointerId !== event.pointerId) return;
    dragSessionRef.current = null;
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }

    if (session.moved && !cancelled && dragPos) {
      updateBuddyCompanion({ position: dragPos });
      setDragging(false);
      setDragPos(null);
      return;
    }

    setDragging(false);
    setDragPos(null);
    if (!cancelled && !session.moved) {
      handleTap();
    }
  };

  if (!companion.enabled || hidden) return null;

  const activePos = isPeek
    ? { right: 0, bottom: Math.max(40, Math.min(dockedPos.bottom, viewport.h - 44 - effectiveSize - 24)) }
    : (dragPos ?? dockedPos);

  const rawLiveBubble: BuddyBubble | null = companion.bubbles
    ? buildLiveStatusBubble(visualState, t, isOnChatPage ? undefined : '/chat')
    : null;
  const liveBubble: BuddyBubble | null = !bubble ? rawLiveBubble : null;

  const hoverStatusBubble: BuddyBubble | null =
    !bubble &&
    !liveBubble &&
    hovered &&
    !isPeek &&
    (runningWorkerCount > 0 || BUSY_PHASES.has(phase) || visualState.actionKind === 'sleeping')
      ? buildLiveStatusBubble(
          visualState,
          t,
          isOnChatPage ? undefined : '/chat',
        ) ?? {
          text:
            visualState.actionKind === 'sleeping'
              ? t('buddy.bubble.sleeping')
              : runningWorkerCount > 0
                ? t('buddy.bubble.workingCount', { count: runningWorkerCount })
                : t(`chat.activity.${phase}`),
          actionRoute: isOnChatPage ? undefined : '/chat',
        }
      : null;

  const displayedBubble = resolveDisplayedBuddyBubble({
    dragging,
    isPeek,
    celebrating,
    transientBubble: bubble,
    liveBubble: rawLiveBubble,
    hoverBubble: hoverStatusBubble,
  });
  const alignBubbleLeft = activePos.right < 110;
  const showSparkles = !isPeek && (poked || (celebrating && !rawLiveBubble));
  const [sparkleA, sparkleB, sparkleC] = getFestivalSparkleGlyphs(festivalTheme);

  return (
    <div
      className={[
        'buddy-companion group pointer-events-none fixed z-30 select-none',
        dragging ? 'buddy-companion-dragging' : '',
        isPeek ? 'buddy-companion-peek' : '',
        !isPeek && (listening || fileDragging) ? 'buddy-companion-listening' : '',
      ]
        .filter(Boolean)
        .join(' ')}
      style={{
        right: `${activePos.right}px`,
        bottom: `${activePos.bottom}px`,
        width: `${effectiveSize}px`,
        height: `${effectiveSize}px`,
      }}
      aria-live="polite"
    >
      {displayedBubble ? (
        <BuddyStatusBubble
          bubble={displayedBubble}
          actionKind={visualState.actionKind}
          alignRightEdge={alignBubbleLeft}
          onActionClick={(target) => {
            setBubble(null);
            navigate(target);
          }}
        />
      ) : null}

      {showSparkles ? (
        <span className="buddy-companion-sparkles pointer-events-none" aria-hidden>
          <span className="buddy-sparkle buddy-sparkle-a">{sparkleA}</span>
          <span className="buddy-sparkle buddy-sparkle-b">{sparkleB}</span>
          <span className="buddy-sparkle buddy-sparkle-c">{sparkleC}</span>
        </span>
      ) : null}

      <div
        role="button"
        tabIndex={0}
        aria-label={isPeek ? t('buddy.controls.wake') : t('buddy.controls.dragHint')}
        title={isPeek ? t('buddy.controls.wake') : t('buddy.controls.dragHint')}
        onMouseEnter={() => setHovered(true)}
        onMouseLeave={() => setHovered(false)}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={(e) => finishPointer(e, false)}
        onPointerCancel={(e) => finishPointer(e, true)}
        onKeyDown={(event) => {
          if (event.key === 'Enter' || event.key === ' ') {
            event.preventDefault();
            handleTap();
          }
        }}
        className={[
          'buddy-companion-body pointer-events-auto relative flex size-full items-center justify-center rounded-full outline-none focus-visible:ring-2 focus-visible:ring-accent/50',
          isPeek ? 'cursor-pointer' : dragging ? 'cursor-grabbing' : 'cursor-grab',
        ].join(' ')}
      >
        <BuddyMark
          size="fill"
          phase={phase}
          actionKind={visualState.actionKind}
          animated
          lookAt={!isPeek && !dragging}
          clipOverride={resolvedClip}
          replayNonce={replayNonce}
          showShadow={!isPeek && !dragging}
        />

        {!isPeek ? (
          <div
            data-buddy-control="true"
            className="buddy-companion-controls pointer-events-none absolute -bottom-1 left-1/2 z-20 flex -translate-x-1/2 items-center gap-1 rounded-full px-1.5 py-0.5 opacity-0 transition-opacity duration-150 group-hover:pointer-events-auto group-hover:opacity-100 group-focus-within:pointer-events-auto group-focus-within:opacity-100"
          >
            <button
              type="button"
              onClick={() => updateBuddyCompanion({ dock: 'peek' })}
              title={t('buddy.controls.peek')}
              aria-label={t('buddy.controls.peek')}
              className="buddy-companion-ctrl-btn"
            >
              <ChevronRight size={13} strokeWidth={2.2} />
            </button>
            <button
              type="button"
              onClick={() => updateBuddyCompanion({ size: NEXT_SIZE[companion.size] })}
              title={t('buddy.controls.cycleSize')}
              aria-label={t('buddy.controls.cycleSize')}
              className="buddy-companion-ctrl-btn"
            >
              {companion.size === 'lg' ? (
                <Minimize2 size={12} strokeWidth={2.2} />
              ) : (
                <Maximize2 size={12} strokeWidth={2.2} />
              )}
            </button>
            {companion.position ? (
              <button
                type="button"
                onClick={resetBuddyPosition}
                title={t('buddy.controls.resetPos')}
                aria-label={t('buddy.controls.resetPos')}
                className="buddy-companion-ctrl-btn"
              >
                <RotateCcw size={12} strokeWidth={2.2} />
              </button>
            ) : null}
          </div>
        ) : null}
      </div>
    </div>
  );
}

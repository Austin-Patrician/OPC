import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import { AppWindow, ChevronLeft, ChevronRight, Maximize2, Minimize2, RotateCcw } from 'lucide-react';
import {
  applyWorkerProgressToThreads,
  resolveBuddyVisualState,
  type ActiveThreadProgress,
} from '@opc/shared/buddyActions';
import type { AssistantActivityPhase, BuddyOverlayState } from '@opc/shared/ipc';
import { BuddyMark } from '@/shared/ui/BuddyMark';
import { BuddyStatusBubble } from './BuddyStatusBubble';
import { translateBuddy } from './buddyI18n';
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

/**
 * Standalone transparent Electron desktop overlay hosting the animated polar bear
 * above the desktop with pixel-region click-through and smooth multi-monitor dragging.
 */
export function DesktopBuddyOverlay() {
  const bridge = window.opc?.buddy;

  const [state, setState] = useState<BuddyOverlayState | null>(null);
  const [activeThreads, setActiveThreads] = useState<Record<string, ActiveThreadProgress>>({});
  const [listening, setListening] = useState(false);
  const [voiceRecording, setVoiceRecording] = useState(false);
  const [ttsSpeaking, setTtsSpeaking] = useState(false);
  const [sleeping, setSleeping] = useState(false);
  const [fileDragging, setFileDragging] = useState(false);
  const [hovered, setHovered] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [poked, setPoked] = useState(false);
  const [flustered, setFlustered] = useState(false);
  const [celebrating, setCelebrating] = useState(false);
  const [replayNonce, setReplayNonce] = useState(0);
  const [bubble, setBubble] = useState<BuddyBubble | null>(null);
  const [controlsOpen, setControlsOpen] = useState(false);
  const [controlsHovered, setControlsHovered] = useState(false);
  const [controlsRevealNonce, setControlsRevealNonce] = useState(0);

  const bubbleTimerRef = useRef<number | null>(null);
  const pokeTimerRef = useRef<number | null>(null);
  const flusterTimerRef = useRef<number | null>(null);
  const celebrateTimerRef = useRef<number | null>(null);
  const listenTimerRef = useRef<number | null>(null);
  const controlsTimerRef = useRef<number | null>(null);
  const tapTimestampsRef = useRef<number[]>([]);
  const lastAmbientAtRef = useRef<number>(0);
  const prevPhaseRef = useRef<AssistantActivityPhase>('idle');
  const prevWorkerCountRef = useRef(0);
  const lastInteractiveRef = useRef(false);
  const draggingRef = useRef(false);
  const dragSessionRef = useRef<{
    pointerId: number;
    startScreenX: number;
    startScreenY: number;
    moved: boolean;
  } | null>(null);

  const phase: AssistantActivityPhase = state?.activity?.phase ?? 'idle';
  const locale = state?.locale;
  const theme = state?.theme;
  const festivalTheme = state?.festivalTheme ?? 'none';
  const bubblesEnabled = state?.bubbles ?? true;
  const isOnChatPage = state?.isOnChatPage ?? true;
  const runningWorkerCount = Object.keys(activeThreads).length;
  const isPeek = state?.dock === 'peek';
  const peekSide = state?.peekSide ?? 'right';
  const isPeekLeft = isPeek && peekSide === 'left';
  const hasCustomPosition = Boolean(state?.screenPosition || state?.anchorPosition);
  const controlsVisible = controlsOpen && !isPeek && !dragging;
  const busyNowRef = useRef(false);
  busyNowRef.current = flustered || runningWorkerCount > 0 || BUSY_PHASES.has(phase);
  const phaseRef = useRef<AssistantActivityPhase>(phase);
  phaseRef.current = phase;
  const voiceRecordingRef = useRef(voiceRecording);
  voiceRecordingRef.current = voiceRecording;
  const ttsSpeakingRef = useRef(ttsSpeaking);
  ttsSpeakingRef.current = ttsSpeaking;

  const t = useCallback(
    (key: string, params?: Record<string, string | number>) => translateBuddy(locale, key, params),
    [locale],
  );

  const showBubble = useCallback(
    (next: BuddyBubble, durationMs = 3400) => {
      if (!bubblesEnabled) return;
      if (bubbleTimerRef.current !== null) {
        window.clearTimeout(bubbleTimerRef.current);
      }
      setBubble(next);
      bubbleTimerRef.current = window.setTimeout(() => {
        bubbleTimerRef.current = null;
        setBubble(null);
      }, durationMs);
    },
    [bubblesEnabled],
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

  const hideControls = useCallback(() => {
    if (controlsTimerRef.current !== null) {
      window.clearTimeout(controlsTimerRef.current);
      controlsTimerRef.current = null;
    }
    setControlsOpen(false);
    setControlsHovered(false);
  }, []);

  const revealControls = useCallback(() => {
    setControlsOpen(true);
    setControlsRevealNonce((n) => n + 1);
  }, []);

  // Clear timers & animation frame handles on unmount.
  useEffect(() => {
    return () => {
      if (bubbleTimerRef.current !== null) window.clearTimeout(bubbleTimerRef.current);
      if (pokeTimerRef.current !== null) window.clearTimeout(pokeTimerRef.current);
      if (flusterTimerRef.current !== null) window.clearTimeout(flusterTimerRef.current);
      if (celebrateTimerRef.current !== null) window.clearTimeout(celebrateTimerRef.current);
      if (listenTimerRef.current !== null) window.clearTimeout(listenTimerRef.current);
      if (controlsTimerRef.current !== null) window.clearTimeout(controlsTimerRef.current);
    };
  }, []);

  // Auto-hide the bottom mini controls after click-reveal unless hovered directly.
  useEffect(() => {
    if (controlsTimerRef.current !== null) {
      window.clearTimeout(controlsTimerRef.current);
      controlsTimerRef.current = null;
    }
    if (!controlsOpen || isPeek || dragging || controlsHovered || controlsRevealNonce < 0) {
      return undefined;
    }
    controlsTimerRef.current = window.setTimeout(
      () => {
        controlsTimerRef.current = null;
        setControlsOpen(false);
        setControlsHovered(false);
      },
      hovered ? 3500 : 1600,
    );
    return () => {
      if (controlsTimerRef.current !== null) {
        window.clearTimeout(controlsTimerRef.current);
        controlsTimerRef.current = null;
      }
    };
  }, [controlsOpen, controlsHovered, hovered, dragging, isPeek, controlsRevealNonce]);

  // Sync overlay state from main process.
  useEffect(() => {
    if (!bridge) return undefined;
    let cancelled = false;
    void bridge.getState().then((initial) => {
      if (!cancelled && initial) setState(initial);
    });
    const unsubscribeState = bridge.onState((next) => {
      setState(next);
    });
    return () => {
      cancelled = true;
      unsubscribeState();
    };
  }, [bridge]);

  // Keep theme, festival, and language attributes in lockstep with the main window.
  useEffect(() => {
    if (!theme || !locale) return;
    document.documentElement.dataset.theme = theme;
    document.documentElement.dataset.festival = festivalTheme;
    document.documentElement.lang = locale;
  }, [theme, festivalTheme, locale]);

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

  // Track live background worker tasks + active tool semantics via Electron preload bridge.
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
      locale &&
      !isCelebrationOverridden({
        phase: phaseRef.current,
        runningWorkerCount: 0,
        voiceRecording: voiceRecordingRef.current,
        ttsSpeaking: ttsSpeakingRef.current,
      })
    ) {
      triggerCelebration({
        text: t(isOnChatPage ? 'buddy.bubble.completed' : 'buddy.bubble.completedAway'),
        actionRoute: '/chat',
      });
    }
  }, [runningWorkerCount, isOnChatPage, locale, t, triggerCelebration]);

  // Subscribe to typing, file-drag, file-drop, and brand-summon signals forwarded from AppShell.
  useEffect(() => {
    if (!bridge) return undefined;
    return bridge.onSignal((signal) => {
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
        const wasPeek = state?.dock === 'peek';
        if (wasPeek) {
          hideControls();
          void bridge.updatePrefs({ dock: 'floating' });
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
  }, [bridge, clearCelebration, hideControls, showBubble, state?.dock, t]);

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
    if (prev === phase || !locale) return;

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
        actionRoute: '/chat',
      });
    } else if (phase === 'error') {
      clearCelebration();
      setReplayNonce((n) => n + 1);
      showBubble({ text: t('buddy.bubble.error'), actionRoute: '/chat' }, 4200);
    }
  }, [phase, isOnChatPage, locale, clearCelebration, showBubble, triggerCelebration, t]);

  const rawVisualState = useMemo(
    () =>
      resolveBuddyVisualState({
        phase,
        activityToolName: state?.activity?.toolName,
        activityDetail: state?.activity?.detail,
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
      state?.activity?.toolName,
      state?.activity?.detail,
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
      Boolean(state?.enabled) &&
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
      if (document.hidden) return;
      setSleeping(true);
      if (bubblesEnabled) {
        showBubble({ text: t('buddy.bubble.sleeping') }, 3600);
      }
    }, 180_000);

    return () => window.clearTimeout(timer);
  }, [
    state?.enabled,
    bubblesEnabled,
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

  // Low-frequency ambient greeting when idle on the desktop.
  useEffect(() => {
    if (!state?.enabled || isPeek || dragging || !state.bubbles || resolvedClip !== 'idle') {
      return undefined;
    }

    const timer = window.setTimeout(() => {
      if (document.hidden) return;
      const now = Date.now();
      if (now - lastAmbientAtRef.current < 180_000) return;
      lastAmbientAtRef.current = now;
      const key = pickBuddyBubbleKey('ambient', festivalTheme);
      showBubble({ text: t(key) }, 3400);
    }, 60_000);

    return () => window.clearTimeout(timer);
  }, [state?.enabled, state?.bubbles, festivalTheme, isPeek, dragging, resolvedClip, showBubble, t]);

  // Dynamic pixel hit-testing so transparent regions remain completely click-through.
  useEffect(() => {
    if (!bridge) return undefined;

    const updateHitState = (hit: boolean) => {
      const effective = draggingRef.current ? true : hit;
      if (effective !== lastInteractiveRef.current) {
        lastInteractiveRef.current = effective;
        void bridge.setInteractive(effective);
      }
    };

    let hitRaf = 0;
    let lastClientX = 0;
    let lastClientY = 0;

    const flushHitTest = () => {
      hitRaf = 0;
      if (draggingRef.current) {
        updateHitState(true);
        return;
      }
      const el = document.elementFromPoint(lastClientX, lastClientY) as HTMLElement | null;
      updateHitState(Boolean(el?.closest('[data-buddy-hit="true"]')));
    };

    const onPointerMove = (event: PointerEvent) => {
      if (draggingRef.current) {
        updateHitState(true);
        return;
      }
      lastClientX = event.clientX;
      lastClientY = event.clientY;
      if (!hitRaf) {
        hitRaf = window.requestAnimationFrame(flushHitTest);
      }
    };

    const onLeave = () => {
      if (hitRaf) {
        window.cancelAnimationFrame(hitRaf);
        hitRaf = 0;
      }
      if (!draggingRef.current) {
        setHovered(false);
        setControlsHovered(false);
        updateHitState(false);
      }
    };

    const onBlur = () => {
      if (hitRaf) {
        window.cancelAnimationFrame(hitRaf);
        hitRaf = 0;
      }
      hideControls();
      setHovered(false);
      if (dragSessionRef.current?.moved) {
        dragSessionRef.current = null;
        draggingRef.current = false;
        setDragging(false);
        void bridge.dragEnd();
      }
      updateHitState(false);
    };

    document.addEventListener('pointermove', onPointerMove, { passive: true });
    document.documentElement.addEventListener('mouseleave', onLeave);
    window.addEventListener('blur', onBlur);
    return () => {
      if (hitRaf) window.cancelAnimationFrame(hitRaf);
      document.removeEventListener('pointermove', onPointerMove);
      document.documentElement.removeEventListener('mouseleave', onLeave);
      window.removeEventListener('blur', onBlur);
    };
  }, [bridge, hideControls]);

  const handleTap = useCallback(() => {
    if (!bridge || !state) return;
    const wasSleeping = sleeping;
    if (wasSleeping) {
      setSleeping(false);
    }
    if (isPeek) {
      hideControls();
      void bridge.updatePrefs({ dock: 'floating' });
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

    revealControls();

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
  }, [bridge, festivalTheme, hideControls, isPeek, revealControls, showBubble, sleeping, state, t]);

  const onPointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0 || isPeek) return;
    if ((event.target as HTMLElement).closest('[data-buddy-control]')) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    dragSessionRef.current = {
      pointerId: event.pointerId,
      startScreenX: event.screenX,
      startScreenY: event.screenY,
      moved: false,
    };
  };

  const onPointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    const session = dragSessionRef.current;
    if (!session || session.pointerId !== event.pointerId || isPeek) return;
    const dist = Math.hypot(
      event.screenX - session.startScreenX,
      event.screenY - session.startScreenY,
    );
    if (!session.moved && dist < 6) return;

    if (!session.moved) {
      session.moved = true;
      hideControls();
      draggingRef.current = true;
      lastInteractiveRef.current = true;
      setDragging(true);
      // Main process drives smooth 60fps cursor tracking between dragStart and dragEnd.
      void bridge?.dragStart();
    }
  };

  const finishPointer = (event: ReactPointerEvent<HTMLDivElement>, cancelled = false) => {
    const session = dragSessionRef.current;
    if (!session || session.pointerId !== event.pointerId) return;
    dragSessionRef.current = null;
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }

    if (session.moved) {
      draggingRef.current = false;
      setDragging(false);
      void bridge?.dragEnd();
      return;
    }

    if (!cancelled) {
      handleTap();
    }
  };

  if (!state || !state.enabled || !state.desktopFloat) return null;

  const sizePx = SIZE_PIXELS[state.size];

  const rawLiveBubble: BuddyBubble | null = bubblesEnabled
    ? buildLiveStatusBubble(visualState, t, '/chat')
    : null;
  const liveBubble: BuddyBubble | null = !bubble ? rawLiveBubble : null;

  const hoverStatusBubble: BuddyBubble | null =
    !bubble &&
    !liveBubble &&
    hovered &&
    !isPeek &&
    (runningWorkerCount > 0 || BUSY_PHASES.has(phase) || visualState.actionKind === 'sleeping')
      ? buildLiveStatusBubble(visualState, t, '/chat') ?? {
          text:
            visualState.actionKind === 'sleeping'
              ? t('buddy.bubble.sleeping')
              : runningWorkerCount > 0
                ? t('buddy.bubble.workingCount', { count: runningWorkerCount })
                : t(`chat.activity.${phase}`),
          actionRoute: '/chat',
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
  const showSparkles = !isPeek && (poked || (celebrating && !rawLiveBubble));
  const [sparkleA, sparkleB, sparkleC] = getFestivalSparkleGlyphs(festivalTheme);

  return (
    <div
      className={[
        'buddy-companion pointer-events-none relative flex h-full w-full items-end pb-[24px] select-none',
        isPeek ? (isPeekLeft ? 'justify-start' : 'justify-end') : 'justify-center',
        dragging ? 'buddy-companion-dragging' : '',
        !isPeek && (listening || fileDragging) ? 'buddy-companion-listening' : '',
      ]
        .filter(Boolean)
        .join(' ')}
      aria-live="polite"
    >
      <div
        className={[
          'relative flex items-center justify-center',
          isPeek ? (isPeekLeft ? 'buddy-companion-peek-left' : 'buddy-companion-peek') : '',
        ]
          .filter(Boolean)
          .join(' ')}
        style={{ width: `${sizePx}px`, height: `${sizePx}px` }}
      >
        {displayedBubble ? (
          <BuddyStatusBubble
            bubble={displayedBubble}
            actionKind={visualState.actionKind}
            withOverlayHitTest
            onActionClick={(target) => {
              setBubble(null);
              void bridge?.focusMain(target);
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
          data-buddy-hit="true"
          aria-label={isPeek ? t('buddy.controls.wake') : t('buddy.controls.dragHint')}
          title={isPeek ? t('buddy.controls.wake') : t('buddy.controls.dragHint')}
          onMouseEnter={() => setHovered(true)}
          onMouseLeave={() => setHovered(false)}
          onDoubleClick={(event) => {
            if (isPeek) return;
            if ((event.target as HTMLElement).closest('[data-buddy-control]')) return;
            hideControls();
            void bridge?.focusMain('/chat');
          }}
          onPointerDown={(event) => {
            if (isPeek) {
              if (event.button === 0) {
                dragSessionRef.current = {
                  pointerId: event.pointerId,
                  startScreenX: event.screenX,
                  startScreenY: event.screenY,
                  moved: false,
                };
                event.currentTarget.setPointerCapture(event.pointerId);
              }
              return;
            }
            onPointerDown(event);
          }}
          onPointerMove={onPointerMove}
          onPointerUp={(e) => finishPointer(e, false)}
          onPointerCancel={(e) => finishPointer(e, true)}
          onKeyDown={(event) => {
            if (event.key === 'Escape' && controlsVisible) {
              event.preventDefault();
              hideControls();
              return;
            }
            if ((event.target as HTMLElement).closest('[data-buddy-control]')) return;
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
              data-buddy-hit={controlsVisible ? 'true' : undefined}
              data-buddy-control={controlsVisible ? 'true' : undefined}
              aria-hidden={!controlsVisible}
              onMouseEnter={() => {
                if (controlsVisible) setControlsHovered(true);
              }}
              onMouseLeave={() => setControlsHovered(false)}
              className={[
                'buddy-companion-controls absolute -bottom-1 left-1/2 z-20 flex -translate-x-1/2 items-center gap-1 rounded-full px-1.5 py-0.5 transition-[opacity,transform] duration-150',
                controlsVisible
                  ? 'pointer-events-auto translate-y-0 opacity-100'
                  : 'pointer-events-none translate-y-1 opacity-0',
              ].join(' ')}
            >
              <button
                type="button"
                tabIndex={controlsVisible ? 0 : -1}
                onClick={() => {
                  hideControls();
                  void bridge?.updatePrefs({ dock: 'peek' });
                }}
                title={t('buddy.controls.peek')}
                aria-label={t('buddy.controls.peek')}
                className="buddy-companion-ctrl-btn"
              >
                {peekSide === 'left' ? (
                  <ChevronLeft size={13} strokeWidth={2.2} />
                ) : (
                  <ChevronRight size={13} strokeWidth={2.2} />
                )}
              </button>
              <button
                type="button"
                tabIndex={controlsVisible ? 0 : -1}
                onClick={() => {
                  revealControls();
                  void bridge?.updatePrefs({ size: NEXT_SIZE[state.size] });
                }}
                title={t('buddy.controls.cycleSize')}
                aria-label={t('buddy.controls.cycleSize')}
                className="buddy-companion-ctrl-btn"
              >
                {state.size === 'lg' ? (
                  <Minimize2 size={12} strokeWidth={2.2} />
                ) : (
                  <Maximize2 size={12} strokeWidth={2.2} />
                )}
              </button>
              {hasCustomPosition ? (
                <button
                  type="button"
                  tabIndex={controlsVisible ? 0 : -1}
                  onClick={() => {
                    hideControls();
                    void bridge?.resetPosition();
                  }}
                  title={t('buddy.controls.resetPos')}
                  aria-label={t('buddy.controls.resetPos')}
                  className="buddy-companion-ctrl-btn"
                >
                  <RotateCcw size={12} strokeWidth={2.2} />
                </button>
              ) : null}
              <button
                type="button"
                tabIndex={controlsVisible ? 0 : -1}
                onClick={() => {
                  hideControls();
                  void bridge?.focusMain();
                }}
                title={t('buddy.controls.focusMain')}
                aria-label={t('buddy.controls.focusMain')}
                className="buddy-companion-ctrl-btn"
              >
                <AppWindow size={12} strokeWidth={2.2} />
              </button>
            </div>
          ) : null}
        </div>
      </div>
    </div>
  );
}

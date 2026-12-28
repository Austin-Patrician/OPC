import type { WorkerProgressEvent } from './domain';
import type { AssistantActivityPhase } from './ipc';

/**
 * Animated / static clip keys exported by `@opc/shared/buddy/*`.
 * Core clips exist on disk for every build; extended clips smoothly fall back
 * through `CLIP_FALLBACKS` until their matted WebPs are provided.
 */
export type BuddyClipKey =
  | 'idle'
  | 'thinking'
  | 'working'
  | 'completed'
  | 'error'
  | 'video_gen'
  | 'image_gen'
  | 'searching'
  | 'reading_docs'
  | 'coding'
  | 'speaking'
  | 'listening'
  | 'waiting_user'
  | 'sleeping';

/** Semantic real-time action state driving Buddy animation + status bubbles. */
export type BuddyActionKind =
  | 'idle'
  | 'delivered'
  | 'thinking'
  | 'delegating'
  | 'organizing'
  | 'working'
  | 'typing'
  | 'video_gen'
  | 'image_gen'
  | 'searching'
  | 'reading_docs'
  | 'coding'
  | 'speaking'
  | 'listening'
  | 'waiting_user'
  | 'sleeping'
  | 'completed'
  | 'error';

export interface ActiveThreadProgress {
  threadId: string;
  title: string;
  toolName?: string;
  actionKind: BuddyActionKind;
  detail?: string;
  updatedAt: number;
}

export interface BuddyVisualState {
  actionKind: BuddyActionKind;
  clip: BuddyClipKey;
  detail?: string;
  workerCount: number;
  /** True when Buddy should keep a gentle live-status bubble visible until completion. */
  persistentBubble: boolean;
}

export const CLIP_FALLBACKS: Readonly<Record<BuddyClipKey, BuddyClipKey>> = {
  idle: 'idle',
  thinking: 'thinking',
  working: 'working',
  completed: 'completed',
  error: 'error',
  video_gen: 'working',
  image_gen: 'working',
  searching: 'thinking',
  reading_docs: 'thinking',
  coding: 'working',
  speaking: 'completed',
  listening: 'thinking',
  waiting_user: 'thinking',
  sleeping: 'idle',
};

const ACTION_TO_CLIP: Readonly<Record<BuddyActionKind, BuddyClipKey>> = {
  idle: 'idle',
  delivered: 'completed',
  thinking: 'thinking',
  delegating: 'working',
  organizing: 'thinking',
  working: 'working',
  typing: 'working',
  video_gen: 'video_gen',
  image_gen: 'image_gen',
  searching: 'searching',
  reading_docs: 'reading_docs',
  coding: 'coding',
  speaking: 'speaking',
  listening: 'listening',
  waiting_user: 'waiting_user',
  sleeping: 'sleeping',
  completed: 'completed',
  error: 'error',
};

const ACTION_PRIORITY: Readonly<Record<BuddyActionKind, number>> = {
  error: 100,
  waiting_user: 95,
  video_gen: 90,
  image_gen: 85,
  speaking: 78,
  listening: 74,
  searching: 70,
  reading_docs: 65,
  coding: 60,
  working: 50,
  typing: 45,
  organizing: 40,
  delegating: 35,
  thinking: 30,
  completed: 20,
  delivered: 15,
  sleeping: 5,
  idle: 0,
};

const PERSISTENT_ACTIONS = new Set<BuddyActionKind>([
  'video_gen',
  'image_gen',
  'searching',
  'reading_docs',
  'coding',
  'working',
  'typing',
  'organizing',
  'delegating',
  'waiting_user',
  'thinking',
]);

const INTERNAL_ORCHESTRATION_TOOLS = new Set([
  'lifecycle',
  'reply_to_user',
  'react_to_message',
  'open_line_of_work',
  'continue_line',
  'steer_line',
  'abort_line',
  'close_line',
  'recall',
  'lines',
  'remember',
  'forget',
  'escalate_to_human',
  'ask_decision',
  'request_approval',
  'report_result',
]);

const DOC_EXTENSION_RE = /\.(pdf|docx?|pptx?|xlsx?|csv|md|markdown|txt|rtf|odt)\b/i;

function normalizeToolName(rawToolName: string): string {
  const stripped = rawToolName.replace(/（嵌套）$/u, '').trim().toLowerCase();
  const mcpIdx = stripped.lastIndexOf('__');
  return mcpIdx >= 0 ? stripped : stripped;
}

/**
 * Maps an OPC tool invocation (`toolName` + optional args digest) to a semantic
 * Buddy action kind, returning `null` for internal orchestration plumbing so
 * caller-level phase indicators aren't overwritten by housekeeping calls.
 */
export function resolveToolActionKind(
  toolName: string | undefined,
  argsDigest?: string,
): BuddyActionKind | null {
  if (!toolName) return null;
  const normalized = normalizeToolName(toolName);
  if (!normalized || INTERNAL_ORCHESTRATION_TOOLS.has(normalized)) return null;

  if (normalized === 'generate_video' || normalized.endsWith('_video')) {
    return 'video_gen';
  }
  if (normalized === 'generate_image' || normalized.endsWith('_image_gen')) {
    return 'image_gen';
  }
  if (
    normalized === 'web_search' ||
    normalized === 'web_read' ||
    normalized === 'web_crawl' ||
    normalized === 'web_crawl_status' ||
    normalized === 'weather' ||
    normalized.startsWith('browser_')
  ) {
    return 'searching';
  }
  if (normalized === 'text_to_speech') {
    return 'speaking';
  }
  if (normalized === 'transcribe_audio') {
    return 'listening';
  }
  if (normalized === 'read' || normalized === 'ocr_image' || normalized === 'read_skill') {
    return 'reading_docs';
  }
  if (normalized === 'write' || normalized === 'edit') {
    if (argsDigest && DOC_EXTENSION_RE.test(argsDigest)) {
      return 'reading_docs';
    }
    return 'coding';
  }
  if (normalized === 'bash' || normalized.startsWith('github_')) {
    if (argsDigest && DOC_EXTENSION_RE.test(argsDigest) && /(pandoc|libreoffice|pptx|docx|pypdf|reportlab|openpyxl)/i.test(argsDigest)) {
      return 'reading_docs';
    }
    return 'coding';
  }
  if (
    normalized.startsWith('desktop_') ||
    normalized.startsWith('douyin_') ||
    normalized.startsWith('mcp__') ||
    normalized.startsWith('schedule_') ||
    normalized.startsWith('channel_')
  ) {
    return 'working';
  }
  return 'working';
}

const DETAIL_ELIGIBLE_ACTIONS = new Set<BuddyActionKind>([
  'video_gen',
  'image_gen',
  'searching',
]);

const RAW_COMMAND_OR_PATH_RE =
  /^(?:python\d*(?:\.\d+)?|node|deno|bun|pnpm|npm|yarn|npx|uv|pip\d*|git|bash|sh|zsh|fish|pwsh|powershell(?:\.exe)?|cmd(?:\.exe)?|curl|wget|ffmpeg|ffprobe|magick|docker|gradle|gradlew(?:\.bat)?|cargo|rustc|go|cd|rm|mv|cp|mkdir|cat|ls|dir|rg|grep|find|sed|awk|echo|export)\b|^(?:[A-Za-z]:[\\/]|\/(?:Users|home|tmp|var|etc|opt|mnt)\b|\.{1,2}[\\/]|https?:\/\/|[{[<]|--?[a-z0-9_-]+)|(?:&&|\|\||;\s*\w|\s--?[a-z0-9_-]+)/i;

/**
 * Extracts a compact, human-readable single-line hint for user-facing creative
 * or search actions, stripping key prefixes and filtering out raw shell commands,
 * filesystem paths, URLs, and structured payloads.
 */
export function compactToolDetail(argsDigest: string | undefined, maxLen = 28): string | undefined {
  if (!argsDigest) return undefined;
  const line = argsDigest.replace(/\s+/g, ' ').trim();
  if (!line || line === '{}' || line === '[]') return undefined;
  const keyMatch = line.match(/^(command|cmd|script|path|filename|file|url)=/i);
  if (keyMatch && (keyMatch[1]!.toLowerCase() === 'command' || keyMatch[1]!.toLowerCase() === 'cmd' || keyMatch[1]!.toLowerCase() === 'script')) {
    return undefined;
  }
  const cleaned = line
    .replace(/^(?:prompt|query|path|filename|file|command|cmd|url|topic)=/i, '')
    .replace(/^["'`]|["'`]$/g, '')
    .trim();
  if (!cleaned || RAW_COMMAND_OR_PATH_RE.test(cleaned)) return undefined;
  return cleaned.length > maxLen ? `${cleaned.slice(0, maxLen - 1)}…` : cleaned;
}

/**
 * Applies a streaming `WorkerProgressEvent` into the active thread map while
 * cleanly clearing finished tool hints on `tool_end` and completed worker state.
 */
export function applyWorkerProgressToThreads(
  current: Readonly<Record<string, ActiveThreadProgress>>,
  event: WorkerProgressEvent,
): Record<string, ActiveThreadProgress> {
  if (event.state !== 'running') {
    if (!(event.threadId in current)) return current as Record<string, ActiveThreadProgress>;
    const next = { ...current };
    delete next[event.threadId];
    return next;
  }

  const prev = current[event.threadId];
  if (event.phase === 'tool_start') {
    const kind = resolveToolActionKind(event.toolName, event.argsDigest) ?? 'working';
    const detail = DETAIL_ELIGIBLE_ACTIONS.has(kind)
      ? compactToolDetail(event.argsDigest)
      : undefined;
    return {
      ...current,
      [event.threadId]: {
        threadId: event.threadId,
        title: event.title,
        toolName: event.toolName,
        actionKind: kind,
        ...(detail ? { detail } : {}),
        updatedAt: event.at,
      },
    };
  }

  if (event.phase === 'tool_end') {
    if (!prev) {
      return {
        ...current,
        [event.threadId]: {
          threadId: event.threadId,
          title: event.title,
          actionKind: 'working',
          updatedAt: event.at,
        },
      };
    }
    return {
      ...current,
      [event.threadId]: {
        threadId: event.threadId,
        title: event.title,
        actionKind: 'working',
        updatedAt: event.at,
      },
    };
  }

  // Lifecycle or unspecified running event
  if (prev) return current as Record<string, ActiveThreadProgress>;
  return {
    ...current,
    [event.threadId]: {
      threadId: event.threadId,
      title: event.title,
      actionKind: 'working',
      updatedAt: event.at,
    },
  };
}

/** Resolves a desired `BuddyClipKey` against the set of clips loaded on disk. */
export function resolveAvailableBuddyClip(
  desired: BuddyClipKey,
  available: ReadonlySet<BuddyClipKey>,
): BuddyClipKey {
  if (available.has(desired)) return desired;
  const fallback = CLIP_FALLBACKS[desired];
  if (available.has(fallback)) return fallback;
  return 'idle';
}

function mapPhaseToAction(phase: AssistantActivityPhase): BuddyActionKind {
  switch (phase) {
    case 'thinking':
      return 'thinking';
    case 'organizing':
      return 'organizing';
    case 'delegating':
      return 'delegating';
    case 'working':
      return 'working';
    case 'typing':
      return 'typing';
    case 'waiting_user':
      return 'waiting_user';
    case 'completed':
    case 'delivered':
      return 'completed';
    case 'error':
      return 'error';
    case 'idle':
    default:
      return 'idle';
  }
}

/**
 * Arbitrates between interactive reactions, Router tool calls, concurrent Worker
 * executions, and voice state to choose the highest-priority Buddy visual state.
 */
export function resolveBuddyVisualState({
  phase = 'idle',
  activityToolName,
  activityDetail,
  activeThreads = {},
  flustered = false,
  poked = false,
  celebrating = false,
  listening = false,
  speaking = false,
  sleeping = false,
}: {
  phase?: AssistantActivityPhase;
  activityToolName?: string;
  activityDetail?: string;
  activeThreads?: Readonly<Record<string, ActiveThreadProgress>>;
  flustered?: boolean;
  poked?: boolean;
  celebrating?: boolean;
  listening?: boolean;
  speaking?: boolean;
  sleeping?: boolean;
}): BuddyVisualState {
  const threadList = Object.values(activeThreads);
  const workerCount = threadList.length;

  if (flustered) {
    return { actionKind: 'error', clip: 'error', workerCount, persistentBubble: false };
  }
  if (phase === 'error') {
    return { actionKind: 'error', clip: 'error', workerCount, persistentBubble: true };
  }
  if (phase === 'waiting_user') {
    return { actionKind: 'waiting_user', clip: 'waiting_user', workerCount, persistentBubble: true };
  }
  if (poked) {
    return { actionKind: 'completed', clip: 'completed', workerCount, persistentBubble: false };
  }

  let bestAction: BuddyActionKind = mapPhaseToAction(phase);
  let bestDetail: string | undefined = DETAIL_ELIGIBLE_ACTIONS.has(bestAction)
    ? compactToolDetail(activityDetail)
    : undefined;

  const routerToolAction = resolveToolActionKind(activityToolName, activityDetail);
  if (routerToolAction && ACTION_PRIORITY[routerToolAction] >= ACTION_PRIORITY[bestAction]) {
    bestAction = routerToolAction;
    bestDetail = DETAIL_ELIGIBLE_ACTIONS.has(bestAction)
      ? compactToolDetail(activityDetail)
      : undefined;
  }

  for (const thread of threadList) {
    if (ACTION_PRIORITY[thread.actionKind] > ACTION_PRIORITY[bestAction]) {
      bestAction = thread.actionKind;
      bestDetail = DETAIL_ELIGIBLE_ACTIONS.has(bestAction)
        ? (thread.detail ?? compactToolDetail(thread.title))
        : undefined;
    } else if (
      thread.actionKind === bestAction &&
      !bestDetail &&
      DETAIL_ELIGIBLE_ACTIONS.has(bestAction) &&
      (thread.detail || thread.title)
    ) {
      bestDetail = thread.detail ?? compactToolDetail(thread.title);
    }
  }

  if (speaking && ACTION_PRIORITY.speaking > ACTION_PRIORITY[bestAction]) {
    bestAction = 'speaking';
  } else if (listening && ACTION_PRIORITY.listening > ACTION_PRIORITY[bestAction]) {
    bestAction = 'listening';
  } else if (celebrating && ACTION_PRIORITY.completed >= ACTION_PRIORITY[bestAction]) {
    return { actionKind: 'completed', clip: 'completed', workerCount, persistentBubble: false };
  } else if (sleeping && ACTION_PRIORITY.sleeping > ACTION_PRIORITY[bestAction]) {
    bestAction = 'sleeping';
  }

  return {
    actionKind: bestAction,
    clip: ACTION_TO_CLIP[bestAction],
    ...(bestDetail ? { detail: bestDetail } : {}),
    workerCount,
    persistentBubble:
      PERSISTENT_ACTIONS.has(bestAction) ||
      bestAction === 'speaking' ||
      bestAction === 'listening' ||
      workerCount > 0,
  };
}

export const BUDDY_MIN_ACTION_DWELL_MS = 900;
export const BUDDY_THINKING_UPGRADE_DWELL_MS = 320;
export const BUDDY_TOOL_COOLDOWN_MS = 450;
export const BUDDY_CLIP_CROSSFADE_MS = 260;

export interface BuddyCrossfadeSnapshot {
  displayedSrc: string;
  exitingLayer: { id: number; src: string } | null;
  transitionId: number;
  stage: 'steady' | 'loading' | 'fading';
}

export interface BuddyClipCrossfadeController {
  requestSwap: (targetSrc: string) => void;
  markLoaded: (transitionId: number) => void;
  cancel: () => void;
  dispose: () => void;
}

/**
 * Coordinates two-layer GPU crossfade transitions between Buddy WebP clips so the
 * outgoing clip stays opaque until the incoming clip has loaded in the DOM.
 */
export function createBuddyClipCrossfadeController(
  initialSrc: string,
  onChange: (snapshot: BuddyCrossfadeSnapshot) => void,
  crossfadeMs = BUDDY_CLIP_CROSSFADE_MS,
): BuddyClipCrossfadeController {
  let state: BuddyCrossfadeSnapshot = {
    displayedSrc: initialSrc,
    exitingLayer: null,
    transitionId: 0,
    stage: 'steady',
  };
  let seq = 0;
  let fadeTimer: ReturnType<typeof setTimeout> | null = null;
  let readyFallbackTimer: ReturnType<typeof setTimeout> | null = null;

  const clearTimers = () => {
    if (fadeTimer !== null) {
      clearTimeout(fadeTimer);
      fadeTimer = null;
    }
    if (readyFallbackTimer !== null) {
      clearTimeout(readyFallbackTimer);
      readyFallbackTimer = null;
    }
  };

  const emit = (next: BuddyCrossfadeSnapshot) => {
    state = next;
    onChange(next);
  };

  const beginFade = (expectedId: number) => {
    if (state.stage !== 'loading' || state.transitionId !== expectedId) return;
    if (readyFallbackTimer !== null) {
      clearTimeout(readyFallbackTimer);
      readyFallbackTimer = null;
    }
    emit({ ...state, stage: 'fading' });
    fadeTimer = setTimeout(() => {
      fadeTimer = null;
      if (state.transitionId === expectedId && state.stage === 'fading') {
        emit({ ...state, exitingLayer: null, stage: 'steady' });
      }
    }, crossfadeMs);
  };

  return {
    requestSwap(targetSrc) {
      if (targetSrc === state.displayedSrc) return;
      clearTimers();
      const prevVisibleSrc =
        state.stage === 'loading' && state.exitingLayer
          ? state.exitingLayer.src
          : state.displayedSrc;
      const nextId = ++seq;
      emit({
        displayedSrc: targetSrc,
        exitingLayer: { id: nextId, src: prevVisibleSrc },
        transitionId: nextId,
        stage: 'loading',
      });
      readyFallbackTimer = setTimeout(() => beginFade(nextId), 80);
    },
    markLoaded(transitionId) {
      beginFade(transitionId);
    },
    cancel() {
      clearTimers();
    },
    dispose() {
      clearTimers();
    },
  };
}

const SPECIALIZED_TOOL_ACTIONS = new Set<BuddyActionKind>([
  'video_gen',
  'image_gen',
  'searching',
  'reading_docs',
  'coding',
]);

const GENERIC_BUSY_ACTIONS = new Set<BuddyActionKind>([
  'thinking',
  'working',
  'organizing',
  'delegating',
  'typing',
]);

const COOLDOWN_TARGET_ACTIONS = new Set<BuddyActionKind>([
  'working',
  'thinking',
  'organizing',
  'delegating',
  'typing',
  'idle',
]);

const URGENT_BYPASS_ACTIONS = new Set<BuddyActionKind>([
  'error',
  'waiting_user',
  'speaking',
  'listening',
  'completed',
  'delivered',
]);

/**
 * Computes the smoothing delay (ms) before committing a visual Buddy transition so
 * rapid tool bursts do not strobe while urgent interactions remain instantaneous.
 */
export function computeBuddyTransitionDelayMs({
  committed,
  next,
  committedAt,
  targetSince,
  now,
  urgentInteraction = false,
  minDwellMs = BUDDY_MIN_ACTION_DWELL_MS,
  thinkingUpgradeDwellMs = BUDDY_THINKING_UPGRADE_DWELL_MS,
  cooldownMs = BUDDY_TOOL_COOLDOWN_MS,
}: {
  committed: BuddyVisualState;
  next: BuddyVisualState;
  committedAt: number;
  targetSince: number;
  now: number;
  urgentInteraction?: boolean;
  minDwellMs?: number;
  thinkingUpgradeDwellMs?: number;
  cooldownMs?: number;
}): number {
  if (committed.clip === next.clip && committed.actionKind === next.actionKind) {
    return 0;
  }
  if (
    urgentInteraction ||
    URGENT_BYPASS_ACTIONS.has(next.actionKind) ||
    committed.actionKind === 'idle' ||
    committed.actionKind === 'sleeping'
  ) {
    return 0;
  }

  const elapsedCommitted = Math.max(0, now - committedAt);
  const effectiveDwell = GENERIC_BUSY_ACTIONS.has(committed.actionKind)
    ? Math.min(minDwellMs, thinkingUpgradeDwellMs)
    : minDwellMs;
  const dwellRemaining = Math.max(0, effectiveDwell - elapsedCommitted);

  const isCooldownDowngrade =
    SPECIALIZED_TOOL_ACTIONS.has(committed.actionKind) &&
    COOLDOWN_TARGET_ACTIONS.has(next.actionKind);
  const cooldownRemaining = isCooldownDowngrade
    ? Math.max(0, cooldownMs - Math.max(0, now - targetSince))
    : 0;

  return Math.max(dwellRemaining, cooldownRemaining);
}

export interface BuddyVisualSmootherOptions {
  minDwellMs?: number;
  thinkingUpgradeDwellMs?: number;
  cooldownMs?: number;
  now?: () => number;
}

export interface BuddyVisualSmoother {
  update: (next: BuddyVisualState, options?: { urgentInteraction?: boolean }) => void;
  dispose: () => void;
}

function visualStatesEqual(a: BuddyVisualState, b: BuddyVisualState): boolean {
  return (
    a.actionKind === b.actionKind &&
    a.clip === b.clip &&
    a.detail === b.detail &&
    a.workerCount === b.workerCount &&
    a.persistentBubble === b.persistentBubble
  );
}

/**
 * Lightweight single-timer scheduler smoothing intermediate tool-action bursts
 * across desktop and mobile without background polling loops.
 */
export function createBuddyVisualSmoother(
  initialState: BuddyVisualState,
  onChange: (state: BuddyVisualState) => void,
  options?: BuddyVisualSmootherOptions,
): BuddyVisualSmoother {
  const minDwellMs = options?.minDwellMs ?? BUDDY_MIN_ACTION_DWELL_MS;
  const thinkingUpgradeDwellMs =
    options?.thinkingUpgradeDwellMs ?? BUDDY_THINKING_UPGRADE_DWELL_MS;
  const cooldownMs = options?.cooldownMs ?? BUDDY_TOOL_COOLDOWN_MS;
  const getNow = options?.now ?? (() => Date.now());

  let committed = initialState;
  let committedAt = getNow();
  let pendingTarget: BuddyVisualState | null = null;
  let pendingTargetSince = 0;
  let timer: ReturnType<typeof setTimeout> | null = null;

  const clearPendingTimer = () => {
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
    }
  };

  const commit = (next: BuddyVisualState) => {
    clearPendingTimer();
    pendingTarget = null;
    pendingTargetSince = 0;
    const changed = !visualStatesEqual(committed, next);
    if (committed.actionKind !== next.actionKind || committed.clip !== next.clip) {
      committedAt = getNow();
    }
    committed = next;
    if (changed) onChange(next);
  };

  return {
    update(next, updateOptions) {
      const now = getNow();
      if (committed.clip === next.clip && committed.actionKind === next.actionKind) {
        commit(next);
        return;
      }

      const isNewTarget =
        !pendingTarget ||
        pendingTarget.clip !== next.clip ||
        pendingTarget.actionKind !== next.actionKind;
      if (isNewTarget) {
        pendingTargetSince = now;
      }
      pendingTarget = next;

      const delayMs = computeBuddyTransitionDelayMs({
        committed,
        next,
        committedAt,
        targetSince: pendingTargetSince,
        now,
        urgentInteraction: updateOptions?.urgentInteraction,
        minDwellMs,
        thinkingUpgradeDwellMs,
        cooldownMs,
      });

      if (delayMs <= 0) {
        commit(next);
        return;
      }

      clearPendingTimer();
      timer = setTimeout(() => {
        timer = null;
        if (pendingTarget) {
          commit(pendingTarget);
        }
      }, delayMs);
    },
    dispose() {
      clearPendingTimer();
    },
  };
}

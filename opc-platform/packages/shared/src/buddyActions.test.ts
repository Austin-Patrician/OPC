import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  applyWorkerProgressToThreads,
  BUDDY_CLIP_CROSSFADE_MS,
  BUDDY_MIN_ACTION_DWELL_MS,
  BUDDY_TOOL_COOLDOWN_MS,
  CLIP_FALLBACKS,
  compactToolDetail,
  createBuddyClipCrossfadeController,
  createBuddyVisualSmoother,
  type BuddyCrossfadeSnapshot,
  resolveAvailableBuddyClip,
  resolveBuddyVisualState,
  resolveToolActionKind,
  type ActiveThreadProgress,
  type BuddyClipKey,
  type BuddyVisualState,
} from './buddyActions';
import type { WorkerProgressEvent } from './domain';

describe('buddyActions', () => {
  it('maps concrete media, search, document, coding, and speech tools accurately', () => {
    expect(resolveToolActionKind('generate_video')).toBe('video_gen');
    expect(resolveToolActionKind('generate_image')).toBe('image_gen');
    expect(resolveToolActionKind('web_search')).toBe('searching');
    expect(resolveToolActionKind('browser_snapshot')).toBe('searching');
    expect(resolveToolActionKind('read')).toBe('reading_docs');
    expect(resolveToolActionKind('write', 'path=report.pptx')).toBe('reading_docs');
    expect(resolveToolActionKind('write', 'path=src/app.ts')).toBe('coding');
    expect(resolveToolActionKind('bash', 'git status')).toBe('coding');
    expect(resolveToolActionKind('bash', 'python scripts/export.docx')).toBe('reading_docs');
    expect(resolveToolActionKind('text_to_speech')).toBe('speaking');
    expect(resolveToolActionKind('transcribe_audio')).toBe('listening');
    expect(resolveToolActionKind('desktop_click')).toBe('working');
    expect(resolveToolActionKind('reply_to_user')).toBeNull();
    expect(resolveToolActionKind('open_line_of_work')).toBeNull();
  });

  it('tracks tool_start and resets back to generic working on tool_end', () => {
    const startEvent: WorkerProgressEvent = {
      threadId: 'thr_1',
      taskId: 'task_1',
      title: '制作宣传片',
      toolName: 'generate_video',
      phase: 'tool_start',
      argsDigest: 'prompt="fluffy bear waving"',
      summary: 'generate_video',
      ok: null,
      state: 'running',
      at: 1000,
    };

    const afterStart = applyWorkerProgressToThreads({}, startEvent);
    expect(afterStart.thr_1?.actionKind).toBe('video_gen');
    expect(afterStart.thr_1?.detail).toBe('fluffy bear waving');

    const afterEnd = applyWorkerProgressToThreads(afterStart, {
      ...startEvent,
      phase: 'tool_end',
      ok: true,
      at: 2500,
    });
    expect(afterEnd.thr_1?.actionKind).toBe('working');
    expect(afterEnd.thr_1?.detail).toBeUndefined();

    const afterDone = applyWorkerProgressToThreads(afterEnd, {
      ...startEvent,
      phase: 'lifecycle',
      toolName: 'lifecycle',
      state: 'completed',
      at: 4000,
    });
    expect(afterDone).toEqual({});
  });

  it('prioritizes higher-visibility concurrent tools over coding/working and preserves direct router search', () => {
    const activeThreads: Record<string, ActiveThreadProgress> = {
      thr_a: { threadId: 'thr_a', title: 'Run tests', actionKind: 'coding', updatedAt: 10 },
      thr_b: {
        threadId: 'thr_b',
        title: 'Render teaser',
        actionKind: 'video_gen',
        detail: 'bear teaser',
        updatedAt: 20,
      },
    };

    const busy = resolveBuddyVisualState({
      phase: 'working',
      activeThreads,
    });
    expect(busy.actionKind).toBe('video_gen');
    expect(busy.clip).toBe('video_gen');
    expect(busy.workerCount).toBe(2);
    expect(busy.persistentBubble).toBe(true);

    const routerSearch = resolveBuddyVisualState({
      phase: 'thinking',
      activityToolName: 'web_search',
      activityDetail: 'query="latest robotics news"',
    });
    expect(routerSearch.actionKind).toBe('searching');
    expect(routerSearch.clip).toBe('searching');
    expect(routerSearch.detail).toBe('latest robotics news');
  });

  it('gracefully falls back missing optional clips via CLIP_FALLBACKS', () => {
    const loaded = new Set<BuddyClipKey>([
      'idle',
      'thinking',
      'working',
      'completed',
      'error',
      'video_gen',
      'image_gen',
      'searching',
      'reading_docs',
      'coding',
    ]);
    expect(resolveAvailableBuddyClip('video_gen', loaded)).toBe('video_gen');
    expect(resolveAvailableBuddyClip('speaking', loaded)).toBe(CLIP_FALLBACKS.speaking);
    expect(resolveAvailableBuddyClip('sleeping', loaded)).toBe(CLIP_FALLBACKS.sleeping);
  });

  it('resolves speaking, listening, waiting_user, and sleeping clips in priority order', () => {
    const waiting = resolveBuddyVisualState({
      phase: 'waiting_user',
      celebrating: true,
      sleeping: true,
      listening: true,
    });
    expect(waiting.actionKind).toBe('waiting_user');
    expect(waiting.clip).toBe('waiting_user');
    expect(waiting.persistentBubble).toBe(true);

    const speaking = resolveBuddyVisualState({
      phase: 'idle',
      speaking: true,
      celebrating: true,
      listening: true,
      sleeping: true,
    });
    expect(speaking.actionKind).toBe('speaking');
    expect(speaking.clip).toBe('speaking');
    expect(speaking.persistentBubble).toBe(true);

    const listening = resolveBuddyVisualState({
      phase: 'idle',
      listening: true,
      sleeping: true,
    });
    expect(listening.actionKind).toBe('listening');
    expect(listening.clip).toBe('listening');
    expect(listening.persistentBubble).toBe(true);

    const sleeping = resolveBuddyVisualState({
      phase: 'idle',
      sleeping: true,
    });
    expect(sleeping.actionKind).toBe('sleeping');
    expect(sleeping.clip).toBe('sleeping');
    expect(sleeping.persistentBubble).toBe(false);
  });

  it('sanitizes compactToolDetail and hides raw shell commands and paths from bubbles', () => {
    expect(compactToolDetail('{}')).toBeUndefined();
    expect(compactToolDetail('query="Meta Muse UI"')).toBe('Meta Muse UI');
    expect(compactToolDetail('command="python scripts/extract.py --all"')).toBeUndefined();
    expect(compactToolDetail('python3 -m pytest tests/')).toBeUndefined();
    expect(compactToolDetail('pnpm --dir opc-platform build')).toBeUndefined();
    expect(compactToolDetail('path="C:\\Users\\admin\\secret.txt"')).toBeUndefined();
    expect(compactToolDetail('https://example.com/private?token=1')).toBeUndefined();

    const bashState = applyWorkerProgressToThreads(
      {},
      {
        threadId: 'thr_cmd',
        taskId: 'task_cmd',
        title: 'Run backend validation',
        toolName: 'bash',
        phase: 'tool_start',
        argsDigest: 'python3 scripts/verify.py --strict',
        summary: 'bash',
        ok: null,
        state: 'running',
        at: 1000,
      },
    );
    expect(bashState.thr_cmd?.actionKind).toBe('coding');
    expect(bashState.thr_cmd?.detail).toBeUndefined();

    const visual = resolveBuddyVisualState({
      phase: 'working',
      activityToolName: 'bash',
      activityDetail: 'python scripts/run.py',
      activeThreads: bashState,
    });
    expect(visual.actionKind).toBe('coding');
    expect(visual.detail).toBeUndefined();
  });

  it('smooths rapid intermediate tool bursts and tool_end dips while keeping urgent signals instant', () => {
    vi.useFakeTimers();
    let now = 1_000;
    vi.setSystemTime(now);
    const transitions: BuddyVisualState[] = [];

    const idle: BuddyVisualState = {
      actionKind: 'idle',
      clip: 'idle',
      workerCount: 1,
      persistentBubble: false,
    };
    const coding: BuddyVisualState = {
      actionKind: 'coding',
      clip: 'coding',
      workerCount: 1,
      persistentBubble: true,
    };
    const working: BuddyVisualState = {
      actionKind: 'working',
      clip: 'working',
      workerCount: 1,
      persistentBubble: true,
    };
    const reading: BuddyVisualState = {
      actionKind: 'reading_docs',
      clip: 'reading_docs',
      workerCount: 1,
      persistentBubble: true,
    };
    const waiting: BuddyVisualState = {
      actionKind: 'waiting_user',
      clip: 'waiting_user',
      workerCount: 1,
      persistentBubble: true,
    };

    const smoother = createBuddyVisualSmoother(idle, (next) => transitions.push(next), {
      now: () => now,
    });

    // Wake-up from idle starts immediately.
    smoother.update(coding);
    expect(transitions.map((s) => s.clip)).toEqual(['coding']);

    // Quick tool switch inside dwell window waits for minimum dwell instead of strobing.
    now += 200;
    smoother.update(reading);
    expect(transitions.map((s) => s.clip)).toEqual(['coding']);

    now += BUDDY_MIN_ACTION_DWELL_MS - 200;
    vi.advanceTimersByTime(BUDDY_MIN_ACTION_DWELL_MS - 200);
    expect(transitions.map((s) => s.clip)).toEqual(['coding', 'reading_docs']);

    // Brief tool_end drop after a long run does not flash 'working' if next tool resumes within cooldown.
    now += 2_000;
    smoother.update(working);
    expect(transitions.map((s) => s.clip)).toEqual(['coding', 'reading_docs']);

    now += 150;
    vi.advanceTimersByTime(150);
    smoother.update(coding);
    expect(transitions.map((s) => s.clip)).toEqual(['coding', 'reading_docs', 'coding']);

    // Persistent downgrade settles cleanly after cooldown.
    now += 2_000;
    smoother.update(working);
    expect(transitions.map((s) => s.clip)).toEqual(['coding', 'reading_docs', 'coding']);
    now += BUDDY_TOOL_COOLDOWN_MS;
    vi.advanceTimersByTime(BUDDY_TOOL_COOLDOWN_MS);
    expect(transitions.map((s) => s.clip)).toEqual([
      'coding',
      'reading_docs',
      'coding',
      'working',
    ]);

    // Urgent states always bypass dwell/cooldown immediately.
    smoother.update(waiting);
    expect(transitions.map((s) => s.clip)).toEqual([
      'coding',
      'reading_docs',
      'coding',
      'working',
      'waiting_user',
    ]);

    smoother.dispose();
  });

  it('keeps outgoing clip visible while loading incoming clip and cleans exiting layer after crossfade', () => {
    vi.useFakeTimers();
    const snapshots: BuddyCrossfadeSnapshot[] = [];
    const ctrl = createBuddyClipCrossfadeController('/idle.webp', (s) => snapshots.push(s));

    ctrl.requestSwap('/coding.webp');
    expect(snapshots.at(-1)).toMatchObject({
      displayedSrc: '/coding.webp',
      exitingLayer: { src: '/idle.webp' },
      stage: 'loading',
    });

    ctrl.markLoaded(snapshots.at(-1)!.transitionId);
    expect(snapshots.at(-1)).toMatchObject({
      displayedSrc: '/coding.webp',
      exitingLayer: { src: '/idle.webp' },
      stage: 'fading',
    });

    vi.advanceTimersByTime(BUDDY_CLIP_CROSSFADE_MS);
    expect(snapshots.at(-1)).toMatchObject({
      displayedSrc: '/coding.webp',
      exitingLayer: null,
      stage: 'steady',
    });

    ctrl.dispose();
  });

  afterEach(() => {
    vi.useRealTimers();
  });
});

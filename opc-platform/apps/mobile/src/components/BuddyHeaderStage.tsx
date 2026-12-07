import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react';
import { Activity, Loader2, RefreshCw, Square, X } from 'lucide-react';
import { useLocation, useNavigate } from 'react-router-dom';
import {
  resolveBuddyVisualState,
  type BuddyActionKind,
  type BuddyVisualState,
} from '@opc/shared/buddyActions';
import type { TaskTrace, WorkTask } from '@opc/shared/domain';
import type { AssistantActivityPhase } from '@opc/shared/ipc';
import {
  subscribeMobileBuddySignal,
  useSmoothedMobileBuddyVisualState,
} from '../app/buddySignals';
import { useBuddyListening, useRemote } from '../app/RemoteContext';
import { hapticTap } from '../native/androidBridge';
import { useMobileI18n } from '../shared/mobileI18n';
import type { MobileAvatarBackdrop, MobileAvatarSize } from '../styles/mobileAppearance';
import { useAnchoredPopover } from '../shared/useAnchoredPopover';
import { MobileBuddyMark } from './MobileBuddyMark';

const BUSY_PHASES = new Set<AssistantActivityPhase>([
  'thinking',
  'delegating',
  'working',
  'organizing',
  'typing',
]);

const ACTION_COPY_ZH: Partial<Record<BuddyActionKind, string>> = {
  video_gen: '正在为你生成视频 🎬',
  image_gen: '正在灵感绘图中 🎨',
  searching: '正在联网检索资料 🔍',
  reading_docs: '正在翻阅整理文档 📄',
  coding: '正在编写调试代码 💻',
  speaking: '正在语音播报中 🎙️',
  listening: '正在认真倾听… 🎧',
  thinking: '正在思考安排…',
  delegating: '安排后台任务…',
  working: '后台推进中…',
  organizing: '正在梳理结果…',
  typing: '正在组织回复…',
  waiting_user: '等你确认一下哦~',
  sleeping: 'Zzz… 有事随时叫醒我 💤',
  completed: '刚完成一轮交付',
  error: '遇到了一点小状况',
};

const ACTION_COPY_EN: Partial<Record<BuddyActionKind, string>> = {
  video_gen: 'Generating video 🎬',
  image_gen: 'Painting image 🎨',
  searching: 'Searching web 🔍',
  reading_docs: 'Reading documents 📄',
  coding: 'Writing & running code 💻',
  speaking: 'Speaking aloud 🎙️',
  listening: 'Listening closely… 🎧',
  thinking: 'Thinking…',
  delegating: 'Delegating task…',
  working: 'Working in background…',
  organizing: 'Organizing results…',
  typing: 'Writing reply…',
  waiting_user: 'Waiting for your confirmation~',
  sleeping: 'Zzz… tap anytime to wake me 💤',
  completed: 'Finished a recent run',
  error: 'Encountered an issue',
};

function resolveMobileActionLabel(visual: BuddyVisualState, isEn: boolean): string | null {
  if (visual.actionKind === 'working' && visual.workerCount > 1) {
    return isEn
      ? `Running ${visual.workerCount} tasks…`
      : `并发推进 ${visual.workerCount} 项任务…`;
  }
  const dict = isEn ? ACTION_COPY_EN : ACTION_COPY_ZH;
  return dict[visual.actionKind] ?? null;
}

const POKE_LINES_ZH = [
  '我一直在看着进度呢 ✨',
  '交给我吧，电脑端随时响应',
  '需要查资料或跑脚本直接说',
  '点开名字可以查看后台步骤哦',
];

const POKE_LINES_EN = [
  'Keeping an eye on progress ✨',
  'On it—your desktop is standing by',
  'Ask me to research or run scripts anytime',
  'Tap my name to inspect background steps',
];

const ROUTE_TITLES_ZH: Record<string, string> = {
  '/ideas': '灵感',
  '/schedules': '计划',
  '/library': '产出库',
  '/host': '电脑主机',
};

const ROUTE_TITLES_EN: Record<string, string> = {
  '/ideas': 'Ideas',
  '/schedules': 'Schedules',
  '/library': 'Library',
  '/host': 'Host',
};

const AVATAR_SHELL_SIZE: Record<MobileAvatarSize, { frame: string; mark: 'md' | 'lg' }> = {
  sm: { frame: 'size-[60px]', mark: 'md' },
  md: { frame: 'size-[70px]', mark: 'md' },
  lg: { frame: 'size-[82px]', mark: 'lg' },
  xl: { frame: 'size-[92px]', mark: 'lg' },
};

const AVATAR_BACKDROP_CLASS: Record<MobileAvatarBackdrop, string> = {
  system: 'border border-[var(--m-border)] bg-[var(--m-surface)] shadow-[var(--m-shadow-card)]',
  warm: 'border border-black/5 bg-[#FBF9F5] shadow-[var(--m-shadow-card)] dark:border-white/10 dark:bg-[#23211E]',
  tinted: 'border border-[var(--m-border)] bg-[var(--m-avatar-tint)] shadow-[var(--m-shadow-card)]',
  clear: 'border-0 bg-transparent shadow-none',
};

interface BuddyHeaderStageProps {
  onOpenDrawer: () => void;
  onRequestNewChat?: () => void;
  drawerOpen: boolean;
  floating?: boolean;
  surface?: 'default' | 'schedules' | 'settings';
  mode?: 'auto' | 'buddy' | 'compact';
  rightSlot?: ReactNode;
}

export function BuddyHeaderStage({
  onOpenDrawer,
  onRequestNewChat,
  drawerOpen,
  floating = false,
  surface = 'default',
  mode = 'auto',
  rightSlot,
}: BuddyHeaderStageProps) {
  const location = useLocation();
  const navigate = useNavigate();
  const {
    bridge,
    connection,
    chatSnapshot,
    assistantDisplayName,
    tasks,
    activeThreads,
    prefs,
    refreshTasks,
  } = useRemote();
  const buddyListening = useBuddyListening();
  const { isEn, t } = useMobileI18n();

  const [pokeBubble, setPokeBubble] = useState<string | null>(null);
  const [voiceRecording, setVoiceRecording] = useState(false);
  const [ttsSpeaking, setTtsSpeaking] = useState(false);
  const [sleeping, setSleeping] = useState(false);
  const [traceTask, setTraceTask] = useState<WorkTask | null>(null);
  const [traces, setTraces] = useState<TaskTrace[]>([]);
  const [traceLoading, setTraceLoading] = useState(false);

  const pokeTimerRef = useRef<number | null>(null);
  const pokeSeqRef = useRef(0);
  const taskPopover = useAnchoredPopover('below', 'center');
  const traceDialogRef = useRef<HTMLDialogElement | null>(null);
  const traceTitleId = useId();

  useEffect(() => {
    return subscribeMobileBuddySignal((signal) => {
      if (signal.kind === 'recording') {
        setVoiceRecording(signal.active);
        return;
      }
      if (signal.kind === 'tts') {
        setTtsSpeaking(signal.speaking);
      }
    });
  }, []);

  useEffect(() => {
    return () => {
      if (pokeTimerRef.current !== null) window.clearTimeout(pokeTimerRef.current);
    };
  }, []);

  const conversation = chatSnapshot?.conversations[0];
  const activity = conversation ? chatSnapshot?.activityByConversation[conversation.id] : undefined;
  const phase: AssistantActivityPhase = activity?.phase ?? 'idle';

  const activeTasks = tasks.filter(
    (t) => t.status === 'running' || t.status === 'open' || t.status === 'review',
  );
  const pendingApprovals = (conversation?.messages ?? []).reduce((count, msg) => {
    const matches = (msg.content ?? []).filter(
      (b) =>
        (b.type === 'approval' || (b.type === 'workflow' && b.kind === 'question')) &&
        b.state === 'pending',
    ).length;
    return count + matches;
  }, 0);

  const rawVisualState = useMemo(
    () =>
      resolveBuddyVisualState({
        phase,
        activityToolName: activity?.toolName,
        activityDetail: activity?.detail,
        activeThreads,
        listening: buddyListening || voiceRecording,
        speaking: ttsSpeaking,
        sleeping,
      }),
    [phase, activity?.toolName, activity?.detail, activeThreads, buddyListening, voiceRecording, ttsSpeaking, sleeping],
  );
  const visualState = useSmoothedMobileBuddyVisualState(rawVisualState, Boolean(pokeBubble));

  const isBusy =
    BUSY_PHASES.has(phase) || activeTasks.length > 0 || visualState.workerCount > 0;

  useEffect(() => {
    const canSleep =
      prefs.buddyVisible &&
      connection.phase === 'connected' &&
      !isBusy &&
      !buddyListening &&
      !voiceRecording &&
      !ttsSpeaking &&
      pendingApprovals === 0 &&
      !pokeBubble;

    if (!canSleep) {
      setSleeping(false);
      return undefined;
    }
    if (sleeping) return undefined;

    const timer = window.setTimeout(() => {
      if (typeof document !== 'undefined' && document.visibilityState !== 'visible') return;
      setSleeping(true);
    }, 180_000);

    return () => window.clearTimeout(timer);
  }, [
    prefs.buddyVisible,
    connection.phase,
    isBusy,
    buddyListening,
    voiceRecording,
    ttsSpeaking,
    pendingApprovals,
    pokeBubble,
    sleeping,
  ]);
  const isChatRoute = location.pathname.startsWith('/chat') || location.pathname === '/';
  const routeTitle = (isEn ? ROUTE_TITLES_EN : ROUTE_TITLES_ZH)[location.pathname] ?? '';

  const pokeLines = isEn ? POKE_LINES_EN : POKE_LINES_ZH;
  const liveActionLabel =
    connection.phase === 'connected'
      ? pendingApprovals > 0
        ? t('等你确认一下哦~', 'Waiting for your confirmation~')
        : visualState.persistentBubble
          ? resolveMobileActionLabel(visualState, isEn)
          : null
      : null;

  const statusText = (() => {
    if (connection.phase === 'reconnecting') return t('重连电脑中…', 'Reconnecting desktop…');
    if (connection.phase !== 'connected') return t('未连接电脑', 'Desktop offline');
    if (buddyListening && !isBusy) return t('正在倾听…', 'Listening…');
    if (liveActionLabel && visualState.actionKind !== 'idle') return liveActionLabel;
    const label = resolveMobileActionLabel(visualState, isEn);
    if (label && phase !== 'idle') return label;
    if (activeTasks.length > 0) {
      return t(`${activeTasks.length} 个后台任务推进中`, `${activeTasks.length} background task(s) running`);
    }
    if (connection.activeEndpoint?.endpoint.kind === 'lan') {
      return connection.rttMs
        ? t(`局域网 · ${connection.rttMs}ms`, `LAN · ${connection.rttMs}ms`)
        : t('局域网直连', 'LAN Direct');
    }
    if (connection.activeEndpoint?.endpoint.kind === 'relay') return t('E2EE 加密中继', 'E2EE Relay');
    return t('已加密就绪', 'Encrypted · Ready');
  })();

  const handlePoke = () => {
    const wasSleeping = sleeping;
    if (wasSleeping) setSleeping(false);
    if (!prefs.buddyBubbles) return;
    const msg = wasSleeping
      ? t('嗯哼~ 醒来啦！随时吩咐 ✨', "Mmm~ I'm awake! Ready to help ✨")
      : pokeLines[pokeSeqRef.current % pokeLines.length]!;
    if (!wasSleeping) pokeSeqRef.current += 1;
    setPokeBubble(msg);
    if (pokeTimerRef.current !== null) window.clearTimeout(pokeTimerRef.current);
    pokeTimerRef.current = window.setTimeout(() => {
      pokeTimerRef.current = null;
      setPokeBubble(null);
    }, 2800);
  };

  const openTaskTrace = async (task: WorkTask) => {
    taskPopover.close();
    setTraceTask(task);
    setTraces([]);
    setTraceLoading(true);
    traceDialogRef.current?.showModal();
    try {
      const list = await bridge.call<TaskTrace[]>('work.trace', { taskId: task.id, limit: 60 });
      setTraces(Array.isArray(list) ? list : []);
    } catch {
      setTraces([]);
    } finally {
      setTraceLoading(false);
    }
  };

  const abortWorkerThread = async (threadId: string) => {
    void hapticTap('medium');
    await bridge
      .call('work.abortThread', { threadId, reason: t('手机端中止后台任务', 'Stopped from mobile') })
      .catch(() => undefined);
    await refreshTasks();
  };

  const attentionDot =
    pendingApprovals > 0 || activeTasks.length > 0 || connection.phase !== 'connected';
  const avatarSpec = AVATAR_SHELL_SIZE[prefs.avatarSize] ?? AVATAR_SHELL_SIZE.lg;
  const avatarBackdropCls = AVATAR_BACKDROP_CLASS[prefs.avatarBackdrop] ?? AVATAR_BACKDROP_CLASS.system;

  // Compact single-row top bar for non-chat tool tabs (`/tasks`, `/schedules`)
  const showCompactHeader = mode === 'compact' || (mode === 'auto' && !isChatRoute && !floating);
  if (showCompactHeader) {
    const bgClass =
      surface === 'schedules'
        ? 'bg-[var(--m-sched-paper)]'
        : surface === 'settings'
          ? 'bg-[var(--m-settings-bg)]'
          : 'bg-[var(--m-bg)]';
    return (
      <header className={`mobile-safe-top relative z-20 shrink-0 px-3.5 pb-1.5 ${bgClass}`}>
        <div className="mx-auto grid h-12 max-w-2xl grid-cols-[56px_1fr_56px] items-center">
          <div className="flex items-center justify-start">
            <button
              type="button"
              aria-label={t('打开路由与功能菜单', 'Open navigation menu')}
              aria-expanded={drawerOpen}
              onClick={() => {
                void hapticTap('light');
                onOpenDrawer();
              }}
              className="m-float-btn relative inline-flex size-[44px] items-center justify-center rounded-full text-[var(--m-ink)] transition-transform active:scale-95"
            >
              <span className="flex flex-col items-center gap-[5px]" aria-hidden="true">
                <span className="block h-[1.75px] w-[16px] rounded-full bg-current" />
                <span className="block h-[1.75px] w-[16px] rounded-full bg-current" />
              </span>
              {attentionDot ? (
                <span
                  className={`absolute top-1.5 right-1.5 size-2 rounded-full ring-2 ring-[var(--m-surface)] ${
                    connection.phase !== 'connected'
                      ? 'bg-[var(--m-warning)]'
                      : pendingApprovals > 0
                        ? 'bg-[var(--m-danger)]'
                        : 'bg-[var(--m-accent)]'
                  }`}
                />
              ) : null}
            </button>
          </div>
          <h1 className="truncate text-center text-[17px] font-semibold tracking-tight text-[var(--m-ink)]">
            {routeTitle}
          </h1>
          <div className="flex items-center justify-end">{rightSlot ?? null}</div>
        </div>
      </header>
    );
  }

  return (
    <>
      <header
        className={
          floating
            ? 'mobile-safe-top pointer-events-none absolute inset-x-0 top-0 z-20 bg-gradient-to-b from-[var(--m-bg)] via-[var(--m-bg)]/88 to-transparent px-3.5 pb-4'
            : 'mobile-safe-top relative z-20 shrink-0 bg-[var(--m-bg)] px-3.5 pb-2'
        }
      >
        <div className="mx-auto grid max-w-2xl grid-cols-[88px_1fr_88px] items-start gap-1">
          {/* Left: Circular '=' Menu Trigger (Attachment 1) */}
          <div className="pointer-events-auto flex items-center justify-start pt-0.5">
            <button
              type="button"
              aria-label={t('打开路由与功能菜单', 'Open navigation menu')}
              aria-expanded={drawerOpen}
              onClick={() => {
                void hapticTap('light');
                onOpenDrawer();
              }}
              className="m-float-btn relative inline-flex size-[44px] items-center justify-center rounded-full text-[var(--m-ink)] transition-transform active:scale-95"
            >
              <span className="flex flex-col items-center gap-[5px]" aria-hidden="true">
                <span className="block h-[1.75px] w-[16px] rounded-full bg-current" />
                <span className="block h-[1.75px] w-[16px] rounded-full bg-current" />
              </span>
              {attentionDot ? (
                <span
                  className={`absolute top-1.5 right-1.5 size-2 rounded-full ring-2 ring-[var(--m-surface)] ${
                    connection.phase !== 'connected'
                      ? 'bg-[var(--m-warning)]'
                      : pendingApprovals > 0
                        ? 'bg-[var(--m-danger)]'
                        : 'bg-[var(--m-accent)]'
                  }`}
                />
              ) : null}
            </button>
          </div>

          {/* Center: Centered Circular Buddy Medallion + Pure-White Name Pill Below (Attachment 1) */}
          <div className="pointer-events-auto relative flex flex-col items-center justify-center">
            {prefs.buddyVisible ? (
              <div className="flex flex-col items-center">
                <div
                  className={`relative z-20 flex items-center justify-center overflow-hidden rounded-full transition-[width,height] duration-200 ${avatarSpec.frame} ${avatarBackdropCls}`}
                >
                  <MobileBuddyMark
                    size={avatarSpec.mark}
                    fill
                    phase={phase}
                    actionKind={visualState.actionKind}
                    clipOverride={visualState.clip}
                    listening={buddyListening || voiceRecording}
                    animated={prefs.buddyAnimated}
                    showShadow={false}
                    showAura={false}
                    interactive
                    onPoke={handlePoke}
                  />
                </div>
                <button
                  type="button"
                  {...taskPopover.triggerProps}
                  onClick={() => {
                    taskPopover.triggerProps.onClick?.();
                    void refreshTasks();
                  }}
                  aria-label={t('查看连接与后台任务进展', 'View connection and background tasks')}
                  className="m-float-pill relative z-10 -mt-3.5 inline-flex max-w-[172px] items-center gap-1.5 rounded-full px-4 pt-3 pb-1 text-[13.5px] font-semibold tracking-[-0.01em] text-[var(--m-ink)] transition-transform active:scale-95"
                >
                  {connection.phase !== 'connected' ? (
                    <span className="size-1.5 shrink-0 rounded-full bg-[var(--m-warning)]" />
                  ) : null}
                  <span className="truncate">{assistantDisplayName}</span>
                  {isBusy ? (
                    <span className="buddy-assistant-status-dots inline-flex shrink-0 gap-0.5" aria-hidden="true">
                      <i />
                      <i />
                      <i />
                    </span>
                  ) : null}
                </button>
              </div>
            ) : (
              <button
                type="button"
                {...taskPopover.triggerProps}
                onClick={() => {
                  taskPopover.triggerProps.onClick?.();
                  void refreshTasks();
                }}
                aria-label={t('查看连接与后台任务进展', 'View connection and background tasks')}
                className="m-float-pill mt-0.5 inline-flex h-[44px] max-w-[180px] items-center gap-1.5 rounded-full px-4 text-[14px] font-semibold text-[var(--m-ink)]"
              >
                <span
                  className={`size-1.5 shrink-0 rounded-full ${
                    connection.phase !== 'connected'
                      ? 'bg-[var(--m-warning)]'
                      : isBusy
                        ? 'bg-[var(--m-accent)]'
                        : 'bg-[var(--m-success)]'
                  }`}
                />
                <span className="truncate">{assistantDisplayName}</span>
              </button>
            )}

            {pokeBubble ? (
              <div
                role="status"
                className="pointer-events-none absolute top-full left-1/2 z-30 mt-1.5 max-w-[calc(100dvw-6rem)] -translate-x-1/2 truncate rounded-full bg-[var(--m-surface)] px-3 py-1 text-xs font-medium text-[var(--m-ink)] shadow-[var(--m-shadow-popover)]"
              >
                {pokeBubble}
              </div>
            ) : prefs.buddyBubbles && liveActionLabel ? (
              <button
                type="button"
                onClick={() => {
                  void hapticTap('light');
                  taskPopover.triggerProps.onClick?.();
                  void refreshTasks();
                }}
                className="absolute top-full left-1/2 z-30 mt-1.5 inline-flex max-w-[calc(100dvw-5.5rem)] -translate-x-1/2 items-center gap-1.5 rounded-full border border-[var(--m-border)] bg-[var(--m-surface)]/92 px-3 py-1 text-[11.5px] font-medium text-[var(--m-ink)] shadow-[var(--m-shadow-popover)] backdrop-blur-md transition-transform active:scale-95"
              >
                <span
                  className={`buddy-live-dot buddy-live-dot-${
                    pendingApprovals > 0 ? 'waiting_user' : visualState.actionKind
                  }`}
                  aria-hidden="true"
                />
                <span className="truncate">{liveActionLabel}</span>
              </button>
            ) : null}
          </div>

          {/* Right: Custom slot (e.g. Library '•••') or '新对话' Pill Button */}
          <div className="pointer-events-auto flex shrink-0 items-center justify-end pt-0.5">
            {rightSlot !== undefined ? (
              rightSlot
            ) : (
              <button
                type="button"
                aria-label={t('开启新对话', 'Start a new chat')}
                onClick={() => {
                  void hapticTap('light');
                  onRequestNewChat?.();
                }}
                className="m-float-pill relative inline-flex h-[44px] items-center justify-center rounded-full px-4 text-[14px] font-semibold text-[var(--m-ink)] transition-transform active:scale-95"
              >
                <span>{t('新对话', 'New')}</span>
                {pendingApprovals > 0 || connection.phase !== 'connected' ? (
                  <span
                    aria-hidden="true"
                    className={`absolute -top-0.5 right-0.5 size-2.5 rounded-full ring-2 ring-[var(--m-bg)] ${
                      pendingApprovals > 0 ? 'bg-[var(--m-action-link)]' : 'bg-[var(--m-warning)]'
                    }`}
                  />
                ) : null}
              </button>
            )}
          </div>
        </div>
      </header>

      {/* Layer 2 Progressive Disclosure Popover: Live Tasks & Connection Health */}
      {taskPopover.renderPanel('w-[min(28rem,calc(100dvw-1.5rem))] p-3.5', <>
        <div className="flex items-center justify-between gap-2 pb-2.5">
          <div className="flex items-center gap-2">
            <Activity size={15} className="text-[var(--m-accent)]" />
            <span className="text-xs font-semibold text-[var(--m-ink)]">{statusText}</span>
          </div>
          <span className="rounded-full bg-[var(--m-surface-muted)] px-2.5 py-0.5 text-[11px] text-[var(--m-ink-secondary)]">
            {connection.phase === 'connected'
              ? connection.activeEndpoint?.endpoint.kind === 'lan'
                ? t(`局域网 ${connection.rttMs ?? '--'}ms`, `LAN ${connection.rttMs ?? '--'}ms`)
                : connection.activeEndpoint?.endpoint.kind === 'relay'
                  ? t('E2EE 中继', 'E2EE Relay')
                  : t('外网直连', 'Direct HTTPS')
              : connection.phase === 'reconnecting'
                ? t('重连中', 'Reconnecting')
                : connection.phase === 'connecting'
                  ? t('连接中', 'Connecting')
                  : t('未连接', 'Offline')}
          </span>
        </div>

        {activeTasks.length === 0 ? (
          <div className="rounded-2xl bg-[var(--m-surface-muted)] px-3.5 py-3 text-xs text-[var(--m-ink-secondary)]">
            {tasks.length > 0
              ? t(
                  `当前无进行中的后台任务（最近完成：${tasks[0]!.title}）。`,
                  `No active background tasks right now (Latest: ${tasks[0]!.title}).`,
                )
              : t(
                  '目前没有后台运行中的长任务，发句话给我就立刻开工。',
                  'No background tasks running. Send a message to get started.',
                )}
          </div>
        ) : (
          <div className="max-h-60 space-y-2 overflow-y-auto">
            {activeTasks.map((task) => (
              <div
                key={task.id}
                className="rounded-2xl bg-[var(--m-surface-muted)] p-3 text-xs"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="truncate font-semibold text-[var(--m-ink)]">{task.title}</div>
                    <div className="mt-0.5 text-[11px] text-[var(--m-ink-tertiary)]">
                      {task.assigneeName} · {task.status}
                    </div>
                  </div>
                  <div className="flex shrink-0 items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => void openTaskTrace(task)}
                      className="rounded-full bg-[var(--m-surface)] px-2.5 py-1 text-[11px] font-medium text-[var(--m-ink-secondary)] shadow-2xs"
                    >
                      {t('轨迹', 'Trace')}
                    </button>
                    {task.threadId ? (
                      <button
                        type="button"
                        aria-label={t(`停止任务 ${task.title}`, `Stop task ${task.title}`)}
                        onClick={() => void abortWorkerThread(task.threadId!)}
                        className="inline-flex items-center gap-1 rounded-full bg-[var(--m-danger)]/12 px-2.5 py-1 text-[11px] font-medium text-[var(--m-danger)]"
                      >
                        <Square size={10} fill="currentColor" />
                        {t('停止', 'Stop')}
                      </button>
                    ) : null}
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}

        <div className="mt-3 flex items-center justify-between gap-2 border-t border-[var(--m-border)] pt-2.5">
          <button
            type="button"
            onClick={() => {
              taskPopover.close();
              navigate('/library');
            }}
            className="text-xs font-medium text-[var(--m-action-link)]"
          >
            {t('查看产出库 →', 'Open Library →')}
          </button>
          <button
            type="button"
            onClick={() => void bridge.reconnectNow()}
            className="inline-flex items-center gap-1 rounded-full bg-[var(--m-surface-muted)] px-3 py-1 text-xs font-medium text-[var(--m-ink)]"
          >
            <RefreshCw size={12} />
            {t('刷新重连', 'Reconnect')}
          </button>
        </div>
      </>)}

      {/* Layer 3 Deep Dive Modal: Worker Trace Steps */}
      <dialog
        ref={traceDialogRef}
        aria-labelledby={traceTitleId}
        onClose={() => {
          if (traceDialogRef.current) traceDialogRef.current.returnValue = '';
        }}
        className="m-sheet"
      >
        <div className="flex items-center justify-between border-b border-[var(--m-border)] px-5 py-3.5">
          <div className="min-w-0">
            <h1 id={traceTitleId} className="truncate text-sm font-semibold">
              {traceTask?.title || t('执行轨迹', 'Execution Trace')}
            </h1>
            <p className="text-[11px] text-[var(--m-ink-tertiary)]">
              {traceTask
                ? t(
                    `${traceTask.assigneeName} · 工具与执行步骤审计`,
                    `${traceTask.assigneeName} · Tool & step audit log`,
                  )
                : ''}
            </p>
          </div>
          <button
            type="button"
            aria-label={t('关闭轨迹弹窗', 'Close trace dialog')}
            onClick={() => traceDialogRef.current?.close()}
            className="mobile-touch-target inline-flex items-center justify-center rounded-full text-[var(--m-ink-secondary)]"
          >
            <X size={18} />
          </button>
        </div>
        <div className="max-h-[60dvh] space-y-2 overflow-y-auto p-4">
          {traceLoading ? (
            <div className="flex items-center justify-center gap-2 py-8 text-xs text-[var(--m-ink-tertiary)]">
              <Loader2 size={16} className="animate-spin" />
              {t('正在拉取桌面执行轨迹…', 'Loading desktop execution trace…')}
            </div>
          ) : traces.length === 0 ? (
            <div className="rounded-2xl bg-[var(--m-surface-muted)] p-4 text-center text-xs text-[var(--m-ink-tertiary)]">
              {t('暂无可展示的轨迹记录', 'No trace steps available')}
            </div>
          ) : (
            traces.map((step) => (
              <div
                key={step.id}
                className="flex items-start gap-2.5 rounded-2xl bg-[var(--m-surface-muted)] px-3.5 py-2.5 text-xs"
              >
                <span
                  className={`mt-1 size-2 shrink-0 rounded-full ${
                    step.ok === true
                      ? 'bg-[var(--m-success)]'
                      : step.ok === false
                        ? 'bg-[var(--m-danger)]'
                        : 'bg-[var(--m-ink-quaternary)]'
                  }`}
                />
                <div className="min-w-0 flex-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono font-semibold text-[var(--m-ink)]">{step.name}</span>
                    {step.ms !== undefined ? (
                      <span className="text-[10px] text-[var(--m-ink-tertiary)]">{step.ms}ms</span>
                    ) : null}
                  </div>
                  {step.argsDigest ? (
                    <div className="mt-0.5 truncate font-mono text-[11px] text-[var(--m-ink-secondary)]">
                      {step.argsDigest}
                    </div>
                  ) : null}
                </div>
              </div>
            ))
          )}
        </div>
      </dialog>
    </>
  );
}

import { useEffect, useId, useRef, useState } from 'react';
import {
  Activity,
  Globe,
  Loader2,
  MoreHorizontal,
  RefreshCw,
  RotateCcw,
  SlidersHorizontal,
  Square,
  X,
} from 'lucide-react';
import { useLocation, useNavigate } from 'react-router-dom';
import type { TaskTrace, WorkTask } from '@opc/shared/domain';
import type { AssistantActivityPhase } from '@opc/shared/ipc';
import { useRemote } from '../app/RemoteContext';
import { hapticTap } from '../native/androidBridge';
import { MobileBuddyMark } from './MobileBuddyMark';

const BUSY_PHASES = new Set<AssistantActivityPhase>([
  'thinking',
  'delegating',
  'working',
  'organizing',
  'typing',
]);

const PHASE_COPY: Partial<Record<AssistantActivityPhase, string>> = {
  thinking: '正在思考…',
  delegating: '安排后台任务…',
  working: '后台执行中…',
  organizing: '整理结果…',
  typing: '正在组织回复…',
  waiting_user: '等待你的确认',
  completed: '刚完成一轮交付',
  error: '运行遇到一点问题',
};

const POKE_LINES = [
  '我一直在看着进度呢 ✨',
  '交给我吧，电脑端随时响应',
  '需要查资料或跑脚本直接说',
  '点开状态可以查看后台步骤哦',
];

const ROUTE_TITLES: Record<string, string> = {
  '/schedules': '计划',
  '/settings': '设置',
  '/host': '主机',
};

interface BuddyHeaderStageProps {
  onOpenDrawer: () => void;
  drawerOpen: boolean;
}

export function BuddyHeaderStage({ onOpenDrawer, drawerOpen }: BuddyHeaderStageProps) {
  const location = useLocation();
  const navigate = useNavigate();
  const {
    bridge,
    connection,
    chatSnapshot,
    assistantDisplayName,
    tasks,
    progress,
    prefs,
    buddyListening,
    refreshTasks,
  } = useRemote();

  const [pokeBubble, setPokeBubble] = useState<string | null>(null);
  const [traceTask, setTraceTask] = useState<WorkTask | null>(null);
  const [traces, setTraces] = useState<TaskTrace[]>([]);
  const [traceLoading, setTraceLoading] = useState(false);

  const pokeTimerRef = useRef<number | null>(null);
  const pokeSeqRef = useRef(0);
  const taskPopoverRef = useRef<HTMLDivElement | null>(null);
  const morePopoverRef = useRef<HTMLDivElement | null>(null);
  const traceDialogRef = useRef<HTMLDialogElement | null>(null);
  const confirmResetDialogRef = useRef<HTMLDialogElement | null>(null);

  const taskPopoverId = useId();
  const morePopoverId = useId();
  const traceTitleId = useId();
  const confirmTitleId = useId();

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
      (b) => (b.type === 'approval' || (b.type === 'workflow' && b.kind === 'question')) && b.state === 'pending',
    ).length;
    return count + matches;
  }, 0);

  const isBusy = BUSY_PHASES.has(phase) || activeTasks.length > 0;
  const canBrowserTakeover = connection.tier === 'browser_takeover';

  const isChatRoute = location.pathname.startsWith('/chat') || location.pathname === '/';
  const routeTitle = location.pathname.startsWith('/settings')
    ? '设置'
    : ROUTE_TITLES[location.pathname];

  const statusText = (() => {
    if (connection.phase === 'reconnecting') return '重连电脑中…';
    if (connection.phase !== 'connected') return '未连接电脑';
    if (buddyListening && !isBusy) return '正在倾听…';
    if (progress?.summary && isBusy) return progress.summary;
    if (PHASE_COPY[phase] && phase !== 'idle') return PHASE_COPY[phase]!;
    if (activeTasks.length > 0) return `${activeTasks.length} 个后台任务推进中`;
    if (connection.activeEndpoint?.endpoint.kind === 'lan') {
      return connection.rttMs ? `局域网 · ${connection.rttMs}ms` : '局域网直连';
    }
    if (connection.activeEndpoint?.endpoint.kind === 'relay') return 'E2EE 加密中继';
    return '已加密就绪';
  })();

  const handlePoke = () => {
    if (!prefs.buddyBubbles) return;
    const msg = POKE_LINES[pokeSeqRef.current % POKE_LINES.length]!;
    pokeSeqRef.current += 1;
    setPokeBubble(msg);
    if (pokeTimerRef.current !== null) window.clearTimeout(pokeTimerRef.current);
    pokeTimerRef.current = window.setTimeout(() => {
      pokeTimerRef.current = null;
      setPokeBubble(null);
    }, 2800);
  };

  const openTaskTrace = async (task: WorkTask) => {
    taskPopoverRef.current?.hidePopover?.();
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
    await bridge.call('work.abortThread', { threadId, reason: '手机端中止后台任务' }).catch(() => undefined);
    await refreshTasks();
  };

  const confirmResetChat = async () => {
    confirmResetDialogRef.current?.close();
    void hapticTap('medium');
    await bridge.call('chat.resetContext', { clearHistory: true }).catch(() => undefined);
    navigate('/chat');
  };

  const attentionDot =
    pendingApprovals > 0 || activeTasks.length > 0 || connection.phase !== 'connected';

  return (
    <>
      <header className="mobile-safe-top relative z-20 shrink-0 border-b border-[var(--m-border)] bg-[var(--m-chrome)] px-3 pb-2.5">
        <div className="mx-auto grid max-w-2xl grid-cols-[84px_1fr_84px] items-center gap-1">
          {/* Left: Navigation Drawer Trigger */}
          <div className="flex items-center justify-start">
            <button
              type="button"
              aria-label="打开路由与功能菜单"
              aria-expanded={drawerOpen}
              onClick={() => {
                void hapticTap('light');
                onOpenDrawer();
              }}
              className="mobile-touch-target relative inline-flex items-center justify-center rounded-xl text-[var(--m-ink-secondary)] transition hover:bg-[var(--m-surface-hover)] hover:text-[var(--m-ink)] active:scale-95"
            >
              <span className="flex flex-col items-start gap-[5px]" aria-hidden="true">
                <span className="block h-[1.75px] w-[18px] rounded-full bg-current" />
                <span className="block h-[1.75px] w-[13px] rounded-full bg-current" />
              </span>
              {attentionDot ? (
                <span
                  className={`absolute top-2.5 right-2.5 size-2 rounded-full ring-2 ring-[var(--m-chrome)] ${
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

          {/* Center: Centered Circular Buddy Medallion + Name Pill Below (matching reference) */}
          <div className="relative flex flex-col items-center justify-center">
            {prefs.buddyVisible ? (
              <div className="flex flex-col items-center">
                <div className="relative flex size-12 items-center justify-center overflow-hidden rounded-full border border-[var(--m-border)] bg-[var(--m-surface)] shadow-[var(--m-shadow-card)]">
                  <MobileBuddyMark
                    size="md"
                    phase={phase}
                    listening={buddyListening}
                    animated={prefs.buddyAnimated}
                    showShadow={false}
                    showAura={false}
                    interactive
                    onPoke={handlePoke}
                  />
                </div>
                <button
                  type="button"
                  {...({ popovertarget: taskPopoverId } as Record<string, string>)}
                  onClick={() => void refreshTasks()}
                  aria-label="查看连接与后台任务进展"
                  className="group relative z-10 -mt-2.5 inline-flex max-w-[168px] items-center gap-1.5 rounded-2xl border border-[var(--m-border)] bg-[var(--m-surface-muted)]/95 px-3 py-0.5 text-[12px] font-semibold tracking-[-0.01em] text-[var(--m-ink)] shadow-2xs backdrop-blur-md transition active:scale-95"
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
                  <span className="truncate">
                    {!isChatRoute && routeTitle ? `${assistantDisplayName} · ${routeTitle}` : assistantDisplayName}
                  </span>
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
                {...({ popovertarget: taskPopoverId } as Record<string, string>)}
                onClick={() => void refreshTasks()}
                aria-label="查看连接与后台任务进展"
                className="inline-flex max-w-[180px] items-center gap-1.5 rounded-2xl border border-[var(--m-border)] bg-[var(--m-surface-muted)] px-3.5 py-1 text-[13px] font-semibold text-[var(--m-ink)] shadow-2xs"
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
                <span className="truncate">
                  {!isChatRoute && routeTitle ? `${assistantDisplayName} · ${routeTitle}` : assistantDisplayName}
                </span>
              </button>
            )}

            {pokeBubble ? (
              <div
                role="status"
                className="pointer-events-none absolute top-full left-1/2 z-30 mt-1.5 -translate-x-1/2 whitespace-nowrap rounded-full border border-[var(--m-border)] bg-[var(--m-surface)] px-3 py-1 text-xs font-medium text-[var(--m-ink)] shadow-[var(--m-shadow-popover)]"
              >
                {pokeBubble}
              </div>
            ) : null}
          </div>

          {/* Right: Compact contextual actions */}
          <div className="flex shrink-0 items-center justify-end gap-0.5">
            {canBrowserTakeover ? (
              <button
                type="button"
                aria-label="远程桌面浏览器"
                onClick={() => {
                  void hapticTap('light');
                  navigate('/browser');
                }}
                className="mobile-touch-target inline-flex items-center justify-center rounded-xl text-[var(--m-ink-secondary)] transition hover:bg-[var(--m-surface-hover)] hover:text-[var(--m-ink)]"
              >
                <Globe size={18} strokeWidth={1.85} />
              </button>
            ) : null}

            <button
              type="button"
              {...({ popovertarget: morePopoverId } as Record<string, string>)}
              aria-label="更多操作"
              className="mobile-touch-target inline-flex items-center justify-center rounded-xl text-[var(--m-ink-secondary)] transition hover:bg-[var(--m-surface-hover)] hover:text-[var(--m-ink)]"
            >
              <MoreHorizontal size={19} strokeWidth={1.9} />
            </button>
          </div>
        </div>
      </header>

      {/* Layer 2 Progressive Disclosure Popover: Live Tasks & Connection Health */}
      <div
        ref={taskPopoverRef}
        id={taskPopoverId}
        popover="auto"
        className="m-popover fixed inset-x-3 top-[calc(env(safe-area-inset-top,0px)+4.65rem)] mx-auto max-w-md p-3.5"
      >
        <div className="flex items-center justify-between gap-2 pb-2.5">
          <div className="flex items-center gap-2">
            <Activity size={15} className="text-[var(--m-accent)]" />
            <span className="text-xs font-semibold text-[var(--m-ink)]">{statusText}</span>
          </div>
          <span className="rounded-full bg-[var(--m-surface-muted)] px-2 py-0.5 text-[11px] text-[var(--m-ink-secondary)]">
            {connection.phase === 'connected'
              ? connection.activeEndpoint?.endpoint.kind === 'lan'
                ? `局域网 ${connection.rttMs ?? '--'}ms`
                : connection.activeEndpoint?.endpoint.kind === 'relay'
                  ? 'E2EE 中继'
                  : '外网直连'
              : connection.phase}
          </span>
        </div>

        {activeTasks.length === 0 ? (
          <div className="rounded-xl bg-[var(--m-surface-muted)] px-3 py-3 text-xs text-[var(--m-ink-secondary)]">
            {tasks.length > 0
              ? `当前无进行中的后台任务（最近完成：${tasks[0]!.title}）。`
              : '目前没有后台运行中的长任务，发句话给我就立刻开工。'}
          </div>
        ) : (
          <div className="max-h-60 space-y-2 overflow-y-auto">
            {activeTasks.map((task) => (
              <div
                key={task.id}
                className="rounded-xl border border-[var(--m-border)] bg-[var(--m-bg)] p-2.5 text-xs"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="truncate font-semibold text-[var(--m-ink)]">{task.title}</div>
                    <div className="mt-0.5 text-[11px] text-[var(--m-ink-tertiary)]">
                      {task.assigneeName} · {task.status}
                    </div>
                  </div>
                  <div className="flex shrink-0 items-center gap-1">
                    <button
                      type="button"
                      onClick={() => void openTaskTrace(task)}
                      className="rounded-lg bg-[var(--m-surface-muted)] px-2 py-1 text-[11px] font-medium text-[var(--m-ink-secondary)]"
                    >
                      轨迹
                    </button>
                    {task.threadId ? (
                      <button
                        type="button"
                        aria-label={`停止任务 ${task.title}`}
                        onClick={() => void abortWorkerThread(task.threadId!)}
                        className="inline-flex items-center gap-1 rounded-lg bg-[var(--m-danger)]/12 px-2 py-1 text-[11px] font-medium text-[var(--m-danger)]"
                      >
                        <Square size={10} fill="currentColor" />
                        停止
                      </button>
                    ) : null}
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}

        <div className="mt-2.5 flex items-center justify-between gap-2 border-t border-[var(--m-border)] pt-2.5">
          <button
            type="button"
            onClick={() => {
              taskPopoverRef.current?.hidePopover?.();
              navigate('/host');
            }}
            className="text-xs font-medium text-[var(--m-ink-secondary)] hover:text-[var(--m-ink)]"
          >
            管理电脑连接 →
          </button>
          <button
            type="button"
            onClick={() => void bridge.reconnectNow()}
            className="inline-flex items-center gap-1 rounded-lg bg-[var(--m-surface-muted)] px-2.5 py-1 text-xs font-medium text-[var(--m-ink)]"
          >
            <RefreshCw size={12} />
            刷新重连
          </button>
        </div>
      </div>

      {/* Header More Actions Popover */}
      <div
        ref={morePopoverRef}
        id={morePopoverId}
        popover="auto"
        className="m-popover fixed top-[calc(env(safe-area-inset-top,0px)+3.5rem)] right-3 w-48 p-1.5"
      >
        <button
          type="button"
          onClick={() => {
            morePopoverRef.current?.hidePopover?.();
            confirmResetDialogRef.current?.showModal();
          }}
          className="mobile-touch-target flex w-full items-center gap-2.5 rounded-xl px-3 text-left text-xs font-medium text-[var(--m-ink)] hover:bg-[var(--m-surface-hover)]"
        >
          <RotateCcw size={15} className="text-[var(--m-ink-secondary)]" />
          开启新对话
        </button>
        <button
          type="button"
          onClick={() => {
            morePopoverRef.current?.hidePopover?.();
            navigate('/settings');
          }}
          className="mobile-touch-target flex w-full items-center gap-2.5 rounded-xl px-3 text-left text-xs font-medium text-[var(--m-ink)] hover:bg-[var(--m-surface-hover)]"
        >
          <SlidersHorizontal size={15} className="text-[var(--m-ink-secondary)]" />
          外观与通用配置
        </button>
        <button
          type="button"
          onClick={() => {
            morePopoverRef.current?.hidePopover?.();
            void bridge.reconnectNow();
          }}
          className="mobile-touch-target flex w-full items-center gap-2.5 rounded-xl px-3 text-left text-xs font-medium text-[var(--m-ink)] hover:bg-[var(--m-surface-hover)]"
        >
          <RefreshCw size={15} className="text-[var(--m-ink-secondary)]" />
          重连桌面主机
        </button>
      </div>

      {/* Layer 3 Deep Dive Modal: Worker Trace Steps */}
      <dialog
        ref={traceDialogRef}
        aria-labelledby={traceTitleId}
        onClose={() => {
          if (traceDialogRef.current) traceDialogRef.current.returnValue = '';
        }}
        className="m-sheet"
      >
        <div className="flex items-center justify-between border-b border-[var(--m-border)] px-4 py-3">
          <div className="min-w-0">
            <h1 id={traceTitleId} className="truncate text-sm font-semibold">
              {traceTask?.title || '执行轨迹'}
            </h1>
            <p className="text-[11px] text-[var(--m-ink-tertiary)]">
              {traceTask ? `${traceTask.assigneeName} · 工具与执行步骤审计` : ''}
            </p>
          </div>
          <button
            type="button"
            aria-label="关闭轨迹弹窗"
            onClick={() => traceDialogRef.current?.close()}
            className="mobile-touch-target inline-flex items-center justify-center rounded-xl px-2 text-[var(--m-ink-secondary)]"
          >
            <X size={18} />
          </button>
        </div>
        <div className="max-h-[60dvh] space-y-2 overflow-y-auto p-4">
          {traceLoading ? (
            <div className="flex items-center justify-center gap-2 py-8 text-xs text-[var(--m-ink-tertiary)]">
              <Loader2 size={16} className="animate-spin" />
              正在拉取桌面执行轨迹…
            </div>
          ) : traces.length === 0 ? (
            <div className="rounded-xl bg-[var(--m-surface-muted)] p-4 text-center text-xs text-[var(--m-ink-tertiary)]">
              暂无可展示的轨迹记录
            </div>
          ) : (
            traces.map((step) => (
              <div
                key={step.id}
                className="flex items-start gap-2.5 rounded-xl border border-[var(--m-border)] bg-[var(--m-bg)] px-3 py-2 text-xs"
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

      {/* Native Confirm Modal for New Chat */}
      <dialog
        ref={confirmResetDialogRef}
        aria-labelledby={confirmTitleId}
        onClose={() => {
          if (confirmResetDialogRef.current) confirmResetDialogRef.current.returnValue = '';
        }}
        className="m-auto w-[calc(100%-2.5rem)] max-w-sm rounded-2xl border border-[var(--m-border)] bg-[var(--m-surface)] p-5 text-[var(--m-ink)] shadow-[var(--m-shadow-popover)] backdrop:bg-black/45"
      >
        <h1 id={confirmTitleId} className="text-base font-semibold">
          开启新对话？
        </h1>
        <p className="mt-1.5 text-xs leading-relaxed text-[var(--m-ink-secondary)]">
          将开启一轮全新会话并清空当前对话窗口展示（桌面端长期记忆与产出文件都会完整保留）。
        </p>
        <div className="mt-4 flex items-center justify-end gap-2">
          <button
            type="button"
            autoFocus
            onClick={() => confirmResetDialogRef.current?.close()}
            className="mobile-touch-target rounded-xl border border-[var(--m-border)] bg-[var(--m-bg)] px-4 text-xs font-medium text-[var(--m-ink)]"
          >
            保留当前
          </button>
          <button
            type="button"
            onClick={() => void confirmResetChat()}
            className="mobile-touch-target rounded-xl bg-[var(--m-primary-bg)] px-4 text-xs font-semibold text-[var(--m-primary-text)]"
          >
            开启新对话
          </button>
        </div>
      </dialog>
    </>
  );
}

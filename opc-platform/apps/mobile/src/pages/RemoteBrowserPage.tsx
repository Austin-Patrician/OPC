import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  CheckCircle2,
  CornerDownLeft,
  Delete,
  Keyboard,
  Loader2,
  RefreshCw,
  ShieldAlert,
  X,
} from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import type {
  RemoteBrowserFramePayload,
  RemoteBrowserInputEvent,
  RemoteBrowserTargetView,
} from '@opc/remote-protocol';
import { useRemote } from '../app/RemoteContext';
import { hapticTap } from '../native/androidBridge';

/**
 * Phase 3: Interactive Chrome CDP live screencast & touch takeover view.
 * Supports tap, press-drag-release (for sliders/CAPTCHA), scroll buttons,
 * virtual keyboard text insertion, and tab switching.
 */
export function RemoteBrowserPage() {
  const navigate = useNavigate();
  const { bridge, connection, chatSnapshot } = useRemote();

  const [targets, setTargets] = useState<RemoteBrowserTargetView[]>([]);
  const [activeTargetId, setActiveTargetId] = useState<string | null>(null);
  const [currentUrl, setCurrentUrl] = useState('');
  const [streaming, setStreaming] = useState(false);
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [keyboardOpen, setKeyboardOpen] = useState(false);
  const [textDraft, setTextDraft] = useState('');
  const [fpsCount, setFpsCount] = useState(0);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const pointerDownRef = useRef<{ normX: number; normY: number; at: number; moved: boolean } | null>(null);
  const lastMoveSentRef = useRef(0);
  const frameCounterRef = useRef(0);

  const canTakeover = connection.tier === 'browser_takeover';

  const startTargetStream = useCallback(
    async (targetId?: string) => {
      if (!canTakeover || connection.phase !== 'connected') return;
      setStarting(true);
      setError(null);
      try {
        const list = await bridge.call<RemoteBrowserTargetView[]>('remoteBrowser.listTargets', {
          launchIfStopped: true,
        });
        setTargets(list);
        const state = await bridge.call<{ active: boolean; targetId?: string; url?: string }>(
          'remoteBrowser.startStream',
          {
            ...(targetId ? { targetId } : {}),
            maxWidth: 1080,
            maxHeight: 1920,
            quality: 60,
          },
        );
        setStreaming(Boolean(state.active));
        setActiveTargetId(state.targetId ?? list[0]?.id ?? null);
        setCurrentUrl(state.url ?? list[0]?.url ?? '');
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err));
        setStreaming(false);
      } finally {
        setStarting(false);
      }
    },
    [bridge, canTakeover, connection.phase],
  );

  useEffect(() => {
    if (!canTakeover || connection.phase !== 'connected') return undefined;
    void startTargetStream();

    const unsubFrame = bridge.on<RemoteBrowserFramePayload>('remoteBrowser:frame', (frame) => {
      frameCounterRef.current += 1;
      setCurrentUrl(frame.url || '');
      const canvas = canvasRef.current;
      if (!canvas) return;
      const img = new Image();
      img.onload = () => {
        if (canvas.width !== img.naturalWidth || canvas.height !== img.naturalHeight) {
          canvas.width = img.naturalWidth;
          canvas.height = img.naturalHeight;
        }
        const ctx = canvas.getContext('2d');
        ctx?.drawImage(img, 0, 0);
      };
      img.src = `data:${frame.mimeType};base64,${frame.dataB64}`;
    });

    const fpsTimer = window.setInterval(() => {
      setFpsCount(frameCounterRef.current);
      frameCounterRef.current = 0;
    }, 1000);

    return () => {
      window.clearInterval(fpsTimer);
      unsubFrame();
      void bridge.call('remoteBrowser.stopStream').catch(() => undefined);
    };
  }, [bridge, canTakeover, connection.phase, startTargetStream]);

  const sendInput = (event: RemoteBrowserInputEvent) => {
    if (!streaming) return;
    void bridge.call('remoteBrowser.inputEvent', event).catch(() => undefined);
  };

  const toNormCoords = (clientX: number, clientY: number): { normX: number; normY: number } | null => {
    const canvas = canvasRef.current;
    if (!canvas) return null;
    const rect = canvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    return {
      normX: Math.max(0, Math.min(1, (clientX - rect.left) / rect.width)),
      normY: Math.max(0, Math.min(1, (clientY - rect.top) / rect.height)),
    };
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    e.currentTarget.setPointerCapture(e.pointerId);
    const coords = toNormCoords(e.clientX, e.clientY);
    if (!coords) return;
    pointerDownRef.current = { ...coords, at: Date.now(), moved: false };
    sendInput({ kind: 'mouse_down', normX: coords.normX, normY: coords.normY });
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const down = pointerDownRef.current;
    if (!down) return;
    const now = Date.now();
    if (now - lastMoveSentRef.current < 32) return;
    lastMoveSentRef.current = now;
    const coords = toNormCoords(e.clientX, e.clientY);
    if (!coords) return;
    if (Math.hypot(coords.normX - down.normX, coords.normY - down.normY) > 0.015) {
      down.moved = true;
    }
    sendInput({ kind: 'mouse_move', normX: coords.normX, normY: coords.normY });
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const down = pointerDownRef.current;
    pointerDownRef.current = null;
    const coords = toNormCoords(e.clientX, e.clientY) ?? down;
    if (!coords) return;
    sendInput({ kind: 'mouse_up', normX: coords.normX, normY: coords.normY });
    void hapticTap('light');
  };

  const handleSendText = (e: React.FormEvent) => {
    e.preventDefault();
    if (!textDraft) return;
    sendInput({ kind: 'insert_text', text: textDraft });
    setTextDraft('');
    void hapticTap('light');
  };

  // Find latest pending browser approval card so "已完成，继续任务" resolves it in one tap!
  const pendingApprovalReportId = (() => {
    const msgs = chatSnapshot?.conversations[0]?.messages ?? [];
    for (let i = msgs.length - 1; i >= 0; i -= 1) {
      const blocks = msgs[i]?.content ?? [];
      for (const b of blocks) {
        if (b.type === 'approval' && b.state === 'pending') return b.reportId;
      }
    }
    return null;
  })();

  const handleDoneAndResume = async () => {
    void hapticTap('medium');
    if (pendingApprovalReportId) {
      await bridge
        .call('threads.answer', {
          reportId: pendingApprovalReportId,
          text: '已在手机端远程完成浏览器操作',
          allow: true,
          scope: 'once',
        })
        .catch(() => undefined);
    }
    await bridge.call('remoteBrowser.stopStream').catch(() => undefined);
    navigate('/chat');
  };

  if (!canTakeover) {
    return (
      <div className="mobile-safe-top flex h-full flex-col items-center justify-center gap-4 bg-[var(--m-bg)] p-6 text-center">
        <ShieldAlert size={36} className="text-[var(--m-warning)]" />
        <h1 className="text-lg font-bold">尚未开启「远程浏览器接管」权限</h1>
        <p className="max-w-xs text-sm text-[var(--m-ink-secondary)]">
          出于安全考虑，远程查看和触控电脑 Chrome 画面需要在电脑端显式授权。请到电脑 Buddy「设置 → 手机远程连接」将本手机权限切换为「含浏览器接管」。
        </p>
        <button
          type="button"
          onClick={() => navigate('/chat')}
          className="buddy-send-button mobile-touch-target rounded-xl px-5 py-2.5 text-sm font-semibold"
        >
          返回对话
        </button>
      </div>
    );
  }

  return (
    <div className="flex h-dvh flex-col bg-[#0c0d10] text-zinc-100">
      {/* Top browser control bar */}
      <header className="mobile-safe-top flex shrink-0 items-center justify-between gap-2 border-b border-white/10 bg-[#141518] px-3 pb-2">
        <button
          type="button"
          aria-label="退出远程接管"
          onClick={() => navigate('/chat')}
          className="mobile-touch-target inline-flex items-center justify-center rounded-lg px-2 text-zinc-300"
        >
          <X size={20} />
        </button>

        <div className="min-w-0 flex-1">
          <div className="truncate font-mono text-xs text-zinc-200">{currentUrl || '桌面 Chrome 实时画面'}</div>
          <div className="text-[11px] text-[#38b679]">
            {streaming ? `实时画面推流中 · ${fpsCount} FPS · 支持点选与滑块拖拽` : starting ? '正在连接桌面 Chrome...' : '未推流'}
          </div>
        </div>

        <button
          type="button"
          aria-label="返回上一页"
          onClick={() => void bridge.call('remoteBrowser.navigate', { action: 'back' }).catch(() => undefined)}
          className="mobile-touch-target inline-flex items-center justify-center rounded-lg px-2 text-zinc-300"
        >
          <ArrowLeft size={18} />
        </button>
        <button
          type="button"
          aria-label="刷新页面"
          onClick={() => void bridge.call('remoteBrowser.navigate', { action: 'reload' }).catch(() => undefined)}
          className="mobile-touch-target inline-flex items-center justify-center rounded-lg px-2 text-zinc-300"
        >
          <RefreshCw size={17} />
        </button>
      </header>

      {/* Tab switcher */}
      {targets.length > 1 ? (
        <div className="flex shrink-0 gap-1.5 overflow-x-auto border-b border-white/10 bg-[#141518]/80 px-3 py-1.5">
          {targets.map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => void startTargetStream(tab.id)}
              className={`max-w-[160px] shrink-0 truncate rounded-lg px-2.5 py-1 text-xs ${
                tab.id === activeTargetId ? 'bg-[#168352] text-white' : 'bg-white/10 text-zinc-300'
              }`}
            >
              {tab.title || tab.url}
            </button>
          ))}
        </div>
      ) : null}

      {/* Interactive viewport canvas */}
      <div className="relative flex min-h-0 flex-1 items-center justify-center overflow-hidden bg-black p-1">
        {starting ? (
          <div className="flex flex-col items-center gap-2 text-sm text-zinc-300">
            <Loader2 size={26} className="animate-spin text-[#38b679]" />
            正在建立直连 CDP 实时画面...
          </div>
        ) : null}

        {error ? (
          <div className="mx-4 rounded-2xl border border-red-500/40 bg-red-950/60 p-4 text-center text-sm text-red-200">
            <p>{error}</p>
            <button
              type="button"
              onClick={() => void startTargetStream()}
              className="mt-3 rounded-xl bg-[#168352] px-4 py-2 text-xs font-semibold text-white"
            >
              重试连接
            </button>
          </div>
        ) : null}

        <canvas
          ref={canvasRef}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onPointerCancel={handlePointerUp}
          style={{ touchAction: 'none' }}
          className={`max-h-full max-w-full rounded-lg border border-white/10 object-contain ${
            streaming ? 'block' : 'hidden'
          }`}
        />
      </div>

      {/* Virtual keyboard input bar */}
      {keyboardOpen ? (
        <form
          onSubmit={handleSendText}
          className="flex shrink-0 items-center gap-1.5 border-t border-white/10 bg-[#141518] px-3 py-2"
        >
          <input
            type="text"
            autoFocus
            value={textDraft}
            onChange={(e) => setTextDraft(e.target.value)}
            placeholder="输入验证码、账号或搜索词..."
            className="mobile-touch-target min-w-0 flex-1 rounded-xl border border-white/15 bg-[#1b1d22] px-3 text-sm text-white outline-none"
          />
          <button
            type="submit"
            className="mobile-touch-target rounded-xl bg-[#168352] px-3 text-xs font-semibold text-white"
          >
            输入
          </button>
          <button
            type="button"
            aria-label="退格"
            onClick={() => sendInput({ kind: 'key', key: 'Backspace' })}
            className="mobile-touch-target inline-flex items-center justify-center rounded-xl bg-white/10 px-2.5"
          >
            <Delete size={16} />
          </button>
          <button
            type="button"
            aria-label="回车"
            onClick={() => sendInput({ kind: 'key', key: 'Enter' })}
            className="mobile-touch-target inline-flex items-center justify-center rounded-xl bg-white/10 px-2.5"
          >
            <CornerDownLeft size={16} />
          </button>
        </form>
      ) : null}

      {/* Bottom takeover action bar */}
      <footer className="mobile-safe-bottom flex shrink-0 items-center justify-between gap-2 border-t border-white/10 bg-[#141518] px-3 pt-2">
        <div className="flex items-center gap-1">
          <button
            type="button"
            aria-label="切换键盘输入"
            onClick={() => setKeyboardOpen((open) => !open)}
            className={`mobile-touch-target inline-flex items-center justify-center rounded-xl px-2.5 ${
              keyboardOpen ? 'bg-[#168352] text-white' : 'bg-white/10 text-zinc-200'
            }`}
          >
            <Keyboard size={18} />
          </button>
          <button
            type="button"
            aria-label="向上滚动"
            onClick={() => sendInput({ kind: 'wheel', normX: 0.5, normY: 0.5, deltaX: 0, deltaY: -360 })}
            className="mobile-touch-target inline-flex items-center justify-center rounded-xl bg-white/10 px-2.5 text-zinc-200"
          >
            <ArrowUp size={18} />
          </button>
          <button
            type="button"
            aria-label="向下滚动"
            onClick={() => sendInput({ kind: 'wheel', normX: 0.5, normY: 0.5, deltaX: 0, deltaY: 360 })}
            className="mobile-touch-target inline-flex items-center justify-center rounded-xl bg-white/10 px-2.5 text-zinc-200"
          >
            <ArrowDown size={18} />
          </button>
        </div>

        <button
          type="button"
          onClick={() => void handleDoneAndResume()}
          className="mobile-touch-target inline-flex items-center justify-center gap-1.5 rounded-xl bg-[#168352] px-4 text-xs font-semibold text-white"
        >
          <CheckCircle2 size={16} />
          {pendingApprovalReportId ? '已完成操作，继续任务' : '完成并返回'}
        </button>
      </footer>
    </div>
  );
}

import { useEffect, useRef, useState } from 'react';
import { Monitor, QrCode, RefreshCw } from 'lucide-react';
import type { AssistantActivityPhase } from '@opc/shared/ipc';
import { useRemote } from '../app/RemoteContext';
import { MobileBuddyMark } from '../components/MobileBuddyMark';
import { hapticTap } from '../native/androidBridge';
import { useMobileI18n } from '../shared/mobileI18n';

interface MobileReconnectingPageProps {
  onOpenPairing: () => void;
  hostNameFallback?: string | null;
}

const RECONNECT_POKE_LINES_ZH = [
  '我在努力呼唤电脑端哦 ✨',
  '戳戳我，给信号充点电 ⚡',
  '确认电脑端 Buddy 开着吗？',
  '连上就立刻带你回去 💬',
] as const;

const RECONNECT_POKE_LINES_EN = [
  'Calling your desktop right now ✨',
  'Poke received — boosting signal ⚡',
  'Is Buddy open on your computer?',
  'Taking you right back once linked 💬',
] as const;

/**
 * Full-screen Meta Muse reconnecting view shown whenever the phone is paired
 * but not currently connected to desktop Buddy:
 * - No bottom tab bar or side drawer
 * - Interactive animated center Buddy mascot
 * - Reconnecting state + manual retry directly beneath Buddy
 * - Top-right pill button to jump back to QR pairing setup
 */
export function MobileReconnectingPage({
  onOpenPairing,
  hostNameFallback,
}: MobileReconnectingPageProps) {
  const { bridge, connection, assistantDisplayName, prefs } = useRemote();
  const { isEn, t } = useMobileI18n();

  const [pokeBubble, setPokeBubble] = useState<string | null>(null);
  const [pokeSeq, setPokeSeq] = useState(0);
  const [retrying, setRetrying] = useState(false);

  const pokeTimerRef = useRef<number | null>(null);
  const retryTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (pokeTimerRef.current !== null && typeof window !== 'undefined') {
        window.clearTimeout(pokeTimerRef.current);
      }
      if (retryTimerRef.current !== null && typeof window !== 'undefined') {
        window.clearTimeout(retryTimerRef.current);
      }
    };
  }, []);

  const pokeLines = isEn ? RECONNECT_POKE_LINES_EN : RECONNECT_POKE_LINES_ZH;
  const isAttempting =
    connection.phase === 'connecting' ||
    connection.phase === 'authenticating' ||
    connection.phase === 'reconnecting' ||
    connection.phase === 'unpaired';
  const buddyPhase: AssistantActivityPhase =
    connection.phase === 'offline' ? 'error' : 'thinking';

  const statusHeading = (() => {
    if (connection.phase === 'authenticating') return t('安全验证中', 'Authenticating');
    if (connection.phase === 'connecting' || connection.phase === 'unpaired') {
      return t('正在连接桌面端', 'Connecting to desktop');
    }
    if (connection.phase === 'offline') return t('桌面端未连接', 'Desktop offline');
    return t('重连中', 'Reconnecting');
  })();

  const hostLabel = connection.host?.hostName || hostNameFallback || 'Buddy Desktop';

  const handlePoke = () => {
    const line = pokeLines[pokeSeq % pokeLines.length]!;
    setPokeSeq((n) => n + 1);
    setPokeBubble(line);
    if (typeof window !== 'undefined') {
      if (pokeTimerRef.current !== null) window.clearTimeout(pokeTimerRef.current);
      pokeTimerRef.current = window.setTimeout(() => {
        pokeTimerRef.current = null;
        setPokeBubble(null);
      }, 3000);
    }
  };

  const handleRetry = () => {
    void hapticTap('light');
    setRetrying(true);
    void bridge.reconnectNow().finally(() => {
      if (typeof window !== 'undefined') {
        if (retryTimerRef.current !== null) window.clearTimeout(retryTimerRef.current);
        retryTimerRef.current = window.setTimeout(() => {
          retryTimerRef.current = null;
          setRetrying(false);
        }, 700);
      } else {
        setRetrying(false);
      }
    });
  };

  return (
    <div className="m-reconnect-stage mobile-safe-top mobile-safe-bottom flex h-full min-h-0 flex-1 flex-col justify-between overflow-y-auto px-5 pt-2 pb-6 text-[var(--m-ink)]">
      {/* Top Bar: Right-aligned Re-pair / QR Setup Capsule */}
      <header className="relative z-10 flex items-center justify-end">
        <button
          type="button"
          aria-label={t('前往扫码重新设置连接', 'Open QR pairing setup')}
          onClick={() => {
            void hapticTap('light');
            onOpenPairing();
          }}
          className="m-float-pill inline-flex h-[44px] items-center gap-2 rounded-full px-4 text-[13.5px] font-semibold text-[var(--m-ink)] transition active:scale-95"
        >
          <QrCode size={16} strokeWidth={2} className="text-[var(--m-action-link)]" />
          <span>{t('重新配对', 'Re-pair')}</span>
        </button>
      </header>

      {/* Center Interactive Buddy Stage + Live Reconnecting Status */}
      <main className="relative z-10 mx-auto flex w-full max-w-sm flex-col items-center text-center">
        {/* Reserved slot so poking Buddy never causes vertical layout jump */}
        <div className="mb-3 flex min-h-[40px] items-end justify-center">
          {pokeBubble ? (
            <div
              key={pokeSeq}
              role="status"
              className="m-float-pill m-reconnect-bubble rounded-full px-4 py-1.5 text-[13px] font-medium text-[var(--m-ink)]"
            >
              {pokeBubble}
            </div>
          ) : null}
        </div>

        {/* Center Interactive Animated Buddy */}
        <div className="relative flex size-[176px] items-center justify-center">
          {isAttempting ? (
            <>
              <span aria-hidden="true" className="m-reconnect-ring" />
              <span aria-hidden="true" className="m-reconnect-ring-2" />
            </>
          ) : null}
          <MobileBuddyMark
            size="xl"
            fill
            phase={buddyPhase}
            animated={prefs?.buddyAnimated !== false}
            interactive
            showShadow
            showAura
            ariaLabel={t(`轻戳 ${assistantDisplayName} 桌宠互动`, `Tap ${assistantDisplayName} to interact`)}
            onPoke={handlePoke}
          />
        </div>

        {/* Reconnecting Status Block Directly Beneath Buddy */}
        <div className="mt-7 flex flex-col items-center">
          <div className="inline-flex items-center gap-2 text-[22px] font-semibold tracking-[-0.02em] text-[var(--m-ink)]">
            <span
              aria-hidden="true"
              className={`size-2 rounded-full ${
                connection.phase === 'offline'
                  ? 'bg-[var(--m-danger)]'
                  : 'bg-[var(--m-warning)]'
              }`}
            />
            <span>{statusHeading}</span>
            {isAttempting ? (
              <span className="buddy-assistant-status-dots inline-flex gap-0.5" aria-hidden="true">
                <i />
                <i />
                <i />
              </span>
            ) : null}
          </div>

          <div className="mt-2.5 inline-flex items-center gap-1.5 rounded-full bg-[var(--m-surface-muted)] px-3 py-1 text-[12.5px] font-medium text-[var(--m-ink-secondary)]">
            <Monitor size={13} strokeWidth={1.9} className="shrink-0 text-[var(--m-ink-tertiary)]" />
            <span className="max-w-[240px] truncate">{hostLabel}</span>
          </div>

          <p className="mt-3 max-w-xs text-[13px] leading-relaxed text-[var(--m-ink-tertiary)]">
            {connection.lastError
              ? connection.lastError
              : t('戳戳桌宠互动 · 连上后自动进入', 'Tap Buddy while waiting · Opens automatically')}
          </p>

          <button
            type="button"
            onClick={handleRetry}
            className="m-float-pill mt-6 inline-flex h-[44px] items-center justify-center gap-2 rounded-full px-5 text-[13.5px] font-semibold text-[var(--m-action-link)] transition active:scale-95"
          >
            <RefreshCw size={15} strokeWidth={2} className={retrying ? 'animate-spin' : ''} />
            <span>{t('立即重试', 'Retry Now')}</span>
          </button>
        </div>
      </main>

      {/* Subtle Bottom Footer Hint */}
      <footer className="relative z-10 text-center text-[11.5px] leading-relaxed text-[var(--m-ink-quaternary)]">
        {t(
          '端到端加密连接 · 如更换电脑或网络可点右上角扫码重配',
          'End-to-end encrypted · Tap Re-pair above to scan a new QR code',
        )}
      </footer>
    </div>
  );
}

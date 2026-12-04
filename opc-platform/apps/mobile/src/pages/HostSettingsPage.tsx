import { useEffect, useId, useRef, useState } from 'react';
import {
  ChevronRight,
  Globe,
  LogOut,
  Monitor,
  Palette,
  RefreshCw,
  ShieldCheck,
  Smartphone,
  Wifi,
  X,
} from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import type { RemoteEndpoint } from '@opc/remote-protocol';
import { useRemote } from '../app/RemoteContext';
import { hapticTap } from '../native/androidBridge';
import { clearPairedHost } from '../transport/endpointManager';

/**
 * Desktop host connection, custom tunnel / relay endpoints, keep-alive & unpair management.
 * Rendered below BuddyHeaderStage without a duplicate sticky chrome header.
 */
export function HostSettingsPage({ onUnpaired }: { onUnpaired: () => void }) {
  const navigate = useNavigate();
  const { bridge, connection, prefs, updatePrefs } = useRemote();
  const host = connection.host;

  const existingCustom =
    host?.endpoints.find((ep): ep is Extract<RemoteEndpoint, { kind: 'custom' }> => ep.kind === 'custom')?.url ?? '';
  const existingRelay =
    host?.endpoints.find((ep): ep is Extract<RemoteEndpoint, { kind: 'relay' }> => ep.kind === 'relay')?.url ?? '';

  const [customUrl, setCustomUrl] = useState(existingCustom);
  const [relayUrl, setRelayUrl] = useState(existingRelay);
  const [savedNotice, setSavedNotice] = useState<string | null>(null);
  const [unpairOpen, setUnpairOpen] = useState(false);

  const unpairDialogRef = useRef<HTMLDialogElement | null>(null);
  const unpairTitleId = useId();

  useEffect(() => {
    const dialog = unpairDialogRef.current;
    if (!dialog) return;
    if (unpairOpen) {
      if (!dialog.open) dialog.showModal();
    } else if (dialog.open) {
      dialog.close();
    }
  }, [unpairOpen]);

  const handleSaveEndpoints = () => {
    if (!host) return;
    void hapticTap('light');
    const lanEndpoints = host.endpoints.filter((ep) => ep.kind === 'lan');
    const next: RemoteEndpoint[] = [...lanEndpoints];
    if (customUrl.trim()) {
      next.push({ kind: 'custom', url: customUrl.trim().replace(/\/+$/, '') });
    }
    if (relayUrl.trim()) {
      next.push({ kind: 'relay', url: relayUrl.trim().replace(/\/+$/, ''), roomId: host.hostId });
    }
    bridge.updateEndpoints(next);
    setSavedNotice('远程地址已保存并触发重连');
    window.setTimeout(() => setSavedNotice(null), 2500);
  };

  const confirmUnpair = () => {
    void hapticTap('medium');
    setUnpairOpen(false);
    bridge.disconnect('unpaired');
    clearPairedHost();
    onUnpaired();
  };

  return (
    <div className="mobile-scroll-pane min-h-0 flex-1 overflow-y-auto px-4 pt-3 pb-8">
      <div className="mx-auto w-full max-w-2xl space-y-4">
        {/* Content-first page title row */}
        <header className="flex items-center justify-between gap-3 px-0.5">
          <div className="min-w-0">
            <h1 className="text-lg font-semibold tracking-tight text-[var(--m-ink)]">
              电脑主机与连接
            </h1>
            <p className="mt-0.5 text-xs text-[var(--m-ink-tertiary)]">
              加密直连通道、外网穿透地址与设备安全解绑
            </p>
          </div>
          <button
            type="button"
            onClick={() => {
              void hapticTap('light');
              void bridge.reconnectNow();
            }}
            className="mobile-touch-target inline-flex shrink-0 items-center gap-1.5 rounded-full border border-[var(--m-border)] bg-[var(--m-surface)] px-3.5 text-xs font-medium text-[var(--m-ink)] shadow-[var(--m-shadow-card)] transition active:scale-95"
          >
            <RefreshCw size={13} />
            立即重连
          </button>
        </header>

        {/* Host status card */}
        <section className="space-y-3 rounded-2xl border border-[var(--m-border)] bg-[var(--m-surface)] p-4">
          <div className="flex items-start justify-between gap-3">
            <div className="flex min-w-0 items-center gap-2.5">
              <span className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-[var(--m-surface-muted)] text-[var(--m-accent)]">
                <Monitor size={17} />
              </span>
              <div className="min-w-0">
                <div className="truncate text-sm font-semibold text-[var(--m-ink)]">
                  {host?.hostName || '未配对电脑'}
                </div>
                <div className="mt-0.5 truncate font-mono text-[11px] text-[var(--m-ink-tertiary)]">
                  ID: {host?.hostId || '--'}
                </div>
              </div>
            </div>
            <span
              className={`shrink-0 rounded-full px-2.5 py-0.5 text-[11px] font-medium ${
                connection.phase === 'connected'
                  ? 'bg-[var(--m-accent-soft)] text-[var(--m-accent-text)]'
                  : 'bg-amber-500/15 text-[var(--m-warning)]'
              }`}
            >
              {connection.phase === 'connected' ? '已加密连接' : connection.phase}
            </span>
          </div>

          <div className="grid grid-cols-2 gap-2 rounded-xl bg-[var(--m-surface-muted)] p-3 text-xs">
            <div>
              <div className="text-[var(--m-ink-tertiary)]">当前通道</div>
              <div className="mt-0.5 font-semibold text-[var(--m-ink)]">
                {connection.activeEndpoint?.endpoint.kind === 'lan'
                  ? '局域网 Wi-Fi 直连'
                  : connection.activeEndpoint?.endpoint.kind === 'relay'
                    ? 'E2EE 加密中继'
                    : connection.activeEndpoint
                      ? '自定义外网地址'
                      : '探测中'}
              </div>
            </div>
            <div>
              <div className="text-[var(--m-ink-tertiary)]">往返延迟 / 权限</div>
              <div className="mt-0.5 font-semibold text-[var(--m-ink)]">
                {connection.rttMs ? `${connection.rttMs} ms` : '--'} ·{' '}
                {connection.tier === 'browser_takeover' ? '含浏览器接管' : '标准'}
              </div>
            </div>
          </div>

          {connection.lastError ? (
            <div className="rounded-xl border border-red-500/25 bg-red-500/10 px-3 py-2 text-xs text-[var(--m-danger)]">
              {connection.lastError}
            </div>
          ) : null}
        </section>

        {/* Custom tunnel & relay */}
        <section className="space-y-3 rounded-2xl border border-[var(--m-border)] bg-[var(--m-surface)] p-4">
          <h2 className="flex items-center gap-1.5 text-sm font-semibold text-[var(--m-ink)]">
            <Globe size={16} className="text-[var(--m-accent)]" />
            外网穿透地址（Tailscale / Cloudflare Tunnel / 自建反代）
          </h2>
          <p className="text-xs leading-relaxed text-[var(--m-ink-tertiary)]">
            离开家里 Wi-Fi 切换 5G 时，App 会自动切换到这里填写的公网地址或加密中继，回到 Wi-Fi 后自动切回局域网直连。
          </p>

          <label className="block space-y-1">
            <span className="text-xs font-medium text-[var(--m-ink-secondary)]">自定义 HTTPS 地址</span>
            <input
              type="url"
              value={customUrl}
              onChange={(e) => setCustomUrl(e.target.value)}
              placeholder="https://my-pc.tail1234.ts.net"
              className="mobile-touch-target w-full rounded-xl border border-[var(--m-border)] bg-[var(--m-bg)] px-3 font-mono text-xs text-[var(--m-ink)] outline-none focus:border-[var(--m-border-strong)]"
            />
          </label>

          <label className="block space-y-1">
            <span className="flex items-center gap-1 text-xs font-medium text-[var(--m-ink-secondary)]">
              <Wifi size={12} />
              E2EE 加密中继地址（可选）
            </span>
            <input
              type="url"
              value={relayUrl}
              onChange={(e) => setRelayUrl(e.target.value)}
              placeholder="wss://relay.example.com"
              className="mobile-touch-target w-full rounded-xl border border-[var(--m-border)] bg-[var(--m-bg)] px-3 font-mono text-xs text-[var(--m-ink)] outline-none focus:border-[var(--m-border-strong)]"
            />
          </label>

          {savedNotice ? (
            <div className="text-xs font-medium text-[var(--m-success)]">{savedNotice}</div>
          ) : null}

          <button
            type="button"
            onClick={handleSaveEndpoints}
            className="buddy-send-button mobile-touch-target w-full rounded-xl py-2.5 text-xs font-semibold"
          >
            保存并测试重连
          </button>
        </section>

        {/* Keep-alive + Appearance shortcut */}
        <section className="divide-y divide-[var(--m-border)] rounded-2xl border border-[var(--m-border)] bg-[var(--m-surface)] px-4">
          <div className="flex items-center justify-between gap-3 py-3.5">
            <div className="min-w-0">
              <div className="flex items-center gap-1.5 text-sm font-medium text-[var(--m-ink)]">
                <Smartphone size={15} className="text-[var(--m-accent)]" />
                后台保活与即时提醒
              </div>
              <p className="mt-0.5 text-xs text-[var(--m-ink-tertiary)]">
                长任务运行或定时推送时，自动维持轻量本地唤醒心跳
              </p>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={prefs.keepAliveEnabled}
              aria-label="后台保活与即时提醒"
              onClick={() => {
                void hapticTap('light');
                updatePrefs({ keepAliveEnabled: !prefs.keepAliveEnabled });
              }}
              className="mobile-touch-target inline-flex shrink-0 items-center justify-end"
            >
              <span
                aria-hidden="true"
                className={`relative inline-flex h-6 w-11 items-center rounded-full border transition-colors ${
                  prefs.keepAliveEnabled
                    ? 'border-transparent bg-[var(--m-accent)]'
                    : 'border-[var(--m-border-strong)] bg-[var(--m-surface-muted)]'
                }`}
              >
                <span
                  className={`inline-block size-4 rounded-full shadow-sm transition-transform ${
                    prefs.keepAliveEnabled
                      ? 'translate-x-6 bg-[var(--m-primary-text)]'
                      : 'translate-x-1 bg-white'
                  }`}
                />
              </span>
            </button>
          </div>

          <button
            type="button"
            onClick={() => {
              void hapticTap('light');
              navigate('/settings');
            }}
            className="mobile-touch-target flex w-full items-center justify-between gap-3 py-3.5 text-left"
          >
            <div className="flex min-w-0 items-center gap-2.5">
              <Palette size={15} className="shrink-0 text-[var(--m-accent)]" />
              <div className="min-w-0">
                <div className="text-sm font-medium text-[var(--m-ink)]">外观、字体与通用设置</div>
                <div className="text-xs text-[var(--m-ink-tertiary)]">
                  调整主题风格、离线 CJK 字体、字号与顶端桌宠开关
                </div>
              </div>
            </div>
            <ChevronRight size={16} className="shrink-0 text-[var(--m-ink-tertiary)]" />
          </button>
        </section>

        {/* E2EE security & Unpair */}
        <section className="space-y-3 rounded-2xl border border-[var(--m-border)] bg-[var(--m-surface)] p-4">
          <div className="flex items-center gap-2 text-xs text-[var(--m-ink-tertiary)]">
            <ShieldCheck size={15} className="shrink-0 text-[var(--m-success)]" />
            端到端加密已启用（ECDSA P-256 双向认证 + ECDH AES-256-GCM）
          </div>
          <button
            type="button"
            onClick={() => {
              void hapticTap('light');
              setUnpairOpen(true);
            }}
            className="mobile-touch-target inline-flex w-full items-center justify-center gap-1.5 rounded-xl border border-red-500/35 py-2.5 text-xs font-semibold text-[var(--m-danger)] transition active:scale-[0.99]"
          >
            <LogOut size={14} />
            解除当前电脑配对
          </button>
        </section>
      </div>

      {/* Native <dialog> confirmation for unpairing */}
      <dialog
        ref={unpairDialogRef}
        aria-labelledby={unpairTitleId}
        onClick={(e) => {
          const dialog = unpairDialogRef.current;
          if (!dialog) return;
          const rect = dialog.getBoundingClientRect();
          const inside =
            e.clientX >= rect.left &&
            e.clientX <= rect.right &&
            e.clientY >= rect.top &&
            e.clientY <= rect.bottom;
          if (!inside) setUnpairOpen(false);
        }}
        onClose={() => {
          setUnpairOpen(false);
          if (unpairDialogRef.current) unpairDialogRef.current.returnValue = '';
        }}
        className="m-auto w-[min(92vw,380px)] rounded-2xl border border-[var(--m-border)] bg-[var(--m-surface)] p-5 text-[var(--m-ink)] shadow-[var(--m-shadow-popover)] backdrop:bg-black/45"
      >
        <div className="flex items-start justify-between gap-3">
          <div>
            <h2 id={unpairTitleId} className="text-base font-semibold">
              解除与电脑 Buddy 的绑定？
            </h2>
            <p className="mt-1.5 text-xs leading-relaxed text-[var(--m-ink-secondary)]">
              解除后将清空本地配对密钥并断开加密通道；如需再次使用，请在电脑端重新生成二维码或 6 位配对码。
            </p>
          </div>
          <button
            type="button"
            aria-label="关闭弹窗"
            onClick={() => setUnpairOpen(false)}
            className="inline-flex size-8 shrink-0 items-center justify-center rounded-full text-[var(--m-ink-tertiary)]"
          >
            <X size={16} />
          </button>
        </div>
        <div className="mt-5 flex justify-end gap-2">
          <button
            type="button"
            onClick={() => setUnpairOpen(false)}
            className="mobile-touch-target rounded-xl border border-[var(--m-border)] px-4 text-xs font-medium text-[var(--m-ink-secondary)]"
          >
            取消
          </button>
          <button
            type="button"
            onClick={confirmUnpair}
            className="mobile-touch-target rounded-xl bg-[var(--m-danger)] px-4 text-xs font-semibold text-white"
          >
            确认解除配对
          </button>
        </div>
      </dialog>
    </div>
  );
}

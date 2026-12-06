import { useEffect, useId, useRef, useState } from 'react';
import { Globe, X } from 'lucide-react';
import { useLocation, useNavigate } from 'react-router-dom';
import type { RemoteEndpoint } from '@opc/remote-protocol';
import { navigateWithTransition } from '../app/mobileNavigation';
import { useOpenDrawer } from '../app/MobileShell';
import { useRemote } from '../app/RemoteContext';
import { hapticTap } from '../native/androidBridge';
import { useMobileI18n } from '../shared/mobileI18n';
import {
  SettingsActionRow,
  SettingsInfoRow,
  SettingsLinkRow,
  SettingsPageScaffold,
  SettingsSectionGroup,
  SettingsToggleRow,
} from '../shared/SettingsListPrimitives';
import { clearPairedHost } from '../transport/endpointManager';

/**
 * Desktop host connection, custom tunnel / relay endpoints, keep-alive & unpair management.
 * Renders as either a top-level bottom tab (`=` drawer trigger) or a Settings subpage (`<` back).
 */
export function HostSettingsPage({ onUnpaired }: { onUnpaired: () => void }) {
  const location = useLocation();
  const navigate = useNavigate();
  const openDrawer = useOpenDrawer();
  const { bridge, connection, prefs, updatePrefs } = useRemote();
  const { t } = useMobileI18n();
  const host = connection.host;
  const fromSettings = Boolean((location.state as { fromSettings?: boolean } | null)?.fromSettings);

  const existingCustom =
    host?.endpoints?.find((ep): ep is Extract<RemoteEndpoint, { kind: 'custom' }> => ep.kind === 'custom')?.url ?? '';
  const existingRelay =
    host?.endpoints?.find((ep): ep is Extract<RemoteEndpoint, { kind: 'relay' }> => ep.kind === 'relay')?.url ?? '';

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
    setSavedNotice(t('远程地址已保存并触发重连', 'Endpoints saved, reconnecting…'));
    window.setTimeout(() => setSavedNotice(null), 2500);
  };

  const confirmUnpair = () => {
    void hapticTap('medium');
    setUnpairOpen(false);
    bridge.disconnect('unpaired');
    clearPairedHost();
    onUnpaired();
  };

  const channelLabel =
    connection.activeEndpoint?.endpoint.kind === 'lan'
      ? t('局域网 Wi-Fi 直连', 'LAN Wi-Fi Direct')
      : connection.activeEndpoint?.endpoint.kind === 'relay'
        ? t('E2EE 加密中继', 'E2EE Relay')
        : connection.activeEndpoint
          ? t('自定义外网地址', 'Custom HTTPS Endpoint')
          : t('探测中', 'Probing…');

  const phaseLabel =
    connection.phase === 'connected'
      ? t('已加密在线', 'Encrypted · Online')
      : connection.phase === 'connecting'
        ? t('连接中…', 'Connecting…')
        : connection.phase === 'reconnecting'
          ? t('重连中…', 'Reconnecting…')
          : connection.phase === 'unpaired'
            ? t('未配对', 'Unpaired')
            : t('离线', 'Offline');

  return (
    <SettingsPageScaffold
      title={t('电脑主机与连接', 'Host & Connection')}
      backLabel={t('返回设置', 'Back to Settings')}
      onBack={() => navigateWithTransition(navigate, '/settings', 'backward')}
      leftAction={
        !fromSettings ? (
          <button
            type="button"
            aria-label={t('打开路由与功能菜单', 'Open navigation menu')}
            onClick={() => {
              void hapticTap('light');
              openDrawer();
            }}
            className="m-float-btn inline-flex size-[44px] items-center justify-center rounded-full text-[var(--m-ink)] transition active:scale-95"
          >
            <span className="flex flex-col items-center gap-[5px]" aria-hidden="true">
              <span className="block h-[1.75px] w-[16px] rounded-full bg-current" />
              <span className="block h-[1.75px] w-[16px] rounded-full bg-current" />
            </span>
          </button>
        ) : undefined
      }
      rightAction={
        <button
          type="button"
          onClick={() => {
            void hapticTap('light');
            void bridge.reconnectNow();
          }}
          className="m-float-pill inline-flex h-9 items-center justify-center rounded-full px-3.5 text-[13px] font-semibold text-[var(--m-action-link)] active:scale-95"
        >
          {t('重连', 'Reconnect')}
        </button>
      }
    >
      {/* Connection Summary Hero Card */}
      <section className="mt-1 px-4">
        <div className="m-muse-card p-5">
          <div className="flex items-center justify-between gap-2">
            <div>
              <div className="text-[12.5px] font-medium text-[var(--m-ink-tertiary)]">
                {t('当前主机', 'Current Host')}
              </div>
              <div className="mt-0.5 text-[18px] font-bold text-[var(--m-ink)]">
                {host?.hostName || t('未配对电脑', 'No paired computer')}
              </div>
            </div>
            <span
              className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-semibold ${
                connection.phase === 'connected'
                  ? 'bg-[var(--m-success)]/12 text-[var(--m-success)]'
                  : 'bg-[var(--m-warning)]/12 text-[var(--m-warning)]'
              }`}
            >
              <span
                className={`size-1.5 rounded-full ${
                  connection.phase === 'connected' ? 'bg-[var(--m-success)]' : 'bg-[var(--m-warning)]'
                }`}
              />
              {phaseLabel}
            </span>
          </div>
          <div className="mt-3 flex flex-wrap items-center gap-3 text-xs text-[var(--m-ink-tertiary)]">
            <span>{channelLabel}</span>
            <span>·</span>
            <span className="tabular-nums">
              {t(
                `延迟 ${connection.rttMs ? `${connection.rttMs} ms` : '--'}`,
                `Latency ${connection.rttMs ? `${connection.rttMs} ms` : '--'}`,
              )}
            </span>
            <span>·</span>
            <span>
              {connection.tier === 'browser_takeover'
                ? t('已授权浏览器接管', 'Browser takeover authorized')
                : t('标准协作权限', 'Standard collaboration')}
            </span>
          </div>
        </div>
      </section>

      {connection.tier === 'browser_takeover' ? (
        <SettingsSectionGroup>
          <SettingsLinkRow
            icon={<Globe size={20} strokeWidth={1.8} className="text-[var(--m-action-link)]" />}
            title={t('接管桌面 Chrome 浏览器', 'Control Desktop Chrome')}
            subtitle={t('实时触控电脑浏览器页面与输入验证码', 'Interact with desktop browser tabs and sign-ins live')}
            onClick={() => navigate('/browser')}
          />
        </SettingsSectionGroup>
      ) : null}

      <SettingsSectionGroup label={t('连接明细', 'Connection Details')}>
        <SettingsInfoRow label={t('当前通道', 'Active Channel')} value={channelLabel} />
        <SettingsInfoRow label={t('主机 ID', 'Host ID')} value={host?.hostId || '--'} mono />
      </SettingsSectionGroup>

      {connection.lastError ? (
        <div className="mx-4 mt-3 rounded-[20px] bg-[var(--m-danger)]/10 px-4 py-3 text-xs text-[var(--m-danger)]">
          {connection.lastError}
        </div>
      ) : null}

      <SettingsSectionGroup label={t('外网穿透与中继地址', 'Tunnel & Relay Endpoints')}>
        <label className="block px-5 py-3.5">
          <div className="text-[12.5px] font-medium text-[var(--m-ink-tertiary)]">
            {t('自定义 HTTPS 地址（Tailscale / 自建反代）', 'Custom HTTPS URL (Tailscale / Reverse Proxy)')}
          </div>
          <input
            type="url"
            value={customUrl}
            onChange={(e) => setCustomUrl(e.target.value)}
            placeholder="https://my-pc.tail1234.ts.net"
            className="mt-1.5 w-full bg-transparent font-mono text-[13.5px] text-[var(--m-ink)] placeholder:text-[var(--m-ink-quaternary)] outline-none"
          />
        </label>

        <label className="block px-5 py-3.5">
          <div className="text-[12.5px] font-medium text-[var(--m-ink-tertiary)]">
            {t('E2EE 加密中继地址（可选）', 'E2EE Relay WebSocket URL (Optional)')}
          </div>
          <input
            type="url"
            value={relayUrl}
            onChange={(e) => setRelayUrl(e.target.value)}
            placeholder="wss://relay.example.com"
            className="mt-1.5 w-full bg-transparent font-mono text-[13.5px] text-[var(--m-ink)] placeholder:text-[var(--m-ink-quaternary)] outline-none"
          />
        </label>

        <button
          type="button"
          onClick={handleSaveEndpoints}
          className="mobile-touch-target flex min-h-[52px] w-full items-center justify-center px-5 text-[15px] font-semibold text-[var(--m-action-link)] active:bg-[var(--m-surface-hover)]"
        >
          {t('保存并测试重连', 'Save & Test Reconnect')}
        </button>
      </SettingsSectionGroup>

      {savedNotice ? (
        <div className="px-5 pt-2 text-xs font-medium text-[var(--m-success)]">{savedNotice}</div>
      ) : null}

      <SettingsSectionGroup label={t('设备与通用', 'Device & General')}>
        <SettingsToggleRow
          title={t('后台保活与即时提醒', 'Background Keep-Alive')}
          description={t(
            '运行后台任务时保持本地加密通道心跳活跃',
            'Keep encrypted desktop tunnel heartbeat active for live background updates',
          )}
          checked={prefs.keepAliveEnabled}
          onToggle={() => updatePrefs({ keepAliveEnabled: !prefs.keepAliveEnabled })}
        />
        <SettingsLinkRow
          title={t('外观与通用设置', 'Appearance & General Settings')}
          onClick={() => navigateWithTransition(navigate, '/settings', 'forward')}
        />
      </SettingsSectionGroup>

      <div className="px-5 pt-4 text-[12px] leading-relaxed text-[var(--m-ink-tertiary)]">
        {t(
          '已启用端到端加密（ECDSA P-256 双向认证 + ECDH AES-256-GCM）。',
          'End-to-end encrypted (ECDSA P-256 mutual auth + ECDH AES-256-GCM).',
        )}
      </div>

      <SettingsActionRow
        label={t('解除当前电脑配对', 'Unpair This Computer')}
        tone="danger"
        onClick={() => setUnpairOpen(true)}
      />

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
        className="m-auto w-[min(92vw,360px)] rounded-[24px] bg-[var(--m-surface)] p-5 text-[var(--m-ink)] shadow-[var(--m-shadow-popover)] backdrop:bg-black/45"
      >
        <div className="flex items-start justify-between gap-3">
          <div>
            <h2 id={unpairTitleId} className="text-base font-semibold">
              {t('解除与电脑 Buddy 的绑定？', 'Unpair from desktop Buddy?')}
            </h2>
            <p className="mt-1.5 text-xs leading-relaxed text-[var(--m-ink-secondary)]">
              {t(
                '解除后将清空本地配对密钥并断开加密通道；如需再次使用，请在电脑端重新生成二维码或 6 位配对码。',
                'This clears local pairing keys and closes the encrypted tunnel. Generate a new QR code or 6-digit pairing code on desktop to reconnect.',
              )}
            </p>
          </div>
          <button
            type="button"
            aria-label={t('关闭弹窗', 'Close modal')}
            onClick={() => setUnpairOpen(false)}
            className="inline-flex size-8 shrink-0 items-center justify-center rounded-full bg-[var(--m-surface-muted)] text-[var(--m-ink-tertiary)]"
          >
            <X size={16} />
          </button>
        </div>
        <div className="mt-5 flex justify-end gap-2">
          <button
            type="button"
            onClick={() => setUnpairOpen(false)}
            className="mobile-touch-target rounded-full bg-[var(--m-surface-muted)] px-4 text-xs font-medium text-[var(--m-ink-secondary)]"
          >
            {t('取消', 'Cancel')}
          </button>
          <button
            type="button"
            onClick={confirmUnpair}
            className="mobile-touch-target rounded-full bg-[var(--m-danger)] px-4 text-xs font-semibold text-white"
          >
            {t('确认解除配对', 'Confirm Unpair')}
          </button>
        </div>
      </dialog>
    </SettingsPageScaffold>
  );
}

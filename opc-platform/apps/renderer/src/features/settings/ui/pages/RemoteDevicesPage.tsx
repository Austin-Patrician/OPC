import { useCallback, useEffect, useId, useRef, useState } from 'react';
import QRCode from 'qrcode';
import {
  ArrowUpCircle,
  Check,
  Copy,
  Download,
  ExternalLink,
  Globe,
  LoaderCircle,
  MonitorSmartphone,
  QrCode,
  RefreshCw,
  Server,
  ShieldAlert,
  ShieldCheck,
  Smartphone,
  Trash2,
  Wifi,
  X,
} from 'lucide-react';
import type {
  AndroidApkReleaseInfo,
  RelayDeployProfileView,
  RelayProbeResult,
  RemoteDeviceTierView,
  RemotePairingRequestItem,
  RemotePairingSessionResult,
  RemoteSettingsView,
  RemoteStatusView,
} from '@opc/shared/ipc';
import { ChannelBrandIcon } from '@/shared/icons/ChannelBrandIcon';
import {
  buttonClass,
  KeyTag,
  Note,
  PageHeader,
  Row,
  Section,
  Segmented,
  StatusBadge,
  Toggle,
} from '../kit';
import { RelayDeployDialog } from './RelayDeployDialog';

const TIER_OPTIONS: readonly { value: RemoteDeviceTierView; label: string }[] = [
  { value: 'standard', label: '标准控制' },
  { value: 'browser_takeover', label: '含浏览器接管' },
];

function formatRelativeTime(at: number | null): string {
  if (!at) return '从未连接';
  const diffSec = Math.max(0, Math.floor((Date.now() - at) / 1000));
  if (diffSec < 60) return '刚刚';
  if (diffSec < 3600) return `${Math.floor(diffSec / 60)} 分钟前`;
  if (diffSec < 86_400) return `${Math.floor(diffSec / 3600)} 小时前`;
  return new Date(at).toLocaleString();
}

/** Settings → 连接与渠道 → 手机远程连接（Android） */
export function RemoteDevicesPage() {
  const [status, setStatus] = useState<RemoteStatusView | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState<{ tone: 'info' | 'warn'; text: string } | null>(null);
  const [customUrlDraft, setCustomUrlDraft] = useState('');
  const [relayUrlDraft, setRelayUrlDraft] = useState('');
  const [portDraft, setPortDraft] = useState('18790');
  const [pairingSession, setPairingSession] = useState<RemotePairingSessionResult | null>(null);
  const [qrDataUrl, setQrDataUrl] = useState<string | null>(null);
  const [secondsLeft, setSecondsLeft] = useState(0);
  const [copiedCode, setCopiedCode] = useState(false);
  const [generatingQr, setGeneratingQr] = useState(false);
  const [pairingAction, setPairingAction] = useState<'approve' | 'reject' | null>(null);
  const [pairingMessage, setPairingMessage] = useState<string | null>(null);
  const [deployOpen, setDeployOpen] = useState(false);
  const [deployMode, setDeployMode] = useState<'deploy' | 'upgrade'>('deploy');
  const [deployProfile, setDeployProfile] = useState<RelayDeployProfileView | null>(null);
  const [probingRelay, setProbingRelay] = useState(false);
  const [probeResult, setProbeResult] = useState<RelayProbeResult | null>(null);
  const [apkInfo, setApkInfo] = useState<AndroidApkReleaseInfo | null>(null);
  const [preparingApk, setPreparingApk] = useState(false);
  const [apkQrDataUrl, setApkQrDataUrl] = useState<string | null>(null);

  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const apkDialogRef = useRef<HTMLDialogElement | null>(null);
  const activeSessionRef = useRef<string | null>(null);
  const seenRequestRef = useRef<string | null>(null);
  const pairingActionRef = useRef<'approve' | 'reject' | null>(null);
  const qrRequestRef = useRef(0);
  const dialogTitleId = useId();
  const apkDialogTitleId = useId();

  const syncDrafts = useCallback((next: RemoteStatusView) => {
    setCustomUrlDraft(next.settings.customEndpointUrl);
    setRelayUrlDraft(next.settings.relayUrl);
    setPortDraft(String(next.settings.lanPort));
  }, []);

  useEffect(() => {
    const api = window.opc?.remote;
    if (!api) {
      setLoading(false);
      return undefined;
    }
    let mounted = true;
    void api
      .getStatus()
      .then((res) => {
        if (!mounted) return;
        setStatus(res);
        syncDrafts(res);
      })
      .catch((error: unknown) => {
        if (mounted) {
          setFeedback({ tone: 'warn', text: error instanceof Error ? error.message : String(error) });
        }
      })
      .finally(() => {
        if (mounted) setLoading(false);
      });

    void api
      .getRelayDeployProfile?.()
      .then((profile) => {
        if (mounted) setDeployProfile(profile);
      })
      .catch(() => undefined);

    void api
      .getAndroidApkInfo?.(false)
      .then((info) => {
        if (mounted) setApkInfo(info);
      })
      .catch(() => undefined);

    const unsubChanged = api.onChanged((next) => {
      if (!mounted) return;
      setStatus(next);
      const sessionId = activeSessionRef.current;
      if (!sessionId) return;
      const pending = next.pendingPairings.find((request) => request.sessionId === sessionId);
      if (pending) {
        seenRequestRef.current = pending.requestId;
      } else if (seenRequestRef.current && !pairingActionRef.current) {
        seenRequestRef.current = null;
        setPairingMessage('配对请求已结束，请刷新二维码后重试。');
      }
    });
    const unsubCompleted = api.onPairingCompleted(({ sessionId, error }) => {
      if (!mounted || sessionId !== activeSessionRef.current) return;
      if (error) {
        seenRequestRef.current = null;
        pairingActionRef.current = null;
        setPairingAction(null);
        setQrDataUrl(null);
        setPairingMessage(error);
        return;
      }
      dialogRef.current?.close();
      setFeedback({ tone: 'info', text: '手机已配对成功。' });
    });
    return () => {
      mounted = false;
      qrRequestRef.current += 1;
      unsubChanged();
      unsubCompleted();
    };
  }, [syncDrafts]);

  useEffect(() => {
    if (!pairingSession) {
      setSecondsLeft(0);
      return undefined;
    }
    const update = () => {
      const rem = Math.max(0, Math.ceil((pairingSession.expiresAt - Date.now()) / 1000));
      setSecondsLeft(rem);
    };
    update();
    const timer = window.setInterval(update, 500);
    return () => window.clearInterval(timer);
  }, [pairingSession]);

  const applyPatch = async (patch: Partial<RemoteSettingsView>) => {
    const api = window.opc?.remote;
    if (!api) return;
    setSaving(true);
    setFeedback(null);
    try {
      const next = await api.updateSettings(patch);
      setStatus(next);
      syncDrafts(next);
    } catch (error) {
      setFeedback({ tone: 'warn', text: error instanceof Error ? error.message : String(error) });
    } finally {
      setSaving(false);
    }
  };

  const generateQr = async () => {
    const api = window.opc?.remote;
    if (!api || generatingQr) return;
    const request = ++qrRequestRef.current;
    setGeneratingQr(true);
    setFeedback(null);
    setPairingMessage(null);
    try {
      const session = await api.createPairingSession();
      const dataUrl = await QRCode.toDataURL(session.qrUri, {
        width: 320,
        margin: 4,
        color: { dark: '#000000', light: '#FFFFFF' },
      });
      if (request !== qrRequestRef.current) return;
      activeSessionRef.current = session.sessionId;
      seenRequestRef.current = null;
      pairingActionRef.current = null;
      setPairingAction(null);
      setPairingSession(session);
      setQrDataUrl(dataUrl);
      setCopiedCode(false);
      setSecondsLeft(Math.max(0, Math.ceil((session.expiresAt - Date.now()) / 1000)));
      const dialog = dialogRef.current;
      if (dialog && !dialog.open) {
        dialog.showModal();
      }
    } catch (error) {
      if (request === qrRequestRef.current) {
        const text = error instanceof Error ? error.message : String(error);
        if (dialogRef.current?.open) setPairingMessage(text);
        else setFeedback({ tone: 'warn', text });
      }
    } finally {
      if (request === qrRequestRef.current) setGeneratingQr(false);
    }
  };

  const closePairingDialog = () => {
    dialogRef.current?.close();
  };

  const resetPairingDialog = () => {
    activeSessionRef.current = null;
    seenRequestRef.current = null;
    pairingActionRef.current = null;
    qrRequestRef.current += 1;
    setPairingSession(null);
    setQrDataUrl(null);
    setPairingMessage(null);
    setPairingAction(null);
    setGeneratingQr(false);
  };

  const respondToPairing = async (request: RemotePairingRequestItem, action: 'approve' | 'reject') => {
    const api = window.opc?.remote;
    if (!api || pairingActionRef.current || activeSessionRef.current !== request.sessionId) return;
    pairingActionRef.current = action;
    setPairingAction(action);
    setPairingMessage(action === 'approve' ? '正在完成配对…' : null);
    try {
      const handled = action === 'approve'
        ? await api.approvePairing(request.requestId, status?.settings.defaultTier)
        : await api.rejectPairing(request.requestId);
      if (activeSessionRef.current !== request.sessionId) return;
      if (handled && action === 'approve') return;
      if (handled) setQrDataUrl(null);
      setPairingMessage(handled ? '已拒绝本次配对。请刷新二维码后重试。' : '配对请求已过期，请刷新二维码后重试。');
    } catch (error) {
      if (activeSessionRef.current !== request.sessionId) return;
      setPairingMessage(error instanceof Error ? error.message : String(error));
    }
    if (activeSessionRef.current === request.sessionId) {
      seenRequestRef.current = null;
      pairingActionRef.current = null;
      setPairingAction(null);
    }
  };

  const handleSaveNetworkFields = async () => {
    const parsedPort = Number(portDraft.trim());
    if (!Number.isInteger(parsedPort) || parsedPort < 1024 || parsedPort > 65535) {
      setFeedback({ tone: 'warn', text: '监听端口必须是 1024 - 65535 之间的整数' });
      return;
    }
    await applyPatch({
      lanPort: parsedPort,
      customEndpointUrl: customUrlDraft.trim(),
      relayUrl: relayUrlDraft.trim(),
    });
    setFeedback({ tone: 'info', text: '远程连接配置已保存并立即生效' });
  };

  const handleCopyManualCode = async () => {
    if (!pairingSession) return;
    await navigator.clipboard.writeText(pairingSession.manualCode).catch(() => undefined);
    setCopiedCode(true);
    window.setTimeout(() => setCopiedCode(false), 1800);
  };

  const handleProbeRelay = async () => {
    const api = window.opc?.remote;
    const candidate = relayUrlDraft.trim();
    if (!api || !candidate || probingRelay) return;
    setProbingRelay(true);
    setProbeResult(null);
    try {
      const res = await api.probeRelay(candidate);
      setProbeResult(res);
    } catch (error) {
      setProbeResult({
        ok: false,
        reachable: false,
        relayUrl: candidate,
        error: error instanceof Error ? error.message : String(error),
      });
    } finally {
      setProbingRelay(false);
    }
  };

  const handleOpenApkDownload = async (refresh = false) => {
    const api = window.opc?.remote;
    if (!api || preparingApk) return;
    setPreparingApk(true);
    setFeedback(null);
    try {
      const info = await api.prepareAndroidApkDownload(refresh);
      setApkInfo(info);
      if (info.available && (info.lanDownloadUrl || info.githubDownloadUrl)) {
        const targetUrl = info.lanDownloadUrl ?? info.githubDownloadUrl!;
        const qr = await QRCode.toDataURL(targetUrl, {
          width: 280,
          margin: 4,
          color: { dark: '#000000', light: '#FFFFFF' },
        });
        setApkQrDataUrl(qr);
        const dialog = apkDialogRef.current;
        if (dialog && !dialog.open) dialog.showModal();
      } else {
        setFeedback({ tone: 'warn', text: info.error ?? '暂未找到可下载的安卓 APK 版本' });
      }
    } catch (error) {
      setFeedback({ tone: 'warn', text: error instanceof Error ? error.message : String(error) });
    } finally {
      setPreparingApk(false);
    }
  };

  const openDeployWizard = (nextMode: 'deploy' | 'upgrade') => {
    setDeployMode(nextMode);
    setDeployOpen(true);
  };

  const settings = status?.settings;
  const currentPairing = pairingSession && status?.pendingPairings.find(
    (request) => request.sessionId === pairingSession.sessionId,
  );
  const canRefreshPairing = !generatingQr && !currentPairing && !pairingAction;
  const onlineCount = status?.onlineDeviceIds.length ?? 0;
  const bundledRelayVersion = status?.bundledRelayVersion ?? '0.1.0';
  const relayStatusBadge = (() => {
    switch (status?.relayState) {
      case 'connected':
        return {
          tone: 'green' as const,
          label: status.relayVersion ? `已连接 · v${status.relayVersion}` : '已连接',
        };
      case 'connecting':
        return { tone: 'amber' as const, label: '连接中…' };
      case 'error':
      case 'disconnected':
        return { tone: 'red' as const, label: status.relayState === 'error' ? '连接异常' : '已断开' };
      default:
        return { tone: 'gray' as const, label: '未配置' };
    }
  })();

  return (
    <div className="space-y-5">
      <PageHeader
        crumbs={['连接与渠道', '手机远程连接']}
        icon={<ChannelBrandIcon channelId="remote" className="size-6 shrink-0" />}
        title="手机远程连接（Android）"
        description="让你的安卓手机通过端到端加密（ECDH + AES-256-GCM）安全连接本机 Buddy，随时随地对话、审批、预览成品及远程接管浏览器。模型 API Key 永不离开本机。"
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              className={buttonClass.secondary}
              disabled={loading || preparingApk}
              onClick={() => void handleOpenApkDownload(false)}
            >
              {preparingApk ? <LoaderCircle size={15} className="animate-spin" /> : <Download size={15} />}
              {preparingApk
                ? '正在准备 APK…'
                : apkInfo?.available && apkInfo.version
                  ? `下载安卓端 v${apkInfo.version}`
                  : '下载安卓端 APK'}
            </button>
            <button
              type="button"
              className={buttonClass.primary}
              disabled={loading || saving}
              onClick={() => void generateQr()}
            >
              <QrCode size={15} />
              添加安卓手机
            </button>
          </div>
        }
      />

      {feedback ? <Note tone={feedback.tone}>{feedback.text}</Note> : null}

      {status?.browserTakeover.active ? (
        <Note tone="warn">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <span className="flex items-center gap-2 font-medium">
              <MonitorSmartphone size={16} />
              设备「{status.browserTakeover.deviceName || status.browserTakeover.deviceId}」正在远程查看/操控本机 Chrome 浏览器
            </span>
            <button
              type="button"
              className={buttonClass.danger}
              onClick={() => void window.opc?.remote?.disconnectBrowserTakeover()}
            >
              立即切断接管
            </button>
          </div>
        </Note>
      ) : null}

      {status && status.pendingPairings.length > 0 ? (
        <Section
          title="待确认配对请求"
          description="请确认发起配对的是你本人的安卓手机。批准前对方无法读取任何聊天或任务。"
        >
          {status.pendingPairings.map((req) => (
            <Row
              key={req.requestId}
              label={
                <span className="flex items-center gap-2 font-medium">
                  <ShieldAlert size={16} className="text-warning" />
                  {req.deviceName}
                  <KeyTag>{req.remoteIp}</KeyTag>
                </span>
              }
              hint={`设备标识 ${req.deviceId.slice(0, 12)}… · 请求于 ${formatRelativeTime(req.requestedAt)}`}
            >
              <button
                type="button"
                className={buttonClass.secondary}
                onClick={() => void window.opc?.remote?.rejectPairing(req.requestId)}
              >
                拒绝
              </button>
              <button
                type="button"
                className={buttonClass.primary}
                onClick={() => void window.opc?.remote?.approvePairing(req.requestId, settings?.defaultTier)}
              >
                允许接入
              </button>
            </Row>
          ))}
        </Section>
      ) : null}

      <Section
        title="远程服务状态"
        description="默认关闭。仅在你手动开启后才监听本地网络端口，所有远程流量强制走端到端加密。"
        action={
          status?.running ? (
            <StatusBadge
              tone="green"
              label={onlineCount > 0 ? `运行中 · ${onlineCount} 台在线` : '运行中 · 等待连接'}
            />
          ) : (
            <StatusBadge tone="gray" label="已关闭" />
          )
        }
      >
        <Row
          label="启用安卓远程连接"
          hint="开启后允许已配对的 Buddy Android 手机连接本机并发起对话、审批与文件交互"
        >
          <Toggle
            checked={Boolean(settings?.enabled)}
            disabled={loading || saving}
            label="启用安卓远程连接"
            onChange={(enabled) => void applyPatch({ enabled })}
          />
        </Row>

        <Row
          label="允许局域网（Wi-Fi）直连"
          hint={
            status?.lanUrls.length
              ? `当前局域网地址：${status.lanUrls.join(' 、 ')}`
              : '同 Wi-Fi 下延迟最低（<10ms）；如果仅通过 Tailscale/Cloudflare Tunnel 本机转发，可关闭此项只监听 127.0.0.1'
          }
          disabled={!settings?.enabled}
        >
          <Toggle
            checked={settings?.allowLan !== false}
            disabled={loading || saving || !settings?.enabled}
            label="允许局域网直连"
            onChange={(allowLan) => void applyPatch({ allowLan })}
          />
        </Row>

        <Row
          label="远程在线时防止系统挂起"
          hint="有安卓设备保持连接时阻止应用被系统休眠挂起，确保外网控制稳定响应"
          disabled={!settings?.enabled}
        >
          <Toggle
            checked={settings?.preventAppSuspension !== false}
            disabled={loading || saving || !settings?.enabled}
            label="远程在线时防止系统挂起"
            onChange={(preventAppSuspension) => void applyPatch({ preventAppSuspension })}
          />
        </Row>

        <Row
          label="新设备默认权限等级"
          hint="「含浏览器接管」允许手机在外出时远程看到并触控本机 Chrome 页面（处理扫码登录或人机验证）"
        >
          <Segmented
            value={settings?.defaultTier ?? 'standard'}
            options={TIER_OPTIONS}
            label="新设备默认权限等级"
            onChange={(defaultTier) => void applyPatch({ defaultTier })}
          />
        </Row>
      </Section>

      <Section
        title="外网远程连接（个人 VPS 自建加密中继 · 国内推荐）"
        description="同 Wi-Fi 下自动局域网直连（<10ms）；出门切 4G/5G 时自动切换至你的个人 VPS 加密中继。裸 IP 即可工作（全链路 E2EE 密文转发，无需购买域名与 ICP 备案），部署后自动同步给已配对手机。"
        action={
          <div className="flex flex-wrap items-center gap-2">
            <StatusBadge tone={relayStatusBadge.tone} label={relayStatusBadge.label} />
            {status?.relayUpdateAvailable ? (
              <button
                type="button"
                className={buttonClass.primary}
                onClick={() => openDeployWizard('upgrade')}
              >
                <ArrowUpCircle size={14} />
                一键升级至 v{bundledRelayVersion}
              </button>
            ) : (
              <button
                type="button"
                className={buttonClass.primary}
                onClick={() => openDeployWizard(deployProfile ? 'upgrade' : 'deploy')}
              >
                <Server size={14} />
                {deployProfile ? '管理 / 更新 VPS 中继' : '一键部署到我的 VPS'}
              </button>
            )}
          </div>
        }
      >
        {status?.relayUpdateAvailable ? (
          <div className="px-4 pt-3">
            <Note tone="info">
              检测到服务器中继版本为 <code>v{status.relayVersion}</code>，当前桌面端内置最新版本 <code>v{bundledRelayVersion}</code>。点击右上角「一键升级」即可 2 秒热更新，手机端无感自动重连。
            </Note>
          </div>
        ) : null}

        <Row
          stacked
          label={
            <span className="flex items-center gap-1.5">
              <Wifi size={14} className="text-ink-tertiary" />
              E2EE 加密中继地址（推荐：ws://你的服务器IP:8787 或 wss://域名）
            </span>
          }
          hint={
            status?.relayError
              ? `连接提示：${status.relayError}`
              : deployProfile
                ? `最近部署主机：${deployProfile.host}:${deployProfile.relayPort}${deployProfile.lastDeployedVersion ? ` · v${deployProfile.lastDeployedVersion}` : ''} · 修改保存后会自动推送给在线已配对手机`
                : '中继服务器零存储且无法解密任何聊天内容；可直接点击上方「一键部署到我的 VPS」自动完成安装与配置。'
          }
        >
          <div className="flex w-full flex-wrap items-center gap-2">
            <input
              type="url"
              value={relayUrlDraft}
              onChange={(e) => {
                setRelayUrlDraft(e.target.value);
                setProbeResult(null);
              }}
              placeholder="ws://47.99.x.x:8787 或 wss://relay.example.com"
              aria-label="E2EE 加密中继地址"
              className="h-[32px] min-w-[220px] flex-1 rounded-md border border-line bg-surface px-3 font-mono text-sm text-ink outline-none focus:border-accent"
            />
            <button
              type="button"
              className={buttonClass.secondary}
              disabled={!relayUrlDraft.trim() || probingRelay}
              onClick={() => void handleProbeRelay()}
            >
              {probingRelay ? <LoaderCircle size={13} className="animate-spin" /> : <RefreshCw size={13} />}
              测试连通性
            </button>
            <button
              type="button"
              className={buttonClass.primary}
              disabled={loading || saving}
              onClick={() => void handleSaveNetworkFields()}
            >
              保存并应用
            </button>
          </div>
          {probeResult ? (
            <div
              role="status"
              className={`mt-1.5 text-xs ${probeResult.reachable ? 'text-success' : 'text-danger'}`}
            >
              {probeResult.reachable
                ? `连通正常（延迟 ${probeResult.latencyMs ?? '--'} ms${probeResult.version ? ` · v${probeResult.version}` : ''}${probeResult.restricted ? ' · 已开启本机白名单锁定' : ''}）`
                : probeResult.error}
            </div>
          ) : null}
        </Row>

        <details className="border-t border-line px-4 py-3 text-xs">
          <summary className="cursor-pointer font-medium text-ink-secondary select-none hover:text-ink">
            高级网络设置（本地端口 / Tailscale / Cloudflare Tunnel / 自建 HTTPS 反代）
          </summary>
          <div className="mt-3 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <div className="text-sm font-medium text-ink">本地监听端口</div>
                <div className="text-xs text-ink-tertiary">默认 18790；修改后会平滑重启本地监听端口</div>
              </div>
              <input
                type="number"
                min={1024}
                max={65535}
                value={portDraft}
                onChange={(e) => setPortDraft(e.target.value)}
                aria-label="本地监听端口"
                className="h-[30px] w-28 rounded-md border border-line bg-surface px-2.5 text-right font-mono text-sm text-ink outline-none focus:border-accent"
              />
            </div>

            <div className="space-y-1">
              <div className="flex items-center gap-1.5 text-sm font-medium text-ink">
                <Globe size={14} className="text-ink-tertiary" />
                自定义公网地址（可选：Tailscale / Cloudflare Tunnel / 自建反代）
              </div>
              <div className="text-xs text-ink-tertiary">
                如果你已具备 Tailscale 或海外 HTTPS 隧道可填在此处；国内用户优先推荐上方「个人 VPS 加密中继」。
              </div>
              <input
                type="url"
                value={customUrlDraft}
                onChange={(e) => setCustomUrlDraft(e.target.value)}
                placeholder="https://buddy.example.ts.net"
                aria-label="自定义公网地址"
                className="mt-1 h-[32px] w-full rounded-md border border-line bg-surface px-3 font-mono text-sm text-ink outline-none focus:border-accent"
              />
            </div>

            <div className="flex justify-end">
              <button
                type="button"
                className={buttonClass.secondary}
                disabled={loading || saving}
                onClick={() => void handleSaveNetworkFields()}
              >
                保存高级网络设置
              </button>
            </div>
          </div>
        </details>
      </Section>

      <Section
        title={`已绑定的安卓设备（${status?.devices.length ?? 0}）`}
        description="你可以随时单独调整每台手机是否允许远程浏览器接管，或一键移除并立即踢下线。"
      >
        {!status || status.devices.length === 0 ? (
          <div className="px-4 py-8 text-center text-sm text-ink-tertiary">
            还没有绑定的安卓设备。点击右上角「添加安卓手机」，用 Buddy Android App 扫码即可 3 秒完成配对。
          </div>
        ) : (
          status.devices.map((device) => (
            <Row
              key={device.id}
              label={
                <span className="flex items-center gap-2 font-medium">
                  <span
                    className={`size-2 rounded-full ${device.online ? 'bg-emerald-500' : 'bg-ink-quaternary'}`}
                    aria-label={device.online ? '在线' : '离线'}
                  />
                  {device.name}
                  <StatusBadge tone={device.online ? 'green' : 'gray'} label={device.online ? '在线' : '离线'} />
                </span>
              }
              hint={`最近活跃：${formatRelativeTime(device.lastSeenAt)}${device.lastIp ? ` · ${device.lastIp}` : ''}`}
            >
              <Segmented
                value={device.tier}
                options={TIER_OPTIONS}
                label={`${device.name} 权限等级`}
                onChange={(tier) => void window.opc?.remote?.setDeviceTier(device.id, tier)}
              />
              <button
                type="button"
                className={buttonClass.danger}
                title="移除并立即断开此设备"
                aria-label={`移除 ${device.name}`}
                onClick={() => void window.opc?.remote?.revokeDevice(device.id)}
              >
                <Trash2 size={14} />
                移除
              </button>
            </Row>
          ))
        )}
      </Section>

      {/* Native <dialog> modal per modern-web-guidance: native top layer, focus management, Esc dismissal */}
      <dialog
        ref={dialogRef}
        aria-labelledby={dialogTitleId}
        onClose={resetPairingDialog}
        className="m-auto w-[calc(100%-2rem)] max-w-md rounded-2xl border border-line bg-surface p-0 text-ink shadow-2xl backdrop:overflow-hidden backdrop:overscroll-contain backdrop:bg-black/50 backdrop:backdrop-blur-xs open:flex open:flex-col"
        style={{ overscrollBehavior: 'contain' }}
      >
        <div className="flex items-center justify-between border-b border-line px-5 py-4">
          <h1 id={dialogTitleId} className="flex items-center gap-2 text-base font-semibold text-ink">
            <ShieldCheck size={18} className="text-accent" />
            扫码连接 Buddy Android
          </h1>
          <button
            type="button"
            aria-label="关闭配对弹窗"
            onClick={closePairingDialog}
            className={buttonClass.icon}
          >
            <X size={15} />
          </button>
        </div>

        <div className="flex flex-col items-center gap-4 px-6 py-5 text-center">
          <p className="text-sm leading-relaxed text-ink-secondary">
            打开安卓端 Buddy，点击「扫码连接电脑」扫描下方二维码，并在本机点一次允许即可完成端到端加密绑定。
          </p>

          <div className="relative flex aspect-square w-full max-w-[320px] items-center justify-center rounded-xl border border-line bg-white shadow-xs">
            {qrDataUrl && secondsLeft > 0 ? (
              <img src={qrDataUrl} alt="Buddy 安卓配对二维码" className="size-full rounded-lg object-contain" />
            ) : (
              <div className="flex flex-col items-center gap-2 text-xs text-ink-tertiary">
                <span>{qrDataUrl ? '二维码已过期' : '当前二维码不可用'}</span>
                <button type="button" className={buttonClass.primary} disabled={!canRefreshPairing} onClick={() => void generateQr()}>
                  <RefreshCw size={13} />
                  重新生成
                </button>
              </div>
            )}
          </div>

          {currentPairing ? (
            <div className="w-full space-y-2 rounded-lg bg-surface-muted px-3 py-2 text-left text-xs">
              <p className="font-medium text-ink">{currentPairing.deviceName} 请求配对</p>
              <p className="text-ink-secondary">{currentPairing.remoteIp} · 设备 {currentPairing.deviceId.slice(0, 12)}</p>
              <div className="flex justify-end gap-2">
                <button type="button" className={buttonClass.secondary} disabled={Boolean(pairingAction) || generatingQr}
                  onClick={() => void respondToPairing(currentPairing, 'reject')}>拒绝</button>
                <button type="button" className={buttonClass.primary} disabled={Boolean(pairingAction) || generatingQr}
                  onClick={() => void respondToPairing(currentPairing, 'approve')}>允许接入</button>
              </div>
            </div>
          ) : null}
          {pairingMessage ? <p role="status" className="text-sm text-ink-secondary">{pairingMessage}</p> : null}

          <div className="flex items-center gap-3 text-xs text-ink-secondary">
            <span>有效期剩余：{secondsLeft} 秒</span>
            {pairingSession ? (
              <button
                type="button"
                className={buttonClass.secondary}
                onClick={() => void handleCopyManualCode()}
              >
                {copiedCode ? <Check size={13} /> : <Copy size={13} />}
                手动码 {pairingSession.manualCode}
              </button>
            ) : null}
          </div>

          {status?.lanUrls.length ? (
            <div className="w-full rounded-lg bg-surface-muted px-3 py-2 text-left text-xs text-ink-tertiary">
              <div className="font-medium text-ink-secondary">可用连接地址：</div>
              <div className="mt-1 space-y-0.5 font-mono break-all">
                {status.lanUrls.map((url) => (
                  <div key={url}>{url}</div>
                ))}
                {status.settings.customEndpointUrl ? <div>{status.settings.customEndpointUrl}</div> : null}
              </div>
            </div>
          ) : null}
        </div>

        <div className="flex items-center justify-end gap-2 border-t border-line px-5 py-3">
          <button type="button" className={buttonClass.secondary} disabled={!canRefreshPairing} onClick={() => void generateQr()}>
            <RefreshCw size={14} />
            刷新二维码
          </button>
          <button type="button" autoFocus className={buttonClass.primary} onClick={closePairingDialog}>
            完成
          </button>
        </div>
      </dialog>

      <RelayDeployDialog
        open={deployOpen}
        mode={deployMode}
        bundledVersion={bundledRelayVersion}
        currentRelayVersion={status?.relayVersion}
        initialProfile={deployProfile}
        onClose={() => setDeployOpen(false)}
        onSuccess={(url) => {
          setRelayUrlDraft(url);
          setProbeResult(null);
          void window.opc?.remote?.getRelayDeployProfile?.().then(setDeployProfile).catch(() => undefined);
          setFeedback({ tone: 'info', text: `VPS 中继已部署并自动连接：${url}` });
        }}
      />

      <dialog
        ref={apkDialogRef}
        aria-labelledby={apkDialogTitleId}
        className="m-auto w-[calc(100%-2rem)] max-w-md rounded-2xl border border-line bg-surface p-0 text-ink shadow-2xl backdrop:bg-black/50 backdrop:backdrop-blur-xs open:flex open:flex-col"
      >
        <div className="flex items-center justify-between border-b border-line px-5 py-4">
          <h1 id={apkDialogTitleId} className="flex items-center gap-2 text-base font-semibold text-ink">
            <Smartphone size={18} className="text-accent" />
            扫码安装 / 更新 Buddy Android
          </h1>
          <button
            type="button"
            aria-label="关闭安卓下载弹窗"
            onClick={() => apkDialogRef.current?.close()}
            className={buttonClass.icon}
          >
            <X size={15} />
          </button>
        </div>
        <div className="flex flex-col items-center gap-4 px-6 py-5 text-center">
          <p className="text-xs leading-relaxed text-ink-secondary">
            安装包已由本机完成下载与 SHA-256 校验。手机连接与电脑相同的 Wi-Fi，用相机或浏览器扫码即可<strong>局域网秒速下载</strong>（无需手机访问 GitHub），覆盖安装保留配对记录。
          </p>
          {apkQrDataUrl ? (
            <div className="flex aspect-square w-full max-w-[260px] items-center justify-center rounded-xl border border-line bg-white p-2 shadow-xs">
              <img src={apkQrDataUrl} alt="Buddy Android APK 局域网下载二维码" className="size-full object-contain" />
            </div>
          ) : null}
          {apkInfo?.version ? (
            <div className="w-full space-y-1 rounded-lg bg-surface-muted px-3 py-2 text-left text-xs text-ink-secondary">
              <div className="flex items-center justify-between">
                <span>版本</span>
                <span className="font-mono font-medium text-ink">v{apkInfo.version}</span>
              </div>
              {apkInfo.size ? (
                <div className="flex items-center justify-between">
                  <span>安装包大小</span>
                  <span className="font-mono tabular-nums">{(apkInfo.size / (1024 * 1024)).toFixed(2)} MB</span>
                </div>
              ) : null}
              {apkInfo.lanDownloadUrl ? (
                <div className="truncate pt-1 font-mono text-[10.5px] text-ink-tertiary">
                  {apkInfo.lanDownloadUrl}
                </div>
              ) : null}
            </div>
          ) : null}
        </div>
        <div className="flex items-center justify-between gap-2 border-t border-line px-5 py-3">
          {apkInfo?.releaseUrl ? (
            <button
              type="button"
              className={buttonClass.secondary}
              onClick={() => void window.opc?.updates?.openReleasePage(apkInfo.releaseUrl)}
            >
              <ExternalLink size={13} />
              GitHub 发布页
            </button>
          ) : (
            <span />
          )}
          <div className="flex items-center gap-2">
            <button
              type="button"
              className={buttonClass.secondary}
              disabled={preparingApk}
              onClick={() => void handleOpenApkDownload(true)}
            >
              <RefreshCw size={13} />
              检查新版
            </button>
            <button
              type="button"
              className={buttonClass.primary}
              onClick={() => apkDialogRef.current?.close()}
            >
              关闭
            </button>
          </div>
        </div>
      </dialog>
    </div>
  );
}

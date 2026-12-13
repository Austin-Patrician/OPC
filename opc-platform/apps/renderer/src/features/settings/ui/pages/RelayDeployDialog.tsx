import { useCallback, useEffect, useId, useRef, useState } from 'react';
import {
  Check,
  CheckCircle2,
  Copy,
  LoaderCircle,
  RefreshCw,
  Server,
  ShieldAlert,
  Terminal,
  X,
} from 'lucide-react';
import type {
  RelayDeployAuthMode,
  RelayDeployProfileView,
  RelayDeployProgressEvent,
  RelayDeployResult,
  RelayInstallGuideView,
} from '@opc/shared/ipc';
import { buttonClass, Note, Segmented, Toggle } from '../kit';

interface RelayDeployDialogProps {
  open: boolean;
  mode: 'deploy' | 'upgrade';
  bundledVersion: string;
  currentRelayVersion?: string;
  initialProfile: RelayDeployProfileView | null;
  onClose: () => void;
  onSuccess: (relayUrl: string) => void;
}

type DialogTab = 'ssh' | 'manual';

const AUTH_OPTIONS: readonly { value: RelayDeployAuthMode; label: string }[] = [
  { value: 'password', label: 'SSH 密码' },
  { value: 'privateKey', label: 'SSH 私钥' },
];

/**
 * Native `<dialog>` wizard for one-click SSH/SFTP deployment and hot-upgrade
 * of Buddy's standalone E2EE relay onto a user's personal Linux VPS.
 */
export function RelayDeployDialog({
  open,
  mode,
  bundledVersion,
  currentRelayVersion,
  initialProfile,
  onClose,
  onSuccess,
}: RelayDeployDialogProps) {
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const titleId = useId();

  const [tab, setTab] = useState<DialogTab>('ssh');
  const [host, setHost] = useState('');
  const [sshPort, setSshPort] = useState('22');
  const [username, setUsername] = useState('root');
  const [authMode, setAuthMode] = useState<RelayDeployAuthMode>('password');
  const [password, setPassword] = useState('');
  const [privateKey, setPrivateKey] = useState('');
  const [passphrase, setPassphrase] = useState('');
  const [relayPort, setRelayPort] = useState('8787');
  const [domain, setDomain] = useState('');
  const [restrictToThisHost, setRestrictToThisHost] = useState(true);

  const [deploying, setDeploying] = useState(false);
  const [probingAfterFw, setProbingAfterFw] = useState(false);
  const [progress, setProgress] = useState<RelayDeployProgressEvent | null>(null);
  const [result, setResult] = useState<RelayDeployResult | null>(null);

  const [mirrorPrefix, setMirrorPrefix] = useState('');
  const [guide, setGuide] = useState<RelayInstallGuideView | null>(null);
  const [copiedKey, setCopiedKey] = useState<'shell' | 'compose' | null>(null);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (open) {
      if (initialProfile) {
        setHost(initialProfile.host);
        setSshPort(String(initialProfile.sshPort));
        setUsername(initialProfile.username);
        setAuthMode(initialProfile.authMode);
        setRelayPort(String(initialProfile.relayPort));
        setDomain(initialProfile.domain);
        setRestrictToThisHost(initialProfile.restrictToThisHost);
      }
      setPassword('');
      setPrivateKey('');
      setPassphrase('');
      setProgress(null);
      setResult(null);
      if (!dialog.open) dialog.showModal();
    } else if (dialog.open) {
      dialog.close();
    }
  }, [open, initialProfile]);

  useEffect(() => {
    if (!open) return undefined;
    const unsub = window.opc?.remote?.onRelayDeployProgress((evt) => {
      setProgress(evt);
    });
    return () => unsub?.();
  }, [open]);

  const loadGuide = useCallback(async () => {
    const api = window.opc?.remote;
    if (!api) return;
    const parsedPort = Number.parseInt(relayPort.trim(), 10);
    const next = await api
      .getRelayInstallGuide({
        relayPort: Number.isInteger(parsedPort) && parsedPort >= 1024 ? parsedPort : 8787,
        domain: domain.trim(),
        mirrorPrefix: mirrorPrefix.trim(),
      })
      .catch(() => null);
    if (next) setGuide(next);
  }, [domain, mirrorPrefix, relayPort]);

  useEffect(() => {
    if (open && tab === 'manual') {
      void loadGuide();
    }
  }, [open, tab, loadGuide]);

  const runDeploy = async (trustChangedHostKey = false) => {
    const api = window.opc?.remote;
    if (!api || deploying) return;
    const parsedSshPort = Number.parseInt(sshPort.trim(), 10);
    const parsedRelayPort = Number.parseInt(relayPort.trim(), 10);
    setDeploying(true);
    setResult(null);
    setProgress({ stage: 'connecting', percent: 5, message: '准备连接服务器…' });
    try {
      const res = await api.deployRelay({
        host: host.trim(),
        sshPort: Number.isInteger(parsedSshPort) ? parsedSshPort : 22,
        username: username.trim() || 'root',
        authMode,
        ...(authMode === 'password' ? { password } : { privateKey, passphrase: passphrase || undefined }),
        relayPort: Number.isInteger(parsedRelayPort) ? parsedRelayPort : 8787,
        domain: domain.trim() || undefined,
        restrictToThisHost,
        trustChangedHostKey,
      });
      setResult(res);
      if (res.ok && res.relayUrl) {
        setPassword('');
        setPrivateKey('');
        setPassphrase('');
        onSuccess(res.relayUrl);
      }
    } catch (error) {
      setResult({
        ok: false,
        status: 'error',
        error: error instanceof Error ? error.message : String(error),
        logs: [],
      });
    } finally {
      setDeploying(false);
    }
  };

  const recheckAfterFirewall = async () => {
    const api = window.opc?.remote;
    if (!api || !result?.relayUrl || probingAfterFw) return;
    setProbingAfterFw(true);
    try {
      const probe = await api.probeRelay(result.relayUrl);
      if (probe.reachable) {
        await api.updateSettings({ enabled: true, relayUrl: probe.relayUrl });
        setResult({
          ok: true,
          status: 'deployed',
          relayUrl: probe.relayUrl,
          version: probe.version ?? result.version,
          logs: result.logs,
        });
        onSuccess(probe.relayUrl);
      } else {
        setResult({
          ...result,
          error: probe.error ?? `端口仍未连通，请确认云服务器安全组已放行 TCP ${relayPort}`,
        });
      }
    } finally {
      setProbingAfterFw(false);
    }
  };

  const copyText = async (key: 'shell' | 'compose', text: string) => {
    await navigator.clipboard.writeText(text).catch(() => undefined);
    setCopiedKey(key);
    window.setTimeout(() => setCopiedKey(null), 1800);
  };

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby={titleId}
      onClose={onClose}
      className="m-auto w-[calc(100%-2rem)] max-w-xl rounded-2xl border border-line bg-surface p-0 text-ink shadow-2xl backdrop:bg-black/50 backdrop:backdrop-blur-xs open:flex open:max-h-[88vh] open:flex-col"
    >
      <div className="flex items-center justify-between border-b border-line px-5 py-4">
        <div className="flex items-center gap-2">
          <Server size={18} className="text-accent" />
          <h1 id={titleId} className="text-base font-semibold text-ink">
            {mode === 'upgrade'
              ? `一键升级 VPS 中继（${currentRelayVersion ? `v${currentRelayVersion} → ` : ''}v${bundledVersion}）`
              : `一键部署私人加密中继（v${bundledVersion}）`}
          </h1>
        </div>
        <button
          type="button"
          aria-label="关闭部署弹窗"
          disabled={deploying}
          onClick={onClose}
          className={buttonClass.icon}
        >
          <X size={15} />
        </button>
      </div>

      <div className="flex items-center gap-1 border-b border-line bg-surface-muted/40 px-5 py-2" role="tablist">
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'ssh'}
          onClick={() => setTab('ssh')}
          className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition ${
            tab === 'ssh' ? 'bg-surface text-ink shadow-xs' : 'text-ink-tertiary hover:text-ink'
          }`}
        >
          <Server size={13} />
          桌面端一键 SSH 部署（推荐）
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'manual'}
          onClick={() => setTab('manual')}
          className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition ${
            tab === 'manual' ? 'bg-surface text-ink shadow-xs' : 'text-ink-tertiary hover:text-ink'
          }`}
        >
          <Terminal size={13} />
          复制命令 / Docker（1Panel / 宝塔）
        </button>
      </div>

      <div className="flex-1 space-y-4 overflow-y-auto px-5 py-4">
        {tab === 'ssh' ? (
          <>
            <Note tone="info">
              桌面端直接通过 SFTP 上传内置单文件（约 53 KB），<strong>国内 VPS 无需访问 GitHub 或 Docker Hub</strong>；全链路已强制端到端加密，<strong>裸 IP 即可使用，无需购买域名或 ICP 备案</strong>。SSH 密码仅用于本次连接，绝不落盘存储。
            </Note>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-12">
              <label className="sm:col-span-6">
                <span className="mb-1 block text-xs font-medium text-ink-secondary">服务器公网 IP 或主机名</span>
                <input
                  type="text"
                  value={host}
                  disabled={deploying}
                  onChange={(e) => setHost(e.target.value)}
                  placeholder="例如 47.99.x.x"
                  className="h-9 w-full rounded-lg border border-line bg-surface px-3 font-mono text-sm text-ink outline-none focus:border-accent"
                />
              </label>
              <label className="sm:col-span-3">
                <span className="mb-1 block text-xs font-medium text-ink-secondary">SSH 端口</span>
                <input
                  type="number"
                  min={1}
                  max={65535}
                  value={sshPort}
                  disabled={deploying}
                  onChange={(e) => setSshPort(e.target.value)}
                  className="h-9 w-full rounded-lg border border-line bg-surface px-3 font-mono text-sm text-ink outline-none focus:border-accent"
                />
              </label>
              <label className="sm:col-span-3">
                <span className="mb-1 block text-xs font-medium text-ink-secondary">用户名</span>
                <input
                  type="text"
                  value={username}
                  disabled={deploying}
                  onChange={(e) => setUsername(e.target.value)}
                  placeholder="root"
                  className="h-9 w-full rounded-lg border border-line bg-surface px-3 font-mono text-sm text-ink outline-none focus:border-accent"
                />
              </label>
            </div>

            <div className="flex items-center justify-between gap-3">
              <span className="text-xs font-medium text-ink-secondary">认证方式</span>
              <Segmented
                value={authMode}
                options={AUTH_OPTIONS}
                label="SSH 认证方式"
                onChange={setAuthMode}
              />
            </div>

            {authMode === 'password' ? (
              <label className="block">
                <span className="mb-1 block text-xs font-medium text-ink-secondary">SSH 登录密码（仅本次内存使用，不保存）</span>
                <input
                  type="password"
                  value={password}
                  disabled={deploying}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="输入服务器 root 密码"
                  autoComplete="off"
                  className="h-9 w-full rounded-lg border border-line bg-surface px-3 text-sm text-ink outline-none focus:border-accent"
                />
              </label>
            ) : (
              <div className="space-y-2.5">
                <label className="block">
                  <span className="mb-1 block text-xs font-medium text-ink-secondary">SSH 私钥内容（OpenSSH / PEM，不保存）</span>
                  <textarea
                    rows={3}
                    value={privateKey}
                    disabled={deploying}
                    onChange={(e) => setPrivateKey(e.target.value)}
                    placeholder="-----BEGIN OPENSSH PRIVATE KEY-----"
                    className="w-full rounded-lg border border-line bg-surface p-2.5 font-mono text-xs text-ink outline-none focus:border-accent"
                  />
                </label>
                <label className="block">
                  <span className="mb-1 block text-xs font-medium text-ink-secondary">私钥口令（无口令可留空）</span>
                  <input
                    type="password"
                    value={passphrase}
                    disabled={deploying}
                    onChange={(e) => setPassphrase(e.target.value)}
                    autoComplete="off"
                    className="h-9 w-full rounded-lg border border-line bg-surface px-3 text-sm text-ink outline-none focus:border-accent"
                  />
                </label>
              </div>
            )}

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-12">
              <label className="sm:col-span-4">
                <span className="mb-1 block text-xs font-medium text-ink-secondary">中继监听端口</span>
                <input
                  type="number"
                  min={1024}
                  max={65535}
                  value={relayPort}
                  disabled={deploying}
                  onChange={(e) => setRelayPort(e.target.value)}
                  className="h-9 w-full rounded-lg border border-line bg-surface px-3 font-mono text-sm text-ink outline-none focus:border-accent"
                />
              </label>
              <label className="sm:col-span-8">
                <span className="mb-1 block text-xs font-medium text-ink-secondary">
                  自定义域名（可选，留空即裸 IP 直连无需备案）
                </span>
                <input
                  type="text"
                  value={domain}
                  disabled={deploying}
                  onChange={(e) => setDomain(e.target.value)}
                  placeholder="可选，例如 relay.yourdomain.com（已装 Caddy 时自动配 WSS）"
                  className="h-9 w-full rounded-lg border border-line bg-surface px-3 font-mono text-sm text-ink outline-none focus:border-accent"
                />
              </label>
            </div>

            <div className="flex items-center justify-between gap-3 rounded-xl border border-line bg-surface-muted/40 px-3.5 py-2.5">
              <div>
                <div className="text-xs font-medium text-ink">锁定为本台电脑专用（推荐防蹭网）</div>
                <div className="text-[11px] text-ink-tertiary">
                  自动将本机身份公钥写入中继白名单，拒绝陌生人扫描占用你的 VPS 带宽。
                </div>
              </div>
              <Toggle
                checked={restrictToThisHost}
                disabled={deploying}
                label="锁定为本台电脑专用"
                onChange={setRestrictToThisHost}
              />
            </div>

            {progress ? (
              <div className="space-y-2 rounded-xl border border-line bg-surface-muted/45 p-3">
                <div className="flex items-center justify-between gap-2 text-xs">
                  <span className="flex items-center gap-1.5 font-medium text-ink">
                    {deploying ? (
                      <LoaderCircle size={13} className="animate-spin text-accent" />
                    ) : result?.ok ? (
                      <CheckCircle2 size={14} className="text-success" />
                    ) : (
                      <ShieldAlert size={14} className="text-warning" />
                    )}
                    {progress.message}
                  </span>
                  <span className="font-mono text-[11px] text-ink-tertiary tabular-nums">
                    {progress.percent}%
                  </span>
                </div>
                <div className="h-1.5 w-full overflow-hidden rounded-full bg-surface-active">
                  <div
                    className={`h-full transition-all duration-300 ${
                      result && !result.ok ? 'bg-warning' : 'bg-accent'
                    }`}
                    style={{ width: `${Math.max(4, Math.min(100, progress.percent))}%` }}
                  />
                </div>
              </div>
            ) : null}

            {result?.status === 'firewall_blocked' ? (
              <Note tone="warn">
                <div className="space-y-2">
                  <p className="font-medium">
                    中继已在 VPS 启动成功，但云服务器防火墙尚未放行 TCP {relayPort}
                  </p>
                  <ul className="list-disc space-y-1 pl-4 text-xs">
                    <li>腾讯云轻量应用服务器：控制台 → 防火墙 → 添加规则 → 放行 TCP 端口 <code>{relayPort}</code></li>
                    <li>阿里云 ECS / 轻量：安全组 / 防火墙 → 入方向添加放行 TCP <code>{relayPort}</code></li>
                    <li>华为云 / 其他云：安全组入方向规则放行 TCP <code>{relayPort}</code></li>
                  </ul>
                  <div className="pt-1">
                    <button
                      type="button"
                      className={buttonClass.primary}
                      disabled={probingAfterFw}
                      onClick={() => void recheckAfterFirewall()}
                    >
                      {probingAfterFw ? <LoaderCircle size={13} className="animate-spin" /> : <RefreshCw size={13} />}
                      我已放行，重新检测并自动启用
                    </button>
                  </div>
                </div>
              </Note>
            ) : null}

            {result?.status === 'host_key_changed' ? (
              <Note tone="warn">
                <div className="space-y-2">
                  <p className="font-medium">{result.error}</p>
                  <div className="space-y-0.5 font-mono text-[11px] break-all">
                    <div>上次指纹：{result.expectedFingerprint}</div>
                    <div>当前指纹：{result.hostKeyFingerprint}</div>
                  </div>
                  <button
                    type="button"
                    className={buttonClass.secondary}
                    disabled={deploying}
                    onClick={() => void runDeploy(true)}
                  >
                    确认已重装系统，信任新指纹并继续
                  </button>
                </div>
              </Note>
            ) : null}

            {result?.status === 'error' && result.error ? (
              <Note tone="warn">{result.error}</Note>
            ) : null}

            {result?.ok ? (
              <Note tone="info">
                部署成功！已自动配置并连接 <code>{result.relayUrl}</code>，且已自动同步给当前在线的已配对手机（无需重新扫码）。
              </Note>
            ) : null}
          </>
        ) : (
          <div className="space-y-4">
            <Note tone="info">
              如果你习惯直接在服务器终端、1Panel 或宝塔面板操作，可直接复制以下预填好本机防蹭网白名单的命令。
            </Note>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-12">
              <label className="sm:col-span-3">
                <span className="mb-1 block text-xs font-medium text-ink-secondary">端口</span>
                <input
                  type="number"
                  min={1024}
                  max={65535}
                  value={relayPort}
                  onChange={(e) => setRelayPort(e.target.value)}
                  className="h-8 w-full rounded-lg border border-line bg-surface px-2.5 font-mono text-xs text-ink outline-none focus:border-accent"
                />
              </label>
              <label className="sm:col-span-9">
                <span className="mb-1 block text-xs font-medium text-ink-secondary">
                  可选 GitHub 下载加速前缀（国内终端直连 GitHub 慢时可填，如 https://ghfast.top）
                </span>
                <input
                  type="url"
                  value={mirrorPrefix}
                  onChange={(e) => setMirrorPrefix(e.target.value)}
                  placeholder="留空则直连 github.com"
                  className="h-8 w-full rounded-lg border border-line bg-surface px-2.5 font-mono text-xs text-ink outline-none focus:border-accent"
                />
              </label>
            </div>

            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-ink">Linux 一键安装命令（自动装 Node 22 + systemd + buddy-relay-ctl）</span>
                <button
                  type="button"
                  className={buttonClass.secondary}
                  disabled={!guide}
                  onClick={() => guide && void copyText('shell', guide.shellCommand)}
                >
                  {copiedKey === 'shell' ? <Check size={13} /> : <Copy size={13} />}
                  {copiedKey === 'shell' ? '已复制' : '复制命令'}
                </button>
              </div>
              <pre className="overflow-x-auto rounded-lg border border-line bg-surface-muted p-3 font-mono text-[11px] leading-relaxed text-ink">
                {guide?.shellCommand || '加载中…'}
              </pre>
            </div>

            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-ink">Docker Compose（适用于 Docker / 1Panel / 宝塔）</span>
                <button
                  type="button"
                  className={buttonClass.secondary}
                  disabled={!guide}
                  onClick={() => guide && void copyText('compose', guide.dockerComposeYaml)}
                >
                  {copiedKey === 'compose' ? <Check size={13} /> : <Copy size={13} />}
                  {copiedKey === 'compose' ? '已复制' : '复制 YAML'}
                </button>
              </div>
              <pre className="overflow-x-auto rounded-lg border border-line bg-surface-muted p-3 font-mono text-[11px] leading-relaxed text-ink">
                {guide?.dockerComposeYaml || '加载中…'}
              </pre>
            </div>
          </div>
        )}
      </div>

      <div className="flex items-center justify-between gap-2 border-t border-line px-5 py-3">
        <span className="text-[11px] text-ink-tertiary">
          内置中继版本 v{bundledVersion} · 部署后可用 <code>buddy-relay-ctl status</code> 查看状态
        </span>
        <div className="flex items-center gap-2">
          <button
            type="button"
            className={buttonClass.secondary}
            disabled={deploying}
            onClick={onClose}
          >
            {result?.ok ? '完成' : '关闭'}
          </button>
          {tab === 'ssh' && !result?.ok ? (
            <button
              type="button"
              className={buttonClass.primary}
              disabled={deploying || !host.trim()}
              onClick={() => void runDeploy(false)}
            >
              {deploying ? <LoaderCircle size={14} className="animate-spin" /> : <Server size={14} />}
              {deploying
                ? '正在部署…'
                : mode === 'upgrade'
                  ? '立即一键升级'
                  : '开始一键部署'}
            </button>
          ) : null}
        </div>
      </div>
    </dialog>
  );
}

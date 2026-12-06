import { useCallback, useEffect, useId, useState } from 'react';
import {
  CheckCircle2,
  ExternalLink,
  Loader2,
  LogOut,
  QrCode,
  RefreshCw,
  ShieldCheck,
  Trash2,
  X,
} from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type {
  DouyinAuthBeginResult,
  DouyinInstallProgress,
  DouyinSettings,
  DouyinStatus,
} from '@opc/shared/ipc';
import { cn } from '@/shared/lib/cn';
import { buttonClass, Toggle } from '../kit';
import { McpModalDialog } from './McpModalDialog';

function formatBytes(bytes?: number): string {
  if (!bytes || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/**
 * Unified management modal for the Buddy-managed `douyin-open-cli`:
 * install/upgrade/uninstall, serialized QR login + polling, and single-use write approval toggle.
 */
export function DouyinManageDialog({
  open,
  onClose,
  status,
  settings,
  progress,
  busy,
  error,
  onInstall,
  onCheckUpdate,
  onUpgrade,
  onUninstall,
  onLogout,
  onUpdateSettings,
  onRefresh,
}: {
  open: boolean;
  onClose: () => void;
  status: DouyinStatus | null;
  settings: DouyinSettings | null;
  progress: DouyinInstallProgress | null;
  busy: boolean;
  error: string;
  onInstall: () => Promise<unknown>;
  onCheckUpdate: () => Promise<unknown>;
  onUpgrade: () => Promise<unknown>;
  onUninstall: (deleteConfig: boolean) => Promise<unknown>;
  onLogout: () => Promise<unknown>;
  onUpdateSettings: (patch: Partial<DouyinSettings>) => Promise<unknown>;
  onRefresh: () => Promise<unknown>;
}) {
  const { t } = useTranslation();
  const titleId = useId();
  const [beginResult, setBeginResult] = useState<DouyinAuthBeginResult | null>(null);
  const [loginPhase, setLoginPhase] = useState<'idle' | 'starting' | 'pending' | 'error'>('idle');
  const [loginError, setLoginError] = useState('');
  const [confirmUninstallOpen, setConfirmUninstallOpen] = useState(false);
  const [deleteConfigOnUninstall, setDeleteConfigOnUninstall] = useState(false);

  const resetDialogEphemeral = useCallback(() => {
    setBeginResult(null);
    setLoginPhase('idle');
    setLoginError('');
    setConfirmUninstallOpen(false);
    setDeleteConfigOnUninstall(false);
  }, []);

  useEffect(() => {
    if (!open) {
      resetDialogEphemeral();
    }
  }, [open, resetDialogEphemeral]);

  const startQrLogin = useCallback(
    async (force = false) => {
      if (!window.opc?.douyin) return;
      setLoginPhase('starting');
      setLoginError('');
      try {
        const res = await window.opc.douyin.beginLogin(force);
        if (res.status === 'authenticated') {
          setBeginResult(null);
          setLoginPhase('idle');
          await onRefresh();
          return;
        }
        if (res.status === 'pending') {
          setBeginResult(res);
          setLoginPhase('pending');
          return;
        }
        setLoginPhase('error');
        setLoginError(res.message ?? t('capabilities.douyin.authDisconnected'));
      } catch (err) {
        setLoginPhase('error');
        setLoginError(err instanceof Error ? err.message : String(err));
      }
    },
    [onRefresh, t],
  );

  // Strict serial completion poll matching Douyin CLI `references/auth.md`.
  useEffect(() => {
    if (!open || loginPhase !== 'pending' || !window.opc?.douyin) return undefined;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;

    const scheduleNext = (delayMs: number) => {
      if (cancelled) return;
      timer = setTimeout(() => {
        void tick();
      }, delayMs);
    };

    const tick = async () => {
      if (cancelled || !window.opc?.douyin) return;
      try {
        const res = await window.opc.douyin.completeLogin();
        if (cancelled) return;
        if (res.status === 'authenticated') {
          setLoginPhase('idle');
          setBeginResult(null);
          await onRefresh();
          return;
        }
        if (res.status === 'pending') {
          scheduleNext(Math.max(1000, (res.retryAfterSeconds ?? 2) * 1000));
          return;
        }
        setLoginPhase('error');
        setLoginError(res.message ?? t('capabilities.douyin.authDisconnected'));
      } catch (err) {
        if (!cancelled) {
          setLoginPhase('error');
          setLoginError(err instanceof Error ? err.message : String(err));
        }
      }
    };

    scheduleNext(Math.max(1000, (beginResult?.retryAfterSeconds ?? 2) * 1000));
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
    };
  }, [open, loginPhase, beginResult?.retryAfterSeconds, onRefresh, t]);

  const hasBinary = Boolean(status?.binary);
  const isInstalling = status?.installState === 'installing' || Boolean(progress);
  const isAuthenticated = status?.authState === 'authenticated';
  const requireApproval = settings?.requireApprovalForWrites ?? true;
  const combinedError = error || status?.error || loginError;

  return (
    <McpModalDialog
      open={open}
      labelledBy={titleId}
      onClose={onClose}
      maxWidthClass="w-[min(38rem,calc(100vw-2rem))]"
    >
      <div className="flex max-h-[85vh] flex-col">
        <header className="flex items-start justify-between gap-4 border-b border-line px-5 py-4">
          <div className="min-w-0">
            <h2 id={titleId} className="text-[15px] font-semibold text-ink">
              {t('capabilities.douyin.dialogTitle')}
            </h2>
            <p className="mt-0.5 text-xs text-ink-tertiary">
              {t('capabilities.douyin.dialogSubtitle')}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={t('capabilities.douyin.closeBtn')}
            className="rounded-lg p-1.5 text-ink-tertiary transition-colors hover:bg-surface-hover hover:text-ink"
          >
            <X className="size-4" />
          </button>
        </header>

        <div className="space-y-4 overflow-y-auto px-5 py-4">
          {combinedError ? (
            <div className="rounded-xl border border-danger/30 bg-danger/5 px-3.5 py-2.5 text-xs text-danger">
              {combinedError}
            </div>
          ) : null}

          {/* Install / Update / Paths */}
          <section className="rounded-xl border border-line bg-surface-muted/40 p-4">
            <div className="grid grid-cols-1 gap-2.5 text-xs sm:grid-cols-2">
              <div>
                <span className="text-ink-tertiary">{t('capabilities.douyin.versionLabel')}：</span>
                <span className="font-mono font-medium text-ink">
                  {status?.version ? `v${status.version}` : t('capabilities.douyin.notInstalled')}
                </span>
                {hasBinary && status?.latestVersion ? (
                  status.updateAvailable ? (
                    <span className="ml-2 rounded bg-warning/15 px-1.5 py-0.5 text-[10.5px] font-medium text-warning">
                      {t('capabilities.douyin.updateAvailable', { version: status.latestVersion })}
                    </span>
                  ) : (
                    <span className="ml-2 rounded bg-emerald-500/10 px-1.5 py-0.5 text-[10.5px] font-medium text-emerald-600 dark:text-emerald-400">
                      {t('capabilities.douyin.upToDate')}
                    </span>
                  )
                ) : null}
              </div>
              <div>
                <span className="text-ink-tertiary">{t('capabilities.douyin.diskUsageLabel')}：</span>
                <span className="font-mono text-ink">{formatBytes(status?.diskUsageBytes)}</span>
              </div>
              <div className="sm:col-span-2">
                <span className="text-ink-tertiary">{t('capabilities.douyin.configDirLabel')}：</span>
                <span className="break-all font-mono text-[11px] text-ink-secondary select-all">
                  {status?.configDir || '—'}
                </span>
              </div>
            </div>

            {progress ? (
              <div className="mt-3 space-y-1.5">
                <div className="flex items-center justify-between text-xs text-ink-secondary">
                  <span className="truncate">{progress.message}</span>
                  <span className="shrink-0 font-mono">{progress.percent}%</span>
                </div>
                <div className="h-1.5 w-full overflow-hidden rounded-full bg-surface-muted">
                  <div
                    className="h-full rounded-full bg-accent transition-[width] duration-200"
                    style={{ width: `${Math.min(100, Math.max(4, progress.percent))}%` }}
                  />
                </div>
              </div>
            ) : null}

            <div className="mt-3 flex flex-wrap items-center gap-2">
              {!hasBinary ? (
                <button
                  type="button"
                  disabled={busy || isInstalling}
                  onClick={() => void onInstall()}
                  className={cn(buttonClass.primary, 'inline-flex items-center gap-1.5')}
                >
                  {isInstalling ? <Loader2 className="size-3.5 animate-spin" /> : null}
                  <span>
                    {isInstalling
                      ? t('capabilities.douyin.installingBtn')
                      : t('capabilities.douyin.installBtn')}
                  </span>
                </button>
              ) : (
                <>
                  <button
                    type="button"
                    disabled={busy || isInstalling}
                    onClick={() => void onCheckUpdate()}
                    className={cn(buttonClass.secondary, 'inline-flex items-center gap-1.5')}
                  >
                    <RefreshCw className={cn('size-3.5', busy ? 'animate-spin' : '')} />
                    <span>{t('capabilities.douyin.checkUpdateBtn')}</span>
                  </button>
                  {status?.updateAvailable && status.latestVersion ? (
                    <button
                      type="button"
                      disabled={busy || isInstalling}
                      onClick={() => void onUpgrade()}
                      className={cn(buttonClass.primary, 'inline-flex items-center gap-1.5')}
                    >
                      <span>
                        {isInstalling
                          ? t('capabilities.douyin.upgradingBtn')
                          : t('capabilities.douyin.upgradeBtn', { version: status.latestVersion })}
                      </span>
                    </button>
                  ) : null}
                  <button
                    type="button"
                    disabled={busy || isInstalling}
                    onClick={() => setConfirmUninstallOpen((prev) => !prev)}
                    className={cn(buttonClass.secondary, 'inline-flex items-center gap-1.5 text-danger')}
                  >
                    <Trash2 className="size-3.5" />
                    <span>{t('capabilities.douyin.uninstallBtn')}</span>
                  </button>
                </>
              )}
            </div>

            {confirmUninstallOpen ? (
              <div className="mt-3 rounded-xl border border-danger/30 bg-surface p-3.5">
                <p className="text-xs font-semibold text-ink">
                  {t('capabilities.douyin.confirmUninstallTitle')}
                </p>
                <p className="mt-1 text-xs leading-relaxed text-ink-secondary">
                  {t('capabilities.douyin.confirmUninstallBody')}
                </p>
                <label className="mt-2.5 flex cursor-pointer items-center gap-2 text-xs text-ink-secondary select-none">
                  <input
                    type="checkbox"
                    checked={deleteConfigOnUninstall}
                    onChange={(event) => setDeleteConfigOnUninstall(event.target.checked)}
                    className="size-3.5 accent-danger"
                  />
                  <span>{t('capabilities.douyin.deleteConfigOption')}</span>
                </label>
                <div className="mt-3 flex justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setConfirmUninstallOpen(false)}
                    className={buttonClass.secondary}
                  >
                    {t('capabilities.douyin.cancelBtn')}
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => {
                      void onUninstall(deleteConfigOnUninstall).then(() => {
                        setConfirmUninstallOpen(false);
                        setBeginResult(null);
                        setLoginPhase('idle');
                      });
                    }}
                    className="rounded-lg bg-danger px-3 py-1.5 text-xs font-medium text-white transition hover:opacity-90 disabled:opacity-50"
                  >
                    {t('capabilities.douyin.confirmUninstallBtn')}
                  </button>
                </div>
              </div>
            ) : null}
          </section>

          {/* Douyin Account QR Authorization */}
          <section className="rounded-xl border border-line bg-surface p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <QrCode className="size-4 text-accent-ink" />
                <h3 className="text-[13.5px] font-semibold text-ink">
                  {t('capabilities.douyin.authSectionTitle')}
                </h3>
              </div>
              {isAuthenticated ? (
                <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/12 px-2.5 py-0.5 text-[11px] font-medium text-emerald-700 dark:text-emerald-400">
                  <CheckCircle2 className="size-3" />
                  <span>
                    {status?.accountLabel
                      ? t('capabilities.douyin.authConnected', { account: status.accountLabel })
                      : t('capabilities.douyin.authConnectedFallback')}
                  </span>
                </span>
              ) : (
                <span className="rounded-full bg-surface-muted px-2.5 py-0.5 text-[11px] text-ink-tertiary">
                  {loginPhase === 'pending'
                    ? t('capabilities.douyin.authPending')
                    : t('capabilities.douyin.authDisconnected')}
                </span>
              )}
            </div>

            {hasBinary ? (
              <div className="mt-3 space-y-3">
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    disabled={busy || isInstalling || loginPhase === 'starting'}
                    onClick={() => void startQrLogin(isAuthenticated || loginPhase === 'pending')}
                    className={cn(
                      isAuthenticated ? buttonClass.secondary : buttonClass.primary,
                      'inline-flex items-center gap-1.5',
                    )}
                  >
                    {loginPhase === 'starting' ? <Loader2 className="size-3.5 animate-spin" /> : null}
                    <span>
                      {loginPhase === 'pending'
                        ? t('capabilities.douyin.refreshQrBtn')
                        : isAuthenticated
                          ? t('capabilities.douyin.reloginQrBtn')
                          : t('capabilities.douyin.loginQrBtn')}
                    </span>
                  </button>
                  {isAuthenticated ? (
                    <button
                      type="button"
                      disabled={busy || isInstalling}
                      onClick={() => {
                        void onLogout().then(() => {
                          setBeginResult(null);
                          setLoginPhase('idle');
                        });
                      }}
                      className={cn(buttonClass.secondary, 'inline-flex items-center gap-1.5')}
                    >
                      <LogOut className="size-3.5" />
                      <span>{t('capabilities.douyin.logoutBtn')}</span>
                    </button>
                  ) : null}
                </div>

                {loginPhase === 'pending' && beginResult ? (
                  <div className="rounded-xl border border-line bg-surface-muted/40 p-3.5">
                    {beginResult.qrDataUrl ? (
                      <div className="flex flex-col items-center gap-2.5">
                        <div className="rounded-xl border border-line bg-white p-2.5 shadow-xs">
                          <img
                            src={beginResult.qrDataUrl}
                            alt={t('capabilities.douyin.loginQrBtn')}
                            className="size-44 object-contain"
                          />
                        </div>
                        <p className="flex items-center gap-1.5 text-xs text-ink-secondary">
                          <Loader2 className="size-3.5 animate-spin text-accent" />
                          <span>{t('capabilities.douyin.authPending')}</span>
                        </p>
                      </div>
                    ) : null}
                    {beginResult.verificationUrl ? (
                      <a
                        href={beginResult.verificationUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="mt-2 inline-flex items-center gap-1 text-xs text-accent-ink underline decoration-accent/40 underline-offset-2 hover:text-accent"
                      >
                        <ExternalLink className="size-3" />
                        <span>{t('capabilities.douyin.qrOpenLink')}</span>
                      </a>
                    ) : null}
                    {beginResult.expiresAt ? (
                      <p className="mt-1 text-[11px] text-ink-tertiary">
                        {t('capabilities.douyin.qrExpiresAt', { expires: beginResult.expiresAt })}
                      </p>
                    ) : null}
                  </div>
                ) : null}
              </div>
            ) : null}
          </section>

          {/* Write Confirmation Policy */}
          <section className="rounded-xl border border-line bg-surface p-4">
            <div className="flex items-start justify-between gap-4">
              <div className="min-w-0">
                <div className="flex items-center gap-1.5">
                  <ShieldCheck className="size-4 text-accent-ink" />
                  <h3 className="text-[13.5px] font-semibold text-ink">
                    {t('capabilities.douyin.approvalSectionTitle')}
                  </h3>
                </div>
                <p className="mt-1 text-xs font-medium text-ink">
                  {t('capabilities.douyin.requireApprovalLabel')}
                </p>
                <p className="mt-0.5 text-xs leading-relaxed text-ink-tertiary">
                  {t('capabilities.douyin.requireApprovalHint')}
                </p>
              </div>
              <Toggle
                checked={requireApproval}
                disabled={busy}
                onChange={(next) => void onUpdateSettings({ requireApprovalForWrites: next })}
                label={t('capabilities.douyin.requireApprovalLabel')}
              />
            </div>
          </section>
        </div>

        <footer className="flex justify-end border-t border-line px-5 py-3">
          <button type="button" onClick={onClose} className={buttonClass.secondary}>
            {t('capabilities.douyin.closeBtn')}
          </button>
        </footer>
      </div>
    </McpModalDialog>
  );
}

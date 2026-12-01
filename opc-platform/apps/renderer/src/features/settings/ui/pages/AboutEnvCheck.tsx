import { useState } from 'react';
import {
  AlertCircle,
  Check,
  CheckCircle2,
  ChevronDown,
  Copy,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  XCircle,
} from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type { TFunction } from 'i18next';
import type { AppInfo, DiagnosticsReport, ProbeResult } from '@opc/shared/ipc';
import { cn } from '@/shared/lib/cn';
import { buttonClass, StatusBadge } from '../kit';

export function formatPlatformSummary(platform?: string, arch?: string): string {
  const os =
    platform === 'win32'
      ? 'Windows'
      : platform === 'darwin'
        ? 'macOS'
        : platform === 'linux'
          ? 'Linux'
          : (platform ?? '—');
  if (!arch) return os;
  if (platform === 'darwin' && arch === 'arm64') return 'macOS · Apple Silicon';
  if (platform === 'darwin' && arch === 'x64') return 'macOS · Intel';
  return `${os} · ${arch}`;
}

export function describeEnvProbe(
  probe: ProbeResult,
  appInfo: AppInfo | null,
  t: TFunction,
): { title: string; summary: string } {
  const failedPrefix = t('settings.about.envCheckFailedPrefix');
  const isPackaged =
    appInfo?.packaged ??
    (!probe.detail.includes('开发模式') && !probe.detail.toLowerCase().includes('dev'));

  const keyById: Record<string, string> = {
    sqlite: 'sqlite',
    'sqlite-vec': 'sqliteVec',
    'pi-durable': 'piDurable',
    sandbox: 'sandbox',
    filesystem: 'filesystem',
    isolation: 'isolation',
    packaging: 'packaging',
  };

  const i18nKey = keyById[probe.id];
  if (!i18nKey) {
    return {
      title: probe.title,
      summary: probe.status === 'failed' ? `${failedPrefix}${probe.detail}` : probe.detail,
    };
  }

  const title = t(`settings.about.probes.${i18nKey}.title`);

  if (probe.status === 'failed') {
    return { title, summary: `${failedPrefix}${probe.detail}` };
  }

  if (probe.id === 'packaging') {
    return {
      title,
      summary: isPackaged
        ? t('settings.about.probes.packaging.okRelease')
        : t('settings.about.probes.packaging.okDev'),
    };
  }

  if (probe.id === 'sandbox' && probe.status === 'skipped') {
    return { title, summary: t('settings.about.probes.sandbox.skipped') };
  }

  return { title, summary: t(`settings.about.probes.${i18nKey}.ok`) };
}

export function formatDiagnosticsClipboardText(
  diagnostics: DiagnosticsReport,
  appInfo: AppInfo | null,
): string {
  const effectiveApp = appInfo ?? diagnostics.app;
  const header = [
    `App: ${effectiveApp.name} v${effectiveApp.version} (${effectiveApp.packaged ? 'release' : 'dev'})`,
    `OS: ${formatPlatformSummary(effectiveApp.platform, effectiveApp.arch)}`,
    `Runtime: Electron ${effectiveApp.versions.electron} · Chrome ${effectiveApp.versions.chrome} · Node ${effectiveApp.versions.node}`,
    `CheckedAt: ${diagnostics.generatedAt}`,
    '',
    'Probes:',
  ];
  const lines = diagnostics.probes.map(
    (probe) =>
      `- [${probe.status.toUpperCase()}] ${probe.id} (${probe.durationMs ?? 0}ms): ${probe.detail}`,
  );
  return [...header, ...lines].join('\n');
}

export interface AboutEnvCheckProps {
  appInfo: AppInfo | null;
  checkOpen: boolean;
  diagnostics: DiagnosticsReport | null;
  checkingEnv: boolean;
  checkEnvError: string | null;
  onToggle: () => void;
  onRunCheck: () => void;
}

/** Cardless, plain-language runtime health checklist inside Settings › About. */
export function AboutEnvCheck({
  appInfo,
  checkOpen,
  diagnostics,
  checkingEnv,
  checkEnvError,
  onToggle,
  onRunCheck,
}: AboutEnvCheckProps) {
  const { t } = useTranslation();
  const [copiedReport, setCopiedReport] = useState(false);

  const failedCount = diagnostics?.probes.filter((probe) => probe.status === 'failed').length ?? 0;
  const skippedCount = diagnostics?.probes.filter((probe) => probe.status === 'skipped').length ?? 0;
  const effectiveApp = appInfo ?? diagnostics?.app ?? null;
  const fullRuntimeSummary = effectiveApp
    ? `Electron ${effectiveApp.versions.electron} · Chromium ${effectiveApp.versions.chrome} · Node ${effectiveApp.versions.node}`
    : '…';
  const compactEnvLine = effectiveApp
    ? `${formatPlatformSummary(effectiveApp.platform, effectiveApp.arch)} · v${effectiveApp.version} · Electron ${effectiveApp.versions.electron.split('.')[0] ?? effectiveApp.versions.electron}`
    : '…';

  const copyReport = async () => {
    if (!diagnostics || !navigator.clipboard) return;
    try {
      await navigator.clipboard.writeText(formatDiagnosticsClipboardText(diagnostics, appInfo));
      setCopiedReport(true);
      window.setTimeout(() => setCopiedReport(false), 2000);
    } catch {
      // Ignore clipboard permission errors in restricted contexts.
    }
  };

  return (
    <div className="border-t border-line">
      <button
        type="button"
        onClick={onToggle}
        aria-expanded={checkOpen}
        className="flex w-full cursor-pointer items-center justify-between gap-3 px-4 py-3 text-left transition-colors hover:bg-surface-muted/35"
      >
        <div className="min-w-0">
          <div className="text-sm font-medium text-ink">{t('settings.about.envCheck')}</div>
          <div className="mt-0.5 text-xs text-ink-tertiary">{t('settings.about.envCheckHint')}</div>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          {diagnostics ? (
            <StatusBadge
              tone={failedCount > 0 ? 'red' : skippedCount > 0 ? 'amber' : 'green'}
              label={
                failedCount > 0
                  ? t('settings.about.envCheckStatusFail')
                  : skippedCount > 0
                    ? t('settings.about.envCheckStatusWarn')
                    : t('settings.about.envCheckStatusOk')
              }
            />
          ) : null}
          <ChevronDown
            className={cn(
              'size-4 shrink-0 text-ink-quaternary transition-transform duration-200',
              checkOpen && 'rotate-180',
            )}
          />
        </div>
      </button>

      {checkOpen ? (
        <div className="space-y-3 border-t border-line/70 bg-surface-muted/15 px-4 py-3.5">
          {/* Flat Overall Summary + Actions */}
          <div className="flex flex-wrap items-center justify-between gap-2.5">
            <div className="flex min-w-0 items-center gap-2.5">
              {failedCount > 0 ? (
                <ShieldAlert className="size-4 shrink-0 text-danger" aria-hidden />
              ) : skippedCount > 0 ? (
                <AlertCircle className="size-4 shrink-0 text-warning" aria-hidden />
              ) : diagnostics ? (
                <ShieldCheck className="size-4 shrink-0 text-success" aria-hidden />
              ) : (
                <RefreshCw className="size-4 shrink-0 animate-spin text-ink-tertiary" aria-hidden />
              )}
              <div className="min-w-0">
                <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
                  <span className="text-sm font-semibold text-ink">
                    {diagnostics
                      ? failedCount > 0
                        ? t('settings.about.envCheckSummaryFail', { count: failedCount })
                        : skippedCount > 0
                          ? t('settings.about.envCheckSummaryWarn')
                          : t('settings.about.envCheckSummaryOk')
                      : t('settings.about.envCheckRunning')}
                  </span>
                  {diagnostics ? (
                    <span className="text-xs text-ink-tertiary">
                      {failedCount > 0
                        ? t('settings.about.envCheckSummaryFailDesc')
                        : skippedCount > 0
                          ? t('settings.about.envCheckSummaryWarnDesc', { count: skippedCount })
                          : t('settings.about.envCheckSummaryOkDesc', {
                              count: diagnostics.probes.length,
                            })}
                    </span>
                  ) : null}
                </div>
                <div
                  title={fullRuntimeSummary}
                  className="mt-0.5 truncate text-2xs text-ink-quaternary"
                >
                  {compactEnvLine}
                </div>
              </div>
            </div>

            <div className="flex shrink-0 items-center gap-1.5">
              {diagnostics ? (
                <button
                  type="button"
                  onClick={() => void copyReport()}
                  className={cn(buttonClass.secondary, 'h-7 px-2.5 text-xs')}
                >
                  {copiedReport ? (
                    <>
                      <Check className="size-3 text-success" />
                      {t('settings.about.envCheckCopied')}
                    </>
                  ) : (
                    <>
                      <Copy className="size-3" />
                      {t('settings.about.envCheckCopy')}
                    </>
                  )}
                </button>
              ) : null}
              <button
                type="button"
                onClick={onRunCheck}
                disabled={checkingEnv}
                className={cn(buttonClass.secondary, 'h-7 px-2.5 text-xs')}
              >
                <RefreshCw className={cn('size-3', checkingEnv && 'animate-spin')} />
                {checkingEnv
                  ? t('settings.about.envCheckRunning')
                  : t('settings.about.envCheckRun')}
              </button>
            </div>
          </div>

          {checkEnvError ? (
            <p className="text-xs text-danger">{checkEnvError}</p>
          ) : null}

          {/* Flat Hairline-Divided Checklist (no inner card boxes) */}
          {diagnostics ? (
            <ul className="divide-y divide-line/60 border-t border-line/70">
              {diagnostics.probes.map((probe) => {
                const friendly = describeEnvProbe(probe, effectiveApp, t);
                return (
                  <li
                    key={probe.id}
                    data-testid={`env-probe-${probe.id}`}
                    className="flex flex-wrap items-baseline gap-x-4 gap-y-0.5 py-2"
                  >
                    <span className="flex w-[9.5rem] shrink-0 items-center gap-2 text-xs-plus font-medium text-ink">
                      {probe.status === 'ok' ? (
                        <CheckCircle2 className="size-3.5 shrink-0 text-success" aria-hidden />
                      ) : probe.status === 'failed' ? (
                        <XCircle className="size-3.5 shrink-0 text-danger" aria-hidden />
                      ) : (
                        <AlertCircle className="size-3.5 shrink-0 text-warning" aria-hidden />
                      )}
                      <span>{friendly.title}</span>
                    </span>
                    <span
                      className={cn(
                        'min-w-0 flex-1 text-xs leading-relaxed',
                        probe.status === 'failed' ? 'break-words text-danger' : 'text-ink-tertiary',
                      )}
                    >
                      {friendly.summary}
                    </span>
                  </li>
                );
              })}
            </ul>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

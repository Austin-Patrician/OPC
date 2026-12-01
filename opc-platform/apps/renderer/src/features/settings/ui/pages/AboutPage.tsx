import { useEffect, useState } from 'react';
import {
  AlertCircle,
  Check,
  CheckCircle2,
  ChevronDown,
  Clock,
  Download,
  ExternalLink,
  FolderOpen,
  History,
  RefreshCw,
  RotateCcw,
  SkipForward,
  Sparkles,
  Copy,
} from 'lucide-react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { useTranslation } from 'react-i18next';
import type { DiagnosticsReport } from '@opc/shared/ipc';
import { useOnboarding } from '@/features/onboarding/model/onboardingStore';
import { useAppUpdates } from '@/features/updates/model/useAppUpdates';
import { ChannelBrandIcon } from '@/shared/icons/ChannelBrandIcon';
import { cn } from '@/shared/lib/cn';
import { BuddyMark } from '@/shared/ui/BuddyMark';
import { buttonClass, PageHeader, Row, Section, StatusBadge, Toggle } from '../kit';

function formatPlatformSummary(platform?: string, arch?: string): string {
  const os =
    platform === 'win32'
      ? 'Windows'
      : platform === 'darwin'
        ? 'macOS'
        : platform === 'linux'
          ? 'Linux'
          : platform ?? '—';
  if (!arch) return os;
  if (platform === 'darwin' && arch === 'arm64') return 'macOS · Apple Silicon';
  if (platform === 'darwin' && arch === 'x64') return 'macOS · Intel';
  return `${os} · ${arch}`;
}

function formatDate(value: string | undefined, locale: string): string {
  if (!value) return '';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  return new Intl.DateTimeFormat(locale, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  }).format(date);
}

/** Settings → 关于: Buddy brand overview, auto-updates with skip/download/later, release history, and collapsed diagnostics. */
export function AboutPage() {
  const { t, i18n } = useTranslation();
  const reopenOnboarding = useOnboarding((state) => state.reopen);

  const appInfo = useAppUpdates((state) => state.appInfo);
  const snapshot = useAppUpdates((state) => state.snapshot);
  const releases = useAppUpdates((state) => state.releases);
  const releasesLoaded = useAppUpdates((state) => state.releasesLoaded);
  const releasesLoading = useAppUpdates((state) => state.releasesLoading);
  const releasesError = useAppUpdates((state) => state.releasesError);
  const actionError = useAppUpdates((state) => state.actionError);
  const check = useAppUpdates((state) => state.check);
  const download = useAppUpdates((state) => state.download);
  const install = useAppUpdates((state) => state.install);
  const skipVersion = useAppUpdates((state) => state.skipVersion);
  const remindLater = useAppUpdates((state) => state.remindLater);
  const setAutoCheck = useAppUpdates((state) => state.setAutoCheck);
  const loadReleases = useAppUpdates((state) => state.loadReleases);
  const openReleasePage = useAppUpdates((state) => state.openReleasePage);

  const [copiedPath, setCopiedPath] = useState(false);
  const [notesOpen, setNotesOpen] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [checkOpen, setCheckOpen] = useState(false);
  const [diagnostics, setDiagnostics] = useState<DiagnosticsReport | null>(null);
  const [checkingEnv, setCheckingEnv] = useState(false);
  const [checkEnvError, setCheckEnvError] = useState<string | null>(null);

  useEffect(() => {
    if (historyOpen && !releasesLoaded && !releasesLoading) {
      void loadReleases(false);
    }
  }, [historyOpen, loadReleases, releasesLoaded, releasesLoading]);

  const copyDataPath = async () => {
    const dir = appInfo?.userDataPath;
    if (!dir || !navigator.clipboard) return;
    try {
      await navigator.clipboard.writeText(dir);
      setCopiedPath(true);
      window.setTimeout(() => setCopiedPath(false), 2000);
    } catch {
      // Ignore clipboard permission errors in restricted contexts.
    }
  };

  const openDataFolder = async () => {
    const dir = appInfo?.userDataPath;
    if (!dir) return;
    await window.opc?.app.openLocalPath(dir);
  };

  const runEnvCheck = async () => {
    setCheckingEnv(true);
    setCheckEnvError(null);
    try {
      const report = await window.opc?.diagnostics.report();
      if (!report) throw new Error(t('desktopOnly.title'));
      setDiagnostics(report);
    } catch (caught) {
      setCheckEnvError(caught instanceof Error ? caught.message : String(caught));
    } finally {
      setCheckingEnv(false);
    }
  };

  const toggleEnvCheck = () => {
    const next = !checkOpen;
    setCheckOpen(next);
    if (next && !diagnostics && !checkingEnv) {
      void runEnvCheck();
    }
  };

  const state = snapshot?.state ?? 'idle';
  const checkingUpdates = state === 'checking';
  const downloading = state === 'downloading';
  const ready = state === 'ready';
  const hasAvailable = Boolean(snapshot?.availableVersion);
  const showAvailableActions =
    hasAvailable && !ready && (state === 'available' || state === 'downloading' || state === 'error');
  const progress = Math.max(0, Math.min(100, snapshot?.progress ?? 0));
  const installMode = snapshot?.installMode ?? 'release-page';
  const skippedThisVersion =
    Boolean(snapshot?.availableVersion && snapshot.skippedVersion === snapshot.availableVersion);
  const snoozedThisVersion = Boolean(
    snapshot?.availableVersion &&
      snapshot.remindAfter &&
      Date.now() < snapshot.remindAfter &&
      !skippedThisVersion,
  );
  const updateError = actionError ?? snapshot?.error;

  const statusHeadline = (() => {
    if (state === 'error') return t('updates.status.error');
    if (ready) return t('updates.status.ready', { version: snapshot?.availableVersion ?? '' });
    if (downloading) {
      return t('updates.status.downloading', { version: snapshot?.availableVersion ?? '' });
    }
    if (hasAvailable) {
      return t('updates.status.available', { version: snapshot?.availableVersion ?? '' });
    }
    if (state === 'up-to-date') return t('updates.status.upToDate');
    if (checkingUpdates) return t('updates.status.checking');
    return t('updates.status.idle');
  })();

  const statusSubline = (() => {
    if (state === 'error' && updateError) return updateError;
    if (ready) {
      return installMode === 'auto'
        ? t('updates.readyHint.auto')
        : installMode === 'manual-dmg'
          ? t('updates.readyHint.mac')
          : installMode === 'release-page'
            ? t('updates.readyHint.linux')
            : t('updates.readyHint.win');
    }
    if (downloading) return t('updates.desc.downloading', { percent: progress });
    if (hasAvailable) {
      const dateStr = formatDate(snapshot?.publishedAt, i18n.language);
      return dateStr
        ? `${t('updates.desc.available')} · ${dateStr}`
        : t('updates.desc.available');
    }
    if (snapshot?.checkedAt) {
      return t('updates.desc.lastChecked', {
        time: new Date(snapshot.checkedAt).toLocaleString(i18n.language),
      });
    }
    return t('updates.desc.idle');
  })();

  const installButtonLabel =
    installMode === 'manual-dmg'
      ? t('updates.actions.openDmg')
      : installMode === 'release-page'
        ? t('updates.actions.openDownload')
        : t('updates.actions.installNow');

  const downloadButtonLabel =
    installMode === 'release-page'
      ? t('updates.actions.goRelease')
      : t('updates.actions.downloadNow');

  const runtimeSummary = appInfo
    ? `Electron ${appInfo.versions.electron} · Chromium ${appInfo.versions.chrome} · Node ${appInfo.versions.node}`
    : '…';

  return (
    <>
      <PageHeader crumbs={[t('settings.group.about')]} title={t('settings.group.about')} />

      <div className="space-y-4">
        {/* Brand Hero */}
        <section className="relative overflow-hidden rounded-2xl border border-line bg-gradient-to-br from-accent/[0.08] via-surface to-surface px-6 py-5">
          <div className="flex flex-wrap items-center gap-4">
            <div className="shrink-0">
              <BuddyMark size="lg" phase="idle" interactive />
            </div>

            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="text-lg font-bold tracking-tight text-ink">
                  {t('settings.about.appTitle')}
                </h3>
                <span className="inline-flex h-5 items-center rounded-md border border-line bg-surface px-2 font-mono text-xs font-medium text-ink-secondary">
                  v{appInfo?.version ?? '…'}
                </span>
                <span className="inline-flex h-5 items-center rounded-md bg-surface-muted px-2 text-2xs text-ink-tertiary">
                  {formatPlatformSummary(appInfo?.platform, appInfo?.arch)}
                </span>
              </div>
              <p className="mt-1.5 text-sm leading-relaxed text-ink-tertiary">
                {t('settings.about.tagline')}
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={reopenOnboarding}
                className={cn(buttonClass.secondary, 'gap-1.5')}
              >
                <Sparkles className="size-3.5 text-accent-ink" />
                {t('settings.about.replayGuide')}
              </button>
              <button
                type="button"
                onClick={() => void openReleasePage()}
                className={cn(buttonClass.secondary, 'gap-1.5')}
              >
                <ChannelBrandIcon channelId="github" className="size-3.5 text-ink-secondary" />
                {t('settings.about.projectHome')}
              </button>
            </div>
          </div>
        </section>

        {/* Version & Updates */}
        <Section
          title={t('settings.about.updatesTitle')}
          action={
            hasAvailable && !downloading ? (
              <button
                type="button"
                disabled={checkingUpdates}
                onClick={() => void check(true)}
                className="inline-flex items-center gap-1 text-xs font-medium text-ink-tertiary transition-colors hover:text-ink disabled:opacity-50"
              >
                <RefreshCw className={cn('size-3', checkingUpdates && 'animate-spin')} />
                {checkingUpdates ? t('updates.actions.checking') : t('updates.actions.checkNow')}
              </button>
            ) : null
          }
        >
          <div className="px-4 py-4">
            <div className="flex flex-wrap items-start gap-3.5">
              {state !== 'idle' ? (
                <div
                  aria-hidden
                  className={cn(
                    'mt-0.5 flex size-10 shrink-0 items-center justify-center rounded-xl border',
                    state === 'error'
                      ? 'border-danger/30 bg-danger/10 text-danger'
                      : ready || state === 'up-to-date'
                        ? 'border-success/30 bg-success/10 text-success'
                        : hasAvailable
                          ? 'border-accent/30 bg-accent/12 text-accent-ink'
                          : 'border-line bg-surface-muted/70 text-ink-tertiary',
                  )}
                >
                  {checkingUpdates || downloading ? (
                    <RefreshCw className="size-4 animate-spin" />
                  ) : state === 'error' ? (
                    <AlertCircle className="size-4" />
                  ) : ready ? (
                    <CheckCircle2 className="size-4" />
                  ) : state === 'up-to-date' ? (
                    <Check className="size-4" />
                  ) : (
                    <Sparkles className="size-4" />
                  )}
                </div>
              ) : null}

              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-sm font-semibold text-ink">{statusHeadline}</span>
                  {skippedThisVersion ? (
                    <StatusBadge tone="gray" label={t('updates.actions.skippedChip')} />
                  ) : snoozedThisVersion ? (
                    <StatusBadge tone="amber" label={t('updates.actions.snoozedChip')} />
                  ) : null}
                </div>
                <p
                  className={cn(
                    'mt-1 text-xs leading-relaxed break-words',
                    state === 'error' ? 'text-danger' : 'text-ink-tertiary',
                  )}
                >
                  {statusSubline}
                </p>

                {downloading ? (
                  <div className="mt-2.5 h-1.5 w-full max-w-md overflow-hidden rounded-full bg-surface-muted">
                    <div
                      className="h-full rounded-full bg-accent transition-[width] duration-200"
                      style={{ width: `${progress}%` }}
                    />
                  </div>
                ) : null}
              </div>

              <div className="flex shrink-0 flex-wrap items-center gap-2">
                {ready ? (
                  <button
                    type="button"
                    onClick={() => void install()}
                    className={buttonClass.primary}
                  >
                    {installMode === 'manual-dmg' || installMode === 'release-page' ? (
                      <FolderOpen className="size-3.5" />
                    ) : (
                      <RotateCcw className="size-3.5" />
                    )}
                    {installButtonLabel}
                  </button>
                ) : showAvailableActions ? (
                  <>
                    <button
                      type="button"
                      disabled={downloading}
                      onClick={() => void download()}
                      className={buttonClass.primary}
                    >
                      <Download className="size-3.5" />
                      {downloading
                        ? t('updates.actions.downloadingPct', { percent: progress })
                        : downloadButtonLabel}
                    </button>
                    {!skippedThisVersion ? (
                      <button
                        type="button"
                        disabled={downloading}
                        onClick={() => void skipVersion(snapshot?.availableVersion)}
                        className={buttonClass.secondary}
                      >
                        <SkipForward className="size-3.5 text-ink-tertiary" />
                        {t('updates.actions.skip')}
                      </button>
                    ) : null}
                    <button
                      type="button"
                      disabled={downloading}
                      onClick={() => void remindLater(24)}
                      className={buttonClass.secondary}
                    >
                      <Clock className="size-3.5 text-ink-tertiary" />
                      {t('updates.actions.later')}
                    </button>
                  </>
                ) : (
                  <button
                    type="button"
                    disabled={checkingUpdates || downloading}
                    onClick={() => void check(true)}
                    className={buttonClass.secondary}
                  >
                    <RefreshCw className={cn('size-3.5', checkingUpdates && 'animate-spin')} />
                    {checkingUpdates
                      ? t('updates.actions.checking')
                      : t('updates.actions.checkNow')}
                  </button>
                )}
              </div>
            </div>

            {hasAvailable && snapshot?.releaseNotes?.trim() ? (
              <div className="mt-3 border-t border-line/60 pt-2.5">
                <button
                  type="button"
                  onClick={() => setNotesOpen((open) => !open)}
                  aria-expanded={notesOpen}
                  className="inline-flex items-center gap-1 text-xs font-medium text-accent-ink hover:underline"
                >
                  <ChevronDown
                    className={cn(
                      'size-3.5 transition-transform duration-200',
                      notesOpen && 'rotate-180',
                    )}
                  />
                  {notesOpen ? t('updates.actions.hideNotes') : t('updates.actions.viewNotes')}
                </button>
                {notesOpen ? (
                  <div className="mt-2 max-h-56 overflow-y-auto rounded-xl border border-line bg-surface-muted/45 px-3.5 py-2.5 text-xs leading-relaxed text-ink-secondary [&_li]:my-0.5 [&_ol]:list-decimal [&_ol]:pl-4 [&_p]:my-1 [&_ul]:list-disc [&_ul]:pl-4">
                    <ReactMarkdown
                      remarkPlugins={[remarkGfm]}
                      components={{
                        a: ({ href, children }) => (
                          <a
                            href={href}
                            className="text-accent-ink underline"
                            onClick={(event) => {
                              event.preventDefault();
                              if (href) void window.opc?.app.openExternal(href);
                            }}
                          >
                            {children}
                          </a>
                        ),
                      }}
                    >
                      {snapshot.releaseNotes}
                    </ReactMarkdown>
                  </div>
                ) : null}
              </div>
            ) : null}
          </div>

          <Row label={t('updates.autoCheckLabel')} hint={t('updates.autoCheckHint')}>
            <Toggle
              checked={snapshot?.autoCheck ?? true}
              label={t('updates.autoCheckLabel')}
              onChange={(checked) => void setAutoCheck(checked)}
            />
          </Row>

          {appInfo?.platform === 'darwin' ? (
            <div className="border-t border-line/70 bg-surface-muted/25 px-4 py-2.5 text-2xs text-ink-tertiary">
              {t('updates.macUnsignedNote')}
            </div>
          ) : appInfo?.platform === 'linux' && installMode === 'release-page' ? (
            <div className="border-t border-line/70 bg-surface-muted/25 px-4 py-2.5 text-2xs text-ink-tertiary">
              {t('updates.linuxPackageNote')}
            </div>
          ) : null}
        </Section>

        {/* Release History (Collapsed by default to keep main view calm) */}
        <Section title={t('settings.about.releaseHistory')}>
          <button
            type="button"
            onClick={() => setHistoryOpen((open) => !open)}
            aria-expanded={historyOpen}
            className="flex w-full cursor-pointer items-center justify-between gap-3 px-4 py-3 text-left transition-colors hover:bg-surface-muted/35"
          >
            <div className="flex min-w-0 items-center gap-2.5">
              <History className="size-4 shrink-0 text-ink-tertiary" />
              <div className="min-w-0">
                <div className="text-sm font-medium text-ink">{t('updates.history.subtitle')}</div>
                <div className="mt-0.5 text-xs text-ink-tertiary">
                  {t('updates.history.toggleHint')}
                </div>
              </div>
            </div>
            <ChevronDown
              className={cn(
                'size-4 shrink-0 text-ink-quaternary transition-transform duration-200',
                historyOpen && 'rotate-180',
              )}
            />
          </button>

          {historyOpen ? (
            <div className="space-y-3 border-t border-line/70 bg-surface-muted/20 px-4 py-3.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs text-ink-tertiary">
                  {releasesLoading
                    ? t('updates.history.loading')
                    : releases.length > 0
                      ? `${releases.length} releases`
                      : t('updates.history.empty')}
                </span>
                <button
                  type="button"
                  disabled={releasesLoading}
                  onClick={() => void loadReleases(true)}
                  className={cn(buttonClass.secondary, 'h-7 px-2.5 text-xs')}
                >
                  <RefreshCw className={cn('size-3', releasesLoading && 'animate-spin')} />
                  {t('updates.history.refresh')}
                </button>
              </div>

              {releasesError ? (
                <p className="rounded-lg border border-danger/35 bg-danger/10 px-3 py-2 text-xs text-danger">
                  {releasesError}
                </p>
              ) : null}

              {releases.length > 0 ? (
                <ul className="divide-y divide-line/70 rounded-xl border border-line bg-surface">
                  {releases.map((release, index) => (
                    <li key={release.version} className="px-3.5 py-3">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <span className="font-mono text-xs font-semibold text-ink">
                            v{release.version}
                          </span>
                          {index === 0 ? (
                            <StatusBadge tone="green" label={t('updates.history.latest')} />
                          ) : null}
                          {release.publishedAt ? (
                            <span className="text-2xs text-ink-quaternary">
                              {formatDate(release.publishedAt, i18n.language)}
                            </span>
                          ) : null}
                        </div>
                        <button
                          type="button"
                          onClick={() => void openReleasePage(release.version)}
                          className="inline-flex items-center gap-1 text-2xs font-medium text-accent-ink hover:underline"
                        >
                          {release.title}
                          <ExternalLink className="size-3" />
                        </button>
                      </div>
                      {release.notes.trim() ? (
                        <details className="mt-2">
                          <summary className="cursor-pointer text-2xs font-medium text-ink-tertiary hover:text-ink">
                            {t('updates.history.viewNotes')}
                          </summary>
                          <div className="mt-2 rounded-lg bg-surface-muted/50 px-3 py-2 text-xs leading-relaxed text-ink-secondary [&_li]:my-0.5 [&_p]:my-1 [&_ul]:list-disc [&_ul]:pl-4">
                            <ReactMarkdown
                              remarkPlugins={[remarkGfm]}
                              components={{
                                a: ({ href, children }) => (
                                  <a
                                    href={href}
                                    className="text-accent-ink underline"
                                    onClick={(event) => {
                                      event.preventDefault();
                                      if (href) void window.opc?.app.openExternal(href);
                                    }}
                                  >
                                    {children}
                                  </a>
                                ),
                              }}
                            >
                              {release.notes}
                            </ReactMarkdown>
                          </div>
                        </details>
                      ) : (
                        <p className="mt-1.5 text-2xs text-ink-quaternary">
                          {t('updates.history.noNotes')}
                        </p>
                      )}
                    </li>
                  ))}
                </ul>
              ) : null}
            </div>
          ) : null}
        </Section>

        {/* Data Directory & Collapsed Troubleshooting */}
        <Section title={t('settings.about.supportTitle')}>
          <div className="flex min-h-[2.75rem] flex-wrap items-center gap-4 px-4 py-3">
            <dt className="w-[6.5rem] shrink-0 text-sm text-ink-tertiary">
              {t('settings.about.dataDir')}
            </dt>
            <dd className="flex min-w-0 flex-1 items-center justify-between gap-2">
              <span
                className="min-w-0 flex-1 truncate font-mono text-xs text-ink-secondary select-text"
                title={appInfo?.userDataPath}
              >
                {appInfo?.userDataPath ?? '…'}
              </span>
              {appInfo?.userDataPath ? (
                <div className="flex shrink-0 items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => void openDataFolder()}
                    className="inline-flex h-7 shrink-0 items-center gap-1 rounded-md border border-line bg-surface-muted/60 px-2 text-2xs text-ink-secondary transition-colors hover:border-line-strong hover:text-ink"
                  >
                    <FolderOpen className="size-3" />
                    {t('settings.about.openFolder')}
                  </button>
                  <button
                    type="button"
                    onClick={() => void copyDataPath()}
                    className="inline-flex h-7 shrink-0 items-center gap-1 rounded-md border border-line bg-surface-muted/60 px-2 text-2xs text-ink-secondary transition-colors hover:border-line-strong hover:text-ink"
                  >
                    {copiedPath ? (
                      <>
                        <Check className="size-3 text-success" />
                        {t('settings.about.copied')}
                      </>
                    ) : (
                      <>
                        <Copy className="size-3" />
                        {t('settings.about.copyPath')}
                      </>
                    )}
                  </button>
                </div>
              ) : null}
            </dd>
          </div>

          <div className="border-t border-line">
            <button
              type="button"
              onClick={toggleEnvCheck}
              aria-expanded={checkOpen}
              className="flex w-full cursor-pointer items-center justify-between gap-3 px-4 py-3 text-left transition-colors hover:bg-surface-muted/35"
            >
              <div className="min-w-0">
                <div className="text-sm font-medium text-ink">{t('settings.about.envCheck')}</div>
                <div className="mt-0.5 text-xs text-ink-tertiary">
                  {t('settings.about.envCheckHint')}
                </div>
              </div>
              <ChevronDown
                className={cn(
                  'size-4 shrink-0 text-ink-quaternary transition-transform duration-200',
                  checkOpen && 'rotate-180',
                )}
              />
            </button>

            {checkOpen ? (
              <div className="space-y-3 border-t border-line/70 bg-surface-muted/25 px-4 py-3.5">
                <dl className="grid gap-1.5 rounded-xl border border-line bg-surface px-3.5 py-2.5 text-xs sm:grid-cols-2">
                  <div className="flex items-center gap-2">
                    <dt className="text-ink-tertiary">{t('settings.about.platform')}:</dt>
                    <dd className="font-mono text-ink-secondary">
                      {formatPlatformSummary(appInfo?.platform, appInfo?.arch)}
                    </dd>
                  </div>
                  <div className="flex items-center gap-2">
                    <dt className="text-ink-tertiary">{t('settings.about.appVersion')}:</dt>
                    <dd className="font-mono text-ink-secondary">v{appInfo?.version ?? '…'}</dd>
                  </div>
                  <div className="flex items-center gap-2 sm:col-span-2">
                    <dt className="shrink-0 text-ink-tertiary">{t('settings.about.runtime')}:</dt>
                    <dd className="min-w-0 truncate font-mono text-ink-secondary select-text">
                      {runtimeSummary}
                    </dd>
                  </div>
                </dl>

                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs text-ink-tertiary">
                    {diagnostics
                      ? t('settings.about.envCheckCount', { count: diagnostics.probes.length })
                      : t('settings.about.envCheckRunning')}
                  </span>
                  <button
                    type="button"
                    onClick={() => void runEnvCheck()}
                    disabled={checkingEnv}
                    className={cn(buttonClass.secondary, 'h-7 px-2.5 text-xs')}
                  >
                    <RefreshCw className={cn('size-3', checkingEnv && 'animate-spin')} />
                    {checkingEnv
                      ? t('settings.about.envCheckRunning')
                      : t('settings.about.envCheckRun')}
                  </button>
                </div>

                {checkEnvError ? (
                  <p className="rounded-lg border border-danger/35 bg-danger/10 px-3 py-2 text-xs text-danger">
                    {checkEnvError}
                  </p>
                ) : null}

                {diagnostics ? (
                  <ul className="divide-y divide-line/70 rounded-xl border border-line bg-surface">
                    {diagnostics.probes.map((probe) => (
                      <li key={probe.id} className="flex items-start gap-2.5 px-3 py-2.5">
                        <span
                          aria-hidden
                          className={cn(
                            'mt-1.5 size-2 shrink-0 rounded-full',
                            probe.status === 'ok'
                              ? 'bg-success'
                              : probe.status === 'failed'
                                ? 'bg-danger'
                                : 'bg-warning',
                          )}
                        />
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-2">
                            <span className="text-xs-plus font-medium text-ink">{probe.title}</span>
                            {typeof probe.durationMs === 'number' ? (
                              <span className="font-mono text-2xs text-ink-quaternary">
                                {probe.durationMs}ms
                              </span>
                            ) : null}
                          </div>
                          <p className="mt-0.5 font-mono text-2xs break-all text-ink-tertiary">
                            {probe.detail}
                          </p>
                        </div>
                      </li>
                    ))}
                  </ul>
                ) : null}
              </div>
            ) : null}
          </div>
        </Section>

        <p className="px-1 text-2xs text-ink-quaternary">{t('settings.about.privacyFootnote')}</p>
      </div>
    </>
  );
}

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ChevronDown,
  ExternalLink,
  KeyRound,
  Link2,
  Loader2,
  Play,
  ShieldCheck,
  Sparkles,
  X,
} from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type { McpServerView } from '@opc/shared/ipc';
import {
  getOnboardingLifestylePresets,
  getPresetTarget,
  getPresetTransport,
  isCommunityPreset,
  type McpConnectorPreset,
} from '@opc/shared/mcpCatalog';
import { buttonClass, Toggle } from '@/features/settings/ui/kit';
import { McpConnectorIcon } from '@/features/settings/ui/pages/McpConnectorIcon';
import { McpSecretSetupDialog } from '@/features/settings/ui/pages/McpSecretSetupDialog';
import { cn } from '@/shared/lib/cn';
import { McpOAuthWaitingBanner } from '@/shared/mcp/McpOAuthWaitingBanner';
import { matchPresetForServer, openMcpExternalUrl } from '@/shared/mcp/mcpServiceHelpers';
import { Block, StepHeader } from './onboardingUi';

const NODE_DOWNLOAD_URL = 'https://nodejs.org';

/**
 * Step 4: Curated lifestyle & everyday MCP connectors.
 * Highlights zero-key and OAuth 2.1 services up front, checks local `npx`
 * availability before running community stdio servers, and keeps key-based
 * lifestyle presets tucked behind an expandable section.
 */
export function StepMcp() {
  const { t, i18n } = useTranslation();
  const isZh = i18n.language.toLowerCase().startsWith('zh');

  const [servers, setServers] = useState<McpServerView[]>([]);
  const [npxAvailable, setNpxAvailable] = useState<boolean | null>(null);
  const [busyPresetId, setBusyPresetId] = useState<string | null>(null);
  const [busyToggleName, setBusyToggleName] = useState<string | null>(null);
  const [batchProgress, setBatchProgress] = useState<{ current: number; total: number } | null>(
    null,
  );
  const [activeLoginServer, setActiveLoginServer] = useState<string | null>(null);
  const [activeLoginLabel, setActiveLoginLabel] = useState<string>('');
  const [secretPreset, setSecretPreset] = useState<McpConnectorPreset | null>(null);
  const [showKeyServices, setShowKeyServices] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const mountedRef = useRef(true);
  const activeLoginRef = useRef<string | null>(null);
  activeLoginRef.current = activeLoginServer;

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (activeLoginRef.current) {
        void window.opc?.mcp.cancelLogin(activeLoginRef.current);
      }
    };
  }, []);

  const load = useCallback(async () => {
    const mcp = window.opc?.mcp;
    if (!mcp) return;
    try {
      const next = await mcp.list();
      if (!mountedRef.current) return;
      setServers(next.servers);
      if (typeof next.npxAvailable === 'boolean') {
        setNpxAvailable(next.npxAvailable);
      }
    } catch (caught) {
      if (!mountedRef.current) return;
      setError(caught instanceof Error ? caught.message : String(caught));
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const { quickPresets, keyPresets } = useMemo(
    () => getOnboardingLifestylePresets(i18n.language),
    [i18n.language],
  );

  const serverByPresetId = useMemo(() => {
    const matched = new Map<string, McpServerView>();
    for (const server of servers) {
      const preset = matchPresetForServer(server);
      if (preset && !matched.has(preset.id)) {
        matched.set(preset.id, server);
      }
    }
    return matched;
  }, [servers]);

  const hasStdioQuickPreset = useMemo(
    () => quickPresets.some((preset) => preset.stdio?.command === 'npx'),
    [quickPresets],
  );

  const pendingZeroKeyPresets = useMemo(
    () =>
      quickPresets.filter((preset) => {
        if (preset.auth.kind !== 'none') return false;
        if (serverByPresetId.has(preset.id)) return false;
        if (preset.stdio?.command === 'npx' && npxAvailable === false) return false;
        return true;
      }),
    [npxAvailable, quickPresets, serverByPresetId],
  );

  const enabledPresetCount = useMemo(
    () =>
      [...quickPresets, ...keyPresets].filter((preset) => {
        const server = serverByPresetId.get(preset.id);
        return Boolean(server?.enabled && !server.error);
      }).length,
    [keyPresets, quickPresets, serverByPresetId],
  );

  const isAnyBusy = busyPresetId !== null || busyToggleName !== null || batchProgress !== null;

  const displayNameOf = (preset: McpConnectorPreset) => (isZh ? preset.nameZh : preset.nameEn);

  const connectDirectPreset = async (preset: McpConnectorPreset): Promise<void> => {
    const mcp = window.opc?.mcp;
    if (!mcp || isAnyBusy) return;
    const displayName = displayNameOf(preset);
    setBusyPresetId(preset.id);
    setError(null);
    setNotice(
      t(
        getPresetTransport(preset) === 'stdio'
          ? 'settings.mcp.startingDirectNotice'
          : 'settings.mcp.connectingDirectNotice',
        { name: displayName },
      ),
    );
    try {
      const result = await mcp.connectPreset({ presetId: preset.id });
      if (!mountedRef.current) return;
      setServers(result.servers);
      if (!result.ok) {
        setError(result.error ?? t('settings.mcp.testFailed', { name: displayName, reason: '' }));
        setNotice(null);
        return;
      }
      setNotice(
        t('settings.mcp.connectSuccessCount', {
          name: displayName,
          tools: result.server?.tools ?? 0,
        }),
      );
    } catch (caught) {
      if (!mountedRef.current) return;
      setError(caught instanceof Error ? caught.message : String(caught));
      setNotice(null);
    } finally {
      if (mountedRef.current) setBusyPresetId(null);
    }
  };

  const enableAllZeroKey = async (): Promise<void> => {
    const mcp = window.opc?.mcp;
    if (!mcp || isAnyBusy || pendingZeroKeyPresets.length === 0) return;
    const queue = [...pendingZeroKeyPresets];
    let okCount = 0;
    const failures: string[] = [];

    setError(null);
    for (let index = 0; index < queue.length; index += 1) {
      const preset = queue[index]!;
      if (!mountedRef.current) return;
      setBatchProgress({ current: index + 1, total: queue.length });
      setBusyPresetId(preset.id);
      setNotice(
        t('onboarding.mcp.batchProgress', {
          current: index + 1,
          total: queue.length,
          name: displayNameOf(preset),
        }),
      );
      try {
        const result = await mcp.connectPreset({ presetId: preset.id });
        if (mountedRef.current) setServers(result.servers);
        if (result.ok) {
          okCount += 1;
        } else {
          failures.push(displayNameOf(preset));
        }
      } catch {
        failures.push(displayNameOf(preset));
      }
    }

    if (!mountedRef.current) return;
    setBusyPresetId(null);
    setBatchProgress(null);
    if (failures.length > 0) {
      setError(
        t('onboarding.mcp.batchPartialError', {
          ok: okCount,
          failed: failures.join('、'),
        }),
      );
      setNotice(null);
    } else {
      setNotice(t('onboarding.mcp.batchDone', { count: okCount }));
    }
  };

  const connectOAuthPreset = async (preset: McpConnectorPreset): Promise<void> => {
    const mcp = window.opc?.mcp;
    if (!mcp || isAnyBusy) return;
    const displayName = displayNameOf(preset);
    setBusyPresetId(preset.id);
    setActiveLoginServer(preset.serverName);
    setActiveLoginLabel(displayName);
    setError(null);
    setNotice(null);
    try {
      const result = await mcp.connectPreset({ presetId: preset.id });
      if (!mountedRef.current) return;
      setServers(result.servers);
      if (!result.ok) {
        if (result.cancelled) {
          setNotice(t('settings.mcp.authCancelled'));
        } else {
          setError(result.error ?? t('settings.mcp.authFailed'));
        }
        return;
      }
      setNotice(
        result.server?.tools !== undefined
          ? t('settings.mcp.connectSuccessCount', {
              name: displayName,
              tools: result.server.tools,
            })
          : t('settings.mcp.signedInNotice', { name: displayName }),
      );
    } catch (caught) {
      if (!mountedRef.current) return;
      setError(caught instanceof Error ? caught.message : String(caught));
    } finally {
      if (mountedRef.current) {
        setBusyPresetId(null);
        setActiveLoginServer(null);
        setActiveLoginLabel('');
      }
    }
  };

  const signInExisting = async (preset: McpConnectorPreset, serverName: string): Promise<void> => {
    const mcp = window.opc?.mcp;
    if (!mcp || isAnyBusy) return;
    const displayName = displayNameOf(preset);
    setBusyPresetId(preset.id);
    setActiveLoginServer(serverName);
    setActiveLoginLabel(displayName);
    setError(null);
    setNotice(null);
    try {
      const next = await mcp.login(serverName);
      if (!mountedRef.current) return;
      setServers(next.servers);
      setNotice(t('settings.mcp.signedInNotice', { name: displayName }));
    } catch (caught) {
      if (!mountedRef.current) return;
      setError(caught instanceof Error ? caught.message : String(caught));
    } finally {
      if (mountedRef.current) {
        setBusyPresetId(null);
        setActiveLoginServer(null);
        setActiveLoginLabel('');
      }
    }
  };

  const cancelLogin = async () => {
    const target = activeLoginServer;
    if (!target) return;
    await window.opc?.mcp.cancelLogin(target);
    if (!mountedRef.current) return;
    setActiveLoginServer(null);
    setActiveLoginLabel('');
    setNotice(t('settings.mcp.authCancelled'));
  };

  const submitManualCallback = async (redirectUrl: string): Promise<boolean> => {
    if (!activeLoginServer || !window.opc?.mcp) return false;
    const res = await window.opc.mcp.completeLoginWithUrl(activeLoginServer, redirectUrl);
    if (!res.ok) {
      if (mountedRef.current) setError(t('settings.mcp.manualCallbackFailed'));
      return false;
    }
    return true;
  };

  const connectSecretPreset = async (
    preset: McpConnectorPreset,
    secretValue: string,
  ): Promise<boolean> => {
    const mcp = window.opc?.mcp;
    if (!mcp) return false;
    const displayName = displayNameOf(preset);
    setBusyPresetId(preset.id);
    setError(null);
    try {
      const result = await mcp.connectPreset({ presetId: preset.id, secretValue });
      if (!mountedRef.current) return result.ok;
      setServers(result.servers);
      if (!result.ok) {
        setError(result.error ?? t('settings.mcp.testFailed', { name: displayName, reason: '' }));
        return false;
      }
      setNotice(
        t('settings.mcp.connectSuccessCount', {
          name: displayName,
          tools: result.server?.tools ?? 0,
        }),
      );
      return true;
    } catch (caught) {
      if (mountedRef.current) {
        setError(caught instanceof Error ? caught.message : String(caught));
      }
      return false;
    } finally {
      if (mountedRef.current) setBusyPresetId(null);
    }
  };

  const toggleEnabled = async (serverName: string, displayName: string, nextEnabled: boolean) => {
    const mcp = window.opc?.mcp;
    if (!mcp || isAnyBusy) return;
    setBusyToggleName(serverName);
    setError(null);
    try {
      const next = await mcp.setEnabled(serverName, nextEnabled);
      if (!mountedRef.current) return;
      setServers(next.servers);
      setNotice(
        t(nextEnabled ? 'settings.mcp.enabledNotice' : 'settings.mcp.disabledNotice', {
          name: displayName,
        }),
      );
    } catch (caught) {
      if (!mountedRef.current) return;
      setError(caught instanceof Error ? caught.message : String(caught));
    } finally {
      if (mountedRef.current) setBusyToggleName(null);
    }
  };

  const secretServer = secretPreset ? serverByPresetId.get(secretPreset.id) : undefined;

  return (
    <>
      <StepHeader
        eyebrow={t('onboarding.mcp.eyebrow')}
        title={t('onboarding.mcp.title')}
        description={t('onboarding.mcp.description')}
        aside={
          <div className="text-right">
            <div className="text-xs text-ink-tertiary">{t('onboarding.mcp.statusSummary')}</div>
            <div className="mt-1 max-w-[12rem] truncate text-base font-semibold text-ink">
              {enabledPresetCount > 0
                ? t('onboarding.mcp.enabledSummary', { count: enabledPresetCount })
                : t('onboarding.mcp.notConfiguredYet')}
            </div>
            <div className="mt-0.5 max-w-[12rem] truncate text-2xs text-ink-quaternary">
              {t('onboarding.mcp.recommendedCount', {
                count: quickPresets.length + keyPresets.length,
              })}
            </div>
          </div>
        }
      />

      <div className="space-y-4">
        {activeLoginServer ? (
          <McpOAuthWaitingBanner
            serverLabel={activeLoginLabel || activeLoginServer}
            onCancel={cancelLogin}
            onSubmitCallback={submitManualCallback}
          />
        ) : error ? (
          <div
            role="alert"
            className="flex items-start justify-between gap-3 rounded-xl border border-danger/30 bg-danger/5 px-4 py-2.5 text-xs text-danger"
          >
            <span className="leading-relaxed">{error}</span>
            <button
              type="button"
              aria-label={t('common.close')}
              onClick={() => setError(null)}
              className="shrink-0 rounded p-0.5 text-danger/70 hover:text-danger"
            >
              <X className="size-3.5" />
            </button>
          </div>
        ) : notice ? (
          <div
            role="status"
            className="flex items-center justify-between gap-3 rounded-xl border border-line bg-surface-muted/50 px-4 py-2.5 text-xs text-ink-secondary"
          >
            <span>{notice}</span>
            <button
              type="button"
              aria-label={t('common.close')}
              onClick={() => setNotice(null)}
              className="shrink-0 rounded p-0.5 text-ink-quaternary hover:text-ink"
            >
              <X className="size-3.5" />
            </button>
          </div>
        ) : null}

        {npxAvailable === false && hasStdioQuickPreset ? (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-warning/30 bg-warning/8 px-3.5 py-2.5 text-xs text-ink-secondary">
            <div className="flex min-w-0 flex-1 items-start gap-2">
              <AlertTriangle className="mt-0.5 size-3.5 shrink-0 text-warning" aria-hidden="true" />
              <span className="leading-relaxed">{t('onboarding.mcp.npxMissingBanner')}</span>
            </div>
            <a
              href={NODE_DOWNLOAD_URL}
              target="_blank"
              rel="noopener noreferrer"
              onClick={(event) => openMcpExternalUrl(event, NODE_DOWNLOAD_URL)}
              className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-warning/35 bg-surface px-2.5 py-1 text-xs font-medium text-ink transition-colors hover:border-warning/60"
            >
              <span>{t('onboarding.mcp.installNodeLink')}</span>
              <ExternalLink className="size-3" aria-hidden="true" />
            </a>
          </div>
        ) : null}

        <Block
          title={t('onboarding.mcp.quickTitle')}
          hint={
            npxAvailable !== false && pendingZeroKeyPresets.length > 1 ? (
              <button
                type="button"
                disabled={isAnyBusy}
                onClick={() => void enableAllZeroKey()}
                className="inline-flex cursor-pointer items-center gap-1 rounded-full border border-accent/25 bg-accent-soft/75 px-2.5 py-0.5 text-xs font-medium text-accent-ink transition-colors hover:border-accent/45 hover:bg-accent-soft disabled:cursor-not-allowed disabled:opacity-50"
              >
                {batchProgress ? (
                  <Loader2 className="size-3 animate-spin" aria-hidden="true" />
                ) : (
                  <Sparkles className="size-3" aria-hidden="true" />
                )}
                <span>
                  {batchProgress
                    ? `${batchProgress.current}/${batchProgress.total}`
                    : t('onboarding.mcp.enableAllZeroKey')}
                </span>
              </button>
            ) : (
              t('onboarding.mcp.quickHint')
            )
          }
        >
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            {quickPresets.map((preset) => (
              <OnboardingPresetCard
                key={preset.id}
                preset={preset}
                server={serverByPresetId.get(preset.id)}
                isZh={isZh}
                npxAvailable={npxAvailable}
                busy={busyPresetId === preset.id}
                disableActions={isAnyBusy}
                toggling={
                  serverByPresetId.get(preset.id)?.name !== undefined &&
                  busyToggleName === serverByPresetId.get(preset.id)?.name
                }
                onConnectDirect={() => void connectDirectPreset(preset)}
                onConnectOAuth={() => void connectOAuthPreset(preset)}
                onReauth={(serverName) => void signInExisting(preset, serverName)}
                onCancelLogin={() => void cancelLogin()}
                onOpenSecret={() => setSecretPreset(preset)}
                onToggle={(serverName, nextEnabled) =>
                  void toggleEnabled(serverName, displayNameOf(preset), nextEnabled)
                }
              />
            ))}
          </div>
        </Block>

        {keyPresets.length > 0 ? (
          <div className="rounded-xl border border-line bg-surface-muted/35">
            <button
              type="button"
              aria-expanded={showKeyServices}
              onClick={() => setShowKeyServices((v) => !v)}
              className="flex w-full cursor-pointer items-center justify-between gap-3 px-4 py-3 text-left transition-colors hover:bg-surface-muted/60"
            >
              <div className="flex min-w-0 items-center gap-2.5">
                <span className="flex size-7 shrink-0 items-center justify-center rounded-lg border border-line bg-surface text-accent-ink">
                  <KeyRound className="size-3.5" aria-hidden="true" />
                </span>
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-sm font-semibold text-ink">
                      {t('onboarding.mcp.keySectionTitle')}
                    </span>
                    <span className="rounded-full bg-surface px-2 py-0.5 text-[11px] font-medium text-ink-tertiary ring-1 ring-line">
                      {t('onboarding.mcp.keySectionBadge', { count: keyPresets.length })}
                    </span>
                  </div>
                  <p className="truncate text-xs text-ink-tertiary">
                    {t('onboarding.mcp.keySectionHint')}
                  </p>
                </div>
              </div>
              <ChevronDown
                className={cn(
                  'size-4 shrink-0 text-ink-tertiary transition-transform duration-200',
                  showKeyServices && 'rotate-180',
                )}
                aria-hidden="true"
              />
            </button>

            {showKeyServices ? (
              <div className="grid grid-cols-1 gap-3 border-t border-line/70 p-3.5 sm:grid-cols-2">
                {keyPresets.map((preset) => (
                  <OnboardingPresetCard
                    key={preset.id}
                    preset={preset}
                    server={serverByPresetId.get(preset.id)}
                    isZh={isZh}
                    npxAvailable={npxAvailable}
                    busy={busyPresetId === preset.id}
                    disableActions={isAnyBusy}
                    toggling={
                      serverByPresetId.get(preset.id)?.name !== undefined &&
                      busyToggleName === serverByPresetId.get(preset.id)?.name
                    }
                    onConnectDirect={() => void connectDirectPreset(preset)}
                    onConnectOAuth={() => void connectOAuthPreset(preset)}
                    onReauth={(serverName) => void signInExisting(preset, serverName)}
                    onCancelLogin={() => void cancelLogin()}
                    onOpenSecret={() => setSecretPreset(preset)}
                    onToggle={(serverName, nextEnabled) =>
                      void toggleEnabled(serverName, displayNameOf(preset), nextEnabled)
                    }
                  />
                ))}
              </div>
            ) : null}
          </div>
        ) : null}

        <div className="flex items-start gap-2.5 rounded-lg border border-accent/20 bg-accent-soft/45 px-3.5 py-2.5 text-xs leading-relaxed text-ink-secondary">
          <ShieldCheck className="mt-0.5 size-3.5 shrink-0 text-accent-ink" aria-hidden="true" />
          <span>{t('onboarding.mcp.safetyTip')}</span>
        </div>
      </div>

      <McpSecretSetupDialog
        preset={secretPreset}
        server={secretServer}
        busy={secretPreset !== null && busyPresetId === secretPreset.id}
        onClose={() => setSecretPreset(null)}
        onSubmit={connectSecretPreset}
      />
    </>
  );
}

interface OnboardingPresetCardProps {
  preset: McpConnectorPreset;
  server?: McpServerView;
  isZh: boolean;
  npxAvailable: boolean | null;
  busy: boolean;
  disableActions: boolean;
  toggling: boolean;
  onConnectDirect: () => void;
  onConnectOAuth: () => void;
  onReauth: (serverName: string) => void;
  onCancelLogin: () => void;
  onOpenSecret: () => void;
  onToggle: (serverName: string, nextEnabled: boolean) => void;
}

function OnboardingPresetCard({
  preset,
  server,
  isZh,
  npxAvailable,
  busy,
  disableActions,
  toggling,
  onConnectDirect,
  onConnectOAuth,
  onReauth,
  onCancelLogin,
  onOpenSecret,
  onToggle,
}: OnboardingPresetCardProps) {
  const { t } = useTranslation();
  const title = isZh ? preset.nameZh : preset.nameEn;
  const summary = isZh ? preset.summaryZh : preset.summaryEn;
  const transport = getPresetTransport(preset);
  const isStdioNpx = transport === 'stdio' && preset.stdio?.command === 'npx';
  const missingNodeForStdio = isStdioNpx && npxAvailable === false;
  const hasGuard = Boolean(preset.approvalToolPatterns && preset.approvalToolPatterns.length > 0);
  const isCommunity = isCommunityPreset(preset);

  const authBadgeLabel =
    preset.auth.kind === 'oauth'
      ? t('settings.mcp.authTypeOAuth')
      : preset.auth.kind === 'secret'
        ? t('settings.mcp.authTypeKey')
        : transport === 'stdio'
          ? t('settings.mcp.localStdioService')
          : t('settings.mcp.cloudPublicService');

  const connectedStatus = (() => {
    if (!server) return null;
    if (!server.enabled) {
      return {
        dot: 'bg-ink-quaternary',
        textClass: 'text-ink-tertiary',
        label: t('settings.mcp.disabled'),
      };
    }
    if (server.authStatus === 'needs-reauth' || server.authStatus === 'signed-out') {
      return {
        dot: 'bg-warning',
        textClass: 'text-warning',
        label:
          server.authStatus === 'needs-reauth'
            ? t('settings.mcp.needsReauth')
            : t('settings.mcp.signedOut'),
      };
    }
    if (server.authStatus === 'secret-missing') {
      return {
        dot: 'bg-danger',
        textClass: 'text-danger',
        label: t('settings.mcp.secretMissing'),
      };
    }
    return {
      dot: 'bg-success',
      textClass: 'text-success',
      label:
        server.tools !== undefined
          ? `${t('settings.mcp.connected')} · ${t('settings.mcp.toolsCount', { count: server.tools })}`
          : t('settings.mcp.connected'),
    };
  })();

  return (
    <article
      data-testid={`onboarding-mcp-${preset.id}`}
      className={cn(
        'flex flex-col justify-between rounded-xl border p-3.5 transition-colors',
        server?.enabled && !server.error
          ? 'border-accent/40 bg-gradient-to-b from-accent-soft/25 to-surface'
          : 'border-line bg-surface hover:border-line-strong',
      )}
    >
      <div>
        <div className="flex items-start justify-between gap-2.5">
          <div className="flex min-w-0 flex-1 items-center gap-2.5">
            <McpConnectorIcon
              iconId={preset.iconId}
              serverName={server?.name ?? preset.serverName}
              target={server?.target ?? getPresetTarget(preset)}
              transport={server?.transport ?? transport}
              active={server ? server.enabled : true}
              size="sm"
            />
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-1.5">
                <span className="truncate text-sm-plus font-semibold text-ink">{title}</span>
                {isCommunity ? (
                  <span className="shrink-0 rounded bg-surface-muted px-1.5 py-px text-[10px] font-medium text-ink-tertiary">
                    {t('settings.mcp.badgeCommunity')}
                  </span>
                ) : null}
              </div>

              <div className="mt-0.5 flex items-center gap-1.5 text-[11px]">
                {connectedStatus ? (
                  <>
                    <span className={cn('size-1.5 shrink-0 rounded-full', connectedStatus.dot)} />
                    <span className={cn('truncate font-medium', connectedStatus.textClass)}>
                      {connectedStatus.label}
                    </span>
                  </>
                ) : (
                  <span className="truncate text-ink-quaternary">{authBadgeLabel}</span>
                )}
              </div>
            </div>
          </div>

          {server ? (
            <Toggle
              checked={server.enabled}
              disabled={toggling || disableActions}
              onChange={(next) => onToggle(server.name, next)}
              label={`${title}: ${t('settings.mcp.enabled')}`}
            />
          ) : null}
        </div>

        <p className="mt-2 line-clamp-2 text-xs leading-relaxed text-ink-tertiary">{summary}</p>
      </div>

      <div className="mt-3 flex items-center justify-between gap-2 border-t border-line/60 pt-2.5">
        <div className="flex min-w-0 items-center gap-2 text-[11px] text-ink-quaternary">
          <a
            href={preset.docsUrl}
            target="_blank"
            rel="noopener noreferrer"
            onClick={(event) => openMcpExternalUrl(event, preset.docsUrl)}
            className="inline-flex shrink-0 items-center gap-1 text-ink-tertiary hover:text-ink"
          >
            <span>
              {isCommunity ? t('settings.mcp.openSourceRepo') : t('settings.mcp.officialDocs')}
            </span>
            <ExternalLink className="size-2.5" aria-hidden="true" />
          </a>
          {hasGuard ? (
            <span className="inline-flex min-w-0 items-center gap-1 truncate text-ink-quaternary">
              <ShieldCheck className="size-3 shrink-0 text-warning" aria-hidden="true" />
              <span className="truncate">{t('settings.mcp.guardShort')}</span>
            </span>
          ) : null}
        </div>

        <div className="shrink-0">
          {server ? (
            server.authStatus === 'needs-reauth' || server.authStatus === 'signed-out' ? (
              busy ? (
                <button type="button" onClick={onCancelLogin} className={buttonClass.secondary}>
                  <Loader2 className="size-3 animate-spin" aria-hidden="true" />
                  {t('settings.mcp.cancelAuth')}
                </button>
              ) : (
                <button
                  type="button"
                  disabled={disableActions}
                  onClick={() => onReauth(server.name)}
                  className={buttonClass.primary}
                >
                  <Link2 className="size-3" aria-hidden="true" />
                  {t('settings.mcp.reconnectOAuth')}
                </button>
              )
            ) : server.authStatus === 'secret-missing' ? (
              <button
                type="button"
                disabled={disableActions}
                onClick={onOpenSecret}
                className={buttonClass.primary}
              >
                <KeyRound className="size-3" aria-hidden="true" />
                {t('settings.mcp.configureKey')}
              </button>
            ) : null
          ) : preset.auth.kind === 'oauth' ? (
            busy ? (
              <button type="button" onClick={onCancelLogin} className={buttonClass.secondary}>
                <Loader2 className="size-3 animate-spin" aria-hidden="true" />
                {t('settings.mcp.cancelAuth')}
              </button>
            ) : (
              <button
                type="button"
                disabled={disableActions}
                onClick={onConnectOAuth}
                className={cn(
                  buttonClass.secondary,
                  'hover:border-accent/50 hover:text-accent-ink',
                )}
              >
                <Link2 className="size-3" aria-hidden="true" />
                {t('settings.mcp.connectShort')}
              </button>
            )
          ) : preset.auth.kind === 'secret' ? (
            <button
              type="button"
              disabled={disableActions}
              onClick={onOpenSecret}
              className={cn(
                buttonClass.secondary,
                'hover:border-accent/50 hover:text-accent-ink',
              )}
            >
              <KeyRound className="size-3" aria-hidden="true" />
              {t('settings.mcp.configureKey')}
            </button>
          ) : missingNodeForStdio ? (
            <span className="inline-flex items-center rounded-md bg-surface-muted px-2 py-1 text-[11px] font-medium text-ink-tertiary">
              {t('onboarding.mcp.requiresNode')}
            </span>
          ) : (
            <button
              type="button"
              disabled={disableActions}
              onClick={onConnectDirect}
              className={cn(
                buttonClass.secondary,
                'hover:border-accent/50 hover:text-accent-ink',
              )}
            >
              {busy ? (
                <Loader2 className="size-3 animate-spin" aria-hidden="true" />
              ) : (
                <Play className="size-3" aria-hidden="true" />
              )}
              {busy
                ? transport === 'stdio'
                  ? t('settings.mcp.startingDirect')
                  : t('settings.mcp.connectingDirect')
                : t('settings.mcp.enableDirect')}
            </button>
          )}
        </div>
      </div>
    </article>
  );
}

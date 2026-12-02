import { useEffect, useId, useState, type MouseEvent } from 'react';
import {
  ExternalLink,
  KeyRound,
  Link2,
  Loader2,
  LogOut,
  Plug,
  RotateCw,
  ShieldCheck,
  Trash2,
  X,
} from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type { McpServerView, McpToolView } from '@opc/shared/ipc';
import type { McpConnectorPreset } from '@opc/shared/mcpCatalog';
import { cn } from '@/shared/lib/cn';
import { buttonClass, StatusBadge, Toggle } from '../kit';
import { McpConnectorIcon } from './McpConnectorIcon';
import { McpModalDialog } from './McpModalDialog';

function openExternalLink(event: MouseEvent<HTMLAnchorElement>, href: string): void {
  const openExternal = window.opc?.app?.openExternal;
  if (!openExternal) return;
  event.preventDefault();
  void openExternal(href);
}

interface McpServerManageDialogProps {
  server: McpServerView | null;
  preset?: McpConnectorPreset;
  busy: string | null;
  tools: McpToolView[] | undefined;
  toolsError?: string;
  onClose: () => void;
  onSetEnabled: (name: string, enabled: boolean) => Promise<void>;
  onTest: (name: string) => Promise<void>;
  onSignIn: (name: string) => Promise<void>;
  onSignOut: (name: string) => Promise<void>;
  onOpenSecretSetup?: (preset: McpConnectorPreset) => void;
  onSetAutoApprove: (name: string, enabled: boolean) => Promise<void>;
  onLoadTools: (name: string) => Promise<void>;
  onSetToolAutoApprove: (server: string, tool: McpToolView, enabled: boolean) => Promise<void>;
  onBulkToolApproval: (server: McpServerView, enabled: boolean) => Promise<void>;
  onRemove: (name: string) => Promise<void>;
}

export function McpServerManageDialog({
  server,
  preset,
  busy,
  tools,
  toolsError,
  onClose,
  onSetEnabled,
  onTest,
  onSignIn,
  onSignOut,
  onOpenSecretSetup,
  onSetAutoApprove,
  onLoadTools,
  onSetToolAutoApprove,
  onBulkToolApproval,
  onRemove,
}: McpServerManageDialogProps) {
  const { t, i18n } = useTranslation();
  const isZh = i18n.language.toLowerCase().startsWith('zh');
  const titleId = useId();
  const [confirmingRemove, setConfirmingRemove] = useState(false);

  const serverName = server?.name;
  const serverAuthReady =
    server !== null &&
    (server.authStatus === 'signed-in' ||
      server.authStatus === 'secret-configured' ||
      server.authStatus === 'none');

  useEffect(() => {
    setConfirmingRemove(false);
  }, [serverName]);

  useEffect(() => {
    if (!serverName || !serverAuthReady || tools !== undefined || toolsError) return;
    void onLoadTools(serverName);
  }, [onLoadTools, serverAuthReady, serverName, tools, toolsError]);

  if (!server) return null;

  const displayName = preset ? (isZh ? preset.nameZh : preset.nameEn) : server.name;
  const isOAuthServer =
    server.authStatus === 'signed-in' ||
    server.authStatus === 'signed-out' ||
    server.authStatus === 'needs-reauth';

  const authBadge = (() => {
    switch (server.authStatus) {
      case 'signed-in':
        return <StatusBadge tone="green" label={t('settings.mcp.signedIn')} />;
      case 'needs-reauth':
        return <StatusBadge tone="amber" label={t('settings.mcp.needsReauth')} />;
      case 'signed-out':
        return <StatusBadge tone="amber" label={t('settings.mcp.signedOut')} />;
      case 'secret-configured':
        return <StatusBadge tone="blue" label={t('settings.mcp.secretConfigured')} />;
      case 'secret-missing':
        return <StatusBadge tone="red" label={t('settings.mcp.secretMissing')} />;
      case 'none':
        return server.transport === 'http' ? (
          <StatusBadge tone="gray" label={t('settings.mcp.publicService')} />
        ) : null;
    }
  })();

  const handleConfirmRemove = async () => {
    await onRemove(server.name);
    onClose();
  };

  return (
    <McpModalDialog
      open={Boolean(server)}
      labelledBy={titleId}
      onClose={onClose}
      maxWidthClass="w-[min(38rem,calc(100vw-2rem))]"
    >
      <header className="flex items-center justify-between gap-3 border-b border-line px-5 py-4">
        <div className="flex min-w-0 items-center gap-3">
          <McpConnectorIcon
            iconId={preset?.iconId}
            serverName={server.name}
            target={server.target}
            transport={server.transport}
            active={server.enabled}
            size="md"
          />
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <h1 id={titleId} className="truncate text-base-plus font-semibold text-ink">
                {displayName}
              </h1>
              {preset ? (
                <code className="shrink-0 rounded bg-surface-muted px-1.5 py-px font-mono text-3xs text-ink-quaternary">
                  {server.name}
                </code>
              ) : null}
            </div>
            <div className="mt-1 flex flex-wrap items-center gap-1.5">
              {authBadge}
              <StatusBadge
                tone={server.exposure === 'direct' ? 'blue' : 'gray'}
                label={t(`settings.mcp.exposure.${server.exposure}`)}
              />
            </div>
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-2.5">
          <Toggle
            checked={server.enabled}
            disabled={busy === `enable:${server.name}`}
            onChange={(next) => void onSetEnabled(server.name, next)}
            label={`${server.name}: ${t('settings.mcp.enabled')}`}
          />
          <button
            type="button"
            onClick={onClose}
            aria-label={t('common.close')}
            className="rounded-lg p-1.5 text-ink-tertiary transition-colors hover:bg-surface-muted hover:text-ink"
          >
            <X className="size-4" />
          </button>
        </div>
      </header>

      <div className="space-y-5 overflow-y-auto px-5 py-4">
        {/* Connection & Credentials */}
        <section className="space-y-2.5">
          <h2 className="text-xs font-semibold tracking-wide text-ink-secondary">
            {t('settings.mcp.connectionSection')}
          </h2>

          <div className="space-y-3 rounded-xl border border-line bg-surface-muted/25 p-3.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <code className="min-w-0 flex-1 truncate rounded-md bg-surface px-2.5 py-1 font-mono text-xs text-ink-secondary ring-1 ring-line/70">
                {server.target}
              </code>
              {server.tools !== undefined ? (
                <span className="shrink-0 text-xs text-ink-tertiary tabular-nums">
                  {t('settings.mcp.counts', {
                    tools: server.tools,
                    resources: server.resources ?? 0,
                  })}
                </span>
              ) : null}
            </div>

            {server.error ? (
              <p className="rounded-lg border border-danger/25 bg-danger/5 px-3 py-2 text-xs text-danger">
                {server.error}
              </p>
            ) : null}

            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => void onTest(server.name)}
                  disabled={busy === `test:${server.name}`}
                  className={buttonClass.secondary}
                >
                  {busy === `test:${server.name}` ? (
                    <Loader2 className="size-3.5 animate-spin" />
                  ) : (
                    <Plug className="size-3.5" />
                  )}
                  {t('settings.mcp.test')}
                </button>

                {isOAuthServer ? (
                  <button
                    type="button"
                    onClick={() =>
                      void (server.authStatus === 'signed-in'
                        ? onSignOut(server.name)
                        : onSignIn(server.name))
                    }
                    disabled={busy === `auth:${server.name}`}
                    className={
                      server.authStatus === 'needs-reauth'
                        ? buttonClass.primary
                        : buttonClass.secondary
                    }
                  >
                    {busy === `auth:${server.name}` ? (
                      <Loader2 className="size-3.5 animate-spin" />
                    ) : server.authStatus === 'signed-in' ? (
                      <LogOut className="size-3.5" />
                    ) : server.authStatus === 'needs-reauth' ? (
                      <Link2 className="size-3.5" />
                    ) : (
                      <KeyRound className="size-3.5" />
                    )}
                    {server.authStatus === 'signed-in'
                      ? t('settings.mcp.signOut')
                      : server.authStatus === 'needs-reauth'
                        ? t('settings.mcp.reconnectOAuth')
                        : t('settings.mcp.signIn')}
                  </button>
                ) : null}

                {preset && preset.auth.kind === 'secret' && onOpenSecretSetup ? (
                  <button
                    type="button"
                    onClick={() => {
                      onClose();
                      onOpenSecretSetup(preset);
                    }}
                    className={
                      server.authStatus === 'secret-missing'
                        ? buttonClass.primary
                        : buttonClass.secondary
                    }
                  >
                    <KeyRound className="size-3.5" />
                    {server.authStatus === 'secret-missing'
                      ? t('settings.mcp.configureKey')
                      : t('settings.mcp.updateKey')}
                  </button>
                ) : null}
              </div>

              {preset ? (
                <a
                  href={preset.docsUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  onClick={(event) => openExternalLink(event, preset.docsUrl)}
                  className="inline-flex items-center gap-1 text-xs text-ink-tertiary transition-colors hover:text-ink"
                >
                  <span>{t('settings.mcp.officialDocs')}</span>
                  <ExternalLink className="size-3" aria-hidden="true" />
                </a>
              ) : null}
            </div>
          </div>
        </section>

        {/* Approval & Tool Policies */}
        <section className="space-y-2.5">
          <h2 className="text-xs font-semibold tracking-wide text-ink-secondary">
            {t('settings.mcp.policySection')}
          </h2>

          <div className="overflow-hidden rounded-xl border border-line bg-surface">
            <div className="flex items-center justify-between gap-4 px-4 py-3">
              <div className="min-w-0">
                <div className="text-sm font-medium text-ink">
                  {server.autoApprove
                    ? t('settings.mcp.autoApproveOn')
                    : t('settings.mcp.autoApproveOff')}
                </div>
                <p className="mt-0.5 text-xs leading-relaxed text-ink-tertiary">
                  {t('settings.mcp.autoApproveHint')}
                </p>
              </div>
              <Toggle
                checked={server.autoApprove}
                disabled={busy === `approval:${server.name}`}
                onChange={(next) => void onSetAutoApprove(server.name, next)}
                label={`${server.name}: ${t('settings.mcp.autoApprove')}`}
              />
            </div>

            {preset?.approvalToolPatterns && preset.approvalToolPatterns.length > 0 ? (
              <div className="flex items-center gap-2 border-t border-line/70 bg-warning/6 px-4 py-2 text-xs text-warning">
                <ShieldCheck className="size-3.5 shrink-0" aria-hidden="true" />
                <span>{t('settings.mcp.transactionGuardHint')}</span>
              </div>
            ) : null}

            <div className="border-t border-line bg-surface-muted/25 px-4 py-3">
              <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
                <span className="text-3xs font-semibold tracking-[0.06em] text-ink-tertiary uppercase">
                  {t('settings.mcp.highImpactTools')}
                </span>
                <div className="flex items-center gap-1.5">
                  {tools && tools.length > 0 ? (
                    <>
                      <button
                        type="button"
                        className={buttonClass.secondary}
                        onClick={() => void onBulkToolApproval(server, true)}
                        disabled={busy === `bulk:${server.name}`}
                      >
                        {t('settings.mcp.allAutoApprove')}
                      </button>
                      <button
                        type="button"
                        className={buttonClass.secondary}
                        onClick={() => void onBulkToolApproval(server, false)}
                        disabled={busy === `bulk:${server.name}`}
                      >
                        {t('settings.mcp.allRequireApproval')}
                      </button>
                    </>
                  ) : null}
                  <button
                    type="button"
                    className={buttonClass.icon}
                    onClick={() => void onLoadTools(server.name)}
                    disabled={busy === `tools:${server.name}`}
                    aria-label={t('attention.refresh')}
                    title={t('settings.mcp.loadTools')}
                  >
                    <RotateCw
                      className={cn(
                        'size-3.5',
                        busy === `tools:${server.name}` && 'animate-spin',
                      )}
                    />
                  </button>
                </div>
              </div>

              {toolsError ? (
                <div className="text-xs text-danger">{toolsError}</div>
              ) : busy === `tools:${server.name}` && !tools ? (
                <div className="flex items-center gap-2 py-2 text-xs text-ink-tertiary">
                  <Loader2 className="size-3.5 animate-spin" />
                  <span>{t('settings.mcp.loadTools')}…</span>
                </div>
              ) : tools && tools.length === 0 ? (
                <div className="text-xs text-ink-tertiary">
                  {t('settings.mcp.noHighImpactTools')}
                </div>
              ) : tools && tools.length > 0 ? (
                <div className="max-h-56 space-y-1.5 overflow-y-auto pr-0.5">
                  {tools.map((tool) => (
                    <div
                      key={tool.name}
                      className="flex items-center justify-between gap-3 rounded-lg border border-line bg-surface px-3 py-2"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="truncate text-xs font-medium text-ink">
                          {tool.title ?? tool.name}
                        </div>
                        <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-3xs text-ink-quaternary">
                          <code className="truncate font-mono">{tool.name}</code>
                          {tool.risk.map((risk) => (
                            <span
                              key={risk}
                              className="rounded border border-warning/35 bg-warning/10 px-1.5 py-px text-warning"
                            >
                              {t(`settings.mcp.risk.${risk}`)}
                            </span>
                          ))}
                          {tool.overridden ? (
                            <span>{t('settings.mcp.customOverride')}</span>
                          ) : null}
                        </div>
                      </div>
                      <Toggle
                        checked={tool.autoApprove}
                        disabled={busy === `tool:${server.name}:${tool.name}`}
                        onChange={(next) => void onSetToolAutoApprove(server.name, tool, next)}
                        label={`${tool.name}: ${t('settings.mcp.autoApprove')}`}
                      />
                    </div>
                  ))}
                </div>
              ) : (
                <button
                  type="button"
                  className={buttonClass.secondary}
                  onClick={() => void onLoadTools(server.name)}
                >
                  {t('settings.mcp.loadTools')}
                </button>
              )}
            </div>
          </div>
        </section>
      </div>

      <footer className="flex flex-wrap items-center justify-between gap-3 border-t border-line bg-surface-muted/30 px-5 py-3.5">
        <div className="flex items-center gap-2">
          {confirmingRemove ? (
            <>
              <button
                type="button"
                onClick={() => void handleConfirmRemove()}
                disabled={busy === `remove:${server.name}`}
                className={buttonClass.danger}
              >
                {busy === `remove:${server.name}` ? (
                  <Loader2 className="size-3.5 animate-spin" />
                ) : (
                  <Trash2 className="size-3.5" />
                )}
                {t('settings.mcp.confirmRemove')}
              </button>
              <button
                type="button"
                onClick={() => setConfirmingRemove(false)}
                className={buttonClass.secondary}
              >
                {t('common.cancel')}
              </button>
              <span className="hidden text-2xs text-ink-tertiary sm:inline">
                {t('settings.mcp.removeConfirmHint')}
              </span>
            </>
          ) : (
            <button
              type="button"
              onClick={() => setConfirmingRemove(true)}
              disabled={busy === `remove:${server.name}`}
              className="inline-flex h-[30px] items-center gap-1.5 rounded-md px-2.5 text-xs font-medium text-ink-tertiary transition-colors hover:bg-danger/10 hover:text-danger"
            >
              <Trash2 className="size-3.5" />
              {t('settings.mcp.removeService')}
            </button>
          )}
        </div>

        <button type="button" onClick={onClose} className={buttonClass.secondary}>
          {t('settings.mcp.done')}
        </button>
      </footer>
    </McpModalDialog>
  );
}

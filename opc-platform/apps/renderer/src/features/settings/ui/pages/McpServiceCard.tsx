import type { MouseEvent } from 'react';
import {
  ExternalLink,
  KeyRound,
  Link2,
  Loader2,
  Play,
  Settings2,
  ShieldCheck,
} from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type { McpServerView } from '@opc/shared/ipc';
import {
  getPresetTarget,
  getPresetTransport,
  isCommunityPreset,
  type McpConnectorCategory,
  type McpConnectorPreset,
} from '@opc/shared/mcpCatalog';
import { cn } from '@/shared/lib/cn';
import { buttonClass, Toggle } from '../kit';
import { McpConnectorIcon } from './McpConnectorIcon';

export interface UnifiedMcpService {
  key: string;
  preset?: McpConnectorPreset;
  server?: McpServerView;
  title: string;
  summary: string;
  category: McpConnectorCategory | 'custom';
  authKind: 'oauth' | 'secret' | 'none';
  installed: boolean;
  healthy: boolean;
  needsAttention: boolean;
}

function openExternalLink(event: MouseEvent<HTMLAnchorElement>, href: string): void {
  const openExternal = window.opc?.app?.openExternal;
  if (!openExternal) return;
  event.preventDefault();
  void openExternal(href);
}

interface McpServiceCardProps {
  item: UnifiedMcpService;
  busy: string | null;
  busyPresetId: string | null;
  activeLoginServer: string | null;
  onToggleEnabled: (name: string, next: boolean) => Promise<void>;
  onConnectOAuth: (preset: McpConnectorPreset) => Promise<void>;
  onConnectDirect: (preset: McpConnectorPreset) => Promise<void>;
  onCancelLogin: (serverName: string) => Promise<void>;
  onSignIn: (serverName: string) => Promise<void>;
  onOpenSecretSetup: (preset: McpConnectorPreset) => void;
  onOpenManage: (serverName: string) => void;
}

export function McpServiceCard({
  item,
  busy,
  busyPresetId,
  activeLoginServer,
  onToggleEnabled,
  onConnectOAuth,
  onConnectDirect,
  onCancelLogin,
  onSignIn,
  onOpenSecretSetup,
  onOpenManage,
}: McpServiceCardProps) {
  const { t } = useTranslation();
  const { preset, server } = item;
  const isCommunity = isCommunityPreset(preset);
  const presetTransport = getPresetTransport(preset);
  const isDirectBusy = preset !== undefined && preset.auth.kind === 'none' && busyPresetId === preset.id;

  const isAuthBusy =
    (preset !== undefined && preset.auth.kind === 'oauth' && busyPresetId === preset.id) ||
    (preset !== undefined && activeLoginServer === preset.serverName) ||
    (server !== undefined &&
      (activeLoginServer === server.name || busy === `auth:${server.name}`));

  const statusMeta = (() => {
    if (!server) {
      const authLabel =
        item.authKind === 'oauth'
          ? t('settings.mcp.authTypeOAuth')
          : item.authKind === 'secret'
            ? t('settings.mcp.authTypeKey')
            : presetTransport === 'stdio'
              ? t('settings.mcp.localStdioService')
              : t('settings.mcp.cloudPublicService');
      return {
        dotClass: null as string | null,
        textClass: 'text-ink-quaternary',
        parts: preset?.region === 'cn' ? [authLabel, t('settings.mcp.badgeCn')] : [authLabel],
      };
    }

    if (!server.enabled) {
      return {
        dotClass: 'bg-ink-quaternary',
        textClass: 'text-ink-tertiary',
        parts: [
          t('settings.mcp.disabled'),
          ...(server.tools !== undefined
            ? [t('settings.mcp.toolsCount', { count: server.tools })]
            : []),
        ],
      };
    }

    if (server.authStatus === 'needs-reauth') {
      return {
        dotClass: 'bg-warning',
        textClass: 'text-warning',
        parts: [t('settings.mcp.needsReauth')],
      };
    }

    if (server.authStatus === 'signed-out') {
      return {
        dotClass: 'bg-warning',
        textClass: 'text-warning',
        parts: [t('settings.mcp.signedOut')],
      };
    }

    if (server.authStatus === 'secret-missing') {
      return {
        dotClass: 'bg-danger',
        textClass: 'text-danger',
        parts: [t('settings.mcp.secretMissing')],
      };
    }

    const secondaryPart =
      server.tools !== undefined
        ? t('settings.mcp.toolsCount', { count: server.tools })
        : !preset
          ? server.transport === 'stdio'
            ? 'stdio'
            : 'Streamable HTTP'
          : undefined;

    return {
      dotClass: 'bg-success',
      textClass: 'text-success',
      parts: [t('settings.mcp.connected'), ...(secondaryPart ? [secondaryPart] : [])],
    };
  })();

  const hasGuard = Boolean(preset?.approvalToolPatterns && preset.approvalToolPatterns.length > 0);
  const testId = preset ? `mcp-preset-${preset.id}` : `mcp-custom-${server?.name ?? item.key}`;

  return (
    <article
      data-testid={testId}
      className={cn(
        'group flex flex-col justify-between rounded-2xl border p-4 transition-all duration-150',
        server
          ? item.needsAttention
            ? 'border-warning/35 bg-surface shadow-[0_1px_2px_rgba(0,0,0,0.03)] hover:border-warning/55'
            : server.enabled
              ? 'border-line bg-surface shadow-[0_1px_2px_rgba(0,0,0,0.03)] hover:border-line-strong hover:shadow-[0_6px_18px_-6px_rgba(0,0,0,0.08)]'
              : 'border-line/75 bg-surface/65 hover:border-line-strong hover:bg-surface'
          : 'border-line/85 bg-surface hover:border-line-strong hover:shadow-[0_6px_18px_-6px_rgba(0,0,0,0.06)]',
      )}
    >
      <div>
        <div className="flex items-start justify-between gap-3">
          <div className="flex min-w-0 flex-1 items-center gap-3">
            <McpConnectorIcon
              iconId={preset?.iconId}
              serverName={server?.name ?? preset?.serverName}
              target={server?.target ?? getPresetTarget(preset)}
              transport={server?.transport ?? presetTransport}
              active={server ? server.enabled : true}
              size="md"
            />
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-1.5">
                <h3 className="truncate text-[14px] font-semibold tracking-[-0.01em] text-ink">
                  {item.title}
                </h3>
                {!preset && server ? (
                  <span className="shrink-0 rounded-md bg-surface-muted px-1.5 py-0.5 text-[10px] leading-none font-medium text-ink-tertiary">
                    {t('settings.mcp.authTypeCustom')}
                  </span>
                ) : isCommunity ? (
                  <span className="shrink-0 rounded-md bg-surface-muted px-1.5 py-0.5 text-[10px] leading-none font-medium text-ink-tertiary">
                    {t('settings.mcp.badgeCommunity')}
                  </span>
                ) : null}
              </div>

              <div className="mt-0.5 flex items-center gap-1.5 text-[11.5px] leading-snug">
                {statusMeta.dotClass ? (
                  <span
                    aria-hidden="true"
                    className={cn('size-1.5 shrink-0 rounded-full', statusMeta.dotClass)}
                  />
                ) : null}
                <span className={cn('truncate font-medium', statusMeta.textClass)}>
                  {statusMeta.parts[0]}
                </span>
                {statusMeta.parts.slice(1).map((part) => (
                  <span key={part} className="truncate text-ink-quaternary">
                    <span aria-hidden="true" className="mr-1.5">
                      ·
                    </span>
                    {part}
                  </span>
                ))}
              </div>
            </div>
          </div>

          {server ? (
            <Toggle
              checked={server.enabled}
              disabled={busy === `enable:${server.name}`}
              onChange={(next) => void onToggleEnabled(server.name, next)}
              label={`${item.title}: ${t('settings.mcp.enabled')}`}
            />
          ) : null}
        </div>

        <p className="mt-2.5 line-clamp-2 text-[12.5px] leading-[1.55] text-ink-tertiary">
          {item.summary}
        </p>

        {server?.error ? (
          <p className="mt-1.5 line-clamp-1 text-xs text-danger" title={server.error}>
            {server.error}
          </p>
        ) : null}
      </div>

      <footer className="mt-3.5 flex items-center justify-between gap-2 border-t border-line/60 pt-2.5">
        <div className="flex min-w-0 items-center gap-2.5 text-xs text-ink-quaternary">
          {preset ? (
            <>
              <a
                href={preset.docsUrl}
                target="_blank"
                rel="noopener noreferrer"
                onClick={(event) => openExternalLink(event, preset.docsUrl)}
                className="inline-flex shrink-0 items-center gap-1 text-ink-tertiary transition-colors hover:text-ink"
              >
                <span>
                  {isCommunity ? t('settings.mcp.openSourceRepo') : t('settings.mcp.officialDocs')}
                </span>
                <ExternalLink className="size-3" aria-hidden="true" />
              </a>
              {hasGuard ? (
                <span
                  title={t('settings.mcp.transactionGuardHint')}
                  className="inline-flex min-w-0 items-center gap-1 truncate text-[11px] text-ink-quaternary"
                >
                  <ShieldCheck className="size-3 shrink-0 text-warning" aria-hidden="true" />
                  <span className="truncate">{t('settings.mcp.guardShort')}</span>
                </span>
              ) : null}
            </>
          ) : server ? (
            <code
              title={server.target}
              className="min-w-0 truncate font-mono text-[11px] text-ink-quaternary"
            >
              {server.target}
            </code>
          ) : null}
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          {server ? (
            <>
              {isAuthBusy ? (
                <button
                  type="button"
                  onClick={() => void onCancelLogin(server.name)}
                  className={buttonClass.secondary}
                >
                  <Loader2 className="size-3.5 animate-spin" aria-hidden="true" />
                  {t('settings.mcp.cancelAuth')}
                </button>
              ) : server.authStatus === 'needs-reauth' || server.authStatus === 'signed-out' ? (
                <button
                  type="button"
                  onClick={() => void onSignIn(server.name)}
                  className={buttonClass.primary}
                >
                  <Link2 className="size-3.5" aria-hidden="true" />
                  {server.authStatus === 'needs-reauth'
                    ? t('settings.mcp.reconnectOAuth')
                    : t('settings.mcp.signIn')}
                </button>
              ) : server.authStatus === 'secret-missing' && preset ? (
                <button
                  type="button"
                  onClick={() => onOpenSecretSetup(preset)}
                  className={buttonClass.primary}
                >
                  <KeyRound className="size-3.5" aria-hidden="true" />
                  {t('settings.mcp.configureKey')}
                </button>
              ) : null}

              <button
                type="button"
                onClick={() => onOpenManage(server.name)}
                className={buttonClass.secondary}
              >
                <Settings2 className="size-3.5 text-ink-tertiary" aria-hidden="true" />
                {t('settings.mcp.manage')}
              </button>
            </>
          ) : preset?.auth.kind === 'oauth' ? (
            isAuthBusy ? (
              <button
                type="button"
                onClick={() => void onCancelLogin(preset.serverName)}
                className={buttonClass.secondary}
              >
                <Loader2 className="size-3.5 animate-spin" aria-hidden="true" />
                {t('settings.mcp.cancelAuth')}
              </button>
            ) : (
              <button
                type="button"
                onClick={() => void onConnectOAuth(preset)}
                className={cn(
                  buttonClass.secondary,
                  'hover:border-accent/50 hover:text-accent-ink',
                )}
              >
                <Link2 className="size-3.5" aria-hidden="true" />
                {t('settings.mcp.connectShort')}
              </button>
            )
          ) : preset?.auth.kind === 'secret' ? (
            <button
              type="button"
              onClick={() => onOpenSecretSetup(preset)}
              className={cn(
                buttonClass.secondary,
                'hover:border-accent/50 hover:text-accent-ink',
              )}
            >
              <KeyRound className="size-3.5" aria-hidden="true" />
              {t('settings.mcp.configureKey')}
            </button>
          ) : preset?.auth.kind === 'none' ? (
            <button
              type="button"
              disabled={isDirectBusy}
              aria-busy={isDirectBusy}
              onClick={() => void onConnectDirect(preset)}
              className={cn(
                buttonClass.secondary,
                !isDirectBusy && 'hover:border-accent/50 hover:text-accent-ink',
              )}
            >
              {isDirectBusy ? (
                <Loader2
                  className="size-3.5 animate-spin motion-reduce:animate-[spin_6s_linear_infinite]"
                  aria-hidden="true"
                />
              ) : (
                <Play className="size-3.5" aria-hidden="true" />
              )}
              {isDirectBusy
                ? presetTransport === 'stdio'
                  ? t('settings.mcp.startingDirect')
                  : t('settings.mcp.connectingDirect')
                : t('settings.mcp.enableDirect')}
            </button>
          ) : null}
        </div>
      </footer>
    </article>
  );
}

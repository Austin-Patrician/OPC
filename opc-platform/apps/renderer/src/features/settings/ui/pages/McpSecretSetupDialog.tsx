import { useEffect, useId, useState, type MouseEvent } from 'react';
import { ExternalLink, Loader2, ShieldCheck, X } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type { McpServerView } from '@opc/shared/ipc';
import type { McpConnectorPreset } from '@opc/shared/mcpCatalog';
import { buttonClass, SecretField } from '../kit';
import { McpConnectorIcon } from './McpConnectorIcon';
import { McpModalDialog } from './McpModalDialog';

function openExternalLink(event: MouseEvent<HTMLAnchorElement>, href: string): void {
  const openExternal = window.opc?.app?.openExternal;
  if (!openExternal) return;
  event.preventDefault();
  void openExternal(href);
}

interface McpSecretSetupDialogProps {
  preset: McpConnectorPreset | null;
  server?: McpServerView;
  busy: boolean;
  onClose: () => void;
  onSubmit: (preset: McpConnectorPreset, secretValue: string) => Promise<boolean>;
}

export function McpSecretSetupDialog({
  preset,
  server,
  busy,
  onClose,
  onSubmit,
}: McpSecretSetupDialogProps) {
  const { t, i18n } = useTranslation();
  const isZh = i18n.language.toLowerCase().startsWith('zh');
  const titleId = useId();
  const [secretValue, setSecretValue] = useState('');

  useEffect(() => {
    setSecretValue('');
  }, [preset?.id]);

  if (!preset || preset.auth.kind !== 'secret') return null;

  const auth = preset.auth;
  const title = isZh ? preset.nameZh : preset.nameEn;
  const secretLabel = isZh ? auth.secretLabelZh : auth.secretLabelEn;
  const guideSteps = isZh ? auth.guideStepsZh : auth.guideStepsEn;
  const alreadyConfigured = server?.authStatus === 'secret-configured';

  const handleSave = async () => {
    const trimmed = secretValue.trim();
    if (!trimmed && !alreadyConfigured) return;
    const ok = await onSubmit(preset, trimmed);
    if (ok) {
      setSecretValue('');
      onClose();
    }
  };

  return (
    <McpModalDialog open={Boolean(preset)} labelledBy={titleId} onClose={onClose}>
      <header className="flex items-center justify-between gap-3 border-b border-line px-5 py-4">
        <div className="flex min-w-0 items-center gap-3">
          <McpConnectorIcon iconId={preset.iconId} size="md" />
          <div className="min-w-0">
            <h1 id={titleId} className="truncate text-base-plus font-semibold text-ink">
              {title}
            </h1>
            <p className="mt-0.5 truncate text-xs text-ink-tertiary">
              {t('settings.mcp.secretDialogDesc')}
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label={t('common.close')}
          className="rounded-lg p-1.5 text-ink-tertiary transition-colors hover:bg-surface-muted hover:text-ink"
        >
          <X className="size-4" />
        </button>
      </header>

      <div className="space-y-4 overflow-y-auto px-5 py-4">
        <div className="space-y-2">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-medium text-ink">{secretLabel}</span>
            <a
              href={auth.consoleUrl}
              target="_blank"
              rel="noopener noreferrer"
              onClick={(event) => openExternalLink(event, auth.consoleUrl)}
              className="inline-flex items-center gap-1 text-xs font-medium text-accent-ink hover:underline"
            >
              <span>{t('settings.mcp.openOfficialConsole')}</span>
              <ExternalLink className="size-3" aria-hidden="true" />
            </a>
          </div>

          <SecretField
            ariaLabel={secretLabel}
            value={secretValue}
            onChange={setSecretValue}
            placeholder={auth.secretPlaceholder}
            autoFocus
            onKeyDown={(event) => {
              if (event.key === 'Enter') {
                event.preventDefault();
                void handleSave();
              }
            }}
          />
        </div>

        <ol className="space-y-2 rounded-xl border border-line/80 bg-surface-muted/35 p-3.5 text-xs leading-relaxed text-ink-secondary">
          {guideSteps.map((step, index) => (
            <li key={step} className="flex items-start gap-2.5">
              <span className="mt-0.5 inline-flex size-4 shrink-0 items-center justify-center rounded-full bg-surface text-[10px] font-semibold text-ink-secondary ring-1 ring-line">
                {index + 1}
              </span>
              <span>{step}</span>
            </li>
          ))}
        </ol>

        {preset.approvalToolPatterns && preset.approvalToolPatterns.length > 0 ? (
          <div className="flex items-start gap-2 rounded-xl border border-warning/25 bg-warning/8 px-3.5 py-2.5 text-xs leading-relaxed text-warning">
            <ShieldCheck className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
            <span>{t('settings.mcp.transactionGuardHint')}</span>
          </div>
        ) : null}
      </div>

      <footer className="flex items-center justify-between gap-3 border-t border-line bg-surface-muted/30 px-5 py-3.5">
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

        <div className="flex items-center gap-2">
          <button type="button" onClick={onClose} className={buttonClass.secondary}>
            {t('common.cancel')}
          </button>
          <button
            type="button"
            disabled={busy || (!secretValue.trim() && !alreadyConfigured)}
            onClick={() => void handleSave()}
            className={buttonClass.primary}
          >
            {busy ? <Loader2 className="size-3.5 animate-spin" /> : null}
            {t('settings.mcp.saveAndTest')}
          </button>
        </div>
      </footer>
    </McpModalDialog>
  );
}

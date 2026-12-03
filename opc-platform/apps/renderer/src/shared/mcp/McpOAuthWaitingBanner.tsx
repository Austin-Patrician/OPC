import { useState } from 'react';
import { Loader2 } from 'lucide-react';
import { useTranslation } from 'react-i18next';

const PRIMARY_BTN =
  'inline-flex h-[30px] shrink-0 items-center justify-center gap-1.5 rounded-md bg-accent px-3 text-sm-plus font-medium whitespace-nowrap text-white transition-colors hover:bg-accent-hover disabled:cursor-not-allowed disabled:opacity-60';
const SECONDARY_BTN =
  'inline-flex h-[30px] shrink-0 items-center justify-center gap-1.5 rounded-md border border-line bg-surface px-3 text-sm-plus whitespace-nowrap text-ink transition-colors hover:border-line-strong disabled:cursor-not-allowed disabled:opacity-60';

interface McpOAuthWaitingBannerProps {
  serverLabel: string;
  onCancel: () => void | Promise<void>;
  onSubmitCallback: (redirectUrl: string) => Promise<boolean>;
}

/**
 * Shared banner shown while an OAuth 2.1 flow is waiting for the browser callback,
 * including manual redirect URL fallback when OS deep-link handoff is blocked.
 */
export function McpOAuthWaitingBanner({
  serverLabel,
  onCancel,
  onSubmitCallback,
}: McpOAuthWaitingBannerProps) {
  const { t } = useTranslation();
  const [showManual, setShowManual] = useState(false);
  const [manualUrl, setManualUrl] = useState('');

  const submit = async () => {
    const trimmed = manualUrl.trim();
    if (!trimmed) return;
    const ok = await onSubmitCallback(trimmed);
    if (ok) {
      setManualUrl('');
      setShowManual(false);
    }
  };

  return (
    <div className="space-y-2.5 rounded-xl border border-accent/30 bg-accent-soft/40 px-4 py-3 text-xs">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-ink">
          <Loader2 className="size-3.5 animate-spin text-accent-ink" />
          <span>{t('settings.mcp.waitingBrowserAuth', { name: serverLabel })}</span>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setShowManual((v) => !v)}
            className={SECONDARY_BTN}
          >
            {t('settings.mcp.manualCallbackToggle')}
          </button>
          <button
            type="button"
            onClick={() => void onCancel()}
            className={SECONDARY_BTN}
          >
            {t('settings.mcp.cancelAuth')}
          </button>
        </div>
      </div>

      {showManual ? (
        <div className="flex flex-wrap items-center gap-2 pt-1">
          <input
            value={manualUrl}
            onChange={(e) => setManualUrl(e.target.value)}
            placeholder="http://127.0.0.1:.../callback?code=...&state=..."
            className="h-8 min-w-[16rem] flex-1 rounded-lg border border-line bg-surface px-2.5 font-mono text-xs text-ink outline-none focus:border-accent"
          />
          <button
            type="button"
            disabled={!manualUrl.trim()}
            onClick={() => void submit()}
            className={PRIMARY_BTN}
          >
            {t('settings.mcp.manualCallbackSubmit')}
          </button>
        </div>
      ) : null}
    </div>
  );
}

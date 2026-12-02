import { useEffect, useId, useState, type MouseEvent } from 'react';
import { ExternalLink, KeyRound, Loader2, LogOut, ShieldCheck } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type { AuthPromptRequest } from '@opc/shared/ipc';
import { Select } from '@/shared/ui/Select';
import { cn } from '@/shared/lib/cn';
import { buttonClass } from '../kit';

function openExternalLink(event: MouseEvent<HTMLAnchorElement>, href: string): void {
  const openExternal = window.opc?.app?.openExternal;
  if (!openExternal) return;
  event.preventDefault();
  void openExternal(href);
}

/**
 * OAuth login panel for one LLM provider.
 *
 * pi owns the provider protocol (PKCE, loopback callback server, device codes,
 * token refresh); this component surfaces progress, handles interactive prompts
 * inline without blocking the rest of the settings window, and triggers a
 * provider list reload when credentials change.
 */
export function AuthLoginPanel({
  providerId,
  onAuthChanged,
}: {
  providerId: string;
  onAuthChanged?: () => void | Promise<void>;
}) {
  const { t } = useTranslation();
  const promptInputId = useId();
  const promptHintId = useId();
  const radioGroupName = useId();

  const [promptRequest, setPromptRequest] = useState<AuthPromptRequest | null>(null);
  const [answer, setAnswer] = useState('');
  const [promptError, setPromptError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<{ ok: boolean; text: string } | null>(null);
  const [notice, setNotice] = useState<{ text: string; url?: string } | null>(null);
  const [loggedIn, setLoggedIn] = useState(false);

  useEffect(() => {
    let alive = true;
    setPromptRequest(null);
    setAnswer('');
    setPromptError(null);
    setBusy(false);
    setFeedback(null);
    setNotice(null);
    setLoggedIn(false);

    const bridge = window.opc?.auth;
    if (!bridge) return undefined;

    const offPrompt = bridge.onPrompt((request) => {
      if (request.providerId !== providerId) return;
      setPromptRequest(request);
      setPromptError(null);
      setAnswer(request.kind === 'select' ? (request.options?.[0]?.id ?? '') : '');
    });
    const offDismiss = bridge.onPromptDismiss?.((promptId) => {
      setPromptRequest((current) => (current?.id === promptId ? null : current));
    });
    const offNotify = bridge.onNotify((event) => {
      if (event.providerId && event.providerId !== providerId) return;
      setNotice({ text: event.text, url: event.url });
    });

    void bridge.status().then((items) => {
      if (alive) {
        setLoggedIn(items.some((entry) => entry.providerId === providerId));
      }
    });

    return () => {
      alive = false;
      offPrompt();
      offDismiss?.();
      offNotify();
    };
  }, [providerId]);

  const runOAuth = async () => {
    const bridge = window.opc?.auth;
    if (!bridge) return;
    setBusy(true);
    setFeedback(null);
    setNotice(null);
    setPromptRequest(null);
    setPromptError(null);
    try {
      const result = await bridge.login(providerId, 'oauth');
      setFeedback({ ok: result.ok, text: result.message });
      if (result.ok) {
        setLoggedIn(true);
        setNotice(null);
        await onAuthChanged?.();
      }
    } finally {
      setBusy(false);
      setPromptRequest(null);
      setPromptError(null);
    }
  };

  const cancelLogin = async () => {
    await window.opc?.auth?.cancel(providerId);
    setPromptRequest(null);
    setPromptError(null);
  };

  const logout = async () => {
    const bridge = window.opc?.auth;
    if (!bridge) return;
    setBusy(true);
    try {
      const result = await bridge.logout(providerId);
      setLoggedIn(false);
      setNotice(null);
      setFeedback({ ok: result.ok, text: result.ok ? t('settings.auth.loggedOut') : result.message });
      await onAuthChanged?.();
    } finally {
      setBusy(false);
    }
  };

  const submitPrompt = (request: AuthPromptRequest) => {
    if (request.kind === 'select' && !answer) {
      setPromptError(t('settings.auth.selectRequired'));
      return;
    }
    if ((request.kind === 'manual_code' || request.kind === 'secret') && !answer.trim()) {
      return;
    }
    setPromptError(null);
    void window.opc?.auth?.answer(request.id, answer);
    setPromptRequest(null);
  };

  const useRadioOptions =
    promptRequest?.kind === 'select' &&
    Boolean(promptRequest.options && promptRequest.options.length >= 2 && promptRequest.options.length <= 5);

  return (
    <div className="rounded-lg border border-line px-3 py-2.5">
      <div className="flex items-center justify-between gap-2">
        <span className="flex items-center gap-1.5 text-sm font-medium text-ink-secondary">
          <ShieldCheck className="size-3.5 text-ink-tertiary" aria-hidden="true" />
          {t('settings.auth.title')}
        </span>
        {loggedIn ? (
          <span className="text-2xs font-medium text-success">{t('settings.auth.loggedIn')}</span>
        ) : null}
      </div>

      <div className="mt-2 flex flex-wrap gap-2">
        <button
          type="button"
          disabled={busy}
          aria-busy={busy}
          onClick={() => void runOAuth()}
          className={buttonClass.primary}
        >
          {busy ? (
            <Loader2
              className="size-3.5 animate-spin motion-reduce:animate-[spin_6s_linear_infinite]"
              aria-hidden="true"
            />
          ) : (
            <KeyRound className="size-3.5" aria-hidden="true" />
          )}
          {busy ? t('settings.auth.working') : t('settings.auth.oauth')}
        </button>

        {busy ? (
          <button
            type="button"
            onClick={() => void cancelLogin()}
            className={buttonClass.secondary}
          >
            {t('settings.auth.cancel')}
          </button>
        ) : loggedIn ? (
          <button
            type="button"
            onClick={() => void logout()}
            className={buttonClass.danger}
          >
            <LogOut className="size-3.5" aria-hidden="true" />
            {t('settings.auth.logout')}
          </button>
        ) : null}
      </div>

      <p className="mt-1.5 text-2xs leading-relaxed text-ink-quaternary">{t('settings.auth.hint')}</p>

      {notice ? (
        <div className="mt-2 rounded-md border border-accent/25 bg-accent-soft/60 px-2.5 py-2 text-2xs leading-relaxed text-accent-ink">
          <p className="break-words">{notice.text}</p>
          {notice.url ? (
            <a
              href={notice.url}
              target="_blank"
              rel="noopener noreferrer"
              onClick={(event) => openExternalLink(event, notice.url!)}
              className="mt-1 inline-flex items-center gap-1 font-medium underline underline-offset-2"
            >
              <span>{t('settings.auth.openInBrowser')}</span>
              <ExternalLink className="size-3 shrink-0" aria-hidden="true" />
            </a>
          ) : null}
        </div>
      ) : null}

      {promptRequest ? (
        <form
          onSubmit={(event) => {
            event.preventDefault();
            submitPrompt(promptRequest);
          }}
          className="mt-2.5 space-y-2.5 rounded-lg border border-line bg-surface-muted/45 px-3 py-2.5"
        >
          {promptRequest.kind === 'select' && promptRequest.options ? (
            useRadioOptions ? (
              <fieldset className="space-y-1.5">
                <legend className="text-xs font-medium text-ink">{promptRequest.message}</legend>
                {promptRequest.options.map((option) => {
                  const optionId = `${promptInputId}-${option.id}`;
                  return (
                    <label
                      key={option.id}
                      htmlFor={optionId}
                      className={cn(
                        'flex cursor-pointer items-start gap-2 rounded-md border px-2.5 py-1.5 text-xs transition-colors',
                        answer === option.id
                          ? 'border-accent bg-surface text-ink'
                          : 'border-line bg-surface/60 text-ink-secondary hover:border-line-strong',
                      )}
                    >
                      <input
                        id={optionId}
                        type="radio"
                        name={radioGroupName}
                        value={option.id}
                        checked={answer === option.id}
                        onChange={() => {
                          setAnswer(option.id);
                          setPromptError(null);
                        }}
                        className="mt-0.5 accent-accent"
                      />
                      <span className="min-w-0">
                        <span className="block font-medium text-ink">{option.label}</span>
                        {option.description ? (
                          <span className="block text-2xs text-ink-tertiary">{option.description}</span>
                        ) : null}
                      </span>
                    </label>
                  );
                })}
              </fieldset>
            ) : (
              <div className="space-y-1">
                <label htmlFor={promptInputId} className="block text-xs font-medium text-ink">
                  {promptRequest.message}
                </label>
                <Select
                  ariaLabel={promptRequest.message}
                  value={answer}
                  onValueChange={(next) => {
                    setAnswer(next);
                    setPromptError(null);
                  }}
                  options={promptRequest.options.map((option) => ({
                    value: option.id,
                    label: option.label,
                  }))}
                />
              </div>
            )
          ) : (
            <div className="space-y-1">
              <label htmlFor={promptInputId} className="block text-xs font-medium text-ink">
                {promptRequest.message}
              </label>
              {promptRequest.kind === 'manual_code' ? (
                <p id={promptHintId} className="text-2xs leading-relaxed text-ink-tertiary">
                  {t('settings.auth.manualFallbackHint')}
                </p>
              ) : null}
              <input
                id={promptInputId}
                name="authAnswer"
                type={promptRequest.kind === 'secret' ? 'password' : 'text'}
                required={promptRequest.kind === 'manual_code' || promptRequest.kind === 'secret'}
                aria-describedby={promptRequest.kind === 'manual_code' ? promptHintId : undefined}
                value={answer}
                onChange={(event) => {
                  setAnswer(event.target.value);
                  setPromptError(null);
                }}
                placeholder={promptRequest.placeholder}
                autoCorrect="off"
                autoCapitalize="none"
                spellCheck={false}
                className="h-[30px] w-full rounded-md border border-line bg-surface px-2.5 font-mono text-xs text-ink outline-none focus-visible:border-accent"
              />
            </div>
          )}

          {promptError ? (
            <p role="alert" className="text-2xs text-danger">
              {promptError}
            </p>
          ) : null}

          <div className="flex justify-end gap-2">
            {promptRequest.kind !== 'manual_code' ? (
              <button
                type="button"
                onClick={() => {
                  void window.opc?.auth?.answer(promptRequest.id, null);
                  setPromptRequest(null);
                  setPromptError(null);
                }}
                className={buttonClass.secondary}
              >
                {t('common.cancel')}
              </button>
            ) : null}
            <button type="submit" className={buttonClass.primary}>
              {t('settings.auth.submit')}
            </button>
          </div>
        </form>
      ) : null}

      {feedback ? (
        <p
          role={feedback.ok ? 'status' : 'alert'}
          className={cn(
            'mt-2 text-2xs leading-relaxed',
            feedback.ok ? 'text-success' : 'text-danger',
          )}
        >
          {feedback.text}
        </p>
      ) : null}
    </div>
  );
}

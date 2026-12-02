import { useId, useState } from 'react';
import { ChevronDown, Code2, Loader2, Plus, Trash2, X } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type { McpServerDraft } from '@opc/shared/ipc';
import { cn } from '@/shared/lib/cn';
import { Select } from '@/shared/ui/Select';
import { buttonClass, Segmented, Toggle } from '../kit';
import { McpModalDialog } from './McpModalDialog';

type CustomTab = 'form' | 'json';

interface KvPair {
  key: string;
  value: string;
}

interface McpCustomServerModalProps {
  open: boolean;
  busy: boolean;
  onClose: () => void;
  onSave: (draft: McpServerDraft) => Promise<boolean>;
  onImportJson: (rawJson: string) => Promise<boolean>;
}

const JSON_PLACEHOLDER = `{
  "mcpServers": {
    "example-remote": {
      "url": "https://example.com/mcp",
      "description": "官方远程 MCP 服务"
    }
  }
}`;

export function McpCustomServerModal({
  open,
  busy,
  onClose,
  onSave,
  onImportJson,
}: McpCustomServerModalProps) {
  const { t } = useTranslation();
  const titleId = useId();
  const [tab, setTab] = useState<CustomTab>('form');

  const [name, setName] = useState('');
  const [transport, setTransport] = useState<'http' | 'stdio'>('http');
  const [target, setTarget] = useState('');
  const [description, setDescription] = useState('');
  const [exposure, setExposure] = useState<'deferred' | 'direct' | 'hidden'>('deferred');
  const [autoApprove, setAutoApprove] = useState(false);
  const [authMode, setAuthMode] = useState<'oauth' | 'secret' | 'none'>('oauth');
  const [headers, setHeaders] = useState<KvPair[]>([]);
  const [envVars, setEnvVars] = useState<KvPair[]>([]);
  const [cwd, setCwd] = useState('');
  const [showAdvancedOAuth, setShowAdvancedOAuth] = useState(false);
  const [oauthClientId, setOAuthClientId] = useState('');
  const [oauthClientSecret, setOAuthClientSecret] = useState('');
  const [oauthScope, setOAuthScope] = useState('');
  const [oauthCallbackPort, setOAuthCallbackPort] = useState('');
  const [oauthMetadataUrl, setOAuthMetadataUrl] = useState('');

  const [rawJson, setRawJson] = useState('');

  const handleSubmitForm = async () => {
    const cleanHeaders: Record<string, string> = {};
    const secrets: Record<string, string> = {};

    if (transport === 'http') {
      headers.forEach((pair, index) => {
        const k = pair.key.trim();
        const v = pair.value.trim();
        if (!k || !v) return;
        const sensitive = /auth|token|key|secret/i.test(k) && !/^\$\{[A-Za-z0-9_]+\}$/.test(v);
        if (sensitive) {
          const placeholderKey = `HEADER_${index + 1}_${k.replace(/[^A-Za-z0-9]/g, '_').toUpperCase()}`;
          secrets[placeholderKey] = v;
          cleanHeaders[k] = `\${${placeholderKey}}`;
        } else {
          cleanHeaders[k] = v;
        }
      });
    }

    const cleanEnv: Record<string, string> = {};
    if (transport === 'stdio') {
      envVars.forEach((pair) => {
        const k = pair.key.trim();
        const v = pair.value.trim();
        if (!k || !v) return;
        const sensitive = /key|token|secret|pass/i.test(k) && !/^\$\{[A-Za-z0-9_]+\}$/.test(v);
        if (sensitive) {
          const placeholderKey = `ENV_${k.replace(/[^A-Za-z0-9]/g, '_').toUpperCase()}`;
          secrets[placeholderKey] = v;
          cleanEnv[k] = `\${${placeholderKey}}`;
        } else {
          cleanEnv[k] = v;
        }
      });
    }

    const portNum = oauthCallbackPort.trim() ? Number(oauthCallbackPort.trim()) : undefined;
    const oauth =
      transport === 'http' &&
      authMode === 'oauth' &&
      (oauthClientId.trim() ||
        oauthClientSecret.trim() ||
        oauthScope.trim() ||
        (portNum && Number.isInteger(portNum)) ||
        oauthMetadataUrl.trim())
        ? {
            ...(oauthClientId.trim() ? { clientId: oauthClientId.trim() } : {}),
            ...(oauthClientSecret.trim() ? { clientSecret: oauthClientSecret.trim() } : {}),
            ...(oauthScope.trim() ? { scope: oauthScope.trim() } : {}),
            ...(portNum && Number.isInteger(portNum) ? { callbackPort: portNum } : {}),
            ...(oauthMetadataUrl.trim()
              ? { authServerMetadataUrl: oauthMetadataUrl.trim() }
              : {}),
          }
        : undefined;

    const draft: McpServerDraft = {
      name: name.trim(),
      transport,
      target: target.trim(),
      exposure,
      autoApprove,
      ...(description.trim() ? { description: description.trim() } : {}),
      ...(transport === 'http' ? { authMode } : {}),
      ...(Object.keys(cleanHeaders).length > 0 ? { headers: cleanHeaders } : {}),
      ...(Object.keys(cleanEnv).length > 0 ? { env: cleanEnv } : {}),
      ...(transport === 'stdio' && cwd.trim() ? { cwd: cwd.trim() } : {}),
      ...(Object.keys(secrets).length > 0 ? { secrets } : {}),
      ...(oauth ? { oauth } : {}),
    };

    const ok = await onSave(draft);
    if (ok) onClose();
  };

  const handleSubmitJson = async () => {
    const ok = await onImportJson(rawJson);
    if (ok) onClose();
  };

  const addPair = (setter: React.Dispatch<React.SetStateAction<KvPair[]>>) =>
    setter((prev) => [...prev, { key: '', value: '' }]);

  const updatePair = (
    setter: React.Dispatch<React.SetStateAction<KvPair[]>>,
    index: number,
    field: 'key' | 'value',
    value: string,
  ) =>
    setter((prev) => prev.map((row, idx) => (idx === index ? { ...row, [field]: value } : row)));

  const removePair = (setter: React.Dispatch<React.SetStateAction<KvPair[]>>, index: number) =>
    setter((prev) => prev.filter((_, idx) => idx !== index));

  return (
    <McpModalDialog
      open={open}
      labelledBy={titleId}
      onClose={onClose}
      maxWidthClass="w-[min(42rem,calc(100vw-2rem))]"
    >
      <header className="flex flex-wrap items-center justify-between gap-3 border-b border-line px-5 py-4">
        <div className="min-w-0">
          <h1 id={titleId} className="text-base-plus font-semibold text-ink">
            {t('settings.mcp.customTitle')}
          </h1>
          <p className="mt-0.5 text-xs text-ink-tertiary">{t('settings.mcp.customDesc')}</p>
        </div>

        <div className="flex items-center gap-2">
          <Segmented<CustomTab>
            label={t('settings.mcp.customModeLabel')}
            value={tab}
            onChange={setTab}
            options={[
              { value: 'form', label: t('settings.mcp.tabForm') },
              { value: 'json', label: t('settings.mcp.tabJson') },
            ]}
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

      {tab === 'form' ? (
        <>
          <div className="space-y-4 overflow-y-auto px-5 py-4">
            <div className="grid gap-3 sm:grid-cols-[11rem_9.5rem_1fr]">
              <label className="block text-xs text-ink-tertiary">
                {t('settings.mcp.name')}
                <input
                  value={name}
                  onChange={(event) => setName(event.target.value)}
                  placeholder="my-service"
                  autoFocus
                  className="mt-1 h-8 w-full rounded-lg border border-line bg-surface px-2.5 text-sm text-ink outline-none focus:border-accent"
                />
              </label>

              <label className="block text-xs text-ink-tertiary">
                {t('settings.mcp.transport')}
                <Select
                  ariaLabel={t('settings.mcp.transport')}
                  value={transport}
                  onValueChange={(value) => setTransport(value === 'stdio' ? 'stdio' : 'http')}
                  className="mt-1"
                  options={[
                    { value: 'http', label: 'Streamable HTTP' },
                    { value: 'stdio', label: 'stdio (本地命令)' },
                  ]}
                />
              </label>

              <label className="block text-xs text-ink-tertiary">
                {transport === 'stdio' ? t('settings.mcp.command') : t('settings.mcp.url')}
                <input
                  value={target}
                  onChange={(event) => setTarget(event.target.value)}
                  placeholder={
                    transport === 'stdio'
                      ? 'npx -y @modelcontextprotocol/server-filesystem .'
                      : 'https://example.com/mcp'
                  }
                  className="mt-1 h-8 w-full rounded-lg border border-line bg-surface px-2.5 font-mono text-xs text-ink outline-none focus:border-accent"
                />
              </label>

              <label className="block text-xs text-ink-tertiary sm:col-span-2">
                {t('settings.mcp.descriptionField')}
                <input
                  value={description}
                  onChange={(event) => setDescription(event.target.value)}
                  placeholder={t('settings.mcp.descriptionPlaceholder')}
                  className="mt-1 h-8 w-full rounded-lg border border-line bg-surface px-2.5 text-sm text-ink outline-none focus:border-accent"
                />
              </label>

              <label className="block text-xs text-ink-tertiary">
                {t('settings.mcp.exposureField')}
                <Select
                  ariaLabel={t('settings.mcp.exposureField')}
                  value={exposure}
                  onValueChange={(value) =>
                    setExposure(
                      value === 'direct' || value === 'hidden' ? value : 'deferred',
                    )
                  }
                  className="mt-1"
                  options={[
                    { value: 'deferred', label: t('settings.mcp.exposure.deferred') },
                    { value: 'direct', label: t('settings.mcp.exposure.direct') },
                    { value: 'hidden', label: t('settings.mcp.exposure.hidden') },
                  ]}
                />
              </label>
            </div>

            {transport === 'http' ? (
              <div className="space-y-3 rounded-xl border border-line/80 bg-surface-muted/30 p-3.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-medium text-ink">
                    {t('settings.mcp.authModeLabel')}
                  </span>
                  <Segmented<'oauth' | 'secret' | 'none'>
                    label={t('settings.mcp.authModeLabel')}
                    value={authMode}
                    onChange={setAuthMode}
                    options={[
                      { value: 'oauth', label: t('settings.mcp.authMode.oauth') },
                      { value: 'secret', label: t('settings.mcp.authMode.secret') },
                      { value: 'none', label: t('settings.mcp.authMode.none') },
                    ]}
                  />
                </div>

                {authMode === 'secret' ? (
                  <div className="space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs text-ink-tertiary">
                        {t('settings.mcp.headersHint')}
                      </span>
                      <button
                        type="button"
                        onClick={() => addPair(setHeaders)}
                        className={buttonClass.secondary}
                      >
                        <Plus className="size-3.5" />
                        {t('settings.mcp.addHeader')}
                      </button>
                    </div>
                    {headers.map((pair, idx) => (
                      <div key={idx} className="grid grid-cols-[12rem_1fr_auto] gap-2">
                        <input
                          value={pair.key}
                          onChange={(e) => updatePair(setHeaders, idx, 'key', e.target.value)}
                          placeholder="Authorization"
                          className="h-8 rounded-lg border border-line bg-surface px-2.5 font-mono text-xs text-ink outline-none focus:border-accent"
                        />
                        <input
                          type={/auth|token|key|secret/i.test(pair.key) ? 'password' : 'text'}
                          value={pair.value}
                          onChange={(e) => updatePair(setHeaders, idx, 'value', e.target.value)}
                          placeholder="Bearer your-token"
                          className="h-8 rounded-lg border border-line bg-surface px-2.5 font-mono text-xs text-ink outline-none focus:border-accent"
                        />
                        <button
                          type="button"
                          onClick={() => removePair(setHeaders, idx)}
                          aria-label={t('common.remove')}
                          className={buttonClass.icon}
                        >
                          <Trash2 className="size-3.5" />
                        </button>
                      </div>
                    ))}
                  </div>
                ) : null}

                {authMode === 'oauth' ? (
                  <div>
                    <button
                      type="button"
                      onClick={() => setShowAdvancedOAuth((v) => !v)}
                      className="inline-flex items-center gap-1 text-xs text-ink-tertiary hover:text-ink"
                    >
                      <ChevronDown
                        className={cn(
                          'size-3.5 transition-transform',
                          showAdvancedOAuth && 'rotate-180',
                        )}
                      />
                      <span>{t('settings.mcp.advancedOAuth')}</span>
                    </button>

                    {showAdvancedOAuth ? (
                      <div className="mt-2.5 grid gap-2.5 sm:grid-cols-2">
                        <label className="block text-xs text-ink-tertiary">
                          Client ID
                          <input
                            value={oauthClientId}
                            onChange={(e) => setOAuthClientId(e.target.value)}
                            placeholder="留空自动走 DCR 动态注册"
                            className="mt-1 h-8 w-full rounded-lg border border-line bg-surface px-2.5 font-mono text-xs text-ink outline-none focus:border-accent"
                          />
                        </label>
                        <label className="block text-xs text-ink-tertiary">
                          Client Secret
                          <input
                            type="password"
                            value={oauthClientSecret}
                            onChange={(e) => setOAuthClientSecret(e.target.value)}
                            placeholder="可选（将加密保存）"
                            className="mt-1 h-8 w-full rounded-lg border border-line bg-surface px-2.5 font-mono text-xs text-ink outline-none focus:border-accent"
                          />
                        </label>
                        <label className="block text-xs text-ink-tertiary">
                          Scope
                          <input
                            value={oauthScope}
                            onChange={(e) => setOAuthScope(e.target.value)}
                            placeholder="留空使用服务端默认 scope"
                            className="mt-1 h-8 w-full rounded-lg border border-line bg-surface px-2.5 font-mono text-xs text-ink outline-none focus:border-accent"
                          />
                        </label>
                        <label className="block text-xs text-ink-tertiary">
                          {t('settings.mcp.callbackPort')}
                          <input
                            value={oauthCallbackPort}
                            onChange={(e) => setOAuthCallbackPort(e.target.value)}
                            placeholder="留空自动分配空闲端口"
                            className="mt-1 h-8 w-full rounded-lg border border-line bg-surface px-2.5 font-mono text-xs text-ink outline-none focus:border-accent"
                          />
                        </label>
                        <label className="block text-xs text-ink-tertiary sm:col-span-2">
                          Authorization Server Metadata URL
                          <input
                            value={oauthMetadataUrl}
                            onChange={(e) => setOAuthMetadataUrl(e.target.value)}
                            placeholder="https://.../.well-known/oauth-authorization-server"
                            className="mt-1 h-8 w-full rounded-lg border border-line bg-surface px-2.5 font-mono text-xs text-ink outline-none focus:border-accent"
                          />
                        </label>
                      </div>
                    ) : null}
                  </div>
                ) : null}
              </div>
            ) : (
              <div className="space-y-3 rounded-xl border border-line/80 bg-surface-muted/30 p-3.5">
                <label className="block text-xs text-ink-tertiary">
                  {t('settings.mcp.cwdField')}
                  <input
                    value={cwd}
                    onChange={(e) => setCwd(e.target.value)}
                    placeholder="可选，例如 ~/workspace"
                    className="mt-1 h-8 w-full rounded-lg border border-line bg-surface px-2.5 font-mono text-xs text-ink outline-none focus:border-accent"
                  />
                </label>

                <div className="space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs text-ink-tertiary">{t('settings.mcp.envHint')}</span>
                    <button
                      type="button"
                      onClick={() => addPair(setEnvVars)}
                      className={buttonClass.secondary}
                    >
                      <Plus className="size-3.5" />
                      {t('settings.mcp.addEnv')}
                    </button>
                  </div>
                  {envVars.map((pair, idx) => (
                    <div key={idx} className="grid grid-cols-[12rem_1fr_auto] gap-2">
                      <input
                        value={pair.key}
                        onChange={(e) => updatePair(setEnvVars, idx, 'key', e.target.value)}
                        placeholder="API_KEY"
                        className="h-8 rounded-lg border border-line bg-surface px-2.5 font-mono text-xs text-ink outline-none focus:border-accent"
                      />
                      <input
                        type={/key|token|secret|pass/i.test(pair.key) ? 'password' : 'text'}
                        value={pair.value}
                        onChange={(e) => updatePair(setEnvVars, idx, 'value', e.target.value)}
                        placeholder="value"
                        className="h-8 rounded-lg border border-line bg-surface px-2.5 font-mono text-xs text-ink outline-none focus:border-accent"
                      />
                      <button
                        type="button"
                        onClick={() => removePair(setEnvVars, idx)}
                        aria-label={t('common.remove')}
                        className={buttonClass.icon}
                      >
                        <Trash2 className="size-3.5" />
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>

          <footer className="flex flex-wrap items-center justify-between gap-3 border-t border-line bg-surface-muted/30 px-5 py-3.5">
            <div className="flex items-center gap-2.5">
              <Toggle
                checked={autoApprove}
                onChange={setAutoApprove}
                label={t('settings.mcp.autoApprove')}
              />
              <div>
                <span className="block text-xs font-medium text-ink">
                  {t('settings.mcp.autoApprove')}
                </span>
                <span className="block text-3xs text-ink-quaternary">
                  {t('settings.mcp.autoApproveHint')}
                </span>
              </div>
            </div>

            <div className="flex items-center gap-2">
              <button type="button" onClick={onClose} className={buttonClass.secondary}>
                {t('common.cancel')}
              </button>
              <button
                type="button"
                onClick={() => void handleSubmitForm()}
                disabled={busy || !name.trim() || !target.trim()}
                className={buttonClass.primary}
              >
                {busy ? <Loader2 className="size-3.5 animate-spin" /> : null}
                {t('settings.mcp.save')}
              </button>
            </div>
          </footer>
        </>
      ) : (
        <>
          <div className="space-y-3 overflow-y-auto px-5 py-4">
            <div className="flex items-center gap-2 text-xs text-ink-tertiary">
              <Code2 className="size-4 shrink-0 text-accent-ink" aria-hidden="true" />
              <span>{t('settings.mcp.jsonImportHint')}</span>
            </div>
            <textarea
              value={rawJson}
              onChange={(event) => setRawJson(event.target.value)}
              rows={9}
              autoFocus
              placeholder={JSON_PLACEHOLDER}
              className="w-full rounded-xl border border-line bg-surface p-3 font-mono text-xs text-ink outline-none focus:border-accent"
            />
          </div>

          <footer className="flex justify-end gap-2 border-t border-line bg-surface-muted/30 px-5 py-3.5">
            <button type="button" onClick={onClose} className={buttonClass.secondary}>
              {t('common.cancel')}
            </button>
            <button
              type="button"
              disabled={busy || !rawJson.trim()}
              onClick={() => void handleSubmitJson()}
              className={buttonClass.primary}
            >
              {busy ? <Loader2 className="size-3.5 animate-spin" /> : null}
              {t('settings.mcp.importButton')}
            </button>
          </footer>
        </>
      )}
    </McpModalDialog>
  );
}

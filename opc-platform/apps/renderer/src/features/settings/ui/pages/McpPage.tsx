import { useCallback, useEffect, useMemo, useState } from 'react';
import { Loader2, Plus, RefreshCw, X } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type { McpServerDraft, McpServerView, McpToolView } from '@opc/shared/ipc';
import {
  findMcpConnectorById,
  findMcpConnectorByServerName,
  findMcpConnectorByUrl,
  getPresetTransport,
  MCP_CONNECTOR_CATALOG,
  MCP_CONNECTOR_CATEGORIES,
  type McpConnectorCategory,
  type McpConnectorPreset,
} from '@opc/shared/mcpCatalog';
import { FilterPills, FilterToolbar } from '@/features/capabilities/ui/CapabilityPrimitives';
import { buttonClass, PageHeader } from '@/features/settings/ui/kit';
import { cn } from '@/shared/lib/cn';
import { McpCustomServerModal } from './McpCustomServerModal';
import { McpSecretSetupDialog } from './McpSecretSetupDialog';
import { McpServerManageDialog } from './McpServerManageDialog';
import { McpServiceCard, type UnifiedMcpService } from './McpServiceCard';

type ViewFilter = 'all' | 'connected' | 'oauth' | 'secret';
type CategoryFilter = 'all' | McpConnectorCategory | 'custom';

function matchPresetForServer(server: McpServerView): McpConnectorPreset | undefined {
  return (
    findMcpConnectorById(server.connectorId) ??
    findMcpConnectorByServerName(server.name) ??
    (server.transport === 'http' ? findMcpConnectorByUrl(server.target) : undefined)
  );
}

function authKindOfServer(server: McpServerView): 'oauth' | 'secret' | 'none' {
  if (
    server.authStatus === 'signed-in' ||
    server.authStatus === 'signed-out' ||
    server.authStatus === 'needs-reauth' ||
    server.oauthConfigured
  ) {
    return 'oauth';
  }
  if (server.authStatus === 'secret-configured' || server.authStatus === 'secret-missing') {
    return 'secret';
  }
  return 'none';
}

function isServerAuthReady(server: McpServerView): boolean {
  return (
    server.authStatus === 'signed-in' ||
    server.authStatus === 'secret-configured' ||
    server.authStatus === 'none'
  );
}

function serverNeedsAttention(server: McpServerView): boolean {
  return (
    Boolean(server.error) ||
    server.authStatus === 'needs-reauth' ||
    server.authStatus === 'signed-out' ||
    server.authStatus === 'secret-missing'
  );
}

/**
 * 外部服务（MCP）统一视图：
 * - 将已接入服务、官方连接器与自定义 MCP 合并为单一目录（同一服务只出现一次）
 * - 使用各服务官方 Brand Icon，卡片内保留启停与一键连接/管理，细节收纳进原生 `<dialog>` 弹窗
 */
export function McpPage() {
  const { t, i18n } = useTranslation();
  const isZh = i18n.language.toLowerCase().startsWith('zh');

  const [servers, setServers] = useState<McpServerView[]>([]);
  const [sources, setSources] = useState<string[]>([]);
  const [viewFilter, setViewFilter] = useState<ViewFilter>('all');
  const [category, setCategory] = useState<CategoryFilter>('all');
  const [query, setQuery] = useState('');

  const [showCustomForm, setShowCustomForm] = useState(false);
  const [secretPreset, setSecretPreset] = useState<McpConnectorPreset | null>(null);
  const [managingServerName, setManagingServerName] = useState<string | null>(null);

  const [busy, setBusy] = useState<string | null>(null);
  const [busyPresetId, setBusyPresetId] = useState<string | null>(null);
  const [activeLoginServer, setActiveLoginServer] = useState<string | null>(null);
  const [showManualCallback, setShowManualCallback] = useState(false);
  const [manualCallbackUrl, setManualCallbackUrl] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [tools, setTools] = useState<Record<string, McpToolView[]>>({});
  const [toolsError, setToolsError] = useState<Record<string, string>>({});

  const load = useCallback(async () => {
    if (!window.opc?.mcp) return;
    setLoading(true);
    try {
      const next = await window.opc.mcp.list();
      setServers(next.servers);
      setSources(next.sources);
      setError(null);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : String(caught));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const saveCustom = async (draft: McpServerDraft): Promise<boolean> => {
    setBusy('save');
    try {
      const next = await window.opc!.mcp.save(draft);
      setServers(next.servers);
      setSources(next.sources);
      setNotice(t('settings.mcp.saved'));
      setError(null);
      return true;
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : String(caught));
      return false;
    } finally {
      setBusy(null);
    }
  };

  const importJson = async (rawJson: string): Promise<boolean> => {
    setBusy('save');
    try {
      const result = await window.opc!.mcp.importJson(rawJson);
      setServers(result.servers);
      setSources(result.sources);
      if (result.imported.length === 0) {
        const skippedReason = result.skipped.map((s) => `${s.name}: ${s.reason}`).join('；');
        setError(skippedReason || t('settings.mcp.importNone'));
        return false;
      }
      const skipNote =
        result.skipped.length > 0
          ? `（已跳过 ${result.skipped.length} 项：${result.skipped.map((s) => `${s.name} ${s.reason}`).join('、')}）`
          : '';
      setNotice(
        t('settings.mcp.importDone', {
          count: result.imported.length,
          names: result.imported.join('、'),
        }) + skipNote,
      );
      setError(null);
      return true;
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : String(caught));
      return false;
    } finally {
      setBusy(null);
    }
  };

  const connectOAuthPreset = async (preset: McpConnectorPreset) => {
    setBusyPresetId(preset.id);
    setActiveLoginServer(preset.serverName);
    setShowManualCallback(false);
    setManualCallbackUrl('');
    setError(null);
    setNotice(
      t('settings.mcp.waitingBrowserAuth', {
        name: isZh ? preset.nameZh : preset.nameEn,
      }),
    );
    try {
      const result = await window.opc!.mcp.connectPreset({ presetId: preset.id });
      setServers(result.servers);
      setSources(result.sources);
      if (!result.ok) {
        if (result.cancelled) {
          setNotice(t('settings.mcp.authCancelled'));
        } else {
          setError(result.error ?? t('settings.mcp.authFailed'));
          setNotice(null);
        }
        return;
      }
      setNotice(
        result.server?.tools !== undefined
          ? t('settings.mcp.connectSuccessCount', {
              name: isZh ? preset.nameZh : preset.nameEn,
              tools: result.server.tools,
            })
          : t('settings.mcp.signedInNotice', {
              name: isZh ? preset.nameZh : preset.nameEn,
            }),
      );
      setError(null);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : String(caught));
      setNotice(null);
    } finally {
      setBusyPresetId(null);
      setActiveLoginServer(null);
      setShowManualCallback(false);
    }
  };

  const connectSecretPreset = async (
    preset: McpConnectorPreset,
    secretValue: string,
  ): Promise<boolean> => {
    setBusyPresetId(preset.id);
    setError(null);
    try {
      const result = await window.opc!.mcp.connectPreset({
        presetId: preset.id,
        secretValue,
      });
      setServers(result.servers);
      setSources(result.sources);
      const displayName = isZh ? preset.nameZh : preset.nameEn;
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
      setError(caught instanceof Error ? caught.message : String(caught));
      return false;
    } finally {
      setBusyPresetId(null);
    }
  };

  const connectDirectPreset = async (preset: McpConnectorPreset): Promise<void> => {
    const displayName = isZh ? preset.nameZh : preset.nameEn;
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
      const result = await window.opc!.mcp.connectPreset({ presetId: preset.id });
      setServers(result.servers);
      setSources(result.sources);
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
      setError(caught instanceof Error ? caught.message : String(caught));
      setNotice(null);
    } finally {
      setBusyPresetId(null);
    }
  };

  const test = async (name: string) => {
    setBusy(`test:${name}`);
    try {
      const result = await window.opc!.mcp.test(name);
      setServers((previous) => previous.map((row) => (row.name === name ? result : row)));
      setNotice(
        result.error
          ? t('settings.mcp.testFailed', { name, reason: result.error })
          : t('settings.mcp.testOk', {
              name,
              tools: result.tools ?? 0,
              resources: result.resources ?? 0,
            }),
      );
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : String(caught));
    } finally {
      setBusy(null);
    }
  };

  const signIn = async (name: string) => {
    setBusy(`auth:${name}`);
    setActiveLoginServer(name);
    setShowManualCallback(false);
    setManualCallbackUrl('');
    setError(null);
    setNotice(t('settings.mcp.waitingBrowserAuth', { name }));
    try {
      const next = await window.opc!.mcp.login(name);
      setServers(next.servers);
      setSources(next.sources);
      setNotice(t('settings.mcp.signedInNotice', { name }));
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : String(caught));
      setNotice(null);
    } finally {
      setBusy(null);
      setActiveLoginServer(null);
      setShowManualCallback(false);
    }
  };

  const cancelLogin = async (name: string) => {
    await window.opc?.mcp.cancelLogin(name);
    setActiveLoginServer(null);
    setShowManualCallback(false);
    setNotice(t('settings.mcp.authCancelled'));
  };

  const submitManualCallback = async () => {
    if (!activeLoginServer || !manualCallbackUrl.trim()) return;
    const res = await window.opc!.mcp.completeLoginWithUrl(
      activeLoginServer,
      manualCallbackUrl.trim(),
    );
    if (!res.ok) {
      setError(t('settings.mcp.manualCallbackFailed'));
    } else {
      setManualCallbackUrl('');
    }
  };

  const signOut = async (name: string) => {
    setBusy(`auth:${name}`);
    try {
      const next = await window.opc!.mcp.logout(name);
      setServers(next.servers);
      setSources(next.sources);
      setNotice(t('settings.mcp.signedOutNotice', { name }));
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : String(caught));
    } finally {
      setBusy(null);
    }
  };

  const setEnabled = async (name: string, enabled: boolean) => {
    setBusy(`enable:${name}`);
    try {
      const next = await window.opc!.mcp.setEnabled(name, enabled);
      setServers(next.servers);
      setSources(next.sources);
      setNotice(
        t(enabled ? 'settings.mcp.enabledNotice' : 'settings.mcp.disabledNotice', { name }),
      );
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : String(caught));
    } finally {
      setBusy(null);
    }
  };

  const remove = async (name: string) => {
    setBusy(`remove:${name}`);
    try {
      const next = await window.opc!.mcp.remove(name);
      setServers(next.servers);
      setSources(next.sources);
      setNotice(t('settings.mcp.removed', { name }));
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : String(caught));
    } finally {
      setBusy(null);
    }
  };

  const setAutoApprove = async (name: string, enabled: boolean) => {
    setBusy(`approval:${name}`);
    try {
      const next = await window.opc!.mcp.setAutoApprove(name, enabled);
      setServers(next.servers);
      setSources(next.sources);
      setNotice(
        t(
          enabled
            ? 'settings.mcp.autoApproveEnabledNotice'
            : 'settings.mcp.autoApproveDisabledNotice',
          { name },
        ),
      );
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : String(caught));
    } finally {
      setBusy(null);
    }
  };

  const loadTools = useCallback(async (name: string) => {
    if (!window.opc?.mcp) return;
    setBusy(`tools:${name}`);
    setToolsError((previous) => ({ ...previous, [name]: '' }));
    try {
      const next = await window.opc.mcp.listTools(name);
      setTools((previous) => ({ ...previous, [name]: next }));
    } catch (caught) {
      setToolsError((previous) => ({
        ...previous,
        [name]: caught instanceof Error ? caught.message : String(caught),
      }));
    } finally {
      setBusy(null);
    }
  }, []);

  const setToolAutoApprove = async (server: string, tool: McpToolView, enabled: boolean) => {
    setBusy(`tool:${server}:${tool.name}`);
    try {
      await window.opc!.mcp.setToolAutoApprove(server, tool.name, enabled);
      setTools((previous) => ({
        ...previous,
        [server]: (previous[server] ?? []).map((item) =>
          item.name === tool.name ? { ...item, autoApprove: enabled, overridden: true } : item,
        ),
      }));
      setNotice(
        t(enabled ? 'settings.mcp.toolAutoApproveEnabled' : 'settings.mcp.toolAutoApproveDisabled', {
          tool: tool.title ?? tool.name,
        }),
      );
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : String(caught));
    } finally {
      setBusy(null);
    }
  };

  const bulkToolApproval = async (server: McpServerView, enabled: boolean) => {
    setBusy(`bulk:${server.name}`);
    try {
      await window.opc!.mcp.resetToolApprovals(server.name, enabled);
      setTools((previous) => ({
        ...previous,
        [server.name]: (previous[server.name] ?? []).map((tool) => ({
          ...tool,
          autoApprove: enabled,
          overridden: false,
        })),
      }));
      setServers((previous) =>
        previous.map((item) =>
          item.name === server.name ? { ...item, autoApprove: enabled } : item,
        ),
      );
      setNotice(t('settings.mcp.toolsBulkNotice', { name: server.name }));
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : String(caught));
    } finally {
      setBusy(null);
    }
  };

  // Merge installed servers and the official catalog into a single deduplicated directory.
  const { unifiedItems, serverByPresetId, hasCustomServers } = useMemo(() => {
    const matchedByPreset = new Map<string, McpServerView>();
    const customServers: McpServerView[] = [];

    for (const server of servers) {
      const preset = matchPresetForServer(server);
      if (preset && !matchedByPreset.has(preset.id)) {
        matchedByPreset.set(preset.id, server);
      } else {
        customServers.push(server);
      }
    }

    const customItems: UnifiedMcpService[] = customServers.map((server) => ({
      key: `custom:${server.name}`,
      server,
      title: server.name,
      summary: server.description?.trim() || server.target,
      category: 'custom',
      authKind: authKindOfServer(server),
      installed: true,
      healthy: server.enabled && isServerAuthReady(server) && !server.error,
      needsAttention: serverNeedsAttention(server),
    }));

    const catalogItems: UnifiedMcpService[] = MCP_CONNECTOR_CATALOG.map((preset) => {
      const server = matchedByPreset.get(preset.id);
      return {
        key: `preset:${preset.id}`,
        preset,
        ...(server ? { server } : {}),
        title: isZh ? preset.nameZh : preset.nameEn,
        summary: isZh ? preset.summaryZh : preset.summaryEn,
        category: preset.category,
        authKind: preset.auth.kind,
        installed: server !== undefined,
        healthy:
          server !== undefined && server.enabled && isServerAuthReady(server) && !server.error,
        needsAttention: server !== undefined && serverNeedsAttention(server),
      };
    });

    const rank = (item: UnifiedMcpService): number => {
      if (!item.installed) return 3;
      if (item.needsAttention) return 0;
      if (item.server?.enabled) return 1;
      return 2;
    };

    const merged = [...customItems, ...catalogItems].sort((a, b) => rank(a) - rank(b));

    return {
      unifiedItems: merged,
      serverByPresetId: matchedByPreset,
      hasCustomServers: customItems.length > 0,
    };
  }, [isZh, servers]);

  const counts = useMemo(() => {
    let connected = 0;
    let enabled = 0;
    let oauth = 0;
    let secret = 0;
    for (const item of unifiedItems) {
      if (item.installed) connected += 1;
      if (item.server?.enabled) enabled += 1;
      if (item.authKind === 'oauth') oauth += 1;
      else if (item.authKind === 'secret') secret += 1;
    }
    return {
      all: unifiedItems.length,
      connected,
      enabled,
      oauth,
      secret,
    };
  }, [unifiedItems]);

  const effectiveCategory: CategoryFilter =
    category === 'custom' && !hasCustomServers ? 'all' : category;

  const filteredItems = useMemo(() => {
    const q = query.trim().toLowerCase();
    return unifiedItems.filter((item) => {
      if (viewFilter === 'connected' && !item.installed) return false;
      if (viewFilter === 'oauth' && item.authKind !== 'oauth') return false;
      if (viewFilter === 'secret' && item.authKind !== 'secret') return false;
      if (effectiveCategory !== 'all' && item.category !== effectiveCategory) return false;
      if (!q) return true;
      return (
        item.title.toLowerCase().includes(q) ||
        item.summary.toLowerCase().includes(q) ||
        item.preset?.nameZh.toLowerCase().includes(q) ||
        item.preset?.nameEn.toLowerCase().includes(q) ||
        item.preset?.id.toLowerCase().includes(q) ||
        item.server?.name.toLowerCase().includes(q) ||
        item.server?.target.toLowerCase().includes(q)
      );
    });
  }, [effectiveCategory, query, unifiedItems, viewFilter]);

  const categoryOptions: readonly CategoryFilter[] = hasCustomServers
    ? ['all', ...MCP_CONNECTOR_CATEGORIES, 'custom']
    : ['all', ...MCP_CONNECTOR_CATEGORIES];

  const managedServer = managingServerName
    ? servers.find((row) => row.name === managingServerName) ?? null
    : null;
  const managedPreset = managedServer ? matchPresetForServer(managedServer) : undefined;
  const secretServer = secretPreset ? serverByPresetId.get(secretPreset.id) : undefined;

  return (
    <>
      <PageHeader
        crumbs={[t('settings.group.capabilities'), 'MCP']}
        title={t('settings.mcp.title')}
        description={t('settings.mcp.description')}
        actions={
          <>
            <button
              type="button"
              onClick={() => void load()}
              className={buttonClass.secondary}
              disabled={loading}
            >
              <RefreshCw className={cn('size-3.5', loading && 'animate-spin')} />
              {t('attention.refresh')}
            </button>
            <button
              type="button"
              onClick={() => setShowCustomForm(true)}
              className={buttonClass.primary}
            >
              <Plus className="size-3.5" />
              {t('settings.mcp.addButton')}
            </button>
          </>
        }
      />

      <div className="space-y-4">
        {error ? (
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
        ) : null}

        {activeLoginServer ? (
          <div className="space-y-2.5 rounded-xl border border-accent/30 bg-accent-soft/40 px-4 py-3 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-ink">
                <Loader2 className="size-3.5 animate-spin text-accent-ink" />
                <span>{t('settings.mcp.waitingBrowserAuth', { name: activeLoginServer })}</span>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setShowManualCallback((v) => !v)}
                  className={buttonClass.secondary}
                >
                  {t('settings.mcp.manualCallbackToggle')}
                </button>
                <button
                  type="button"
                  onClick={() => void cancelLogin(activeLoginServer)}
                  className={buttonClass.secondary}
                >
                  {t('settings.mcp.cancelAuth')}
                </button>
              </div>
            </div>

            {showManualCallback ? (
              <div className="flex flex-wrap items-center gap-2 pt-1">
                <input
                  value={manualCallbackUrl}
                  onChange={(e) => setManualCallbackUrl(e.target.value)}
                  placeholder="http://127.0.0.1:.../callback?code=...&state=..."
                  className="h-8 min-w-[16rem] flex-1 rounded-lg border border-line bg-surface px-2.5 font-mono text-xs text-ink outline-none focus:border-accent"
                />
                <button
                  type="button"
                  disabled={!manualCallbackUrl.trim()}
                  onClick={() => void submitManualCallback()}
                  className={buttonClass.primary}
                >
                  {t('settings.mcp.manualCallbackSubmit')}
                </button>
              </div>
            ) : null}
          </div>
        ) : notice ? (
          <div className="flex items-center justify-between gap-3 rounded-xl border border-line bg-surface-muted/50 px-4 py-2.5 text-xs text-ink-secondary">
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

        <div className="space-y-2.5">
          <FilterToolbar
            query={query}
            onQueryChange={setQuery}
            placeholder={t('settings.mcp.searchPlaceholder')}
            rightSlot={
              <FilterPills<ViewFilter>
                label={t('settings.mcp.authFilterLabel')}
                value={viewFilter}
                onChange={setViewFilter}
                options={[
                  { value: 'all', label: t('settings.mcp.filterAll'), count: counts.all },
                  {
                    value: 'connected',
                    label: t('settings.mcp.filterConnected'),
                    count: counts.connected,
                  },
                  { value: 'oauth', label: t('settings.mcp.filterOAuth'), count: counts.oauth },
                  { value: 'secret', label: t('settings.mcp.filterSecret'), count: counts.secret },
                ]}
              />
            }
          />

          <div
            role="group"
            aria-label={t('settings.mcp.categories.all')}
            className="mcp-category-bar flex items-center gap-1.5 overflow-x-auto pb-0.5"
          >
            {categoryOptions.map((cat) => {
              const active = effectiveCategory === cat;
              return (
                <button
                  key={cat}
                  type="button"
                  aria-pressed={active}
                  onClick={() => setCategory(cat)}
                  className={cn(
                    'shrink-0 rounded-full border px-2.5 py-1 text-xs whitespace-nowrap transition-colors',
                    active
                      ? 'border-accent/40 bg-accent-soft font-medium text-accent-ink'
                      : 'border-transparent bg-surface-muted/65 text-ink-tertiary hover:bg-surface-muted hover:text-ink',
                  )}
                >
                  {t(`settings.mcp.categories.${cat}`)}
                </button>
              );
            })}
          </div>
        </div>

        {filteredItems.length > 0 ? (
          <div className="grid grid-cols-1 gap-3.5 md:grid-cols-2">
            {filteredItems.map((item) => (
              <McpServiceCard
                key={item.key}
                item={item}
                busy={busy}
                busyPresetId={busyPresetId}
                activeLoginServer={activeLoginServer}
                onToggleEnabled={setEnabled}
                onConnectOAuth={connectOAuthPreset}
                onConnectDirect={connectDirectPreset}
                onCancelLogin={cancelLogin}
                onSignIn={signIn}
                onOpenSecretSetup={setSecretPreset}
                onOpenManage={setManagingServerName}
              />
            ))}
          </div>
        ) : (
          <div className="rounded-2xl border border-line/80 bg-surface/50 px-6 py-10 text-center">
            <p className="text-sm text-ink-tertiary">
              {viewFilter === 'connected' && counts.connected === 0 && !query.trim()
                ? t('settings.mcp.emptyConnected')
                : t('settings.mcp.directoryEmpty')}
            </p>
            <button
              type="button"
              onClick={() => {
                setViewFilter('all');
                setCategory('all');
                setQuery('');
              }}
              className={cn(buttonClass.secondary, 'mt-3')}
            >
              {viewFilter === 'connected' && counts.connected === 0
                ? t('settings.mcp.browseAll')
                : t('settings.mcp.resetFilters')}
            </button>
          </div>
        )}

        <footer className="flex flex-wrap items-center justify-between gap-2 border-t border-line/60 pt-3.5 text-xs text-ink-quaternary">
          <span className="tabular-nums">
            {t('settings.mcp.summaryFooter', {
              connected: counts.connected,
              enabled: counts.enabled,
              catalog: MCP_CONNECTOR_CATALOG.length,
            })}
          </span>
          {sources.length > 0 ? (
            <span className="truncate text-2xs">
              {t('settings.mcp.sources', { files: sources.join('、') })}
            </span>
          ) : null}
        </footer>
      </div>

      <McpCustomServerModal
        open={showCustomForm}
        busy={busy === 'save'}
        onClose={() => setShowCustomForm(false)}
        onSave={saveCustom}
        onImportJson={importJson}
      />

      <McpSecretSetupDialog
        preset={secretPreset}
        server={secretServer}
        busy={secretPreset !== null && busyPresetId === secretPreset.id}
        onClose={() => setSecretPreset(null)}
        onSubmit={connectSecretPreset}
      />

      <McpServerManageDialog
        server={managedServer}
        preset={managedPreset}
        busy={busy}
        tools={managedServer ? tools[managedServer.name] : undefined}
        toolsError={managedServer ? toolsError[managedServer.name] : undefined}
        onClose={() => setManagingServerName(null)}
        onSetEnabled={setEnabled}
        onTest={test}
        onSignIn={signIn}
        onSignOut={signOut}
        onOpenSecretSetup={setSecretPreset}
        onSetAutoApprove={setAutoApprove}
        onLoadTools={loadTools}
        onSetToolAutoApprove={setToolAutoApprove}
        onBulkToolApproval={bulkToolApproval}
        onRemove={remove}
      />
    </>
  );
}

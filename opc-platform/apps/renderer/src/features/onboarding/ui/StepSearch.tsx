import { useEffect, useState } from 'react';
import {
  CheckCircle2,
  ExternalLink,
  Gift,
  KeyRound,
  LoaderCircle,
  PlugZap,
  Sparkles,
  Star,
} from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type {
  AssistantSearchProvider,
  AssistantSearchTestResult,
  AssistantToolsSettings,
} from '@opc/shared/ipc';
import { SecretField, StatusBadge, Toggle } from '@/features/settings/ui/kit';
import {
  SEARCH_PROVIDERS,
  SEARCH_PROVIDER_ORDER,
  openSearchExternalUrl,
} from '@/shared/assistant/searchProviders';
import { SearchProviderGuide } from '@/shared/assistant/SearchProviderGuide';
import { cn } from '@/shared/lib/cn';
import { ProviderMark } from '@/shared/ui/ProviderMark';
import { Block, ChoiceCard, StepHeader } from './onboardingUi';

/**
 * Step 3: Web search providers (Exa / Tavily / Firecrawl), monthly free tier tutorials,
 * encrypted API key configuration, connectivity test, and default failover order.
 */
export function StepSearch() {
  const { t } = useTranslation();
  const [settings, setSettings] = useState<AssistantToolsSettings | null>(null);
  const [selectedId, setSelectedId] = useState<AssistantSearchProvider>('exa');
  const [drafts, setDrafts] = useState<Partial<Record<AssistantSearchProvider, string>>>({});
  const [busyAction, setBusyAction] = useState<'save' | 'test' | 'toggle' | null>(null);
  const [notice, setNotice] = useState<{ tone: 'success' | 'error'; text: string } | null>(null);
  const [testResults, setTestResults] = useState<
    Partial<Record<AssistantSearchProvider, AssistantSearchTestResult>>
  >({});

  useEffect(() => {
    let alive = true;
    const bridge = window.opc?.assistantTools;
    if (!bridge) return;
    void bridge
      .getSettings()
      .then((value) => {
        if (!alive) return;
        setSettings(value);
        const preferred =
          (value.configured[value.defaultSearch] &&
            value.enabled[value.defaultSearch] &&
            value.defaultSearch) ||
          SEARCH_PROVIDER_ORDER.find((id) => value.configured[id] && value.enabled[id]) ||
          SEARCH_PROVIDER_ORDER.find((id) => value.configured[id]);
        if (preferred) setSelectedId(preferred);
      })
      .catch((error: unknown) => {
        if (!alive) return;
        setNotice({
          tone: 'error',
          text: error instanceof Error ? error.message : String(error),
        });
      });
    return () => {
      alive = false;
    };
  }, []);

  const enabledProviders = settings
    ? SEARCH_PROVIDER_ORDER.filter((id) => settings.configured[id] && settings.enabled[id])
    : [];
  const activeDefaultId =
    settings &&
    settings.configured[settings.defaultSearch] &&
    settings.enabled[settings.defaultSearch]
      ? settings.defaultSearch
      : enabledProviders[0];

  const meta = SEARCH_PROVIDERS[selectedId];
  const isConfigured = Boolean(settings?.configured[selectedId]);
  const isEnabled = Boolean(settings?.enabled[selectedId] && isConfigured);
  const isDefault = activeDefaultId === selectedId;
  const draft = drafts[selectedId] ?? '';
  const currentTest = testResults[selectedId];

  const selectProvider = (id: AssistantSearchProvider) => {
    setSelectedId(id);
    setNotice(null);
  };

  const saveKey = async () => {
    const trimmed = draft.trim();
    const bridge = window.opc?.assistantTools;
    if (!bridge || !trimmed || busyAction) return;
    setBusyAction('save');
    setNotice(null);
    try {
      const next = await bridge.updateSettings({
        keys: { [selectedId]: trimmed },
        enabled: { [selectedId]: true },
        ...(activeDefaultId ? {} : { defaultSearch: selectedId }),
      });
      setSettings(next);
      setDrafts((previous) => ({ ...previous, [selectedId]: '' }));
      setNotice({
        tone: 'success',
        text: t('onboarding.search.keySaved', { provider: meta.name }),
      });
    } catch (error) {
      setNotice({
        tone: 'error',
        text: error instanceof Error ? error.message : String(error),
      });
    } finally {
      setBusyAction(null);
    }
  };

  const testConnectivity = async () => {
    const bridge = window.opc?.assistantTools;
    if (!bridge || busyAction) return;
    const candidate = draft.trim() || undefined;
    if (!candidate && !isConfigured) return;
    setBusyAction('test');
    setNotice(null);
    try {
      const result = await bridge.testSearch(selectedId, candidate);
      setTestResults((previous) => ({ ...previous, [selectedId]: result }));
    } catch (error) {
      setTestResults((previous) => ({
        ...previous,
        [selectedId]: {
          ok: false,
          provider: selectedId,
          message: error instanceof Error ? error.message : String(error),
        },
      }));
    } finally {
      setBusyAction(null);
    }
  };

  const toggleEnabled = async (nextChecked: boolean) => {
    const bridge = window.opc?.assistantTools;
    if (!bridge || !isConfigured || busyAction) return;
    setBusyAction('toggle');
    setNotice(null);
    try {
      const remaining = SEARCH_PROVIDER_ORDER.filter((id) =>
        id === selectedId
          ? nextChecked && isConfigured
          : Boolean(settings?.configured[id] && settings?.enabled[id]),
      );
      const next = await bridge.updateSettings({
        enabled: { [selectedId]: nextChecked },
        ...(!nextChecked && isDefault && remaining[0]
          ? { defaultSearch: remaining[0] }
          : nextChecked && !activeDefaultId
            ? { defaultSearch: selectedId }
            : {}),
      });
      setSettings(next);
    } catch (error) {
      setNotice({
        tone: 'error',
        text: error instanceof Error ? error.message : String(error),
      });
    } finally {
      setBusyAction(null);
    }
  };

  const makeDefault = async () => {
    const bridge = window.opc?.assistantTools;
    if (!bridge || !isConfigured || busyAction) return;
    setBusyAction('toggle');
    setNotice(null);
    try {
      const next = await bridge.updateSettings({
        enabled: { [selectedId]: true },
        defaultSearch: selectedId,
      });
      setSettings(next);
      setNotice({
        tone: 'success',
        text: t('onboarding.search.defaultUpdated', { provider: meta.name }),
      });
    } catch (error) {
      setNotice({
        tone: 'error',
        text: error instanceof Error ? error.message : String(error),
      });
    } finally {
      setBusyAction(null);
    }
  };

  const statusBadge = (() => {
    if (isEnabled) return { tone: 'green' as const, label: t('onboarding.search.status.enabled') };
    if (isConfigured) return { tone: 'amber' as const, label: t('onboarding.search.status.disabled') };
    return { tone: 'gray' as const, label: t('onboarding.search.status.unconfigured') };
  })();

  return (
    <>
      <StepHeader
        eyebrow={t('onboarding.search.eyebrow')}
        title={t('onboarding.search.title')}
        description={t('onboarding.search.description')}
        aside={
          <div className="text-right">
            <div className="text-xs text-ink-tertiary">{t('onboarding.search.statusSummary')}</div>
            <div className="mt-1 max-w-[12rem] truncate text-base font-semibold text-ink">
              {activeDefaultId
                ? SEARCH_PROVIDERS[activeDefaultId].name
                : t('onboarding.search.notConfiguredYet')}
            </div>
            <div className="mt-0.5 max-w-[12rem] truncate text-2xs text-ink-quaternary">
              {t('onboarding.search.readyCount', {
                count: enabledProviders.length,
                total: SEARCH_PROVIDER_ORDER.length,
              })}
            </div>
          </div>
        }
      />

      <div className="space-y-5">
        <Block
          title={t('onboarding.search.chooseProvider')}
          hint={
            <span className="inline-flex items-center gap-1 text-xs font-medium text-success">
              <Gift className="size-3.5" aria-hidden />
              {t('onboarding.search.freeTierBadge')}
            </span>
          }
        >
          <div className="-mx-1 grid grid-cols-1 gap-3 px-1 pt-1 pb-1 sm:grid-cols-3">
            {SEARCH_PROVIDER_ORDER.map((id) => {
              const item = SEARCH_PROVIDERS[id];
              const active = id === selectedId;
              const configured = Boolean(settings?.configured[id]);
              const enabled = Boolean(settings?.enabled[id] && configured);
              const isItemDefault = activeDefaultId === id;
              const statusDotClass = enabled
                ? 'bg-success'
                : configured
                  ? 'bg-warning'
                  : 'bg-ink-quaternary/45';
              return (
                <ChoiceCard
                  key={id}
                  selected={active}
                  onClick={() => selectProvider(id)}
                  className={cn(
                    'flex h-full flex-col justify-between gap-3 p-4',
                    active && 'bg-gradient-to-b from-accent-soft/35 to-surface',
                  )}
                  label={item.name}
                >
                  <div>
                    <div className="flex items-center gap-3 pr-6">
                      <ProviderMark
                        providerId={id}
                        label={item.name}
                        size="md"
                        className="shadow-xs"
                      />
                      <div className="min-w-0 flex-1">
                        <div className="truncate text-base font-semibold tracking-tight text-ink">
                          {item.name}
                        </div>
                        <div className="mt-0.5 flex items-center gap-1.5 text-[11px] text-ink-tertiary">
                          <span className={cn('size-1.5 shrink-0 rounded-full', statusDotClass)} />
                          <span className="truncate">
                            {enabled
                              ? t('onboarding.search.cardReady')
                              : configured
                                ? t('onboarding.search.cardSaved')
                                : t('onboarding.search.cardEmpty')}
                          </span>
                          {isItemDefault ? (
                            <span className="inline-flex shrink-0 items-center rounded bg-accent-soft px-1.5 py-px text-[10px] font-semibold text-accent-ink">
                              {t('onboarding.search.defaultTag')}
                            </span>
                          ) : null}
                        </div>
                      </div>
                    </div>

                    <p className="mt-3 line-clamp-2 text-xs leading-relaxed text-ink-tertiary">
                      {t(item.taglineKey)}
                    </p>
                  </div>

                  <div className="flex items-center justify-between gap-2 border-t border-line/65 pt-2.5">
                    <span className="inline-flex min-w-0 items-center gap-1 rounded-full bg-success/10 px-2 py-0.5 text-[11px] font-medium text-success tabular-nums">
                      <Gift className="size-3 shrink-0" aria-hidden />
                      <span className="truncate">{t(item.freeQuotaKey)}</span>
                    </span>
                    <span
                      className={cn(
                        'shrink-0 rounded-md px-1.5 py-0.5 text-[10px] font-medium whitespace-nowrap',
                        item.supportsCrawl
                          ? 'bg-accent-soft text-accent-ink'
                          : 'bg-surface-muted text-ink-tertiary',
                      )}
                    >
                      {t(item.capabilityTagKey)}
                    </span>
                  </div>
                </ChoiceCard>
              );
            })}
          </div>
        </Block>

        <div
          key={selectedId}
          className="onb-slide-next rounded-xl border border-line bg-surface-muted/45 p-5"
        >
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="flex min-w-0 items-center gap-3">
              <ProviderMark providerId={selectedId} label={meta.name} size="md" />
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-md-plus font-semibold text-ink">{meta.name}</span>
                  <StatusBadge tone={statusBadge.tone} label={statusBadge.label} />
                  {isDefault ? (
                    <span className="inline-flex h-5 items-center gap-1 rounded-full bg-accent-soft px-2 text-2xs font-medium text-accent-ink">
                      <Star className="size-2.5" aria-hidden />
                      {t('onboarding.search.defaultTag')}
                    </span>
                  ) : null}
                </div>
                <p className="mt-0.5 text-sm leading-relaxed text-ink-tertiary">
                  {t(meta.taglineKey)}
                </p>
              </div>
            </div>

            <div className="flex shrink-0 flex-wrap items-center gap-2">
              {isConfigured ? (
                <div className="flex items-center gap-1.5 rounded-lg border border-line bg-surface px-2.5 py-1">
                  <Toggle
                    label={`${meta.name} ${t('settings.assistantTools.enable')}`}
                    checked={isEnabled}
                    disabled={busyAction !== null}
                    onChange={(checked) => void toggleEnabled(checked)}
                  />
                  <span className="text-xs text-ink-secondary">
                    {t('settings.assistantTools.enable')}
                  </span>
                </div>
              ) : null}

              {isConfigured && !isDefault ? (
                <button
                  type="button"
                  disabled={busyAction !== null}
                  onClick={() => void makeDefault()}
                  className="inline-flex h-7 cursor-pointer items-center gap-1 rounded-lg border border-line bg-surface px-2.5 text-xs font-medium text-ink-secondary transition-colors hover:border-line-strong hover:text-ink disabled:cursor-not-allowed disabled:opacity-50"
                >
                  <Star className="size-3" aria-hidden />
                  {t('onboarding.search.setDefault')}
                </button>
              ) : null}

              <a
                href={meta.dashboardUrl}
                target="_blank"
                rel="noopener noreferrer"
                onClick={(event) => openSearchExternalUrl(event, meta.dashboardUrl)}
                className="inline-flex h-7 shrink-0 items-center gap-1 rounded-lg border border-accent/25 bg-accent-soft/70 px-2.5 text-xs font-medium text-accent-ink transition-colors hover:border-accent/45 hover:bg-accent-soft"
              >
                <span>{t('onboarding.search.getKeyLink')}</span>
                <ExternalLink className="size-3" aria-hidden />
              </a>
            </div>
          </div>

          <div className="mt-4">
            <div className="flex flex-wrap items-end gap-2">
              <div className="min-w-[14rem] flex-1">
                <span className="mb-1 block text-sm font-medium text-ink-secondary">
                  {t('onboarding.search.keyLabel', { provider: meta.name })}
                </span>
                <SecretField
                  ariaLabel={t('onboarding.search.keyLabel', { provider: meta.name })}
                  value={draft}
                  onChange={(value) => {
                    setDrafts((previous) => ({ ...previous, [selectedId]: value }));
                    setNotice(null);
                  }}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter' && draft.trim()) {
                      event.preventDefault();
                      void saveKey();
                    }
                  }}
                  placeholder={
                    isConfigured
                      ? t('onboarding.search.keyPlaceholderSaved')
                      : t(meta.keyPlaceholderKey)
                  }
                  className="h-9 rounded-lg px-3"
                />
              </div>

              <button
                type="button"
                disabled={busyAction !== null || (!draft.trim() && !isConfigured)}
                onClick={() => void testConnectivity()}
                className="inline-flex h-9 shrink-0 cursor-pointer items-center gap-1.5 rounded-lg border border-line bg-surface px-3 text-sm font-medium text-ink-secondary transition-colors hover:border-line-strong hover:text-ink disabled:cursor-not-allowed disabled:opacity-50"
              >
                {busyAction === 'test' ? (
                  <LoaderCircle className="size-3.5 animate-spin" aria-hidden />
                ) : (
                  <PlugZap className="size-3.5" aria-hidden />
                )}
                {t('assistantSearch.testAction')}
              </button>

              <button
                type="button"
                disabled={busyAction !== null || !draft.trim()}
                onClick={() => void saveKey()}
                className="inline-flex h-9 shrink-0 cursor-pointer items-center gap-1.5 rounded-lg bg-accent px-3.5 text-sm font-medium text-white transition-colors hover:bg-accent-hover disabled:cursor-not-allowed disabled:opacity-50"
              >
                {busyAction === 'save' ? (
                  <LoaderCircle className="size-3.5 animate-spin" aria-hidden />
                ) : (
                  <KeyRound className="size-3.5" aria-hidden />
                )}
                {t('onboarding.search.saveAndEnable')}
              </button>
            </div>

            <p className="mt-1.5 text-xs leading-relaxed text-ink-quaternary">
              {t('onboarding.search.keyHint')}
            </p>

            {notice ? (
              <p
                role="status"
                className={`mt-2 text-xs ${notice.tone === 'error' ? 'text-danger' : 'text-success'}`}
              >
                {notice.text}
              </p>
            ) : null}

            {currentTest ? (
              <p
                role="status"
                className={`mt-2 flex items-center gap-1.5 text-xs ${currentTest.ok ? 'text-success' : 'text-danger'}`}
              >
                {currentTest.ok ? <CheckCircle2 className="size-3.5 shrink-0" aria-hidden /> : null}
                <span>{currentTest.message}</span>
              </p>
            ) : null}
          </div>

          <SearchProviderGuide providerId={selectedId} className="mt-4" />
        </div>

        <div className="flex items-start gap-2.5 rounded-lg border border-accent/20 bg-accent-soft/45 px-3.5 py-2.5 text-xs leading-relaxed text-ink-secondary">
          <Sparkles className="mt-0.5 size-3.5 shrink-0 text-accent-ink" aria-hidden />
          <span>{t('onboarding.search.multiSourceTip')}</span>
        </div>
      </div>
    </>
  );
}

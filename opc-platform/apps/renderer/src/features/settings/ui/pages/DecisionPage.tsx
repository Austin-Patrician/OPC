import { useEffect, useMemo, useRef, useState } from 'react';
import { ChevronDown, KeyRound, Link2, Loader2, Play, Plus, Search, Trash2, X } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import {
  WORDLESS_PROVIDER_ID,
  type DecisionAnswer,
  type DecisionClassifyResult,
  type DecisionQuestion,
  type ModelRef,
} from '@opc/shared/domain';
import { useBillingSettings } from '@/entities/billing/model/useBilling';
import { useModels } from '@/features/models/model/useModels';
import { useCatalog } from '@/features/models/model/useCatalog';
import { useModelToggle } from '@/features/settings/model/useModelToggle';
import { formatMoney } from '@/shared/lib/money';
import { providerMeta } from '@/shared/providers/catalog';
import { modelVendorProviderId } from '@/shared/providers/visuals';
import { ProviderMark } from '@/shared/ui/ProviderMark';
import { ModelPicker } from '@/shared/ui/ModelPicker';
import { Select } from '@/shared/ui/Select';
import { cn } from '@/shared/lib/cn';
import {
  buttonClass,
  KeyTag,
  PageHeader,
  SecretField,
  Section,
  SelectField,
  StatusBadge,
  TextField,
  Toggle,
} from '../kit';
import { AddProviderDialog } from './AddProviderDialog';
import {
  buildDecisionProviders,
  DECISION_PROTOCOLS,
  isDecisionStoredModel,
  mergeDecisionModels,
  toDecisionModelOption,
  type DecisionModelView,
  type DecisionProviderView,
} from './decisionProviders';
import { describeAnswer, formatPercent } from './decisionAnswerView';
import { summarizePricingApply } from './pricingNotice';

const COLUMNS_STORAGE_KEY = 'opc.settings.decision.columns';
const BASE_PRICE_FIELDS = ['input', 'output'] as const;
const ALL_PRICE_FIELDS = ['input', 'output', 'cacheRead', 'cacheWrite'] as const;
type PriceField = (typeof ALL_PRICE_FIELDS)[number];
type PriceDraft = Record<PriceField, number>;

const EMPTY_MODEL_DRAFT = {
  id: '',
  name: '',
  api: DECISION_PROTOCOLS[0] as string,
  input: '',
  output: '',
  cacheRead: '',
  cacheWrite: '',
};

function parseDraftRate(value: string): number {
  const num = Number(value);
  return Number.isFinite(num) && num > 0 ? num : 0;
}

function defaultDecisionProtocol(entry?: DecisionProviderView): string {
  const candidate =
    entry?.models.find((model) => model.api)?.api ??
    entry?.catalogModels.find((model) => model.api)?.api ??
    entry?.api;
  return DECISION_PROTOCOLS.find((protocol) => protocol === candidate) ?? DECISION_PROTOCOLS[0];
}

type QuestionKind = 'bool' | 'choice' | 'score';

const SAMPLE_INSTRUCTION_KEYS: Record<QuestionKind, string> = {
  bool: 'settings.decision.sampleInstructionsBool',
  choice: 'settings.decision.sampleInstructionsChoice',
  score: 'settings.decision.sampleInstructionsScore',
};

/**
 * Settings → 模型 → Decision.
 *
 * Jev (TypeSafe System One) answers typed questions about a `state`; it is not a
 * chat model and does not speak `/chat/completions`. This page therefore owns its
 * own provider key, model switch, pricing table (input/output + foldable cache),
 * and a small console that exercises the real `decisions.classify` path.
 */
export function DecisionPage() {
  const { t } = useTranslation();
  const billingSettings = useBillingSettings();
  const models = useModels();
  const { catalog, loading } = useCatalog();
  const [query, setQuery] = useState('');
  const [selectedId, setSelectedId] = useState('');
  const [addOpen, setAddOpen] = useState(false);
  const [pendingProviderId, setPendingProviderId] = useState<string | null>(null);

  const [keyDraft, setKeyDraft] = useState('');
  const [savedKey, setSavedKey] = useState('');
  const [baseUrlDraft, setBaseUrlDraft] = useState('');
  const [priceDraft, setPriceDraft] = useState<Record<string, PriceDraft>>({});
  const [customOpen, setCustomOpen] = useState(false);
  const [customModel, setCustomModel] = useState(EMPTY_MODEL_DRAFT);
  const customRowRef = useRef<HTMLTableRowElement>(null);
  const [customError, setCustomError] = useState<string | null>(null);
  const [modelNotice, setModelNotice] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [savedNotice, setSavedNotice] = useState(false);
  const rowToggles = useModelToggle();
  const [showAdvancedColumns, setShowAdvancedColumns] = useState(
    () => typeof localStorage !== 'undefined' && localStorage.getItem(COLUMNS_STORAGE_KEY) === 'all',
  );

  const priceFields: readonly PriceField[] = showAdvancedColumns ? ALL_PRICE_FIELDS : BASE_PRICE_FIELDS;

  const toggleAdvancedColumns = () => {
    setShowAdvancedColumns((previous) => {
      const next = !previous;
      if (typeof localStorage !== 'undefined') {
        localStorage.setItem(COLUMNS_STORAGE_KEY, next ? 'all' : 'base');
      }
      return next;
    });
  };

  // Decision console: prefilled with ready-to-run defaults so users can verify
  // the real path in one click; kept local so a failed run never touches stored config.
  const [tryModelRef, setTryModelRef] = useState<ModelRef | null>(null);
  const [kind, setKind] = useState<QuestionKind>('bool');
  const [tryState, setTryState] = useState(() => t('settings.decision.sampleState'));
  const [instructions, setInstructions] = useState(() => t(SAMPLE_INSTRUCTION_KEYS.bool));
  const [choiceLines, setChoiceLines] = useState(() => t('settings.decision.sampleChoices'));
  const [levelLines, setLevelLines] = useState(() => t('settings.decision.sampleLevels'));
  const [trying, setTrying] = useState(false);
  const [tryError, setTryError] = useState<string | null>(null);

  const sampleInstructionSet = useMemo(
    () => new Set(Object.values(SAMPLE_INSTRUCTION_KEYS).map((key) => t(key))),
    [t],
  );

  const onKindChange = (nextKind: QuestionKind) => {
    setKind(nextKind);
    setInstructions((current) =>
      !current.trim() || sampleInstructionSet.has(current)
        ? t(SAMPLE_INSTRUCTION_KEYS[nextKind])
        : current,
    );
  };

  const isSampleModified =
    tryState !== t('settings.decision.sampleState') ||
    instructions !== t(SAMPLE_INSTRUCTION_KEYS[kind]) ||
    (kind === 'choice' && choiceLines !== t('settings.decision.sampleChoices')) ||
    (kind === 'score' && levelLines !== t('settings.decision.sampleLevels'));

  const resetTrySample = () => {
    setTryState(t('settings.decision.sampleState'));
    setInstructions(t(SAMPLE_INSTRUCTION_KEYS[kind]));
    setChoiceLines(t('settings.decision.sampleChoices'));
    setLevelLines(t('settings.decision.sampleLevels'));
    setTryError(null);
  };
  const [tryResult, setTryResult] = useState<{
    providerId?: string;
    model?: string;
    answers: Record<string, DecisionAnswer>;
    usage?: DecisionClassifyResult['usage'];
    /** The question that produced these answers, for labels and score rubrics. */
    question?: DecisionQuestion;
    /** What the user asked, shown as the result's heading. */
    instructions: string;
  } | null>(null);

  const providers = useMemo(
    () =>
      buildDecisionProviders(catalog, models.providers, (id) => providerMeta(id)?.name, {
        includeProviderId: pendingProviderId ?? undefined,
      }),
    [catalog, models.providers, pendingProviderId],
  );

  const selected = providers.find((entry) => entry.id === selectedId) ?? providers[0];
  const selectedConfig = selected?.config;
  const activeProviderId = selected?.id;
  const selectedBaseUrl = selected?.baseUrl;

  const defaultRef = models.defaults.decision;

  const selectableProviders = useMemo(
    () =>
      providers
        .filter((entry) => entry.hasKey)
        .map((entry) => ({ ...entry, models: entry.models.filter((model) => model.enabled) }))
        .filter((entry) => entry.models.length > 0),
    [providers],
  );

  const selectableModelGroups = useMemo(
    () =>
      selectableProviders.map((entry) => ({
        providerId: entry.id,
        providerName: entry.name,
        models: entry.models.map((model) => ({
          modelId: model.id,
          modelName: model.name,
          thinkingLevels: [],
        })),
      })),
    [selectableProviders],
  );

  const isSelectableModel = (ref: ModelRef | null | undefined): ref is ModelRef =>
    Boolean(
      ref &&
        selectableProviders.some(
          (entry) =>
            entry.id === ref.providerId &&
            entry.models.some((model) => model.id === ref.modelId),
        ),
    );

  const firstSelectableRef = useMemo<ModelRef | null>(() => {
    const firstProvider = selectableProviders[0];
    const firstModel = firstProvider?.models[0];
    return firstProvider && firstModel
      ? { providerId: firstProvider.id, modelId: firstModel.id }
      : null;
  }, [selectableProviders]);

  const effectiveTryRef: ModelRef | null = isSelectableModel(tryModelRef)
    ? tryModelRef
    : isSelectableModel(defaultRef)
      ? defaultRef
      : firstSelectableRef;

  const needle = query.trim().toLowerCase();
  const visibleProviders = providers.filter(
    (entry) =>
      !needle ||
      entry.id.includes(needle) ||
      entry.name.toLowerCase().includes(needle) ||
      entry.models.some((model) => model.id.toLowerCase().includes(needle)),
  );

  // Load the stored key lazily per selection; the field stays masked until the
  // eye is used, and an untouched save writes the same credential back.
  useEffect(() => {
    let alive = true;
    setKeyDraft('');
    setSavedKey('');
    if (activeProviderId) {
      void window.opc?.models
        .getKey(activeProviderId, 'decision')
        .then((key) => {
          if (alive) {
            setKeyDraft(key);
            setSavedKey(key);
          }
        })
        .catch(() => {});
    }
    return () => {
      alive = false;
    };
  }, [activeProviderId]);

  useEffect(() => setBaseUrlDraft(selectedBaseUrl ?? ''), [activeProviderId, selectedBaseUrl]);

  const defaultProtocol = defaultDecisionProtocol(selected);

  useEffect(() => {
    setCustomOpen(false);
    setCustomModel({ ...EMPTY_MODEL_DRAFT, api: defaultProtocol });
    setCustomError(null);
    setPriceDraft({});
    setModelNotice(null);
    setSaveError(null);
    setSavedNotice(false);
  }, [activeProviderId, defaultProtocol]);

  useEffect(() => {
    if (!customOpen) return;
    customRowRef.current?.scrollIntoView({ block: 'nearest' });
  }, [customOpen]);

  const priceOf = (model: DecisionModelView): PriceDraft =>
    priceDraft[model.id] ?? {
      input: model.inputUsdPerM ?? model.catalog?.price?.input ?? 0,
      output: model.outputUsdPerM ?? model.catalog?.price?.output ?? 0,
      cacheRead: model.cacheReadUsdPerM ?? model.catalog?.price?.cacheRead ?? 0,
      cacheWrite: model.cacheWriteUsdPerM ?? model.catalog?.price?.cacheWrite ?? 0,
    };

  /** Creates the provider row so a base URL / key / model has somewhere to live. */
  const ensureProvider = async (entry: DecisionProviderView) => {
    if (entry.config) return;
    await models.saveProvider({
      id: entry.id,
      name: entry.name,
      baseUrl: entry.baseUrl,
      api: entry.api,
      isCustom: false,
    });
  };

  /** Applies built-in catalog pricing to all classifier rows under the provider. */
  const applyOfficialPricing = async (entry: DecisionProviderView) => {
    setSaveError(null);
    setModelNotice(null);
    setSaving(true);
    try {
      await ensureProvider(entry);
      const bridge = window.opc?.models;
      const currentModels =
        (await bridge?.list())?.find((candidate) => candidate.id === entry.id)?.models ??
        entry.config?.models ??
        [];
      if (entry.catalogModels.length > 0) {
        const merged = mergeDecisionModels(currentModels, entry.catalogModels);
        const changed =
          merged.length !== currentModels.length ||
          merged.some((model, index) => model.capability !== currentModels[index]?.capability);
        if (changed) {
          await models.setModels(entry.id, merged);
        }
      }
      const result = await models.applyBuiltinPricing(entry.id);
      setPriceDraft({});
      const feedback = summarizePricingApply(t, result, entry.id, 'classifier');
      if (feedback) {
        setModelNotice(feedback.message);
        if (feedback.applied > 0) setSavedNotice(true);
      }
    } catch (error) {
      setSaveError(error instanceof Error ? error.message : String(error));
    } finally {
      setSaving(false);
    }
  };

  /** Turns every decision-capable row on in one write. */
  const enableAll = async (entry: DecisionProviderView) => {
    if (!entry.hasKey) return;
    setSaveError(null);
    setSaving(true);
    try {
      await ensureProvider(entry);
      // Catalog ids plus rows already stored as classifiers (hand-added ones).
      // A chat row that happens to share the provider is never converted.
      const eligible = new Set([
        ...entry.catalogModels.map((model) => model.id),
        ...(entry.config?.models ?? [])
          .filter(isDecisionStoredModel)
          .map((model) => model.id),
      ]);
      const merged = mergeDecisionModels(entry.config?.models ?? [], entry.catalogModels);
      await models.setModels(
        entry.id,
        merged.map((model) =>
          eligible.has(model.id)
            ? { ...model, capability: 'classifier' as const, decisionEnabled: true }
            : model,
        ),
      );
      await models.reload();
    } catch (error) {
      setSaveError(error instanceof Error ? error.message : String(error));
    } finally {
      setSaving(false);
    }
  };

  /**
   * A row's switch: on stores the row with `capability: 'classifier'`, off only
   * flips `decisionEnabled`. Turning off the current default clears it so the
   * API never resolves to a model that cannot run.
   */
  const setModelEnabled = (
    entry: DecisionProviderView,
    model: DecisionModelView,
    enabled: boolean,
  ) => {
    if (!entry.hasKey) return;
    return rowToggles.runToggle(`${entry.id}:${model.id}`, enabled, async () => {
      const bridge = window.opc?.models;
      setSaveError(null);
      try {
        await ensureProvider(entry);
        const current =
          (await bridge?.list())?.find((candidate) => candidate.id === entry.id)?.models ??
          entry.config?.models ??
          [];
        const previous = current.find((candidate) => candidate.id === model.id);
        const next = enabled
          ? [
              ...current.filter((candidate) => candidate.id !== model.id),
              {
                ...(previous ??
                  toDecisionModelOption(
                    model.catalog ?? {
                      id: model.id,
                      name: model.name,
                      type: 'classifier',
                      api: model.api ?? DECISION_PROTOCOLS[0],
                    },
                    false,
                  )),
                id: model.id,
                name: model.name,
                capability: 'classifier' as const,
                api: model.api ?? previous?.api,
                decisionEnabled: true,
              },
            ]
          : previous && previous.capability === 'classifier'
            ? current.map((candidate) =>
                candidate.id === model.id ? { ...candidate, decisionEnabled: false } : candidate,
              )
            : current;
        await models.setModels(entry.id, next);

        const isDefault = defaultRef?.providerId === entry.id && defaultRef.modelId === model.id;
        if (!enabled && isDefault) await models.setDefault('decision', null);
      } catch (error) {
        setSaveError(error instanceof Error ? error.message : String(error));
      }
    });
  };

  const customRowFilled = Boolean(
    customModel.id.trim() ||
      customModel.name.trim() ||
      customModel.input.trim() ||
      customModel.output.trim() ||
      customModel.cacheRead.trim() ||
      customModel.cacheWrite.trim(),
  );
  const keyDirty = Boolean(selected) && keyDraft !== savedKey;
  const baseUrlDirty = baseUrlDraft.trim() !== (selectedBaseUrl ?? '').trim();
  const pricesDirty = Object.keys(priceDraft).length > 0;
  const dirty = keyDirty || baseUrlDirty || pricesDirty || (customOpen && customRowFilled);

  const cancelCustomModel = () => {
    setCustomOpen(false);
    setCustomModel({ ...EMPTY_MODEL_DRAFT, api: defaultProtocol });
    setCustomError(null);
  };

  const discardChanges = () => {
    setKeyDraft(savedKey);
    setBaseUrlDraft(selectedBaseUrl ?? '');
    setPriceDraft({});
    setCustomOpen(false);
    setCustomModel({ ...EMPTY_MODEL_DRAFT, api: defaultProtocol });
    setCustomError(null);
    setModelNotice(null);
    setSaveError(null);
    setSavedNotice(false);
  };

  /** One save writes the panel: key, Base URL, edited pricing and custom row. */
  const saveAll = async () => {
    const bridge = window.opc?.models;
    if (!selected || !bridge) return;
    if (customOpen && customRowFilled && !customModel.id.trim()) {
      setCustomError(t('settings.llm.modelIdRequired'));
      return;
    }
    setSaveError(null);
    setCustomError(null);
    setModelNotice(null);
    setSaving(true);
    try {
      await ensureProvider(selected);
      if (keyDirty) {
        await bridge.setKey(selected.id, keyDraft, 'decision');
        setSavedKey(keyDraft);
      }
      if (baseUrlDirty) {
        await bridge.saveProvider({
          id: selected.id,
          name: selected.name,
          baseUrl: baseUrlDraft.trim() || selected.baseUrl,
          api: selectedConfig?.api ?? selected.api,
          isCustom: selected.id === WORDLESS_PROVIDER_ID ? false : (selectedConfig?.isCustom ?? false),
          icon: selectedConfig?.icon,
        });
      }
      if (pricesDirty) {
        const currentModels =
          (await bridge.list()).find((candidate) => candidate.id === selected.id)?.models ??
          selected.config?.models ??
          [];
        const unstoredDirty = Object.keys(priceDraft).filter(
          (id) => !currentModels.some((entry) => entry.id === id && entry.capability === 'classifier'),
        );
        if (unstoredDirty.length > 0) {
          const dirtySet = new Set(unstoredDirty);
          const viewById = new Map(selected.models.map((item) => [item.id, item]));
          const catalogForDirty = selected.catalogModels.filter((item) => dirtySet.has(item.id));
          const merged = mergeDecisionModels(currentModels, catalogForDirty).map((entry) =>
            dirtySet.has(entry.id) ? { ...entry, capability: 'classifier' as const } : entry,
          );
          const present = new Set(merged.map((entry) => entry.id));
          for (const id of unstoredDirty) {
            if (present.has(id)) continue;
            const view = viewById.get(id);
            merged.push(
              toDecisionModelOption(
                view?.catalog ?? {
                  id,
                  name: view?.name ?? id,
                  type: 'classifier',
                  api: view?.api ?? defaultProtocol,
                },
                view?.enabled === true,
              ),
            );
          }
          await bridge.setModels(selected.id, merged);
        }
        for (const [modelId, price] of Object.entries(priceDraft)) {
          await bridge.setModelPricing(selected.id, modelId, price);
        }
        setPriceDraft({});
      }
      if (customOpen && customModel.id.trim()) {
        await bridge.addModel(selected.id, {
          id: customModel.id.trim(),
          name: customModel.name.trim() || undefined,
          api: customModel.api,
          capability: 'classifier',
          inputUsdPerM: parseDraftRate(customModel.input),
          outputUsdPerM: parseDraftRate(customModel.output),
          cacheReadUsdPerM: parseDraftRate(customModel.cacheRead),
          cacheWriteUsdPerM: parseDraftRate(customModel.cacheWrite),
        });
        setCustomModel({ ...EMPTY_MODEL_DRAFT, api: defaultProtocol });
        setCustomOpen(false);
      }
      await models.reload();
      setSavedNotice(true);
    } catch (error) {
      setSaveError(error instanceof Error ? error.message : String(error));
    } finally {
      setSaving(false);
    }
  };

  /**
   * Deletes a provider this page created, together with its key and models.
   * Built-in providers are refused by the main process, so the button is only
   * rendered for custom rows; a `default.decision` pointing here is cleared in
   * the same call, otherwise the next classify would resolve to a missing model.
   */
  const removeSelectedProvider = async () => {
    if (!selected?.config?.isCustom || selected.id === WORDLESS_PROVIDER_ID) return;
    if (!window.confirm(t('settings.llm.removeConfirm', { name: selected.name }))) return;
    setSaveError(null);
    setSaving(true);
    try {
      await models.removeProvider(selected.id);
      setSelectedId('');
    } catch (error) {
      setSaveError(error instanceof Error ? error.message : String(error));
    } finally {
      setSaving(false);
    }
  };

  /** Builds one typed question from the console's form. */
  const buildQuestion = (): DecisionQuestion | { error: string } => {
    const text = instructions.trim();
    // System One services take `instructions` as the question itself; an empty
    // one would ask the model to classify nothing.
    if (!text) return { error: t('settings.decision.needInstructions') };
    if (kind === 'bool') {
      return {
        type: 'bool',
        instructions: text,
        criteria: {
          true: t('settings.decision.boolTrue'),
          false: t('settings.decision.boolFalse'),
        },
      };
    }

    if (kind === 'choice') {
      const criteria: Record<string, string> = {};
      for (const line of choiceLines.split('\n')) {
        const trimmed = line.trim();
        if (!trimmed) continue;
        const [name, ...rest] = trimmed.split('=');
        const label = name?.trim();
        if (!label) continue;
        criteria[label] = rest.join('=').trim() || label;
      }
      if (Object.keys(criteria).length < 2) return { error: t('settings.decision.needTwoChoices') };
      return { type: 'choice', instructions: text, criteria };
    }

    const levels = levelLines
      .split('\n')
      .map((line) => line.trim())
      .filter(Boolean);
    if (levels.length < 2) return { error: t('settings.decision.needTwoLevels') };
    return { type: 'score', instructions: text, criteria: levels };
  };

  const runDecision = async () => {
    if (!effectiveTryRef) {
      setTryError(t('settings.decision.needModel'));
      return;
    }
    if (!tryState.trim()) {
      setTryError(t('settings.decision.needState'));
      return;
    }
    const question = buildQuestion();
    if ('error' in question) {
      setTryError(question.error);
      return;
    }
    const bridge = window.opc?.decisions;
    if (!bridge) {
      setTryError(t('settings.decision.bridgeMissing'));
      return;
    }

    setTryError(null);
    setTryResult(null);
    setTrying(true);
    try {
      const result = await bridge.classify({
        state: tryState,
        questions: { answer: question },
        providerId: effectiveTryRef.providerId,
        modelId: effectiveTryRef.modelId,
      });
      if (!result.ok) {
        setTryError(result.error ?? t('settings.decision.runFailed'));
        return;
      }
      setTryResult({
        providerId: effectiveTryRef.providerId,
        model: result.model ?? effectiveTryRef.modelId,
        answers: result.answers ?? {},
        usage: result.usage,
        question,
        instructions: question.instructions,
      });
    } catch (error) {
      setTryError(error instanceof Error ? error.message : String(error));
    } finally {
      setTrying(false);
    }
  };

  return (
    <>
      <PageHeader
        crumbs={[t('settings.group.models'), 'Decision']}
        title={t('settings.decision.title')}
        description={t('settings.decision.desc')}
      />

      <div className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-line bg-surface px-4 py-3 shadow-card">
        <div className="min-w-0">
          <div className="flex items-center gap-2 text-sm text-ink">
            {t('settings.decision.defaultTitle')}
          </div>
          <div className="mt-0.5 text-xs-plus text-ink-tertiary">
            {defaultRef ? (
              <span className="font-mono select-text">
                {defaultRef.providerId}/{defaultRef.modelId}
              </span>
            ) : (
              t('settings.decision.noDefault')
            )}
          </div>
        </div>
        <div className="w-[22rem] max-w-full shrink-0">
          <ModelPicker
            ariaLabel={t('settings.decision.defaultTitle')}
            title={t('settings.decision.defaultTitle')}
            groups={selectableModelGroups}
            value={defaultRef}
            allowThinking={false}
            clearLabel={t('settings.decision.noDefault')}
            emptyLabel={t('settings.decision.noDefault')}
            onClear={() => void models.setDefault('decision', null)}
            onSelect={(selection) =>
              void models.setDefault('decision', {
                providerId: selection.providerId,
                modelId: selection.modelId,
              })
            }
          />
          {selectableProviders.length === 0 ? (
            <p className="mt-1 text-2xs text-ink-quaternary">{t('settings.decision.noneEnabled')}</p>
          ) : null}
        </div>
      </div>

      <Section
        title={t('settings.decision.providersTitle')}
        description={t('settings.decision.providersDesc')}
        action={
          <button type="button" data-testid="add-provider" onClick={() => setAddOpen(true)} className={buttonClass.secondary}>
            <Plus className="size-3.5" />
            {t('settings.llm.addProvider')}
          </button>
        }
      >
        <div className="flex min-h-[30rem]">
          <div className="flex w-[14.75rem] shrink-0 flex-col border-r border-line bg-sidebar">
            <div className="p-2.5">
              <div className="relative">
                <Search className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-ink-quaternary" />
                <TextField
                  ariaLabel={t('common.search')}
                  value={query}
                  onChange={setQuery}
                  placeholder={t('settings.decision.search')}
                  className="pl-8"
                />
              </div>
            </div>
            <nav className="flex-1 overflow-y-auto px-2 pb-3">
              {visibleProviders.map((entry) => {
                const active = entry.id === selected?.id;
                return (
                  <button
                    key={entry.id}
                    type="button"
                    data-testid="provider-row"
                    onClick={() => setSelectedId(entry.id)}
                    className={cn(
                      'flex h-11 w-full items-center gap-2.5 rounded-lg px-2 text-left transition-colors',
                      active ? 'bg-surface-active' : 'hover:bg-ink/5',
                    )}
                  >
                    <ProviderMark providerId={entry.id} size="sm" />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm-plus font-medium text-ink">{entry.name}</span>
                      <span className="block truncate font-mono text-2xs text-ink-tertiary">
                        {t('settings.decision.enabledOf', {
                          enabled: entry.models.filter((model) => model.enabled).length,
                          total: entry.models.length,
                        })}
                      </span>
                    </span>
                    <span
                      className="size-2 shrink-0 rounded-full"
                      style={{
                        background: entry.hasKey ? 'var(--success)' : 'var(--text-quaternary)',
                      }}
                    />
                  </button>
                );
              })}
              {visibleProviders.length === 0 && !loading ? (
                <p className="px-3 py-6 text-center text-sm text-ink-tertiary">
                  {t('settings.decision.emptyProvider')}
                </p>
              ) : null}
              {loading ? <p className="px-3 py-4 text-sm text-ink-tertiary">…</p> : null}
            </nav>
          </div>

          <div className="flex min-w-0 flex-1 flex-col">
            {!selected ? (
              <p className="p-6 text-sm text-ink-tertiary">{t('settings.decision.emptyProvider')}</p>
            ) : (
              <>
                <div className="flex items-start gap-3 border-b border-line px-5 py-4">
                  <ProviderMark providerId={selected.id} size="lg" />
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <h4 className="text-lg font-bold text-ink">{selected.name}</h4>
                      <StatusBadge
                        tone={selected.config ? (selected.hasKey ? 'green' : 'amber') : 'gray'}
                        label={
                          selected.config
                            ? selected.hasKey
                              ? t('settings.llm.keyReady')
                              : t('settings.llm.keyMissing')
                            : t('settings.llm.unconfigured')
                        }
                      />
                    </div>
                    <p className="mt-1 text-sm leading-relaxed text-ink-tertiary">
                      {selected.models.length} {t('settings.decision.models')}
                    </p>
                  </div>
                  <div className="flex shrink-0 flex-col items-end gap-1">
                    <div className="flex flex-wrap items-center justify-end gap-2">
                      <span
                        aria-live="polite"
                        className={cn(
                          'w-12 shrink-0 text-right text-2xs',
                          dirty ? 'text-ink-tertiary' : 'text-success',
                        )}
                      >
                        {dirty ? t('settings.llm.unsaved') : savedNotice ? t('settings.llm.saved') : null}
                      </span>
                      {selected.config?.isCustom && selected.id !== WORDLESS_PROVIDER_ID ? (
                        <button
                          type="button"
                          data-testid="remove-decision-provider"
                          disabled={saving}
                          onClick={() => void removeSelectedProvider()}
                          aria-label={t('settings.llm.removeProvider')}
                          title={t('settings.llm.removeProvider')}
                          className="flex size-7 items-center justify-center rounded-md text-danger transition-colors hover:bg-danger/10 disabled:opacity-50"
                        >
                          <Trash2 className="size-3.5" />
                        </button>
                      ) : null}
                      <button type="button" disabled={!dirty || saving} onClick={discardChanges} className={buttonClass.secondary}>
                        {t('settings.llm.discard')}
                      </button>
                      <button
                        type="button"
                        data-testid="save-provider"
                        disabled={!dirty || saving}
                        aria-busy={saving}
                        onClick={() => void saveAll()}
                        className={cn(buttonClass.primary, 'relative')}
                      >
                        <span className={cn(saving && 'invisible')}>{t('common.save')}</span>
                        {saving ? (
                          <Loader2
                            className="pointer-events-none absolute inset-0 m-auto size-3.5 animate-spin motion-reduce:animate-[spin_6s_linear_infinite]"
                            aria-hidden="true"
                          />
                        ) : null}
                      </button>
                    </div>
                    {saveError ? (
                      <p className="max-w-[16rem] text-right text-2xs text-danger">{saveError}</p>
                    ) : null}
                  </div>
                </div>

                <div className="space-y-4 px-5 py-4">
                  <div>
                    <div className="mb-1.5 flex items-center gap-1.5 text-sm font-medium text-ink-secondary">
                      <Link2 className="size-3.5 text-ink-tertiary" />
                      {t('models.field.baseUrl')}
                    </div>
                    <TextField
                      mono
                      ariaLabel={t('models.field.baseUrl')}
                      value={baseUrlDraft}
                      onChange={(next) => {
                        setBaseUrlDraft(next);
                        setSavedNotice(false);
                      }}
                      placeholder="https://api.example.com/v1"
                    />
                    <p className="mt-1 text-2xs text-ink-quaternary">
                      {baseUrlDirty
                        ? t('settings.decision.currentBaseUrl', { url: selected.baseUrl || '—' })
                        : t('settings.llm.baseUrlHint')}
                    </p>
                  </div>

                  <div>
                    <div className="mb-1.5 flex items-center justify-between">
                      <span className="flex items-center gap-1.5 text-sm font-medium text-ink-secondary">
                        <KeyRound className="size-3.5 text-ink-tertiary" />
                        {t('models.field.key')}
                      </span>
                      {selected.hasKey ? <KeyTag>{t('settings.llm.keyReady')}</KeyTag> : null}
                    </div>
                    <SecretField
                      ariaLabel={t('models.field.key')}
                      value={keyDraft}
                      onChange={(next) => {
                        setKeyDraft(next);
                        setSavedNotice(false);
                      }}
                      placeholder={t('settings.decision.keyPlaceholder')}
                    />
                  </div>

                  <div>
                    <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2">
                      <span className="text-sm font-medium text-ink-secondary">
                        {t('settings.decision.modelsTitle')}
                      </span>
                      <div className="flex flex-wrap items-center gap-3">
                        <button
                          type="button"
                          data-testid="toggle-columns"
                          aria-pressed={showAdvancedColumns}
                          title={
                            showAdvancedColumns
                              ? t('settings.llm.columnsHide')
                              : t('settings.llm.columnsShow')
                          }
                          onClick={toggleAdvancedColumns}
                          className="flex items-center gap-0.5 text-xs text-accent-ink hover:text-accent"
                        >
                          {showAdvancedColumns
                            ? t('settings.llm.columnsHide')
                            : t('settings.llm.columnsShow')}
                          <ChevronDown
                            className={cn(
                              'size-3 transition-transform',
                              showAdvancedColumns && 'rotate-180',
                            )}
                          />
                        </button>
                        <button
                          type="button"
                          data-testid="add-custom-model"
                          onClick={() => {
                            setCustomError(null);
                            setCustomOpen(true);
                          }}
                          className="text-xs text-accent-ink hover:text-accent"
                        >
                          {t('settings.decision.addModel')}
                        </button>
                        <button
                          type="button"
                          data-testid="apply-builtin-pricing"
                          disabled={saving || selected.models.length === 0}
                          onClick={() => void applyOfficialPricing(selected)}
                          className="text-xs text-accent-ink hover:text-accent disabled:cursor-not-allowed disabled:opacity-40"
                        >
                          {t('settings.pricing.useOfficial')}
                        </button>
                        <button
                          type="button"
                          data-testid="enable-all-decision-models"
                          disabled={!selected.hasKey || saving || selected.models.length === 0}
                          onClick={() => void enableAll(selected)}
                          className="text-xs text-accent-ink hover:text-accent disabled:cursor-not-allowed disabled:opacity-40"
                        >
                          {t('settings.decision.enableAll')}
                        </button>
                      </div>
                    </div>
                    {customError ? <p className="mb-2 text-xs text-danger">{customError}</p> : null}
                    {modelNotice ? (
                      <p data-testid="decision-pricing-notice" className="mb-2 text-2xs text-ink-tertiary">
                        {modelNotice}
                      </p>
                    ) : null}

                    <div className="overflow-hidden rounded-lg border border-line">
                      <div
                        tabIndex={0}
                        role="region"
                        aria-label={t('settings.decision.modelsTitle')}
                        data-testid="decision-model-table"
                        className="max-h-[22rem] overflow-auto [scrollbar-gutter:stable] focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-accent/40"
                      >
                        <table
                          className="w-full table-fixed border-collapse text-sm"
                          style={{ minWidth: showAdvancedColumns ? '49.5rem' : '40rem' }}
                        >
                          <colgroup>
                            <col />
                            <col style={{ width: '9.5rem' }} />
                            <col style={{ width: '4.75rem' }} />
                            <col style={{ width: '4.75rem' }} />
                            {showAdvancedColumns ? (
                              <>
                                <col style={{ width: '4.75rem' }} />
                                <col style={{ width: '4.75rem' }} />
                              </>
                            ) : null}
                            <col style={{ width: '3.25rem' }} />
                          </colgroup>
                          <thead>
                            <tr className="text-2xs text-ink-tertiary">
                              <th
                                scope="col"
                                className="sticky top-0 z-10 border-b border-line bg-surface-muted px-3 py-1.5 text-left font-medium"
                              >
                                {t('settings.llm.col.name')}
                              </th>
                              <th
                                scope="col"
                                className="sticky top-0 z-10 border-b border-line bg-surface-muted px-2 py-1.5 text-left font-medium"
                              >
                                {t('settings.decision.protocol')}
                              </th>
                              <th
                                scope="col"
                                className="sticky top-0 z-10 border-b border-line bg-surface-muted px-1 py-1.5 text-right font-medium"
                              >
                                {t('settings.pricing.input')}
                              </th>
                              <th
                                scope="col"
                                className="sticky top-0 z-10 border-b border-line bg-surface-muted px-1 py-1.5 text-right font-medium"
                              >
                                {t('settings.pricing.output')}
                              </th>
                              {showAdvancedColumns ? (
                                <>
                                  <th
                                    scope="col"
                                    className="sticky top-0 z-10 border-b border-line bg-surface-muted px-1 py-1.5 text-right font-medium"
                                  >
                                    {t('settings.pricing.cacheRead')}
                                  </th>
                                  <th
                                    scope="col"
                                    className="sticky top-0 z-10 border-b border-line bg-surface-muted px-1 py-1.5 text-right font-medium"
                                  >
                                    {t('settings.pricing.cacheWrite')}
                                  </th>
                                </>
                              ) : null}
                              <th
                                scope="col"
                                className="sticky top-0 z-10 border-b border-line bg-surface-muted px-1 py-1.5 text-center font-medium"
                              >
                                <span className="sr-only">{t('settings.decision.enabled')}</span>
                              </th>
                            </tr>
                          </thead>
                          <tbody className="[&>tr:first-child]:border-t-0">
                            {selected.models.map((model) => {
                              const price = priceOf(model);
                              const priceDirty = Boolean(priceDraft[model.id]);
                              const firstStoredTier = model.tiers?.[0];
                              const firstCatalogTier = model.catalog?.price?.tiers?.[0];
                              const tierHint = firstStoredTier
                                ? {
                                    threshold: firstStoredTier.inputTokensAbove,
                                    input: firstStoredTier.inputUsdPerM,
                                    output: firstStoredTier.outputUsdPerM,
                                  }
                                : firstCatalogTier
                                  ? {
                                      threshold: firstCatalogTier.inputTokensAbove,
                                      input: firstCatalogTier.input,
                                      output: firstCatalogTier.output,
                                    }
                                  : null;
                              return (
                                <tr key={model.id} data-testid="decision-model-row" className="border-t border-line align-middle">
                                  <td className="px-3 py-1.5">
                                    <div className="flex items-center gap-2">
                                      <ProviderMark
                                        providerId={modelVendorProviderId(model.id, selected.id)}
                                        size="sm"
                                      />
                                      <span className="min-w-0 flex-1">
                                        <span className="flex items-center gap-1.5">
                                          <span className="truncate text-sm-plus text-ink" title={model.name}>
                                            {model.name}
                                          </span>
                                          {tierHint ? (
                                            <span
                                              title={t('settings.decision.tieredTitle', {
                                                threshold: tierHint.threshold.toLocaleString(),
                                                input: tierHint.input,
                                                output: tierHint.output,
                                              })}
                                              className="shrink-0 rounded bg-surface-muted px-1 py-0.5 font-mono text-3xs text-ink-tertiary"
                                            >
                                              {t('settings.decision.tieredBadge', {
                                                k: Math.round(tierHint.threshold / 1000),
                                              })}
                                            </span>
                                          ) : null}
                                        </span>
                                        <span className="block truncate font-mono text-2xs text-ink-tertiary" title={model.id}>
                                          {model.id}
                                        </span>
                                      </span>
                                    </div>
                                  </td>
                                  <td className="px-2 py-1.5">
                                    <span className="block truncate font-mono text-2xs text-ink-tertiary" title={model.api ?? '—'}>
                                      {model.api ?? '—'}
                                    </span>
                                  </td>
                                  {priceFields.map((field) => (
                                    <td key={field} className="px-1 py-1.5">
                                      <input
                                        type="number"
                                        step="0.001"
                                        min={0}
                                        inputMode="decimal"
                                        aria-label={`${model.id} ${t(`settings.pricing.${field}`)}`}
                                        value={price[field]}
                                        onChange={(event) => {
                                          const raw = Number(event.target.value);
                                          const nextValue = Number.isFinite(raw) && raw >= 0 ? raw : 0;
                                          setSavedNotice(false);
                                          setPriceDraft((previous) => ({
                                            ...previous,
                                            [model.id]: { ...price, [field]: nextValue },
                                          }));
                                        }}
                                        className={cn(
                                          'h-6 w-full rounded border bg-surface px-1 text-right font-mono text-2xs text-ink focus-visible:border-accent focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-accent/30',
                                          priceDirty ? 'border-accent bg-accent/5' : 'border-line',
                                        )}
                                      />
                                    </td>
                                  ))}
                                  <td className="px-1 py-1.5">
                                    <div className="flex items-center justify-center">
                                      <Toggle
                                        label={`${model.name} ${t('settings.decision.enabled')}`}
                                        checked={
                                          selected.hasKey &&
                                          rowToggles.checkedOf(`${selected.id}:${model.id}`, model.enabled)
                                        }
                                        disabled={!selected.hasKey}
                                        title={selected.hasKey ? undefined : t('settings.decision.enableNeedsKey')}
                                        onChange={(next) => void setModelEnabled(selected, model, next)}
                                      />
                                    </div>
                                  </td>
                                </tr>
                              );
                            })}

                            {customOpen ? (
                              <tr
                                ref={customRowRef}
                                data-testid="custom-decision-model-row"
                                className="border-t border-accent/40 bg-accent/5 align-middle"
                              >
                                <td className="px-3 py-1.5">
                                  <div className="flex items-start gap-1.5">
                                    <div className="min-w-0 flex-1 space-y-1">
                                      <input
                                        value={customModel.name}
                                        onChange={(event) =>
                                          setCustomModel((current) => ({ ...current, name: event.target.value }))
                                        }
                                        onKeyDown={(event) => {
                                          if (event.key === 'Escape') cancelCustomModel();
                                        }}
                                        aria-label={t('settings.llm.col.name')}
                                        placeholder={t('settings.llm.nameOptional')}
                                        className="h-6 w-full rounded border border-line bg-surface px-1 text-sm-plus font-medium text-ink focus-visible:border-accent focus-visible:outline-none"
                                      />
                                      <input
                                        data-testid="custom-decision-model-id"
                                        autoFocus
                                        value={customModel.id}
                                        onChange={(event) =>
                                          setCustomModel((current) => ({ ...current, id: event.target.value }))
                                        }
                                        onKeyDown={(event) => {
                                          if (event.key === 'Escape') cancelCustomModel();
                                        }}
                                        aria-label={t('settings.llm.modelId')}
                                        placeholder={t('settings.decision.addModelPlaceholder')}
                                        spellCheck={false}
                                        className="h-6 w-full rounded border border-line bg-surface px-1 font-mono text-2xs text-ink focus-visible:border-accent focus-visible:outline-none"
                                      />
                                    </div>
                                    <button
                                      type="button"
                                      onClick={cancelCustomModel}
                                      aria-label={t('common.cancel')}
                                      title={t('common.cancel')}
                                      className="mt-0.5 flex size-5 shrink-0 items-center justify-center rounded text-ink-tertiary transition-colors hover:bg-ink/5"
                                    >
                                      <X className="size-3" />
                                    </button>
                                  </div>
                                </td>
                                <td className="px-2 py-1.5">
                                  <Select
                                    ariaLabel={t('settings.decision.protocol')}
                                    value={customModel.api}
                                    onValueChange={(api) => setCustomModel((current) => ({ ...current, api }))}
                                    size="compact"
                                    className="font-mono text-2xs text-ink-tertiary"
                                    options={DECISION_PROTOCOLS.map((protocol) => ({ value: protocol, label: protocol }))}
                                  />
                                </td>
                                {priceFields.map((field) => (
                                  <td key={field} className="px-1 py-1.5">
                                    <input
                                      type="number"
                                      step="0.001"
                                      min={0}
                                      inputMode="decimal"
                                      value={customModel[field]}
                                      onChange={(event) =>
                                        setCustomModel((current) => ({
                                          ...current,
                                          [field]: event.target.value,
                                        }))
                                      }
                                      aria-label={`${t('settings.llm.modelId')} ${t(`settings.pricing.${field}`)}`}
                                      placeholder="0"
                                      className="h-6 w-full rounded border border-line bg-surface px-1 text-right font-mono text-2xs text-ink focus-visible:border-accent focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-accent/30"
                                    />
                                  </td>
                                ))}
                                <td className="px-1 py-1.5" />
                              </tr>
                            ) : null}
                          </tbody>
                        </table>
                      </div>
                    </div>
                    <p className="mt-1.5 text-xs text-ink-tertiary">{t('settings.decision.pricingHint')}</p>
                    <p className="mt-1 text-xs text-ink-tertiary">{t('settings.decision.configHint')}</p>
                  </div>

                  {models.error ? <p className="text-xs text-danger">{models.error}</p> : null}
                </div>
              </>
            )}
          </div>
        </div>
      </Section>

      <div className="mt-4">
        <Section title={t('settings.decision.tryTitle')} description={t('settings.decision.tryDesc')}>
          <div className="space-y-3 px-4 py-3.5">
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-line bg-surface-muted/50 px-3 py-2.5">
              <div className="min-w-0">
                <div className="text-sm font-medium text-ink-secondary">
                  {t('settings.decision.tryModel')}
                </div>
                <div className="mt-0.5 text-2xs text-ink-tertiary">
                  {effectiveTryRef ? (
                    <span className="font-mono select-text">
                      {effectiveTryRef.providerId}/{effectiveTryRef.modelId}
                    </span>
                  ) : (
                    t('settings.decision.noneEnabled')
                  )}
                </div>
              </div>
              <div className="w-[22rem] max-w-full shrink-0">
                <ModelPicker
                  ariaLabel={t('settings.decision.tryModel')}
                  title={t('settings.decision.tryModel')}
                  testId="decision-try-model-picker"
                  groups={selectableModelGroups}
                  value={effectiveTryRef}
                  allowThinking={false}
                  emptyLabel={t('settings.decision.noneEnabled')}
                  disabled={selectableProviders.length === 0}
                  onSelect={(selection) => {
                    setTryModelRef({
                      providerId: selection.providerId,
                      modelId: selection.modelId,
                    });
                    setTryError(null);
                  }}
                />
              </div>
            </div>

            <label className="block">
              <span className="mb-1 block text-sm font-medium text-ink-secondary">
                {t('settings.decision.state')}
              </span>
              <textarea
                data-testid="decision-state"
                value={tryState}
                onChange={(event) => setTryState(event.target.value)}
                placeholder={t('settings.decision.statePlaceholder')}
                rows={4}
                className="w-full resize-y rounded-lg border border-line bg-surface px-2.5 py-2 text-sm text-ink outline-none focus:border-accent"
              />
            </label>

            <div className="flex flex-wrap items-end gap-3">
              <label className="w-40">
                <span className="mb-1 block text-sm font-medium text-ink-secondary">
                  {t('settings.decision.questionType')}
                </span>
                <SelectField
                  ariaLabel={t('settings.decision.questionType')}
                  value={kind}
                  onChange={(next) => onKindChange(next as QuestionKind)}
                >
                  <option value="bool">{t('settings.decision.bool')}</option>
                  <option value="choice">{t('settings.decision.choice')}</option>
                  <option value="score">{t('settings.decision.score')}</option>
                </SelectField>
              </label>
              <label className="min-w-[16rem] flex-1">
                <span className="mb-1 block text-sm font-medium text-ink-secondary">
                  {t('settings.decision.instructions')}
                </span>
                <TextField
                  ariaLabel={t('settings.decision.instructions')}
                  value={instructions}
                  onChange={setInstructions}
                  placeholder={t('settings.decision.instructionsPlaceholder')}
                />
              </label>
            </div>

            {kind === 'choice' ? (
              <label className="block">
                <span className="mb-1 block text-sm font-medium text-ink-secondary">
                  {t('settings.decision.criteriaChoices')}
                </span>
                <textarea
                  data-testid="decision-choices"
                  value={choiceLines}
                  onChange={(event) => setChoiceLines(event.target.value)}
                  placeholder={t('settings.decision.criteriaChoicesPlaceholder')}
                  rows={3}
                  className="w-full resize-y rounded-lg border border-line bg-surface px-2.5 py-2 font-mono text-xs text-ink outline-none focus:border-accent"
                />
              </label>
            ) : null}

            {kind === 'score' ? (
              <label className="block">
                <span className="mb-1 block text-sm font-medium text-ink-secondary">
                  {t('settings.decision.criteriaLevels')}
                </span>
                <textarea
                  data-testid="decision-levels"
                  value={levelLines}
                  onChange={(event) => setLevelLines(event.target.value)}
                  placeholder={t('settings.decision.criteriaLevelsPlaceholder')}
                  rows={3}
                  className="w-full resize-y rounded-lg border border-line bg-surface px-2.5 py-2 font-mono text-xs text-ink outline-none focus:border-accent"
                />
              </label>
            ) : null}

            <div className="flex flex-wrap items-center gap-3">
              <button
                type="button"
                data-testid="run-decision"
                disabled={trying || !effectiveTryRef}
                onClick={() => void runDecision()}
                className={buttonClass.primary}
              >
                {trying ? (
                  <Loader2 className="size-3.5 animate-spin" />
                ) : (
                  <Play className="size-3.5" />
                )}
                {trying ? t('settings.decision.running') : t('settings.decision.run')}
              </button>
              {isSampleModified ? (
                <button
                  type="button"
                  data-testid="reset-decision-sample"
                  disabled={trying}
                  onClick={resetTrySample}
                  className="text-xs text-ink-tertiary transition-colors hover:text-accent-ink disabled:opacity-40"
                >
                  {t('settings.decision.resetSample')}
                </button>
              ) : null}
              {tryError ? <p className="text-xs text-danger">{tryError}</p> : null}
            </div>

            {tryResult ? (
              <div data-testid="decision-result" className="rounded-lg border border-line bg-surface-muted px-3 py-2.5">
                <div className="mb-2 flex flex-wrap items-center gap-x-3 text-2xs text-ink-tertiary">
                  <span className="font-mono">
                    {tryResult.providerId && tryResult.model
                      ? `${tryResult.providerId}/${tryResult.model}`
                      : (tryResult.model ?? '—')}
                  </span>
                  {tryResult.usage ? (
                    <>
                      <span>
                        {t('settings.decision.usage', {
                          input: tryResult.usage.inputTokens,
                          output: tryResult.usage.outputTokens,
                        })}
                      </span>
                      {(tryResult.usage.cacheReadTokens ?? 0) > 0 ||
                      (tryResult.usage.cacheWriteTokens ?? 0) > 0 ? (
                        <span>
                          {t('settings.decision.usageCache', {
                            cacheRead: tryResult.usage.cacheReadTokens ?? 0,
                            cacheWrite: tryResult.usage.cacheWriteTokens ?? 0,
                          })}
                        </span>
                      ) : null}
                      {tryResult.usage.costUsd !== undefined ? (
                        <span data-testid="decision-result-cost" className="font-mono text-ink-secondary">
                          {t('settings.decision.costValue', {
                            cost: formatMoney(tryResult.usage.costUsd, billingSettings, {
                              digits: tryResult.usage.costUsd < 0.001 ? 6 : 4,
                            }),
                          })}
                        </span>
                      ) : null}
                    </>
                  ) : null}
                </div>
                {Object.entries(tryResult.answers).map(([name, answer]) => {
                  const view = describeAnswer(answer, tryResult.question);
                  return (
                    <div key={name} className="border-t border-line/60 py-2 first:border-t-0 first:pt-0">
                      <div className="text-xs text-ink-tertiary">
                        {tryResult.instructions || name}
                      </div>
                      <div className="mt-0.5 flex flex-wrap items-baseline gap-x-2">
                        {view.kind === 'bool' ? (
                          <span
                            data-testid="decision-answer-bool"
                            className={cn(
                              'text-base-plus font-semibold',
                              view.yes ? 'text-success' : 'text-ink',
                            )}
                          >
                            {view.yes
                              ? t('settings.decision.answerYes')
                              : t('settings.decision.answerNo')}
                          </span>
                        ) : (
                          <span
                            data-testid="decision-answer-value"
                            className="text-base-plus font-semibold text-ink"
                          >
                            {view.value}
                          </span>
                        )}
                        {view.meaning ? (
                          <span className="text-xs text-ink-tertiary">{view.meaning}</span>
                        ) : null}
                      </div>
                      <div className="mt-0.5 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-2xs text-ink-tertiary">
                        <span className="tabular-nums">
                          {view.probabilistic
                            ? t('settings.decision.probabilityValue', {
                                value: formatPercent(view.confidence),
                              })
                            : t('settings.decision.confidenceValue', {
                                value: formatPercent(view.confidence),
                              })}
                        </span>
                        {view.threshold !== undefined ? (
                          <span className="tabular-nums">
                            {t('settings.decision.thresholdHint', {
                              value: formatPercent(view.threshold),
                            })}
                          </span>
                        ) : null}
                      </div>
                      {view.distribution.length > 0 ? (
                        <ul className="mt-1.5 space-y-1">
                          {view.distribution.map((entry) => (
                            <li key={entry.label} className="flex items-center gap-2 text-2xs">
                              <span className="w-28 truncate font-mono text-ink-tertiary">
                                {entry.label}
                              </span>
                              <span className="h-1.5 flex-1 overflow-hidden rounded-full bg-line">
                                <span
                                  className="block h-full rounded-full bg-accent"
                                  style={{ width: `${Math.round(entry.probability * 100)}%` }}
                                />
                              </span>
                              <span className="w-11 text-right tabular-nums text-ink-tertiary">
                                {formatPercent(entry.probability)}
                              </span>
                            </li>
                          ))}
                        </ul>
                      ) : null}
                    </div>
                  );
                })}
              </div>
            ) : null}
          </div>
        </Section>
      </div>

      {addOpen ? (
        <AddProviderDialog
          apiKinds={DECISION_PROTOCOLS}
          onClose={() => setAddOpen(false)}
          onCreate={(draft) => {
            // `scope: 'decision'` keeps this relay out of the LLM page: its models
            // are classifiers, and a chat row for them could only fail.
            void models.saveProvider({ ...draft, scope: 'decision', apiKeyScope: 'decision' });
            setPendingProviderId(draft.id);
            setSelectedId(draft.id);
          }}
        />
      ) : null}
    </>
  );
}

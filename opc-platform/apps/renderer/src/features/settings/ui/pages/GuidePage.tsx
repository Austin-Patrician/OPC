import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  Search,
  X,
} from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { cn } from '@/shared/lib/cn';
import { buttonClass, KeyTag, PageHeader, StatusBadge } from '../kit';
import {
  filterGuideFaqs,
  filterGuideItems,
  getGuideContent,
  type GuideBadge,
  type GuideCategory,
  type GuideTargetLink,
  type GuideTargetRoute,
} from './guideContent';

export type GuideModuleTab = GuideCategory | 'faq';

const GUIDE_TABS: readonly GuideModuleTab[] = [
  'quickstart',
  'essentials',
  'workflow',
  'integrations',
  'operations',
  'faq',
];

const BADGE_TONES: Record<GuideBadge, 'blue' | 'green' | 'gray'> = {
  core: 'blue',
  builtin: 'green',
  optional: 'gray',
};

const inlineActionClass =
  'inline-flex h-6 shrink-0 cursor-pointer items-center gap-1 rounded-md bg-accent-soft/75 px-2 text-xs font-medium whitespace-nowrap text-accent-ink transition-colors hover:bg-accent-soft';

function isGuideModuleTab(value: string | null): value is GuideModuleTab {
  return value !== null && GUIDE_TABS.some((tab) => tab === value);
}

function GuideInlineLinks({
  scopeId,
  targets,
  onNavigate,
}: {
  scopeId: string;
  targets?: readonly GuideTargetLink[];
  onNavigate: (to: GuideTargetRoute) => void;
}) {
  if (!targets || targets.length === 0) return null;
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      {targets.map((target) => (
        <button
          key={`${scopeId}-${target.to}`}
          type="button"
          onClick={() => onNavigate(target.to)}
          className={inlineActionClass}
        >
          <span>{target.label}</span>
          <ArrowRight className="size-3" aria-hidden />
        </button>
      ))}
    </div>
  );
}

/** Settings › 使用说明: clean top module bar with cardless long-form documentation content. */
export function GuidePage() {
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const rootRef = useRef<HTMLDivElement>(null);

  const [query, setQuery] = useState('');
  const content = useMemo(() => getGuideContent(i18n.language), [i18n.language]);
  const separator = t('settings.guide.inlineSeparator');

  const docParam = searchParams.get('doc');
  const tabParam = searchParams.get('tab');

  const docTargetItem = useMemo(
    () => (docParam ? content.items.find((item) => item.id === docParam) : undefined),
    [content.items, docParam],
  );

  const activeTab: GuideModuleTab = docTargetItem
    ? docTargetItem.category
    : isGuideModuleTab(tabParam)
      ? tabParam
      : 'quickstart';

  const activeTabIndex = GUIDE_TABS.indexOf(activeTab);
  const prevTab = activeTabIndex > 0 ? GUIDE_TABS[activeTabIndex - 1]! : null;
  const nextTab =
    activeTabIndex >= 0 && activeTabIndex < GUIDE_TABS.length - 1
      ? GUIDE_TABS[activeTabIndex + 1]!
      : null;

  const moduleItems = useMemo(
    () => (activeTab === 'faq' ? [] : content.items.filter((item) => item.category === activeTab)),
    [activeTab, content.items],
  );

  const hasQuery = query.trim().length > 0;
  const matchedDocs = useMemo(
    () => (hasQuery ? filterGuideItems(content.items, 'all', query) : []),
    [content.items, hasQuery, query],
  );
  const matchedFaqs = useMemo(
    () => (hasQuery ? filterGuideFaqs(content.faqs, query) : content.faqs),
    [content.faqs, hasQuery, query],
  );

  useEffect(() => {
    if (!docTargetItem || hasQuery) return;
    const targetEl = rootRef.current?.querySelector<HTMLElement>(
      `#guide-section-${docTargetItem.id}`,
    );
    targetEl?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }, [docTargetItem, hasQuery]);

  const scrollMainToTop = () => {
    rootRef.current?.closest('main')?.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const scrollToElementId = (elementId: string) => {
    const el = rootRef.current?.querySelector<HTMLElement>(`#${elementId}`);
    el?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  const selectTab = (next: GuideModuleTab) => {
    setQuery('');
    setSearchParams(next === 'quickstart' ? { page: 'guide' } : { page: 'guide', tab: next }, {
      replace: true,
    });
    scrollMainToTop();
  };

  const jumpToSection = (sectionId: string) => {
    setQuery('');
    setSearchParams({ page: 'guide', doc: sectionId }, { replace: true });
  };

  const tabLabel = (tab: GuideModuleTab): string =>
    tab === 'faq' ? t('settings.guide.tabs.faq') : t(`settings.guide.categories.${tab}`);

  return (
    <div ref={rootRef}>
      <PageHeader
        crumbs={[t('settings.group.guide')]}
        title={t('settings.guide.title')}
        description={t('settings.guide.description')}
        actions={
          <div className="relative w-[15.5rem] sm:w-[18rem]">
            <Search className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-ink-quaternary" />
            <input
              type="search"
              data-testid="guide-search"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder={t('settings.guide.searchPlaceholderShort')}
              aria-label={t('settings.guide.searchPlaceholderShort')}
              className="h-[30px] w-full rounded-md border border-line bg-surface pr-7 pl-8 text-sm text-ink placeholder:text-ink-quaternary outline-none transition-colors focus:border-accent"
            />
            {query ? (
              <button
                type="button"
                onClick={() => setQuery('')}
                aria-label={t('common.cancel')}
                className="absolute top-1/2 right-2 -translate-y-1/2 rounded p-0.5 text-ink-quaternary hover:text-ink"
              >
                <X className="size-3" />
              </button>
            ) : null}
          </div>
        }
      />

      {/* Top Horizontal Module Menu Bar */}
      <nav
        role="tablist"
        aria-label={t('settings.guide.moduleMenuLabel')}
        className="-mx-1 mb-6 flex items-center gap-1 overflow-x-auto border-b border-line"
      >
        {GUIDE_TABS.map((tab) => {
          const active = !hasQuery && tab === activeTab;
          return (
            <button
              key={tab}
              type="button"
              role="tab"
              aria-selected={active}
              data-testid={`guide-tab-${tab}`}
              onClick={() => selectTab(tab)}
              className={cn(
                'relative shrink-0 cursor-pointer px-3 py-2.5 text-sm-plus whitespace-nowrap transition-colors',
                active
                  ? 'font-semibold text-ink after:absolute after:inset-x-2.5 after:bottom-0 after:h-[2px] after:rounded-full after:bg-accent'
                  : 'font-medium text-ink-tertiary hover:text-ink',
              )}
            >
              {tabLabel(tab)}
            </button>
          );
        })}
      </nav>

      {/* Main Documentation Reading Canvas (cardless, clean continuous content) */}
      <div className="max-w-[48rem] pb-6">
        {hasQuery ? (
          <div className="space-y-8">
            <div className="flex items-center justify-between gap-3">
              <p className="text-sm text-ink-secondary">
                {t('settings.guide.searchSummary', {
                  docs: matchedDocs.length,
                  faqs: matchedFaqs.length,
                })}
              </p>
              <button
                type="button"
                onClick={() => setQuery('')}
                className="cursor-pointer text-xs font-medium text-accent-ink hover:underline"
              >
                {t('settings.guide.clearSearch')}
              </button>
            </div>

            {matchedDocs.length > 0 ? (
              <section className="space-y-2">
                <h3 className="text-xs font-semibold tracking-wider text-ink-tertiary uppercase">
                  {t('settings.guide.searchDocsHeading', { count: matchedDocs.length })}
                </h3>
                <div className="divide-y divide-line border-t border-b border-line">
                  {matchedDocs.map((doc) => (
                    <button
                      key={doc.id}
                      type="button"
                      onClick={() => jumpToSection(doc.id)}
                      className="group flex w-full cursor-pointer items-center justify-between gap-4 py-3 text-left transition-colors"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-sm-plus font-semibold text-ink group-hover:text-accent-ink">
                            {doc.title}
                          </span>
                          <span className="text-2xs text-ink-quaternary">
                            {tabLabel(doc.category)}
                          </span>
                        </div>
                        <p className="mt-0.5 text-xs text-ink-tertiary">{doc.summary}</p>
                      </div>
                      <ArrowRight className="size-3.5 shrink-0 text-ink-quaternary group-hover:text-accent-ink" />
                    </button>
                  ))}
                </div>
              </section>
            ) : null}

            {matchedFaqs.length > 0 ? (
              <section className="space-y-2">
                <h3 className="text-xs font-semibold tracking-wider text-ink-tertiary uppercase">
                  {t('settings.guide.searchFaqsHeading', { count: matchedFaqs.length })}
                </h3>
                <div className="divide-y divide-line border-t border-b border-line">
                  {matchedFaqs.map((faq) => (
                    <div key={faq.id} className="space-y-2 py-4">
                      <h4 className="text-base font-semibold text-ink">{faq.question}</h4>
                      <p className="text-sm leading-relaxed text-ink-secondary">
                        <span className="font-medium text-ink">
                          {t('settings.guide.faqCauseLabel')}
                        </span>
                        {faq.cause}
                      </p>
                      <ol className="space-y-1">
                        {faq.steps.map((step, index) => (
                          <li
                            key={step}
                            className="flex items-baseline gap-2 text-sm leading-relaxed text-ink-secondary"
                          >
                            <span className="font-mono text-xs font-semibold text-accent-ink">
                              {String(index + 1).padStart(2, '0')}
                            </span>
                            <span>{step}</span>
                          </li>
                        ))}
                      </ol>
                      <GuideInlineLinks
                        scopeId={`search-faq-${faq.id}`}
                        targets={faq.targets}
                        onNavigate={(to) => navigate(to)}
                      />
                    </div>
                  ))}
                </div>
              </section>
            ) : null}

            {matchedDocs.length === 0 && matchedFaqs.length === 0 ? (
              <div className="py-10 text-center">
                <p className="text-sm font-medium text-ink">{t('settings.guide.emptyTitle')}</p>
                <p className="mt-1 text-xs text-ink-tertiary">{t('settings.guide.emptyHint')}</p>
                <button
                  type="button"
                  onClick={() => setQuery('')}
                  className={cn(buttonClass.secondary, 'mt-4')}
                >
                  {t('settings.guide.resetFilter')}
                </button>
              </div>
            ) : null}
          </div>
        ) : activeTab === 'faq' ? (
          /* FAQ Long-Form Document View */
          <div data-testid="guide-module-faq">
            <p className="text-sm leading-relaxed text-ink-secondary">
              {t('settings.guide.faqDesc')}
            </p>

            {/* Quick Anchor Links */}
            <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1.5 text-xs">
              <span className="font-medium text-ink-quaternary">
                {t('settings.guide.tocLabel')}
              </span>
              {content.faqs.map((faq) => (
                <button
                  key={faq.id}
                  type="button"
                  onClick={() => scrollToElementId(`guide-faq-${faq.id}`)}
                  className="cursor-pointer text-ink-tertiary transition-colors hover:text-accent-ink"
                >
                  # {faq.question}
                </button>
              ))}
            </div>

            <div className="mt-6 divide-y divide-line border-t border-line">
              {content.faqs.map((faq) => (
                <article
                  key={faq.id}
                  id={`guide-faq-${faq.id}`}
                  className="scroll-mt-6 space-y-2.5 py-6"
                >
                  <h2 className="text-[1.0625rem] font-bold tracking-tight text-ink">
                    {faq.question}
                  </h2>
                  <p className="text-sm leading-relaxed text-ink-secondary">
                    <span className="font-semibold text-ink">
                      {t('settings.guide.faqCauseLabel')}
                    </span>
                    {faq.cause}
                  </p>
                  <ol className="space-y-1.5 pt-0.5">
                    {faq.steps.map((step, index) => (
                      <li
                        key={step}
                        className="flex items-baseline gap-2.5 text-sm leading-relaxed text-ink-secondary"
                      >
                        <span className="shrink-0 font-mono text-xs font-semibold tabular-nums text-accent-ink">
                          {String(index + 1).padStart(2, '0')}
                        </span>
                        <span className="min-w-0 flex-1">{step}</span>
                      </li>
                    ))}
                  </ol>
                  <div className="pt-1">
                    <GuideInlineLinks
                      scopeId={faq.id}
                      targets={faq.targets}
                      onNavigate={(to) => navigate(to)}
                    />
                  </div>
                </article>
              ))}
            </div>
          </div>
        ) : (
          /* Module Long-Form Document View */
          <div data-testid={`guide-module-${activeTab}`}>
            {/* Module Intro & Inline Anchor Directory */}
            <p className="text-sm leading-relaxed text-ink-secondary">
              {t(`settings.guide.moduleDesc.${activeTab}`)}
            </p>

            <div className="mt-3 flex flex-wrap items-center gap-x-3.5 gap-y-1.5 text-xs">
              <span className="font-medium text-ink-quaternary">
                {t('settings.guide.tocLabel')}
              </span>
              {activeTab === 'quickstart' ? (
                <button
                  type="button"
                  onClick={() => scrollToElementId('guide-section-quick-checklist')}
                  className="cursor-pointer text-ink-tertiary transition-colors hover:text-accent-ink"
                >
                  # {t('settings.guide.quickStartTitle')}
                </button>
              ) : null}
              {moduleItems.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => scrollToElementId(`guide-section-${item.id}`)}
                  className="cursor-pointer text-ink-tertiary transition-colors hover:text-accent-ink"
                >
                  # {item.title}
                </button>
              ))}
            </div>

            {/* Quickstart Intro: Flat Principles & 5-Step Checklist (no card boxes) */}
            {activeTab === 'quickstart' ? (
              <>
                <section className="mt-6 grid grid-cols-1 gap-4 border-t border-line pt-5 md:grid-cols-3">
                  {content.principles.map((principle) => (
                    <div key={principle.id} className="border-l-2 border-line-strong pl-3">
                      <h3 className="text-sm font-semibold text-ink">{principle.title}</h3>
                      <p className="mt-1 text-xs leading-relaxed text-ink-tertiary">
                        {principle.detail}
                      </p>
                    </div>
                  ))}
                </section>

                <section
                  id="guide-section-quick-checklist"
                  className="mt-8 scroll-mt-6 border-t border-line pt-7"
                >
                  <div className="flex flex-wrap items-baseline justify-between gap-2">
                    <h2 className="text-[1.0625rem] font-bold tracking-tight text-ink">
                      {t('settings.guide.quickStartTitle')}
                    </h2>
                    <span className="text-xs text-ink-tertiary">
                      {t('settings.guide.quickStartDesc')}
                    </span>
                  </div>

                  <ol className="mt-4 divide-y divide-line/60 border-t border-b border-line">
                    {content.quickSteps.map((step, index) => (
                      <li
                        key={step.id}
                        className="flex flex-wrap items-center justify-between gap-3 py-3 sm:flex-nowrap"
                      >
                        <div className="flex min-w-0 flex-1 items-baseline gap-3">
                          <span className="shrink-0 font-mono text-xs font-semibold tabular-nums text-accent-ink">
                            {String(index + 1).padStart(2, '0')}
                          </span>
                          <div className="min-w-0 flex-1 text-sm leading-relaxed text-ink-secondary">
                            <span className="font-semibold text-ink">
                              {step.title}
                              {separator}
                            </span>
                            {step.detail}
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() => navigate(step.target.to)}
                          className={inlineActionClass}
                        >
                          <span>{step.target.label}</span>
                          <ArrowRight className="size-3" aria-hidden />
                        </button>
                      </li>
                    ))}
                  </ol>
                </section>
              </>
            ) : null}

            {/* Sequential Long-Form Chapters */}
            {moduleItems.map((item) => (
              <section
                key={item.id}
                id={`guide-section-${item.id}`}
                data-testid={`guide-section-${item.id}`}
                className="mt-8 scroll-mt-6 border-t border-line pt-7"
              >
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <h2 className="text-[1.0625rem] font-bold tracking-tight text-ink">
                      {item.title}
                    </h2>
                    <StatusBadge
                      tone={BADGE_TONES[item.badge]}
                      label={t(`settings.guide.badges.${item.badge}`)}
                    />
                  </div>
                  <GuideInlineLinks
                    scopeId={item.id}
                    targets={item.targets}
                    onNavigate={(to) => navigate(to)}
                  />
                </div>

                <p className="mt-1.5 text-sm leading-relaxed text-ink-secondary">{item.summary}</p>

                {/* Clean 2-Column Specification Table */}
                <div className="mt-4 overflow-x-auto">
                  <table className="w-full border-collapse text-left">
                    <thead>
                      <tr className="border-b border-line text-2xs font-medium tracking-wider text-ink-tertiary uppercase">
                        <th className="w-[13.5rem] py-2 pr-4 font-medium">
                          {t('settings.guide.supportsColFeature')}
                        </th>
                        <th className="py-2 font-medium">{t('settings.guide.supportsColDetail')}</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-line/60">
                      {item.supports.map((cap) => (
                        <tr key={cap.name}>
                          <td className="py-2.5 pr-4 align-top">
                            <div className="text-sm font-semibold text-ink">{cap.name}</div>
                            {cap.tag ? (
                              <div className="mt-1">
                                <KeyTag>{cap.tag}</KeyTag>
                              </div>
                            ) : null}
                          </td>
                          <td className="py-2.5 align-top text-sm leading-relaxed text-ink-secondary">
                            {cap.detail}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                {/* Configuration & Usage Steps */}
                <div className="mt-5">
                  <h3 className="text-xs font-semibold tracking-wider text-ink-tertiary uppercase">
                    {t('settings.guide.howToHeading')}
                  </h3>
                  <ol className="mt-2.5 space-y-2">
                    {item.howToSteps.map((step, index) => (
                      <li
                        key={step.title}
                        className="flex items-baseline gap-2.5 text-sm leading-relaxed"
                      >
                        <span className="shrink-0 font-mono text-xs font-semibold tabular-nums text-accent-ink">
                          {String(index + 1).padStart(2, '0')}
                        </span>
                        <div className="min-w-0 flex-1 text-ink-secondary">
                          <span className="font-semibold text-ink">
                            {step.title}
                            {separator}
                          </span>
                          {step.detail}
                        </div>
                      </li>
                    ))}
                  </ol>
                </div>

                {/* Lightweight Markdown-style Tip Callout */}
                {item.tips && item.tips.length > 0 ? (
                  <blockquote className="mt-4 border-l-2 border-accent py-0.5 pl-3.5 text-sm leading-relaxed text-ink-secondary">
                    <span className="font-semibold text-ink">
                      {t('settings.guide.tipsHeading')}
                      {separator}
                    </span>
                    {item.tips.join(' ')}
                  </blockquote>
                ) : null}
              </section>
            ))}
          </div>
        )}

        {/* Bottom Module Pager */}
        {!hasQuery ? (
          <footer className="mt-10 flex flex-wrap items-center justify-between gap-4 border-t border-line pt-5">
            {prevTab ? (
              <button
                type="button"
                onClick={() => selectTab(prevTab)}
                className="inline-flex cursor-pointer items-center gap-1.5 text-sm font-medium text-ink-secondary transition-colors hover:text-ink"
              >
                <ArrowLeft className="size-3.5 text-ink-quaternary" />
                <span>
                  {t('settings.guide.prevModule')}
                  {separator}
                  {tabLabel(prevTab)}
                </span>
              </button>
            ) : (
              <span />
            )}

            {nextTab ? (
              <button
                type="button"
                onClick={() => selectTab(nextTab)}
                className="inline-flex cursor-pointer items-center gap-1.5 text-sm font-medium text-ink-secondary transition-colors hover:text-ink"
              >
                <span>
                  {t('settings.guide.nextModule')}
                  {separator}
                  {tabLabel(nextTab)}
                </span>
                <ArrowRight className="size-3.5 text-ink-quaternary" />
              </button>
            ) : null}
          </footer>
        ) : null}
      </div>
    </div>
  );
}

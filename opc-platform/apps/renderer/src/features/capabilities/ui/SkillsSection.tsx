import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type {
  DouyinInstallProgress,
  DouyinStatus,
  PiSkillCatalog,
  PiSkillCategory,
  PiSkillView,
  SkillPackCatalogView,
  SkillPackProgress,
  SkillPackView,
} from '@opc/shared/ipc';
import { buttonClass, Note, Toggle } from '@/features/settings/ui/kit';
import { cn } from '@/shared/lib/cn';
import { FilterPills, FilterToolbar } from './CapabilityPrimitives';
import { SkillIconTile } from './SkillIcon';

type SkillCategory = PiSkillCategory;
type SkillFilterTab = 'all' | 'enabled' | SkillCategory;

const SKILL_CATEGORY_ORDER: readonly SkillCategory[] = [
  'office',
  'work',
  'lifestyle',
  'creative',
] as const;

function normalizeSkillCategory(category: PiSkillView['category']): SkillCategory {
  if (
    category === 'office' ||
    category === 'work' ||
    category === 'lifestyle' ||
    category === 'creative'
  ) {
    return category;
  }
  return 'creative';
}

type UnifiedSkillItem =
  | {
      kind: 'builtin';
      category: 'office';
      id: string;
      iconKey: string;
      title: string;
      description: string;
      enabled: boolean;
      busy: boolean;
      categoryLabel: string;
      error?: string;
      tooltip?: string;
      pack: SkillPackView;
    }
  | {
      kind: 'douyin';
      category: 'work';
      id: string;
      iconKey: string;
      title: string;
      description: string;
      enabled: boolean;
      busy: boolean;
      categoryLabel: string;
      error?: string;
      tooltip?: string;
      status: DouyinStatus;
    }
  | {
      kind: 'standalone';
      category: SkillCategory;
      id: string;
      iconKey: string;
      title: string;
      description: string;
      enabled: boolean;
      busy: boolean;
      categoryLabel: string;
      error?: string;
      tooltip?: string;
      entry: PiSkillView;
    };

export function SkillsSection({
  skillPacks,
  skillPackProgress,
  busySkillPack,
  skillPackEnvBusy,
  skillPackError,
  skills,
  busySkill,
  skillError,
  douyin,
  douyinProgress,
  busyDouyin = false,
  douyinError,
  onTogglePack,
  onToggleSkill,
  onToggleDouyin,
  onManageDouyin,
}: {
  skillPacks: SkillPackCatalogView | null;
  skillPackProgress: SkillPackProgress | null;
  busySkillPack: string;
  skillPackEnvBusy: boolean;
  skillPackError: string;
  skills: PiSkillCatalog | null;
  busySkill: string;
  skillError: string;
  douyin?: DouyinStatus | null;
  douyinProgress?: DouyinInstallProgress | null;
  busyDouyin?: boolean;
  douyinError?: string;
  onTogglePack: (pack: SkillPackView, next: boolean) => void;
  onToggleSkill: (entry: PiSkillView, next: boolean) => void;
  onToggleDouyin?: (next: boolean) => void;
  onManageDouyin?: () => void;
}) {
  const { t } = useTranslation();
  const [query, setQuery] = useState('');
  const [tab, setTab] = useState<SkillFilterTab>('all');

  const isInstalling = skillPacks?.env.state === 'installing' || skillPackEnvBusy;
  const displayError = skillPackError || skillPacks?.env.error || skillError;

  const categoryLabels = useMemo<Record<SkillCategory, string>>(
    () => ({
      office: t('capabilities.ui.filterOfficeSkills'),
      work: t('capabilities.ui.filterWorkSkills'),
      lifestyle: t('capabilities.ui.filterLifestyleSkills'),
      creative: t('capabilities.ui.filterCreativeSkills'),
    }),
    [t],
  );

  const sectionTitles = useMemo<Record<SkillCategory, string>>(
    () => ({
      office: t('capabilities.skills.sectionOffice'),
      work: t('capabilities.skills.sectionWork'),
      lifestyle: t('capabilities.skills.sectionLifestyle'),
      creative: t('capabilities.skills.sectionCreative'),
    }),
    [t],
  );

  const items = useMemo<UnifiedSkillItem[]>(() => {
    const packItems: UnifiedSkillItem[] = (skillPacks?.packs ?? []).map((pack) => ({
      kind: 'builtin',
      category: 'office',
      id: pack.id,
      iconKey: pack.id,
      title: pack.title,
      description: pack.description,
      enabled: pack.enabled,
      busy: isInstalling || busySkillPack === pack.id,
      categoryLabel: categoryLabels.office,
      ...(pack.error ? { error: pack.error } : {}),
      pack,
    }));

    const douyinItems: UnifiedSkillItem[] = douyin
      ? [
          {
            kind: 'douyin',
            category: 'work',
            id: 'douyin-open-cli',
            iconKey: 'douyin',
            title: t('capabilities.douyin.cardTitle'),
            description: t('capabilities.douyin.cardDescription'),
            enabled:
              douyin.enabled &&
              (douyin.installState === 'ready' || douyin.installState === 'installing'),
            busy: Boolean(busyDouyin || douyin.installState === 'installing' || douyinProgress),
            categoryLabel: categoryLabels.work,
            ...((douyinError || douyin.error) ? { error: douyinError || douyin.error } : {}),
            tooltip: douyin.configDir,
            status: douyin,
          },
        ]
      : [];

    const standaloneItems: UnifiedSkillItem[] = (skills?.entries ?? [])
      .filter(
        (entry) =>
          (entry.scope === 'bundled' || entry.scope === 'custom') &&
          entry.name.toLowerCase() !== 'douyin-open-cli',
      )
      .map((entry) => {
        const category = normalizeSkillCategory(entry.category);
        return {
          kind: 'standalone',
          category,
          id: entry.id,
          iconKey: entry.name,
          title: entry.title || entry.name,
          description: entry.summary || entry.description,
          enabled: entry.enabled,
          busy: busySkill === entry.id,
          categoryLabel: categoryLabels[category],
          tooltip: entry.dir,
          entry,
        };
      });

    return [...packItems, ...douyinItems, ...standaloneItems];
  }, [
    busyDouyin,
    busySkill,
    busySkillPack,
    categoryLabels,
    douyin,
    douyinError,
    douyinProgress,
    isInstalling,
    skillPacks,
    skills,
    t,
  ]);

  const counts = useMemo(() => {
    const byCategory: Record<SkillCategory, number> = {
      office: 0,
      work: 0,
      lifestyle: 0,
      creative: 0,
    };
    let enabled = 0;
    for (const item of items) {
      if (item.enabled) enabled += 1;
      byCategory[item.category] += 1;
    }
    return {
      all: items.length,
      enabled,
      ...byCategory,
    };
  }, [items]);

  const q = query.trim().toLowerCase();

  const filtered = useMemo(() => {
    return items.filter((item) => {
      if (tab === 'enabled' && !item.enabled) return false;
      if (tab !== 'all' && tab !== 'enabled' && item.category !== tab) return false;
      if (!q) return true;
      return (
        item.title.toLowerCase().includes(q) ||
        item.description.toLowerCase().includes(q) ||
        item.id.toLowerCase().includes(q)
      );
    });
  }, [items, q, tab]);

  const filteredByCategory = useMemo(() => {
    const grouped: Record<SkillCategory, UnifiedSkillItem[]> = {
      office: [],
      work: [],
      lifestyle: [],
      creative: [],
    };
    for (const item of filtered) {
      grouped[item.category].push(item);
    }
    return grouped;
  }, [filtered]);

  const handleToggleItem = (item: UnifiedSkillItem, next: boolean) => {
    if (item.kind === 'builtin') {
      onTogglePack(item.pack, next);
      return;
    }
    if (item.kind === 'douyin') {
      onToggleDouyin?.(next);
      return;
    }
    onToggleSkill(item.entry, next);
  };

  const renderGrid = (list: UnifiedSkillItem[], headingLevel: 'h3' | 'h4') => (
    <div className="grid grid-cols-1 gap-3.5 md:grid-cols-2">
      {list.map((item) => (
        <UnifiedSkillCard
          key={`${item.kind}:${item.id}`}
          item={item}
          headingLevel={headingLevel}
          onToggle={handleToggleItem}
          {...(item.kind === 'douyin' ? { douyinProgress, onManageDouyin } : {})}
        />
      ))}
    </div>
  );

  return (
    <div className="space-y-5">
      {displayError ? (
        <p
          role="alert"
          className="rounded-2xl border border-danger/30 bg-danger/5 px-4 py-2.5 text-xs text-danger"
        >
          {displayError}
        </p>
      ) : null}

      {skillPackProgress ? (
        <div className="rounded-2xl border border-line bg-surface px-4 py-3 shadow-[0_1px_2px_rgba(0,0,0,0.03)]">
          <div className="flex items-center justify-between gap-2 text-xs">
            <span className="font-medium text-ink">{skillPackProgress.message}</span>
            <span className="font-mono text-2xs text-ink-tertiary tabular-nums">
              {skillPackProgress.percent}%
            </span>
          </div>
          <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-surface-muted">
            <div
              className="h-full rounded-full bg-accent transition-[width] duration-300"
              style={{ width: `${Math.max(4, Math.min(100, skillPackProgress.percent))}%` }}
            />
          </div>
        </div>
      ) : null}

      {skillPacks?.env.sandboxBackend === 'none' ? (
        <Note tone="warn">
          {t('capabilities.skillPacks.sandboxUnavailable', {
            detail: skillPacks.env.sandboxDetail,
          })}
        </Note>
      ) : null}

      <FilterToolbar
        query={query}
        onQueryChange={setQuery}
        placeholder={t('capabilities.ui.searchSkills')}
        rightSlot={
          <FilterPills<SkillFilterTab>
            label={t('capabilities.ui.filterScopeLabel')}
            value={tab}
            onChange={setTab}
            options={[
              { value: 'all', label: t('capabilities.ui.filterAll'), count: counts.all },
              { value: 'enabled', label: t('capabilities.ui.filterEnabled'), count: counts.enabled },
              ...SKILL_CATEGORY_ORDER.map((category) => ({
                value: category,
                label: categoryLabels[category],
                count: counts[category],
              })),
            ]}
          />
        }
      />

      {filtered.length > 0 ? (
        tab === 'all' || tab === 'enabled' ? (
          <div className="space-y-6">
            {SKILL_CATEGORY_ORDER.map((category) => {
              const list = filteredByCategory[category];
              if (list.length === 0) return null;
              return (
                <SkillCategorySection
                  key={category}
                  title={sectionTitles[category]}
                  count={list.length}
                >
                  {renderGrid(list, 'h4')}
                </SkillCategorySection>
              );
            })}
          </div>
        ) : (
          renderGrid(filtered, 'h3')
        )
      ) : (
        <div className="rounded-2xl border border-line/80 bg-surface/50 px-6 py-10 text-center">
          <p className="text-sm text-ink-tertiary">{t('capabilities.ui.noMatches')}</p>
          {q || tab !== 'all' ? (
            <button
              type="button"
              className={cn(buttonClass.secondary, 'mt-3')}
              onClick={() => {
                setQuery('');
                setTab('all');
              }}
            >
              {t('capabilities.ui.clearFilters')}
            </button>
          ) : null}
        </div>
      )}

      {counts.all > 0 ? (
        <footer className="flex flex-wrap items-center justify-between gap-2 border-t border-line/60 pt-3.5 text-xs text-ink-quaternary">
          <span className="tabular-nums">
            {t('capabilities.skills.enabledSummary', {
              enabled: counts.enabled,
              total: counts.all,
            })}
          </span>
        </footer>
      ) : null}
    </div>
  );
}

function SkillCategorySection({
  title,
  count,
  children,
}: {
  title: string;
  count: number;
  children: React.ReactNode;
}) {
  return (
    <section className="space-y-3">
      <div className="flex items-center gap-2">
        <h3 className="text-xs font-semibold tracking-wide text-ink-secondary">{title}</h3>
        <span className="rounded-md bg-surface-muted px-1.5 py-0.5 font-mono text-[10px] leading-none text-ink-tertiary tabular-nums">
          {count}
        </span>
      </div>
      {children}
    </section>
  );
}

function UnifiedSkillCard({
  item,
  headingLevel,
  onToggle,
  douyinProgress,
  onManageDouyin,
}: {
  item: UnifiedSkillItem;
  headingLevel: 'h3' | 'h4';
  onToggle: (item: UnifiedSkillItem, next: boolean) => void;
  douyinProgress?: DouyinInstallProgress | null;
  onManageDouyin?: () => void;
}) {
  const { t } = useTranslation();
  const Heading = headingLevel;

  const douyinBadge = (() => {
    if (item.kind !== 'douyin') return null;
    if (douyinProgress || item.status.installState === 'installing') {
      return {
        label: `${douyinProgress?.percent ?? 0}%`,
        tone: 'bg-accent/12 text-accent-ink',
      };
    }
    if (item.status.installState === 'ready' && item.status.authState === 'authenticated') {
      return {
        label: item.status.accountLabel || t('capabilities.douyin.badgeReady'),
        tone: 'bg-emerald-500/12 text-emerald-700 dark:text-emerald-400',
      };
    }
    if (item.status.installState === 'ready') {
      return {
        label: t('capabilities.douyin.badgeLoggedOut'),
        tone: 'bg-amber-500/12 text-amber-700 dark:text-amber-400',
      };
    }
    if (item.status.installState === 'disabled') {
      return {
        label: t('capabilities.douyin.badgeDisabled'),
        tone: 'bg-surface-muted text-ink-tertiary',
      };
    }
    if (item.status.installState === 'error') {
      return {
        label: t('capabilities.douyin.badgeError'),
        tone: 'bg-danger/10 text-danger',
      };
    }
    return {
      label: t('capabilities.douyin.badgeUninstalled'),
      tone: 'bg-surface-muted text-ink-tertiary',
    };
  })();

  return (
    <article
      data-testid={
        item.kind === 'builtin'
          ? `skill-pack-${item.id}`
          : item.kind === 'douyin'
            ? 'skill-douyin-open-cli'
            : `skill-${item.entry.scope}-${item.entry.name}`
      }
      title={item.tooltip}
      className={cn(
        'group flex items-start gap-3.5 rounded-2xl border p-4 transition-all duration-150',
        item.enabled
          ? 'border-line bg-surface shadow-[0_1px_2px_rgba(0,0,0,0.03)] hover:border-line-strong hover:shadow-[0_6px_18px_-6px_rgba(0,0,0,0.08)]'
          : 'border-line/75 bg-surface/65 hover:border-line-strong hover:bg-surface',
      )}
    >
      <SkillIconTile name={item.iconKey} active={item.enabled} />
      <div className="min-w-0 flex-1">
        <div className="flex items-center justify-between gap-2.5">
          <div className="flex min-w-0 items-center gap-2">
            <Heading className="truncate text-[14px] font-semibold tracking-[-0.01em] text-ink">
              {item.title}
            </Heading>
            <span className="shrink-0 rounded-md bg-surface-muted px-1.5 py-0.5 text-[10px] leading-none font-medium text-ink-tertiary">
              {item.categoryLabel}
            </span>
            {item.kind === 'standalone' && item.entry.scope === 'custom' ? (
              <span className="shrink-0 rounded-md bg-surface-muted px-1.5 py-0.5 text-[10px] leading-none font-medium text-ink-tertiary">
                {t('capabilities.skills.sourceCustom')}
              </span>
            ) : null}
            {douyinBadge ? (
              <span
                className={cn(
                  'shrink-0 rounded-md px-1.5 py-0.5 text-[10px] leading-none font-medium',
                  douyinBadge.tone,
                )}
              >
                {douyinBadge.label}
              </span>
            ) : null}
          </div>
          <Toggle
            checked={item.enabled}
            disabled={item.busy}
            onChange={(next) => onToggle(item, next)}
            label={item.title}
            title={item.busy ? t('capabilities.external.working') : undefined}
          />
        </div>
        {item.description ? (
          <p className="mt-1.5 line-clamp-2 text-[12.5px] leading-[1.55] text-ink-tertiary">
            {item.description}
          </p>
        ) : null}
        {item.kind === 'douyin' && douyinProgress ? (
          <div className="mt-2 space-y-1">
            <p className="truncate text-[11px] text-ink-secondary">{douyinProgress.message}</p>
            <div className="h-1 w-full overflow-hidden rounded-full bg-surface-muted">
              <div
                className="h-full rounded-full bg-accent transition-[width] duration-200"
                style={{ width: `${Math.min(100, Math.max(4, douyinProgress.percent))}%` }}
              />
            </div>
          </div>
        ) : null}
        {item.kind === 'douyin' && onManageDouyin ? (
          <div className="mt-2.5 flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={onManageDouyin}
              className={cn(buttonClass.secondary, 'px-2.5 py-1 text-xs')}
            >
              {t('capabilities.douyin.manageAction')}
            </button>
            {item.status.version ? (
              <span className="font-mono text-[11px] text-ink-tertiary">
                v{item.status.version}
              </span>
            ) : null}
            {item.status.updateAvailable && item.status.latestVersion ? (
              <span className="rounded bg-warning/15 px-1.5 py-0.5 text-[10.5px] font-medium text-warning">
                {t('capabilities.douyin.updateAvailable', { version: item.status.latestVersion })}
              </span>
            ) : null}
          </div>
        ) : null}
        {item.error ? (
          <p className="mt-1.5 line-clamp-2 text-xs text-danger">{item.error}</p>
        ) : null}
      </div>
    </article>
  );
}

import { BookOpen, ExternalLink, Gift, Globe, Layers } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type { AssistantSearchProvider } from '@opc/shared/ipc';
import { cn } from '@/shared/lib/cn';
import { SEARCH_PROVIDERS, openSearchExternalUrl } from './searchProviders';

interface SearchProviderGuideProps {
  providerId: AssistantSearchProvider;
  compact?: boolean;
  className?: string;
}

/**
 * Shared 3-step tutorial card for Exa, Tavily, and Firecrawl.
 * Highlights monthly free credits (no card required) and deep-links to each console.
 */
export function SearchProviderGuide({
  providerId,
  compact = false,
  className = '',
}: SearchProviderGuideProps) {
  const { t } = useTranslation();
  const meta = SEARCH_PROVIDERS[providerId];

  return (
    <div
      className={cn(
        'rounded-lg border border-line bg-surface',
        compact ? 'px-3.5 py-3' : 'p-4',
        className,
      )}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <span className="inline-flex items-center gap-1.5 text-xs-plus font-semibold text-ink">
            <BookOpen className="size-3.5 text-accent-ink" aria-hidden />
            {t('assistantSearch.tutorialTitle', { provider: meta.name })}
          </span>
          <span className="inline-flex items-center gap-1 rounded-full bg-success/10 px-2 py-0.5 text-[11px] font-medium text-success">
            <Gift className="size-3" aria-hidden />
            {t(meta.freeQuotaKey)}
          </span>
        </div>

        <a
          href={meta.dashboardUrl}
          target="_blank"
          rel="noopener noreferrer"
          onClick={(event) => openSearchExternalUrl(event, meta.dashboardUrl)}
          className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-accent/25 bg-accent-soft/65 px-2.5 py-1 text-xs font-medium text-accent-ink transition-colors hover:border-accent/45 hover:bg-accent-soft"
        >
          <span>{t('assistantSearch.openConsole')}</span>
          <ExternalLink className="size-3" aria-hidden />
        </a>
      </div>

      <p className="mt-1.5 text-xs leading-relaxed text-ink-tertiary">{t(meta.summaryKey)}</p>

      <ol className="mt-3 space-y-2">
        {meta.stepsKeys.map((stepKey, index) => (
          <li key={stepKey} className="flex items-start gap-2.5 text-xs leading-relaxed text-ink-secondary">
            <span className="mt-0.5 inline-flex size-4 shrink-0 items-center justify-center rounded-full bg-accent-soft text-[10px] font-semibold tabular-nums text-accent-ink">
              {index + 1}
            </span>
            <span className="min-w-0 flex-1">{t(stepKey)}</span>
          </li>
        ))}
      </ol>

      <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1 border-t border-line/70 pt-2.5 text-[11px] text-ink-tertiary">
        <span className="inline-flex items-center gap-1">
          <Globe className="size-3 text-ink-quaternary" aria-hidden />
          {t(meta.resetNoteKey)}
        </span>
        <span className="inline-flex items-center gap-1">
          <Layers className="size-3 text-ink-quaternary" aria-hidden />
          {meta.supportsCrawl
            ? t('assistantSearch.capabilitiesWithCrawl')
            : t('assistantSearch.capabilitiesStandard')}
        </span>
      </div>
    </div>
  );
}

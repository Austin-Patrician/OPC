import type { ProviderConfig } from '@opc/shared/domain';
import type { UsageFilter, UsageReport, UsageStatus } from '@opc/shared/ipc';
import { findProvider, PROVIDER_EXTRA_META } from '@/shared/providers/catalog';

export const USAGE_STATUS_ORDER: readonly UsageStatus[] = [
  'ok',
  'error',
  'aborted',
  'interrupted',
  'unknown',
] as const;

export const USAGE_STATUS_STYLES: Record<UsageStatus, { dot: string; badge: string }> = {
  ok: { dot: 'bg-success', badge: 'bg-success/10 text-success' },
  error: { dot: 'bg-danger', badge: 'bg-danger/10 text-danger' },
  aborted: { dot: 'bg-warning', badge: 'bg-warning/10 text-warning' },
  interrupted: { dot: 'bg-warning', badge: 'bg-warning/10 text-warning' },
  unknown: { dot: 'bg-ink-quaternary', badge: 'bg-surface-muted text-ink-tertiary' },
};

export interface UsageProviderItem {
  id: string;
  label: string;
  /** Reused icon id for custom providers. */
  icon?: string;
  /** Raw provider id when distinct from display label. */
  hint?: string;
}

export type ActiveUsageFilterChip =
  | {
      kind: 'provider';
      key: string;
      providerId: string;
      icon?: string;
      label: string;
      categoryLabel: string;
    }
  | {
      kind: 'status';
      key: string;
      status: UsageStatus;
      dotClass: string;
      label: string;
      categoryLabel: string;
    }
  | {
      kind: 'query';
      key: string;
      query: string;
      label: string;
      categoryLabel: string;
    };

/**
 * Resolves a raw `providerId` stored in `ai_call` to a human-readable display name and icon hint.
 */
export function resolveUsageProviderItem(
  providerId: string,
  configuredProviders: readonly ProviderConfig[],
  legacyHistoryLabel: string,
): UsageProviderItem {
  if (providerId === 'legacy-history') {
    return {
      id: providerId,
      label: legacyHistoryLabel,
      hint: providerId,
    };
  }
  const configured = configuredProviders.find((provider) => provider.id === providerId);
  const catalog = findProvider(providerId);
  const extra = PROVIDER_EXTRA_META[providerId];
  const label = configured?.name?.trim() || catalog?.name || extra?.name || providerId;
  return {
    id: providerId,
    label,
    ...(configured?.icon ? { icon: configured.icon } : {}),
    ...(label !== providerId ? { hint: providerId } : {}),
  };
}

/**
 * Collects all provider ids seen within the active date window without shrinking when filtered.
 */
export function buildUsageProviderItems(
  report: Pick<UsageReport, 'options' | 'rangeOptions'> | null | undefined,
  selectedProviders: readonly string[] | undefined,
  configuredProviders: readonly ProviderConfig[],
  legacyHistoryLabel: string,
): UsageProviderItem[] {
  const pool = report?.rangeOptions?.providers ?? report?.options.providers ?? [];
  const merged = new Set<string>(pool);
  for (const id of selectedProviders ?? []) {
    if (id) merged.add(id);
  }
  return [...merged]
    .map((id) => resolveUsageProviderItem(id, configuredProviders, legacyHistoryLabel))
    .sort((left, right) => {
      if (left.id === 'legacy-history' && right.id !== 'legacy-history') return 1;
      if (right.id === 'legacy-history' && left.id !== 'legacy-history') return -1;
      return left.label.localeCompare(right.label);
    });
}

/**
 * Builds removable summary chips representing all currently active Usage filters.
 */
export function buildActiveUsageFilterChips(input: {
  filter: Pick<UsageFilter, 'providers' | 'statuses' | 'query'>;
  providerItems: readonly UsageProviderItem[];
  configuredProviders: readonly ProviderConfig[];
  legacyHistoryLabel: string;
  statusLabels: Record<UsageStatus, string>;
  categoryLabels: {
    provider: string;
    status: string;
    query: string;
  };
}): ActiveUsageFilterChip[] {
  const chips: ActiveUsageFilterChip[] = [];
  const providerById = new Map(input.providerItems.map((item) => [item.id, item]));

  for (const providerId of input.filter.providers ?? []) {
    const resolved =
      providerById.get(providerId) ??
      resolveUsageProviderItem(providerId, input.configuredProviders, input.legacyHistoryLabel);
    chips.push({
      kind: 'provider',
      key: `provider:${providerId}`,
      providerId,
      ...(resolved.icon ? { icon: resolved.icon } : {}),
      label: resolved.label,
      categoryLabel: input.categoryLabels.provider,
    });
  }

  for (const status of input.filter.statuses ?? []) {
    chips.push({
      kind: 'status',
      key: `status:${status}`,
      status,
      dotClass: USAGE_STATUS_STYLES[status]?.dot ?? USAGE_STATUS_STYLES.unknown.dot,
      label: input.statusLabels[status] ?? status,
      categoryLabel: input.categoryLabels.status,
    });
  }

  const trimmedQuery = input.filter.query?.trim();
  if (trimmedQuery) {
    chips.push({
      kind: 'query',
      key: `query:${trimmedQuery}`,
      query: trimmedQuery,
      label: trimmedQuery,
      categoryLabel: input.categoryLabels.query,
    });
  }

  return chips;
}

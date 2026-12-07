import type { ArtifactBatchDeleteResult, ArtifactDeleteResult } from './ipc';

export interface LibraryDeletableEntry {
  key: string;
  taskId?: string;
  relPath?: string;
  cacheKey?: string;
  name?: string;
  title?: string;
}

export interface LibraryDeleteConfirmSummary {
  /** Number of selected entries total. */
  total: number;
  /** Number of Buddy-managed task workspace artifacts (moved to OS Trash). */
  artifactCount: number;
  /** Number of chat attachments / external URL entries (hidden from Library only). */
  referenceCount: number;
  /** Display name when deleting a single item. */
  singleName?: string;
  /** Whether a single item is media vs document file. */
  singleKind?: 'file' | 'media';
}

export interface LibraryDeleteTransport {
  deleteOne(taskId: string, relPath: string): Promise<ArtifactDeleteResult>;
  deleteBatch(
    items: ReadonlyArray<{ taskId: string; relPath: string }>,
  ): Promise<ArtifactBatchDeleteResult>;
}

export interface LibraryDeleteExecutionResult {
  totalRequested: number;
  succeededCount: number;
  failedCount: number;
  failedKeys: Set<string>;
  deletedEntryKeys: Set<string>;
  keysToHide: string[];
  cacheKeysToEvict: string[];
  outcome: 'failed' | 'single-trashed' | 'single-removed' | 'batch-all' | 'batch-partial';
}

/** Normalizes task-relative artifact paths to forward slashes without a leading `./`. */
export function normalizeArtifactRelPath(raw: string): string {
  return raw.replace(/\\/g, '/').replace(/^\.\//, '');
}

/** True when a library entry maps to a Buddy-managed task workspace artifact that can be trashed on disk. */
export function isLibraryTaskArtifact(
  entry: Pick<LibraryDeletableEntry, 'taskId' | 'relPath'> | LibraryDeletableEntry,
): entry is { taskId: string; relPath: string } {
  return Boolean(entry.taskId && entry.relPath);
}

/** Returns all library entry keys (doc & media) corresponding to a task artifact path. */
export function getArtifactLibraryKeys(taskId: string, relPath: string): string[] {
  const normalized = normalizeArtifactRelPath(relPath);
  return [`doc:artifact:${taskId}:${normalized}`, `media:artifact:${taskId}:${normalized}`];
}

/** Summarizes selected library entries for the single/batch delete confirmation modal. */
export function buildLibraryDeleteConfirmPayload(
  entries: ReadonlyArray<LibraryDeletableEntry>,
): LibraryDeleteConfirmSummary | null {
  if (entries.length === 0) return null;
  let artifactCount = 0;
  let referenceCount = 0;
  for (const entry of entries) {
    if (isLibraryTaskArtifact(entry)) artifactCount += 1;
    else referenceCount += 1;
  }
  const single = entries.length === 1 ? entries[0] : undefined;
  return {
    total: entries.length,
    artifactCount,
    referenceCount,
    ...(single
      ? {
          singleName: single.name ?? single.title ?? '',
          singleKind: single.name !== undefined ? 'file' : 'media',
        }
      : {}),
  };
}

/**
 * Partitions selected Library entries into disk-backed task artifacts (deleted via
 * `transport`) and reference-only entries (hidden locally), reporting partial failures cleanly.
 */
export async function executeLibraryDeletion(
  entries: ReadonlyArray<LibraryDeletableEntry>,
  transport: LibraryDeleteTransport | null,
): Promise<LibraryDeleteExecutionResult> {
  const artifactEntries: Array<LibraryDeletableEntry & { taskId: string; relPath: string }> = [];
  const referenceEntries: LibraryDeletableEntry[] = [];
  for (const entry of entries) {
    if (isLibraryTaskArtifact(entry)) artifactEntries.push(entry);
    else referenceEntries.push(entry);
  }

  const succeededEntries: LibraryDeletableEntry[] = [...referenceEntries];
  const failedKeys = new Set<string>();
  let failedCount = 0;

  if (artifactEntries.length > 0) {
    if (!transport) {
      failedCount += artifactEntries.length;
      for (const item of artifactEntries) failedKeys.add(item.key);
    } else if (artifactEntries.length === 1) {
      const only = artifactEntries[0]!;
      try {
        const res = await transport.deleteOne(only.taskId, only.relPath);
        if (res.ok) {
          succeededEntries.push(only);
        } else {
          failedCount += 1;
          failedKeys.add(only.key);
        }
      } catch {
        failedCount += 1;
        failedKeys.add(only.key);
      }
    } else {
      try {
        const res = await transport.deleteBatch(
          artifactEntries.map((item) => ({ taskId: item.taskId, relPath: item.relPath })),
        );
        const failedPairSet = new Set(
          (res.failed ?? []).map((f) => `${f.taskId}:${normalizeArtifactRelPath(f.relPath)}`),
        );
        for (const item of artifactEntries) {
          const pairKey = `${item.taskId}:${normalizeArtifactRelPath(item.relPath)}`;
          if (failedPairSet.has(pairKey)) {
            failedCount += 1;
            failedKeys.add(item.key);
          } else {
            succeededEntries.push(item);
          }
        }
      } catch {
        failedCount += artifactEntries.length;
        for (const item of artifactEntries) failedKeys.add(item.key);
      }
    }
  }

  const deletedEntryKeys = new Set<string>();
  const keysToHide: string[] = [];
  const cacheKeysToEvict: string[] = [];

  for (const entry of succeededEntries) {
    deletedEntryKeys.add(entry.key);
    if (entry.cacheKey) {
      cacheKeysToEvict.push(entry.cacheKey);
    }
    if (isLibraryTaskArtifact(entry)) {
      keysToHide.push(...getArtifactLibraryKeys(entry.taskId, entry.relPath));
    } else {
      keysToHide.push(entry.key);
    }
  }

  let outcome: LibraryDeleteExecutionResult['outcome'];
  if (succeededEntries.length === 0) {
    outcome = 'failed';
  } else if (entries.length === 1 && failedCount === 0) {
    outcome = artifactEntries.length === 1 ? 'single-trashed' : 'single-removed';
  } else if (failedCount === 0) {
    outcome = 'batch-all';
  } else {
    outcome = 'batch-partial';
  }

  return {
    totalRequested: entries.length,
    succeededCount: succeededEntries.length,
    failedCount,
    failedKeys,
    deletedEntryKeys,
    keysToHide,
    cacheKeysToEvict,
    outcome,
  };
}

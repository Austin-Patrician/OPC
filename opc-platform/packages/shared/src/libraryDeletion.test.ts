import { describe, expect, it, vi } from 'vitest';
import {
  buildLibraryDeleteConfirmPayload,
  executeLibraryDeletion,
  getArtifactLibraryKeys,
  isLibraryTaskArtifact,
} from './libraryDeletion';

describe('shared libraryDeletion helpers', () => {
  it('classifies task artifacts vs reference entries and computes confirm summaries', () => {
    const fileArtifact = {
      key: 'doc:artifact:t1:out/report.pdf',
      taskId: 't1',
      relPath: 'out/report.pdf',
      name: 'report.pdf',
    };
    const mediaRef = {
      key: 'media:url:https://cdn.example.com/a.png',
      title: 'a.png',
      cacheKey: 'image:url:https://cdn.example.com/a.png',
    };

    expect(isLibraryTaskArtifact(fileArtifact)).toBe(true);
    expect(isLibraryTaskArtifact(mediaRef)).toBe(false);
    expect(getArtifactLibraryKeys('t1', './out\\report.pdf')).toEqual([
      'doc:artifact:t1:out/report.pdf',
      'media:artifact:t1:out/report.pdf',
    ]);

    expect(buildLibraryDeleteConfirmPayload([])).toBeNull();
    expect(buildLibraryDeleteConfirmPayload([fileArtifact])).toEqual({
      total: 1,
      artifactCount: 1,
      referenceCount: 0,
      singleName: 'report.pdf',
      singleKind: 'file',
    });
    expect(buildLibraryDeleteConfirmPayload([mediaRef])).toEqual({
      total: 1,
      artifactCount: 0,
      referenceCount: 1,
      singleName: 'a.png',
      singleKind: 'media',
    });
    expect(buildLibraryDeleteConfirmPayload([fileArtifact, mediaRef])).toEqual({
      total: 2,
      artifactCount: 1,
      referenceCount: 1,
    });
  });

  it('executes single, batch, partial-failure, and missing-bridge deletions accurately', async () => {
    const art1 = {
      key: 'doc:artifact:t1:out/a.pdf',
      taskId: 't1',
      relPath: 'out/a.pdf',
      name: 'a.pdf',
    };
    const art2 = {
      key: 'media:artifact:t1:out/b.png',
      taskId: 't1',
      relPath: './out/b.png',
      title: 'b.png',
      cacheKey: 'image:artifact:t1:out/b.png',
    };
    const attRef = {
      key: 'doc:att:att-1',
      name: 'notes.txt',
    };

    // Single artifact trash
    const deleteOne = vi.fn(async () => ({ ok: true, trashed: true }));
    const deleteBatch = vi.fn(async () => ({ ok: true, deleted: 2, failed: [] }));
    const singleRes = await executeLibraryDeletion([art1], { deleteOne, deleteBatch });
    expect(deleteOne).toHaveBeenCalledWith('t1', 'out/a.pdf');
    expect(singleRes.outcome).toBe('single-trashed');
    expect(singleRes.keysToHide).toEqual([
      'doc:artifact:t1:out/a.pdf',
      'media:artifact:t1:out/a.pdf',
    ]);

    // Single reference removal (no RPC needed)
    const refOnlyRes = await executeLibraryDeletion([attRef], null);
    expect(refOnlyRes.outcome).toBe('single-removed');
    expect(refOnlyRes.keysToHide).toEqual(['doc:att:att-1']);

    // Partial batch failure keeps failed artifact key selected and hides succeeded items only
    const partialBatch = vi.fn(async () => ({
      ok: false,
      deleted: 1,
      failed: [{ taskId: 't1', relPath: 'out/a.pdf', error: 'locked' }],
    }));
    const partialRes = await executeLibraryDeletion([art1, art2, attRef], {
      deleteOne,
      deleteBatch: partialBatch,
    });
    expect(partialRes.outcome).toBe('batch-partial');
    expect(partialRes.succeededCount).toBe(2);
    expect(partialRes.failedCount).toBe(1);
    expect(partialRes.failedKeys).toEqual(new Set([art1.key]));
    expect(partialRes.cacheKeysToEvict).toEqual(['image:artifact:t1:out/b.png']);
    expect(partialRes.deletedEntryKeys).toEqual(new Set([attRef.key, art2.key]));

    // Missing bridge fails artifact deletions without hiding them
    const missingBridgeRes = await executeLibraryDeletion([art1], null);
    expect(missingBridgeRes.outcome).toBe('failed');
    expect(missingBridgeRes.failedCount).toBe(1);
    expect(missingBridgeRes.keysToHide).toEqual([]);
  });
});

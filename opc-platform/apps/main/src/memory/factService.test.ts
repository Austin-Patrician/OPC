import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { openCompanyDatabase, type CompanyDatabase } from '../data/companyDatabase';
import { FactService } from './factService';

let dir: string;
let db: CompanyDatabase;
let facts: FactService;

beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), 'opc-facts-'));
  db = openCompanyDatabase(path.join(dir, 'company.db'));
  facts = new FactService(db);
});

afterEach(() => {
  db.close();
  rmSync(dir, { recursive: true, force: true });
});

describe('FactService.remove', () => {
  it('permanently deletes a rule without touching other rules or scopes', () => {
    const smoke = facts.write({
      scopeType: 'global',
      subject: 'smoke',
      object: '规矩写进去就能读回来',
    });
    const rule = facts.write({
      scopeType: 'global',
      subject: '交付规范',
      object: '必须带 README',
    });
    const threadRule = facts.write({
      scopeType: 'thread',
      scopeId: 'thread-1',
      subject: '分支规范',
      object: '仅在当前工作线有效',
    });

    expect(facts.remove(smoke.id)).toBe(true);
    expect(facts.remove(smoke.id)).toBe(false);
    expect(facts.remove('   ')).toBe(false);

    expect(facts.current([{ type: 'global' }]).map((row) => row.id)).toEqual([rule.id]);
    expect(facts.current([{ type: 'thread', id: 'thread-1' }]).map((row) => row.id)).toEqual([
      threadRule.id,
    ]);
  });
});

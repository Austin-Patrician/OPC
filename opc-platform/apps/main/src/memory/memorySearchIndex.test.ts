import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MarkdownMemoryStore } from './markdownMemoryStore';
import { DAY_MS } from './memoryLifecycle';
import { MemorySearchIndex } from './memorySearchIndex';

describe('MemorySearchIndex', () => {
  let rootDir: string;
  let store: MarkdownMemoryStore;
  let index: MemorySearchIndex;

  beforeEach(() => {
    rootDir = fs.mkdtempSync(path.join(os.tmpdir(), 'opc-md-index-'));
    store = new MarkdownMemoryStore(rootDir);
    store.ensureInitialized();
    index = new MemorySearchIndex(store);
  });

  afterEach(() => {
    fs.rmSync(rootDir, { recursive: true, force: true });
  });

  it('searches Chinese & English content by H2 sections with heading boost', () => {
    store.upsertPlaybookEntry(
      'Windows PowerShell',
      '避免：直接调用 bare pnpm → 正确做法：命令前先拼接 Node 与 corepack PATH',
    );
    store.upsertPlaybookEntry(
      'ESLint 校验',
      '避免：全仓运行 pnpm lint 扫到 dist → 正确做法：显式传入修改目录 pnpm exec eslint',
    );
    store.upsertTopicDoc(
      'arch',
      '桌面端架构',
      '## 进程通信\n- 主进程与渲染进程通过 packages/shared/src/ipc.ts 约定强类型通道。',
    );

    const hits = index.search('Windows 下 pnpm 找不到命令怎么办');
    expect(hits.length).toBeGreaterThan(0);
    expect(hits[0]?.relPath).toBe('PLAYBOOK.md');
    expect(hits[0]?.sectionTitle).toBe('Windows PowerShell');

    const routerRecall = index.recallForRouter('桌面端 进程通信 ipc pnpm');
    expect(routerRecall.playbook.some((h) => h.sectionTitle === 'Windows PowerShell')).toBe(true);
    expect(routerRecall.snippets.some((h) => h.relPath === 'topics/arch.md')).toBe(true);
  });

  it('detects direct external disk edits via mtimeMs without SQLite sync', () => {
    // Prime cache first
    expect(index.search('obsidian外部编辑')).toEqual([]);

    // Simulate user editing a markdown file directly in VS Code / Obsidian
    const topicPath = path.join(rootDir, 'topics', 'obsidian-sync.md');
    fs.writeFileSync(
      topicPath,
      '# 外部笔记\n\n## 同步测试\n- 用户在 Obsidian 直接修改并加入了火山引擎 API 密钥注意事项。\n',
      'utf8',
    );
    // Bump mtime explicitly so fast filesystems still register a delta
    const future = new Date(Date.now() + 2000);
    fs.utimesSync(topicPath, future, future);

    const found = index.search('Obsidian 火山引擎 API');
    expect(found).toHaveLength(1);
    expect(found[0]?.relPath).toBe('topics/obsidian-sync.md');
    expect(found[0]?.sectionTitle).toBe('同步测试');
  });

  it('skips fs.readFileSync on refresh() when files are unchanged', () => {
    store.addRule('保持简洁');
    store.upsertTopicDoc('perf-cache', '性能缓存', '## 规则\n未改动文件不应重复读盘');
    index.refresh();

    const readSpy = vi.spyOn(fs, 'readFileSync');
    try {
      index.refresh();
      expect(readSpy).not.toHaveBeenCalled();

      // recallForRouter refreshes once and still hits cache without re-reading unchanged files
      const recalled = index.recallForRouter('性能缓存');
      expect(recalled.snippets.length).toBeGreaterThan(0);
      expect(readSpy).not.toHaveBeenCalled();
    } finally {
      readSpy.mockRestore();
    }
  });

  it('resolves memory:<relPath>#<section> references via readByRef', () => {
    store.addRule('回复先给结论');
    store.upsertPlaybookEntry('数据库迁移', '避免：篡改旧迁移 V1..V58 → 正确做法：追加新版本 V59');

    expect(index.readByRef('memory:RULES.md#1')).toBe('RULES.md#1: 回复先给结论');
    const pb = index.readByRef('memory:PLAYBOOK.md#数据库迁移');
    expect(pb).toContain('## 数据库迁移');
    expect(pb).toContain('追加新版本 V59');
  });

  it('indexes PLAYBOOK.md per entry so entries beyond 280 chars are never truncated', () => {
    for (let i = 1; i <= 12; i += 1) {
      store.upsertPlaybookEntry(
        '桌面端打包',
        `避免：步骤 ${i} 触发特殊构建异常 code_${i} 导致产物缺失 → 正确做法：执行脚本 script_fix_${i} 并校验输出目录完整性`,
      );
    }

    const hits = index.search('script_fix_10 code_10', { categories: ['playbook'] });
    expect(hits.length).toBeGreaterThan(0);
    expect(hits[0]?.id).toBe('memory:PLAYBOOK.md#桌面端打包#10');
    expect(hits[0]?.snippet).toContain('script_fix_10');

    const singleRef = index.readByRef('memory:PLAYBOOK.md#桌面端打包#10');
    expect(singleRef).toContain('script_fix_10');
    expect(singleRef).not.toContain('script_fix_1 ');
  });

  it('applies 14-day recency decay to daily notes and isolates archive from active recall', () => {
    const now = new Date(2026, 11, 14, 12, 0).getTime();
    store.appendDailyNote('排查火山引擎接口超时问题', new Date(2026, 9, 1));
    store.appendDailyNote('排查火山引擎接口超时问题', new Date(2026, 11, 13));

    const hits = index.search('火山引擎 接口 超时', { categories: ['daily'], now });
    expect(hits).toHaveLength(2);
    expect(hits[0]?.relPath).toBe('daily/2026-12-13.md');
    expect(hits[0]!.score).toBeGreaterThan(hits[1]!.score * 2);

    // Archive isolation
    store.upsertTopicDoc('old-vendor', '旧供应商对接', '- 使用 legacy_token_xyz 认证');
    store.archiveDoc('topics/old-vendor.md', 'housekeeping');

    expect(index.search('legacy_token_xyz')).toEqual([]);
    const withArchive = index.search('legacy_token_xyz', { includeArchive: true });
    expect(withArchive).toHaveLength(1);
    expect(withArchive[0]?.relPath).toBe('archive/topics/old-vendor.md');
    expect(withArchive[0]?.category).toBe('archive');
  });

  it('selects top-K relevant PLAYBOOK entries for reflection instead of entire file', () => {
    for (let i = 1; i <= 30; i += 1) {
      store.upsertPlaybookEntry(
        `场景${i}`,
        `避免：场景 ${i} 出现 token_${i} 失败 → 正确做法：改用方案 solution_${i}`,
      );
    }

    const selected = index.selectRelevantPlaybookForReflection('token_18 solution_18', 12);
    expect(selected).toHaveLength(12);
    expect(selected.some((item) => item.entry.includes('token_18'))).toBe(true);
    expect(DAY_MS).toBe(86_400_000);
  });

  it('skips passive router auto-recall on short acknowledgments and generic filler queries while keeping topical recall intact', () => {
    store.upsertPlaybookEntry(
      '产品需求验证（JTBD）',
      '避免：只听用户说“挺好的” → 正确做法：追问是否真的照着产出物去下单执行。',
    );
    store.upsertPlaybookEntry(
      '模型微调边界',
      '避免：混为一谈 → 正确做法：讲明“能做什么/做不到什么”。',
    );
    store.upsertTopicDoc(
      'home-noise',
      '居住噪音与购房隔音关注',
      '## 沟通进展\n- 已上门沟通，邻居回复“好的”，当晚明显安静；购房关注上海松江浮筑地坪与隔音垫。',
    );

    // Short acknowledgments / greetings should never inject unrelated memories
    for (const filler of ['好的', '好的，谢谢啦！', '收到', 'ok thanks', '你好', '在吗']) {
      const recalled = index.recallForRouter(filler);
      expect(recalled.playbook).toEqual([]);
      expect(recalled.snippets).toEqual([]);
    }

    // Generic status interrogative should not false-match "什么" inside unrelated playbook entries
    const statusQuery = index.recallForRouter('最近有什么代办么');
    expect(statusQuery.playbook).toEqual([]);
    expect(statusQuery.snippets).toEqual([]);

    // Genuine topical queries still recall accurately
    const topical = index.recallForRouter('上海松江购房隔音方案怎么样');
    expect(topical.snippets.some((hit) => hit.relPath === 'topics/home-noise.md')).toBe(true);

    // Explicit search (used by recall_memory tool) remains unfiltered
    const explicitHits = index.search('挺好的', { minScore: 0 });
    expect(explicitHits.length).toBeGreaterThan(0);
  });
});

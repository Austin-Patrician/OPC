import fs from 'node:fs';
import path from 'node:path';
import type { MemoryDocCategory, MemorySearchHit } from '@opc/shared/ipc';
import type { MarkdownMemoryStore } from './markdownMemoryStore';
import { extractH1Title, parseH2Document } from './markdownMemoryStore';
import {
  computeDailyDecay,
  computeRetention,
  entryMetaKey,
  HALF_LIFE_PLAYBOOK_DAYS,
  HALF_LIFE_TOPIC_DAYS,
  topicMetaKey,
} from './memoryLifecycle';

interface IndexedChunk {
  id: string;
  relPath: string;
  category: MemoryDocCategory;
  docTitle: string;
  sectionTitle: string;
  body: string;
  updatedAt: number;
  tokens: string[];
  tf: Map<string, number>;
  headingTokens: Set<string>;
  metaKey?: string;
}

interface CachedFileEntry {
  mtimeMs: number;
  size: number;
  chunks: IndexedChunk[];
}

export interface MemorySearchOptions {
  categories?: readonly MemoryDocCategory[];
  limit?: number;
  minScore?: number;
  includeArchive?: boolean;
  now?: number;
}

interface ScoredChunkHit {
  hit: MemorySearchHit;
  metaKey?: string;
}

/**
 * Pure in-memory BM25 + CJK 2-gram + heading-boost index over `<userData>/memory/*.md`.
 * Strictly read-only on `.md` files; checks `mtimeMs` on every read so external edits
 * in VS Code / Obsidian take effect immediately.
 */
export class MemorySearchIndex {
  private readonly cache = new Map<string, CachedFileEntry>();

  constructor(private readonly store: MarkdownMemoryStore) {}

  refresh(includeArchive = false): void {
    this.store.ensureInitialized();
    // Prime state cache once per refresh so subsequent recall calls avoid extra reads.
    this.store.getEntryMetaSnapshot();

    const files = this.store.listDocFiles({ includeArchive });
    const activePaths = new Set<string>();

    for (const file of files) {
      activePaths.add(file.relPath);
      const cached = this.cache.get(file.relPath);
      if (cached && cached.mtimeMs === file.mtimeMs && cached.size === file.size) {
        continue;
      }
      let content: string;
      try {
        content = fs.readFileSync(file.fullPath, 'utf8');
      } catch {
        this.cache.delete(file.relPath);
        continue;
      }
      const chunks = parseMarkdownChunks(
        file.relPath,
        file.category,
        content,
        file.mtimeMs,
      );
      this.cache.set(file.relPath, {
        mtimeMs: file.mtimeMs,
        size: file.size,
        chunks,
      });
    }

    for (const key of this.cache.keys()) {
      if (!includeArchive && key.startsWith('archive/')) continue;
      if (!activePaths.has(key)) {
        this.cache.delete(key);
      }
    }
  }

  search(query: string, options: MemorySearchOptions = {}): MemorySearchHit[] {
    const includeArchive =
      Boolean(options.includeArchive) || Boolean(options.categories?.includes('archive'));
    this.refresh(includeArchive);
    return this.searchLoaded(query, { ...options, includeArchive }).map((item) => item.hit);
  }

  private searchLoaded(
    query: string,
    options: MemorySearchOptions & { autoRecall?: boolean } = {},
  ): ScoredChunkHit[] {
    const cleanQuery = query.trim();
    if (!cleanQuery) return [];

    const limit = options.limit ?? 8;
    const minScore = options.minScore ?? 0.3;
    const includeArchive = Boolean(options.includeArchive);
    const allowed = options.categories ? new Set(options.categories) : null;
    const now = options.now ?? Date.now();
    const entryMeta = this.store.getEntryMetaSnapshot();

    const allChunks: IndexedChunk[] = [];
    for (const entry of this.cache.values()) {
      for (const chunk of entry.chunks) {
        if (!includeArchive && chunk.category === 'archive') continue;
        if (!allowed || allowed.has(chunk.category)) {
          allChunks.push(chunk);
        }
      }
    }
    if (allChunks.length === 0) return [];

    const autoRecallPrepared = options.autoRecall ? sanitizeAutoRecallQuery(cleanQuery) : null;
    const queryTokens = autoRecallPrepared
      ? autoRecallPrepared.tokens
      : tokenizeForSearch(cleanQuery);
    if (queryTokens.length === 0) return [];

    const avgLen =
      allChunks.reduce((sum, chunk) => sum + chunk.tokens.length, 0) / Math.max(allChunks.length, 1);

    const df = new Map<string, number>();
    const uniqueQueryTokens = [...new Set(queryTokens)];
    for (const qt of uniqueQueryTokens) {
      let count = 0;
      for (const chunk of allChunks) {
        if (chunk.tf.has(qt) || chunk.headingTokens.has(qt)) count += 1;
      }
      df.set(qt, count);
    }

    const n = allChunks.length;
    const k1 = 1.5;
    const b = 0.75;
    const queryLower = (autoRecallPrepared ? autoRecallPrepared.cleaned : cleanQuery).toLowerCase();
    const minSubstringLen = options.autoRecall ? 3 : 2;
    const scored: ScoredChunkHit[] = [];

    for (const chunk of allChunks) {
      let score = 0;
      const docLen = Math.max(chunk.tokens.length, 1);

      for (const qt of uniqueQueryTokens) {
        const docFreq = df.get(qt) ?? 0;
        if (docFreq === 0) continue;
        // Floor IDF at 0.45 so small personal corpora (n = 1..5 chunks) still surface keyword hits.
        const idf = Math.max(0.45, Math.log(1 + (n - docFreq + 0.5) / (docFreq + 0.5)));
        const freq = chunk.tf.get(qt) ?? 0;
        if (freq > 0) {
          const tfNorm = (freq * (k1 + 1)) / (freq + k1 * (1 - b + (b * docLen) / Math.max(avgLen, 1)));
          score += idf * tfNorm;
        }
        if (chunk.headingTokens.has(qt)) {
          score += idf * 1.35;
        }
      }

      if (queryLower.length >= minSubstringLen) {
        if (
          chunk.sectionTitle.toLowerCase().includes(queryLower) ||
          chunk.docTitle.toLowerCase().includes(queryLower)
        ) {
          score += 2.5;
        } else if (chunk.body.toLowerCase().includes(queryLower)) {
          score += 1.5;
        }
      }

      if (score <= 0) continue;

      // Apply cognitive lifecycle weighting while keeping BM25 relevance dominant.
      if (chunk.category === 'daily') {
        score *= computeDailyDecay(chunk.relPath, now, chunk.updatedAt);
      } else if (chunk.category === 'playbook') {
        const meta = chunk.metaKey ? entryMeta[chunk.metaKey] : undefined;
        const retention = meta
          ? computeRetention(meta, HALF_LIFE_PLAYBOOK_DAYS, now)
          : 1;
        score *= 0.85 + 0.4 * retention;
      } else if (chunk.category === 'topic') {
        const meta = chunk.metaKey ? entryMeta[chunk.metaKey] : undefined;
        const retention = computeRetention(
          meta ?? { lastTouchedAt: chunk.updatedAt, hits: 0 },
          HALF_LIFE_TOPIC_DAYS,
          now,
        );
        score *= 0.9 + 0.25 * retention;
      } else if (chunk.category === 'archive') {
        score *= 0.85;
      }

      if (score < minScore) continue;
      scored.push({
        ...(chunk.metaKey ? { metaKey: chunk.metaKey } : {}),
        hit: {
          id: chunk.id,
          relPath: chunk.relPath,
          category: chunk.category,
          docTitle: chunk.docTitle,
          sectionTitle: chunk.sectionTitle,
          snippet: compactSnippet(chunk.body, chunk.category === 'playbook' ? 360 : 280),
          score: Number(score.toFixed(3)),
          updatedAt: chunk.updatedAt,
        },
      });
    }

    scored.sort(
      (a, bHit) => bHit.hit.score - a.hit.score || bHit.hit.updatedAt - a.hit.updatedAt,
    );
    return scored.slice(0, limit);
  }

  matchPlaybook(query: string, limit = 4, now = Date.now()): MemorySearchHit[] {
    return this.search(query, {
      categories: ['playbook'],
      limit,
      minScore: 0.45,
      includeArchive: false,
      now,
    });
  }

  recallForRouter(
    query: string,
    now = Date.now(),
  ): {
    playbook: MemorySearchHit[];
    snippets: MemorySearchHit[];
  } {
    if (sanitizeAutoRecallQuery(query).tokens.length === 0) {
      return { playbook: [], snippets: [] };
    }
    this.refresh(false);
    const playbookRows = this.searchLoaded(query, {
      categories: ['playbook'],
      limit: 2,
      minScore: 0.45,
      includeArchive: false,
      autoRecall: true,
      now,
    });
    const snippetRows = this.searchLoaded(query, {
      categories: ['topic', 'daily', 'user'],
      limit: 3,
      minScore: 0.45,
      includeArchive: false,
      autoRecall: true,
      now,
    });
    const hitKeys = [...playbookRows, ...snippetRows]
      .map((row) => row.metaKey)
      .filter((key): key is string => Boolean(key));
    if (hitKeys.length > 0) {
      this.store.recordRecallHits(hitKeys, now);
    }
    return {
      playbook: playbookRows.map((row) => row.hit),
      snippets: snippetRows.map((row) => row.hit),
    };
  }

  recallForWorker(
    query: string,
    now = Date.now(),
  ): {
    playbook: MemorySearchHit[];
    topics: MemorySearchHit[];
  } {
    this.refresh(false);
    const playbookRows = this.searchLoaded(query, {
      categories: ['playbook'],
      limit: 4,
      minScore: 0.45,
      includeArchive: false,
      now,
    });
    const topicRows = this.searchLoaded(query, {
      categories: ['topic'],
      limit: 3,
      minScore: 0.45,
      includeArchive: false,
      now,
    });
    const hitKeys = [...playbookRows, ...topicRows]
      .map((row) => row.metaKey)
      .filter((key): key is string => Boolean(key));
    if (hitKeys.length > 0) {
      this.store.recordRecallHits(hitKeys, now);
    }
    return {
      playbook: playbookRows.map((row) => row.hit),
      topics: topicRows.map((row) => row.hit),
    };
  }

  /**
   * Selects up to `limit` most relevant active `PLAYBOOK.md` entries for incremental
   * reflection, preventing whole-file prompt bloat as PLAYBOOK grows.
   */
  selectRelevantPlaybookForReflection(
    query: string,
    limit = 12,
    now = Date.now(),
  ): Array<{ section: string; entry: string; hits: number; lastTouchedAt: number }> {
    const allEntries = this.store.listPlaybookEntriesWithMeta(now);
    if (allEntries.length <= limit) {
      return allEntries.map((item) => ({
        section: item.section,
        entry: item.entry,
        hits: item.meta.hits,
        lastTouchedAt: item.meta.lastTouchedAt,
      }));
    }

    this.refresh(false);
    const rows = this.searchLoaded(query, {
      categories: ['playbook'],
      limit,
      minScore: 0.15,
      includeArchive: false,
      now,
    });

    const metaByKey = new Map(allEntries.map((item) => [item.key, item]));
    const selected: Array<{ section: string; entry: string; hits: number; lastTouchedAt: number }> = [];
    const seenKeys = new Set<string>();

    for (const row of rows) {
      if (!row.metaKey || seenKeys.has(row.metaKey)) continue;
      const matched = metaByKey.get(row.metaKey);
      if (!matched) continue;
      seenKeys.add(row.metaKey);
      selected.push({
        section: matched.section,
        entry: matched.entry,
        hits: matched.meta.hits,
        lastTouchedAt: matched.meta.lastTouchedAt,
      });
    }

    if (selected.length < limit) {
      const recentFallback = [...allEntries]
        .filter((item) => !seenKeys.has(item.key))
        .sort((a, b) => b.meta.lastTouchedAt - a.meta.lastTouchedAt);
      for (const item of recentFallback) {
        if (selected.length >= limit) break;
        selected.push({
          section: item.section,
          entry: item.entry,
          hits: item.meta.hits,
          lastTouchedAt: item.meta.lastTouchedAt,
        });
      }
    }

    return selected;
  }

  readByRef(rawRef: string): string | null {
    this.store.ensureInitialized();
    const trimmed = rawRef.trim();
    const withoutPrefix = trimmed.startsWith('memory:') ? trimmed.slice('memory:'.length) : trimmed;
    const hashIdx = withoutPrefix.indexOf('#');
    const relPath = hashIdx >= 0 ? withoutPrefix.slice(0, hashIdx) : withoutPrefix;
    const anchor = hashIdx >= 0 ? withoutPrefix.slice(hashIdx + 1).trim() : '';

    let detail: ReturnType<MarkdownMemoryStore['readDoc']>;
    try {
      detail = this.store.readDoc(relPath);
    } catch {
      return null;
    }

    if (!anchor) return detail.content;

    if (detail.relPath === 'RULES.md' && /^\d+$/.test(anchor)) {
      const idx = Number(anchor) - 1;
      const rules = this.store.listRules();
      if (idx >= 0 && idx < rules.length) {
        return `RULES.md#${anchor}: ${rules[idx]}`;
      }
    }

    if (detail.relPath === 'PLAYBOOK.md' || detail.relPath === 'archive/PLAYBOOK.md') {
      const parsed = parseH2Document(detail.content, '');
      const indexedMatch = /^(.+)#(\d+)$/.exec(anchor);
      const secQuery = (indexedMatch ? indexedMatch[1]! : anchor).trim().toLowerCase();
      const bulletIndex = indexedMatch ? Number(indexedMatch[2]) - 1 : null;

      for (const [sec, lines] of parsed.sections.entries()) {
        if (sec.toLowerCase() === secQuery || sec.toLowerCase().includes(secQuery)) {
          const bodyLines = lines
            .map((line) => line.trim())
            .filter((line) => line && !line.startsWith('<!--'));
          if (bulletIndex !== null) {
            const bullets = bodyLines.filter((line) => /^[-*]\s+/.test(line));
            if (bulletIndex >= 0 && bulletIndex < bullets.length) {
              return `## ${sec}\n${bullets[bulletIndex]}`;
            }
          }
          return `## ${sec}\n${bodyLines.join('\n')}`;
        }
      }
    }

    this.refresh(detail.relPath.startsWith('archive/'));
    const cached = this.cache.get(detail.relPath);
    if (cached) {
      const found = cached.chunks.find(
        (c) => c.sectionTitle.toLowerCase() === anchor.toLowerCase() || c.sectionTitle.includes(anchor),
      );
      if (found) return `## ${found.sectionTitle}\n${found.body}`;
    }

    return detail.content;
  }
}

// ── Chunking & Hybrid Chinese/English Tokenization ─────────────────────────

function parseMarkdownChunks(
  relPath: string,
  category: MemoryDocCategory,
  markdown: string,
  updatedAt: number,
): IndexedChunk[] {
  const docTitle = extractH1Title(markdown) ?? path.basename(relPath, '.md');
  const lines = markdown.replace(/\r\n/g, '\n').split('\n');
  const rawSections: { title: string; lines: string[] }[] = [];
  let current: { title: string; lines: string[] } = { title: docTitle, lines: [] };

  for (const line of lines) {
    const h2 = /^##\s+(.+)$/.exec(line.trim());
    if (h2) {
      if (current.lines.length > 0) rawSections.push(current);
      current = { title: h2[1]!.trim(), lines: [] };
      continue;
    }
    if (line.trim().startsWith('# ')) continue;
    current.lines.push(line);
  }
  if (current.lines.length > 0) rawSections.push(current);

  const chunks: IndexedChunk[] = [];
  const isPlaybookDoc = relPath === 'PLAYBOOK.md' || relPath === 'archive/PLAYBOOK.md';

  for (const section of rawSections) {
    const visibleLines = section.lines
      .map((line) => line.trim())
      .filter((line) => Boolean(line) && !line.startsWith('<!--'));
    if (visibleLines.length === 0) continue;

    const headingTokens = new Set(tokenizeForSearch(`${docTitle} ${section.title}`));

    if (isPlaybookDoc) {
      let bulletIdx = 0;
      const nonBulletLines: string[] = [];

      for (const line of visibleLines) {
        const bulletMatch = /^[-*]\s+(.+)$/.exec(line);
        if (bulletMatch && bulletMatch[1]!.trim()) {
          bulletIdx += 1;
          const entryText = bulletMatch[1]!.trim();
          const tokens = tokenizeForSearch(entryText);
          const tf = buildTermFreq(tokens);
          chunks.push({
            id: `memory:${relPath}#${section.title}#${bulletIdx}`,
            relPath,
            category,
            docTitle,
            sectionTitle: section.title,
            body: entryText,
            updatedAt,
            tokens,
            tf,
            headingTokens,
            ...(relPath === 'PLAYBOOK.md'
              ? { metaKey: entryMetaKey('PLAYBOOK.md', section.title, entryText) }
              : {}),
          });
        } else {
          nonBulletLines.push(line);
        }
      }

      if (nonBulletLines.length > 0) {
        const cleanedBody = nonBulletLines.join('\n').trim();
        const tokens = tokenizeForSearch(cleanedBody);
        chunks.push({
          id: `memory:${relPath}#${section.title}`,
          relPath,
          category,
          docTitle,
          sectionTitle: section.title,
          body: cleanedBody,
          updatedAt,
          tokens,
          tf: buildTermFreq(tokens),
          headingTokens,
        });
      }
      continue;
    }

    const cleanedBody = visibleLines.join('\n').trim();
    const tokens = tokenizeForSearch(cleanedBody);
    const id =
      section.title === docTitle
        ? `memory:${relPath}`
        : `memory:${relPath}#${section.title}`;

    chunks.push({
      id,
      relPath,
      category,
      docTitle,
      sectionTitle: section.title,
      body: cleanedBody,
      updatedAt,
      tokens,
      tf: buildTermFreq(tokens),
      headingTokens,
      ...(category === 'topic' ? { metaKey: topicMetaKey(relPath) } : {}),
    });
  }
  return chunks;
}

function buildTermFreq(tokens: readonly string[]): Map<string, number> {
  const tf = new Map<string, number>();
  for (const token of tokens) {
    tf.set(token, (tf.get(token) ?? 0) + 1);
  }
  return tf;
}

const ROUTER_RECALL_FILLER_PHRASE_RE =
  /(?:有没有|有什么|什么样|为什么|怎么办|怎么样|没问题|怎么|什么|哪些|哪个|哪里|哪儿|最近|目前|现在|一下|帮我|帮忙|请问|麻烦|辛苦|告诉我|可以吗|好的|好啊|好吧|可以|行吧|收到|明白|了解|知道|谢谢|感谢|没事|没了|不用|不要|不错|挺好|太好|哈哈|呵呵|嗯嗯|哦哦|你好|您好|在吗|在么|早安|晚安|拜拜|再见|加油|没有|不是|就是|还是|或者|但是|不过|因为|所以|如果|已经|正在|需要|想要|觉得|感觉|看看|这个|那个|这些|那些|这里|那里|[吗么呢吧啊呀哦嗯啦嘛了的])/g;

const ROUTER_RECALL_STOPWORDS = new Set([
  '好',
  '行',
  '对',
  '不',
  '没',
  '我',
  '你',
  '他',
  '她',
  '它',
  '这',
  '那',
  '是',
  '在',
  '有',
  '去',
  '来',
  '要',
  '想',
  '会',
  '能',
  '啥',
  '都',
  '也',
  '就',
  '再',
  '还',
  '很',
  '太',
  '真',
  'ok',
  'okay',
  'yes',
  'yep',
  'yeah',
  'no',
  'nope',
  'hi',
  'hey',
  'hello',
  'thx',
  'thanks',
  'thank',
  'ty',
  'pls',
  'please',
  'sure',
  'cool',
  'great',
  'nice',
  'good',
  'fine',
  'got',
  'gotcha',
  'bye',
  'the',
  'and',
  'for',
  'that',
  'this',
  'with',
  'from',
  'have',
  'has',
  'had',
  'what',
  'when',
  'where',
  'which',
  'how',
  'why',
  'can',
  'could',
  'would',
  'should',
  'any',
  'some',
  'are',
  'was',
  'were',
  'been',
  'will',
  'just',
  'about',
  'into',
  'your',
  'you',
  'all',
  'not',
  'but',
  'out',
  'now',
  'todo',
  'todos',
]);

/**
 * Strips conversational filler phrases and high-frequency function stopwords before
 * passive Router auto-recall so brief acknowledgments ("好的", "收到", "ok") or
 * generic interrogatives ("最近有什么代办么") never inject unrelated memories.
 */
export function sanitizeAutoRecallQuery(raw: string): {
  cleaned: string;
  tokens: string[];
} {
  const stripped = raw
    .replace(ROUTER_RECALL_FILLER_PHRASE_RE, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!stripped) return { cleaned: '', tokens: [] };
  const tokens = tokenizeForSearch(stripped).filter(
    (token) => !ROUTER_RECALL_STOPWORDS.has(token),
  );
  return { cleaned: stripped, tokens };
}

export function tokenizeForSearch(raw: string): string[] {
  const tokens: string[] = [];
  const lower = raw.toLowerCase();

  // Latin / numeric / code / path tokens
  for (const match of lower.matchAll(/[a-z0-9_./-]{2,}/g)) {
    const word = match[0].replace(/^[./_-]+|[./_-]+$/g, '');
    if (word.length >= 2) tokens.push(word);
  }

  // CJK contiguous sequences -> 2-grams (or 1-char if length === 1) + 3-grams
  for (const match of lower.matchAll(/[\u4e00-\u9fa5]+/g)) {
    const seq = match[0];
    if (seq.length === 1) {
      tokens.push(seq);
      continue;
    }
    for (let i = 0; i < seq.length - 1; i += 1) {
      tokens.push(seq.slice(i, i + 2));
    }
    if (seq.length >= 3) {
      for (let i = 0; i < seq.length - 2; i += 1) {
        tokens.push(seq.slice(i, i + 3));
      }
    }
  }

  return tokens;
}

function compactSnippet(body: string, maxChars = 280): string {
  const collapsed = body
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
    .join(' / ');
  if (collapsed.length <= maxChars) return collapsed;
  return `${collapsed.slice(0, maxChars - 1)}…`;
}

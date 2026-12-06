import fs from 'node:fs';
import path from 'node:path';
import type { PiSkillCatalog, PiSkillView } from '@opc/shared/ipc';
import { CustomSkillStore, type SaveSkillInput } from './customStore';
import { scanSkills, type ScanSkillsResult, type ScannedSkill } from './scanner';

/**
 * OPC's bundled, managed, and user-created skills, with their enabled state.
 *
 * There is no trust gate here, on purpose: a skill is Markdown shipped with OPC.
 * Reading it can only cost prompt tokens, never run code. What *does* run code
 * is a script the skill tells the agent to call, and that goes through `bash`
 * like everything else — sandboxed, counted, and visible in the transcript.
 *
 * External `~/.agents/skills` and `.agents/skills` folders are intentionally
 * NOT scanned so third-party agent skills cannot conflict with OPC's curated
 * workflows.
 */

interface Store {
  version: 1;
  /** Skill ids (absolute SKILL.md paths) you switched off. */
  disabled: string[];
}

export interface PiSkillHostOptions {
  userDataDir: string;
  /** Legacy unused options kept optional for test/caller compatibility. */
  homeDir?: string;
  projectDir?: string;
  /** App-bundled zero-dependency skills directory (`resources/skills`). */
  bundledDir?: string;
  /** App-managed skill packs directory (`<userData>/skills-managed`). */
  managedDir?: string;
  /** Dynamic managed skill root directories (for Buddy-managed external tool skills). */
  extraManagedDirs?: () => readonly string[];
  reservedNames?: readonly string[];
  scan?: typeof scanSkills;
}

/** A scan reads ~16 small files; 30s TTL avoids redundant disk scans across LLM rounds (mutations explicitly invalidate). */
const SCAN_TTL_MS = 30_000;

/** Prompt budget per skill: enough to recognize the skill, not enough to bloat. */
const DESCRIPTION_LIMIT = 300;

export class PiSkillHost {
  private readonly storeFile: string;
  private readonly bundledDir?: string;
  private readonly managedDir?: string;
  private readonly extraManagedDirs?: () => readonly string[];
  private readonly scanFn: typeof scanSkills;
  private readonly custom: CustomSkillStore;
  private readonly reservedNames: ReadonlySet<string>;
  private readonly listeners = new Set<(catalog: PiSkillCatalog) => void>();

  private store: Store;
  private lastScan?: { at: number; result: ScanSkillsResult };

  constructor(options: PiSkillHostOptions) {
    this.storeFile = path.join(options.userDataDir, 'pi-skills.json');
    this.bundledDir = options.bundledDir;
    this.managedDir = options.managedDir;
    this.extraManagedDirs = options.extraManagedDirs;
    this.scanFn = options.scan ?? scanSkills;
    this.custom = new CustomSkillStore(options.userDataDir);
    this.reservedNames = new Set(options.reservedNames?.map((name) => name.toLowerCase()));
    this.store = this.readStore();
  }

  /** Clears the short scan cache after managed skill packs are synced. */
  invalidateCache(): void {
    this.lastScan = undefined;
  }

  subscribe(listener: (catalog: PiSkillCatalog) => void): () => void {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  }

  saveCustom(workspace: string, input: SaveSkillInput): PiSkillView {
    if (this.isReserved(input.name, this.scanBuiltIns().entries)) {
      throw new Error('技能名由内置技能或办公技能包保留，请使用其他名称。');
    }
    const saved = this.custom.save(workspace, input);
    this.invalidateCache();
    this.notify(this.list());
    return this.view(saved);
  }

  /**
   * Installs or overwrites a custom skill into Buddy's skill library and ensures
   * it is enabled by default, then pushes a live catalog refresh to the UI.
   */
  installCustom(
    stagingRoot: string,
    input: { name: string; sourceDir: string; overwrite?: boolean },
  ): { skill: PiSkillView; action: 'installed' | 'updated' } {
    if (this.isReserved(input.name, this.scanBuiltIns().entries)) {
      throw new Error(`技能名「${input.name}」由内置技能或办公技能包保留，请指定其他 name 后重试。`);
    }
    const existingRevision = this.custom.currentRevision(input.name);
    if (existingRevision && !input.overwrite) {
      throw new Error(`技能「${input.name}」已存在于技能列表；如需覆盖更新请传入 overwrite: true，或指定新的 name。`);
    }
    const saved = this.custom.save(
      stagingRoot,
      existingRevision
        ? { name: input.name, sourceDir: input.sourceDir, mode: 'update', baseRevision: existingRevision }
        : { name: input.name, sourceDir: input.sourceDir, mode: 'create' },
    );
    // Installed skills always start enabled by default (even if previously disabled before reinstall).
    if (this.store.disabled.includes(saved.id)) {
      this.store.disabled = this.store.disabled.filter((id) => id !== saved.id);
      this.writeStore();
    }
    this.invalidateCache();
    this.notify(this.list());
    return {
      skill: this.view(saved),
      action: existingRevision ? 'updated' : 'installed',
    };
  }

  stageCustom(workspace: string, name: string): { sourceDir: string; baseRevision: string } {
    return this.custom.stage(workspace, name);
  }

  /** Every discovered skill, including the disabled ones (the UI shows both). */
  list(): PiSkillCatalog {
    // A user-initiated refresh must see the disk now, not a 2s-old snapshot.
    const result = this.scan();
    this.prune(result);
    return {
      generatedAt: Date.now(),
      roots: result.roots,
      entries: result.entries.map((skill) => this.view(skill)),
    };
  }

  /** What the runtime may use: enabled skills, newest scan. */
  enabled(): ScannedSkill[] {
    const result = this.scanCached();
    this.prune(result);
    return result.entries.filter((skill) => !this.store.disabled.includes(skill.id));
  }

  setEnabled(id: string, enabled: boolean): PiSkillCatalog {
    const result = this.scan();
    this.prune(result);
    const skill = result.entries.find((candidate) => candidate.id === id);
    if (!skill) throw new Error('技能不存在：磁盘上找不到它，请刷新后重试');

    this.store.disabled = enabled
      ? this.store.disabled.filter((value) => value !== id)
      : [...new Set([...this.store.disabled, id])];
    this.writeStore();
    const catalog = this.list();
    this.notify(catalog);
    return catalog;
  }

  private notify(catalog: PiSkillCatalog): void {
    for (const listener of this.listeners) {
      try {
        listener(catalog);
      } catch (error) {
        console.warn('推送技能目录失败', error);
      }
    }
  }

  private isReserved(name: string, entries: readonly ScannedSkill[]): boolean {
    const key = name.toLowerCase();
    return this.reservedNames.has(key) || entries.some((entry) =>
      entry.name.toLowerCase() === key || path.basename(entry.dir).toLowerCase() === key,
    );
  }

  private scanBuiltIns(): ScanSkillsResult {
    const extraDirs = this.extraManagedDirs?.() ?? [];
    return this.scanFn({
      ...(this.bundledDir ? { bundledDir: this.bundledDir } : {}),
      ...(this.managedDir ? { managedDir: this.managedDir } : {}),
      ...(extraDirs.length > 0 ? { extraManagedDirs: extraDirs } : {}),
    });
  }

  private scan(): ScanSkillsResult {
    const builtIns = this.scanBuiltIns();
    const custom = this.custom.list().filter((entry) => !this.isReserved(entry.name, builtIns.entries));
    const result = {
      roots: [...builtIns.roots, this.custom.root],
      entries: [...builtIns.entries, ...custom].sort((a, b) => a.name.localeCompare(b.name)),
    };
    this.lastScan = { at: Date.now(), result };
    return result;
  }

  private scanCached(): ScanSkillsResult {
    if (this.lastScan && Date.now() - this.lastScan.at < SCAN_TTL_MS) return this.lastScan.result;
    return this.scan();
  }

  /** Drops ids for skills that are gone, so uninstalling one is not remembered forever. */
  private prune(result: ScanSkillsResult): void {
    const present = new Set(result.entries.map((entry) => entry.id));
    const disabled = this.store.disabled.filter((id) => present.has(id));
    if (disabled.length === this.store.disabled.length) return;
    this.store = { version: 1, disabled };
    this.writeStore();
  }

  private view(skill: ScannedSkill): PiSkillView {
    return {
      id: skill.id,
      name: skill.name,
      ...(skill.title ? { title: skill.title } : {}),
      ...(skill.summary ? { summary: skill.summary } : {}),
      ...(skill.category ? { category: skill.category } : {}),
      description: skill.description,
      scope: skill.scope,
      dir: skill.dir,
      file: skill.file,
      files: skill.files.length,
      enabled: !this.store.disabled.includes(skill.id),
      promptTokens: promptTokens(skill),
    };
  }

  private readStore(): Store {
    try {
      const parsed = JSON.parse(fs.readFileSync(this.storeFile, 'utf8')) as Partial<Store>;
      return { version: 1, disabled: strings(parsed.disabled) };
    } catch {
      return { version: 1, disabled: [] };
    }
  }

  private writeStore(): void {
    try {
      fs.mkdirSync(path.dirname(this.storeFile), { recursive: true });
      const temp = `${this.storeFile}.tmp`;
      fs.writeFileSync(temp, `${JSON.stringify(this.store, null, 2)}\n`, 'utf8');
      fs.renameSync(temp, this.storeFile);
    } catch (error) {
      console.warn('保存技能开关失败', error);
    }
  }
}

/** The one-line description the prompt shows, trimmed to the budget. */
export function skillSummary(skill: ScannedSkill): string {
  const description = skill.description.replace(/\s+/g, ' ').trim();
  if (description.length <= DESCRIPTION_LIMIT) return description;
  return `${description.slice(0, DESCRIPTION_LIMIT - 1)}…`;
}

/**
 * Rough prompt cost of advertising one skill: the name plus its summary.
 * Latin text is ~4 chars/token, CJK ~1.5; 3 is a deliberately pessimistic mix.
 */
export function promptTokens(skill: ScannedSkill): number {
  return Math.ceil((skill.name.length + skillSummary(skill).length + 8) / 3);
}

const strings = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : [];

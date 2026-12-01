import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { isInside } from '../sandbox/policy';
import { scanCustomSkill, splitFrontmatter, type ScannedSkill } from './scanner';

const NAME = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const REVISION = /^[a-f0-9-]{36}$/;
const DEVICE = /^(?:con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³])(?:\.|$)/i;
const SKILL_FILE = 'SKILL.md';
const MAX_SKILL_BYTES = 64 * 1024 * 1024;
const MAX_ENTRY_BYTES = 256 * 1024;
const MAX_ENTRIES = 1_000;

export interface SaveSkillInput {
  name: string;
  sourceDir: string;
  mode: 'create' | 'update';
  baseRevision?: string;
}

function validName(name: string): boolean {
  return name.length <= 64 && NAME.test(name) && !DEVICE.test(name);
}

function requireName(name: string): void {
  if (!validName(name)) throw new Error('技能名须使用小写字母、数字和连字符，最多 64 个字符，并且可用作跨平台目录名。');
}

function lstat(target: string): fs.Stats | undefined {
  return fs.lstatSync(target, { throwIfNoEntry: false });
}

function checkedDirectory(target: string, root: string): void {
  if (!lstat(target)?.isDirectory() || !isInside(root, fs.realpathSync(target))) {
    throw new Error('技能目录必须位于当前授权的文件夹内，且不能是链接。');
  }
}

function sourceDirectory(workspace: string, relative: string): { root: string; source: string } {
  const segments = relative.split(/[\\/]+/).filter((segment) => segment && segment !== '.');
  if (segments.length === 0 || path.win32.isAbsolute(relative) || segments.some((segment) => !portableComponent(segment))) {
    throw new Error('请提供会话工作区内的技能相对目录。');
  }
  const root = fs.realpathSync(workspace);
  let source = root;
  for (const segment of segments) {
    source = path.join(source, segment);
    checkedDirectory(source, root);
  }
  return { root, source };
}

function hasControlChar(name: string): boolean {
  for (let i = 0; i < name.length; i += 1) {
    if (name.charCodeAt(i) <= 0x1f) return true;
  }
  return false;
}

function portableComponent(name: string): boolean {
  return !hasControlChar(name) && !/[\\<>:"|?*]/.test(name) && !/[. ]$/.test(name) && !DEVICE.test(name);
}

function copyTree(source: string, destination: string, root: string): void {
  const buffer = Buffer.alloc(64 * 1024);
  let bytes = 0;
  let entries = 0;
  const copy = (from: string, to: string) => {
    checkedDirectory(from, root);
    fs.mkdirSync(to);
    const names = new Set<string>();
    for (const entry of fs.readdirSync(from)) {
      if (++entries > MAX_ENTRIES) throw new Error('一个技能最多可包含 1,000 个文件和目录。');
      const lowerName = entry.toLowerCase();
      if (!portableComponent(entry) || names.has(lowerName)) {
        throw new Error('技能文件名在不同系统上不兼容：' + entry);
      }
      names.add(lowerName);
      const input = path.join(from, entry);
      const output = path.join(to, entry);
      const stat = fs.lstatSync(input);
      if (stat.isDirectory()) {
        copy(input, output);
        continue;
      }
      if (!stat.isFile() || stat.nlink !== 1) {
        throw new Error('技能目录只能包含普通文件和目录：' + entry);
      }
      const flags = process.platform === 'win32' ? fs.constants.O_RDONLY
        : fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK;
      const readFd = fs.openSync(input, flags);
      try {
        const opened = fs.fstatSync(readFd);
        if (!opened.isFile() || opened.nlink !== 1 || stat.dev !== opened.dev || stat.ino !== opened.ino
          || !isInside(root, fs.realpathSync(input))) {
          throw new Error('技能文件在复制过程中发生变化：' + entry);
        }
        bytes += opened.size;
        if (bytes > MAX_SKILL_BYTES) throw new Error('技能目录最多可保存 64 MiB。');
        if (from === source && entry === SKILL_FILE && opened.size > MAX_ENTRY_BYTES) {
          throw new Error('SKILL.md 最大为 256 KiB。');
        }
        const writeFd = fs.openSync(output, 'wx', stat.mode & 0o777);
        try {
          // Copy at most the size observed at open so a growing file cannot hold the main process indefinitely.
          let remaining = opened.size;
          while (remaining > 0) {
            const count = fs.readSync(readFd, buffer, 0, Math.min(remaining, buffer.length), null);
            if (count === 0) throw new Error('技能文件在复制过程中被截断：' + entry);
            let offset = 0;
            while (offset < count) offset += fs.writeSync(writeFd, buffer, offset, count - offset);
            remaining -= count;
          }
          const finished = fs.fstatSync(readFd);
          if (finished.size !== opened.size || finished.mtimeMs !== opened.mtimeMs) {
            throw new Error('技能文件在复制过程中发生变化：' + entry);
          }
        } finally {
          fs.closeSync(writeFd);
        }
      } finally {
        fs.closeSync(readFd);
      }
    }
  };
  copy(source, destination);
}

function discard(target: string): void {
  try {
    fs.rmSync(target, { force: true, recursive: true });
  } catch (error) {
    console.warn('清理技能临时文件失败', error);
  }
}

export class CustomSkillStore {
  readonly root: string;

  constructor(userDataDir: string) {
    this.root = path.join(userDataDir, 'skills-custom');
  }

  list(): ScannedSkill[] {
    if (!lstat(this.root)?.isDirectory()) return [];
    return fs.readdirSync(this.root).flatMap((name) => {
      if (!validName(name)) return [];
      try {
        const current = this.current(name);
        if (!current) return [];
        const skill = scanCustomSkill(current.dir, name);
        return skill ? [skill] : [];
      } catch (error) {
        console.warn('读取自定义技能失败', name, error);
        return [];
      }
    });
  }

  save(workspace: string, input: SaveSkillInput): ScannedSkill {
    requireName(input.name);
    const previous = this.current(input.name);
    if (input.mode === 'create' && previous) throw new Error('已有同名自定义技能，请改名或明确请求更新。');
    if (input.mode === 'update' && (!previous || previous.revision !== input.baseRevision)) {
      throw new Error('自定义技能版本已变化或不存在，请重新获取待更新的技能。');
    }

    const { root, source } = sourceDirectory(workspace, input.sourceDir);
    const revision = randomUUID();
    const parent = path.join(this.root, input.name);
    fs.mkdirSync(this.root, { recursive: true });
    if (!lstat(this.root)?.isDirectory()) throw new Error('自定义技能根目录无效。');
    fs.mkdirSync(parent, { recursive: true });
    checkedDirectory(parent, fs.realpathSync(this.root));
    const directory = path.join(parent, revision);
    const pointer = path.join(parent, 'current');
    const nextPointer = path.join(parent, '.current-' + revision);
    let skill: ScannedSkill;
    try {
      copyTree(source, directory, root);
      const entry = path.join(directory, SKILL_FILE);
      if (!fs.readdirSync(directory).includes(SKILL_FILE) || !lstat(entry)?.isFile()) {
        throw new Error('草稿目录缺少 SKILL.md。');
      }
      const { frontmatter, body } = splitFrontmatter(fs.readFileSync(entry, 'utf8'));
      if (frontmatter.name !== input.name || !frontmatter.description?.trim() || !body) {
        throw new Error('SKILL.md 需要与技能名一致的 name、非空 description 和正文。');
      }
      const scanned = scanCustomSkill(directory, input.name);
      if (!scanned) throw new Error('无法读取准备保存的技能。');
      skill = scanned;
      fs.writeFileSync(nextPointer, revision, { flag: 'wx', flush: true });
      fs.renameSync(nextPointer, pointer);
    } catch (error) {
      discard(nextPointer);
      discard(directory);
      throw error;
    }

    if (previous) discard(previous.dir);
    return skill;
  }

  stage(workspace: string, name: string): { sourceDir: string; baseRevision: string } {
    requireName(name);
    const current = this.current(name);
    if (!current) throw new Error('找不到可读取的自定义技能：' + name);
    const root = fs.realpathSync(workspace);
    const temporary = fs.mkdtempSync(path.join(root, '.buddy-skill-'));
    const directory = path.join(temporary, name);
    try {
      copyTree(current.dir, directory, fs.realpathSync(this.root));
    } catch (error) {
      discard(temporary);
      throw error;
    }
    return { sourceDir: path.relative(root, directory).split(path.sep).join('/'), baseRevision: current.revision };
  }

  currentRevision(name: string): string | undefined {
    requireName(name);
    return this.current(name)?.revision;
  }

  private current(name: string): { revision: string; dir: string } | undefined {
    if (!lstat(this.root)?.isDirectory()) return undefined;
    const parent = path.join(this.root, name);
    const parentStat = lstat(parent);
    if (!parentStat) return undefined;
    if (!parentStat.isDirectory()) throw new Error('自定义技能目录无效。');
    const pointer = path.join(parent, 'current');
    const pointerStat = lstat(pointer);
    if (!pointerStat) return undefined;
    if (!pointerStat.isFile() || pointerStat.nlink !== 1) throw new Error('自定义技能版本标识无效。');
    const revision = fs.readFileSync(pointer, 'utf8');
    if (!REVISION.test(revision)) throw new Error('自定义技能版本标识无效。');
    const dir = path.join(parent, revision);
    checkedDirectory(dir, fs.realpathSync(parent));
    return { revision, dir };
  }
}

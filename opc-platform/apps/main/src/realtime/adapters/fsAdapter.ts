import fs from 'node:fs';
import path from 'node:path';
import type { RealtimeSourceSpec } from '@opc/shared/domain';
import type { RawObservation } from '../extractor';
import { MAX_HTTP_RESPONSE_BYTES } from '../validation';
import {
  createShortHash,
  tryParseJsonText,
  type RealtimeAdapterCallbacks,
  type RealtimeAdapterHandle,
} from './types';

export type FsSourceSpec = Extract<RealtimeSourceSpec, { kind: 'fs' }>;

function globToRegExp(glob: string): RegExp {
  let regex = '^';
  for (let i = 0; i < glob.length; i += 1) {
    const ch = glob[i]!;
    if (ch === '*') regex += '.*';
    else if (ch === '?') regex += '.';
    else if (/[\\^$.|+()[\]{}]/.test(ch)) regex += `\\${ch}`;
    else regex += ch;
  }
  regex += '$';
  return new RegExp(regex);
}

function makeLineObservation(line: string, filename: string): RawObservation {
  const parsed = tryParseJsonText(line, '', 'auto');
  return {
    text: line,
    ...(parsed.ok ? { json: parsed.value } : {}),
    meta: {
      filename,
      line,
      length: Buffer.byteLength(line, 'utf8'),
      hash: createShortHash(line),
    },
    observedAt: Date.now(),
  };
}

async function readTailSample(filePath: string): Promise<{ raw: RawObservation; preview: string }> {
  const stat = await fs.promises.stat(filePath);
  if (!stat.isFile()) {
    throw new Error(`路径不是常规文件：${filePath}`);
  }
  const filename = path.basename(filePath);
  if (stat.size === 0) {
    return {
      raw: {
        text: '',
        meta: { filename, line: '', length: 0, hash: createShortHash('') },
        observedAt: Date.now(),
      },
      preview: '(文件当前为空)',
    };
  }

  const tailBytes = Math.min(stat.size, 65_536);
  const start = stat.size - tailBytes;
  const buf = Buffer.alloc(tailBytes);
  const handle = await fs.promises.open(filePath, 'r');
  try {
    await handle.read(buf, 0, tailBytes, start);
  } finally {
    await handle.close();
  }

  const text = buf.toString('utf8');
  const lines = text
    .split(/\r?\n/)
    .map((line) => line.trimEnd())
    .filter((line) => line.length > 0);
  const lastLine = lines.at(-1) ?? '';
  return {
    raw: makeLineObservation(lastLine, filename),
    preview: lastLine.slice(0, 600) || '(文件暂无非空行)',
  };
}

async function readDirFileObservation(
  dirPath: string,
  filename: string,
): Promise<{ raw: RawObservation; preview: string }> {
  const fullPath = path.join(dirPath, filename);
  const stat = await fs.promises.stat(fullPath);
  const readBytes = Math.min(stat.size, MAX_HTTP_RESPONSE_BYTES);
  const buf = Buffer.alloc(readBytes);
  if (readBytes > 0) {
    const handle = await fs.promises.open(fullPath, 'r');
    try {
      await handle.read(buf, 0, readBytes, 0);
    } finally {
      await handle.close();
    }
  }
  const text = buf.toString('utf8');
  const parsed = tryParseJsonText(text, filename.endsWith('.json') ? 'application/json' : '', 'auto');
  return {
    raw: {
      text,
      ...(parsed.ok ? { json: parsed.value } : {}),
      meta: {
        filename,
        length: stat.size,
        hash: createShortHash(text),
      },
      observedAt: Date.now(),
    },
    preview: text.slice(0, 600) || `(${filename}, ${stat.size} 字节)`,
  };
}

/** Probes a file or directory target once for dry-run verification. */
export async function probeFsOnce(
  source: FsSourceSpec,
): Promise<{ raw: RawObservation; preview: string }> {
  const stat = await fs.promises.stat(source.path);
  if (source.mode === 'file_tail') {
    if (!stat.isFile()) throw new Error(`file_tail 模式要求目标为文件：${source.path}`);
    return readTailSample(source.path);
  }

  if (!stat.isDirectory()) throw new Error(`dir_watch 模式要求目标为目录：${source.path}`);
  const matcher = source.glob ? globToRegExp(source.glob) : null;
  const entries = await fs.promises.readdir(source.path, { withFileTypes: true });
  let latest: { name: string; mtimeMs: number } | null = null;

  for (const entry of entries) {
    if (!entry.isFile()) continue;
    if (matcher && !matcher.test(entry.name)) continue;
    const entryStat = await fs.promises.stat(path.join(source.path, entry.name)).catch(() => null);
    if (!entryStat) continue;
    if (!latest || entryStat.mtimeMs > latest.mtimeMs) {
      latest = { name: entry.name, mtimeMs: entryStat.mtimeMs };
    }
  }

  if (!latest) {
    return {
      raw: {
        text: '',
        meta: { length: 0, hash: createShortHash('') },
        observedAt: Date.now(),
      },
      preview: '(目录当前无匹配文件)',
    };
  }

  return readDirFileObservation(source.path, latest.name);
}

/** Watches a file (`file_tail`) or directory (`dir_watch`) cleanly without blocking the event loop. */
export function startFsAdapter(
  source: FsSourceSpec,
  callbacks: RealtimeAdapterCallbacks,
): RealtimeAdapterHandle {
  let stopped = false;
  let watcher: fs.FSWatcher | null = null;
  let pollTimer: ReturnType<typeof setInterval> | null = null;
  let pumping = false;
  let rerunRequested = false;

  const matcher = source.glob ? globToRegExp(source.glob) : null;
  const basename = path.basename(source.path);

  let tailOffset = 0;
  let partialLine = '';
  let tailInitialized = false;
  const knownFiles = new Map<string, string>();
  let dirInitialized = false;

  const runPump = async () => {
    if (stopped) return;
    if (pumping) {
      rerunRequested = true;
      return;
    }
    pumping = true;
    try {
      if (source.mode === 'file_tail') {
        await pumpFileTail();
      } else {
        await pumpDirWatch();
      }
    } catch (err) {
      if (!stopped) {
        await callbacks.onError(err instanceof Error ? err : new Error(String(err)));
      }
    } finally {
      pumping = false;
      if (rerunRequested && !stopped) {
        rerunRequested = false;
        void runPump();
      }
    }
  };

  const pumpFileTail = async () => {
    const stat = await fs.promises.stat(source.path);
    if (!stat.isFile()) throw new Error(`file_tail 目标不是文件：${source.path}`);
    if (!tailInitialized) {
      tailOffset = stat.size;
      tailInitialized = true;
      return;
    }
    if (stat.size < tailOffset) {
      // File truncated / rotated.
      tailOffset = 0;
      partialLine = '';
    }
    if (stat.size === tailOffset) return;

    const bytesToRead = stat.size - tailOffset;
    const chunkBuf = Buffer.alloc(bytesToRead);
    const handle = await fs.promises.open(source.path, 'r');
    try {
      await handle.read(chunkBuf, 0, bytesToRead, tailOffset);
    } finally {
      await handle.close();
    }
    tailOffset = stat.size;

    const combined = partialLine + chunkBuf.toString('utf8');
    const parts = combined.split(/\r?\n/);
    partialLine = parts.pop() ?? '';

    for (const line of parts) {
      if (stopped) return;
      if (!line.trim()) continue;
      await callbacks.onObservation(makeLineObservation(line, basename));
    }
  };

  const pumpDirWatch = async () => {
    const stat = await fs.promises.stat(source.path);
    if (!stat.isDirectory()) throw new Error(`dir_watch 目标不是目录：${source.path}`);
    const entries = await fs.promises.readdir(source.path, { withFileTypes: true });
    const currentNames = new Set<string>();

    for (const entry of entries) {
      if (!entry.isFile()) continue;
      if (matcher && !matcher.test(entry.name)) continue;
      currentNames.add(entry.name);
      const entryStat = await fs.promises
        .stat(path.join(source.path, entry.name))
        .catch(() => null);
      if (!entryStat) continue;
      const stamp = `${entryStat.size}:${Math.trunc(entryStat.mtimeMs)}`;
      const prevStamp = knownFiles.get(entry.name);
      knownFiles.set(entry.name, stamp);

      if (dirInitialized && prevStamp !== stamp) {
        if (stopped) return;
        const { raw } = await readDirFileObservation(source.path, entry.name);
        await callbacks.onObservation(raw);
      }
    }

    for (const existingName of [...knownFiles.keys()]) {
      if (!currentNames.has(existingName)) knownFiles.delete(existingName);
    }
    dirInitialized = true;
  };

  const startWatching = async () => {
    await runPump();
    if (stopped) return;
    try {
      watcher = fs.watch(source.path, () => {
        void runPump();
      });
      watcher.on('error', (err) => {
        if (!stopped) void callbacks.onError(err);
      });
    } catch (err) {
      if (!stopped) {
        await callbacks.onError(err instanceof Error ? err : new Error(String(err)));
        return;
      }
    }
    // Lightweight fallback poll handles platforms/filesystems where `fs.watch` coalesces or misses events.
    pollTimer = setInterval(() => {
      void runPump();
    }, 500);
    pollTimer.unref?.();
  };

  void startWatching();

  return {
    stop: () => {
      stopped = true;
      if (pollTimer) {
        clearInterval(pollTimer);
        pollTimer = null;
      }
      if (watcher) {
        try {
          watcher.close();
        } catch {
          // Ignore watcher close errors.
        }
        watcher = null;
      }
    },
  };
}

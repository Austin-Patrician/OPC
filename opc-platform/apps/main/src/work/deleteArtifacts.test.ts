import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CHAT_MEDIA_ORIGIN, handleChatMediaRequest, registerArtifactMedia } from '../chat/mediaProtocol';
import { openCompanyDatabase, type CompanyDatabase } from '../data/companyDatabase';
import { TaskRepository, taskWorkspaceRelPath } from '../data/taskRepository';
import { ThreadRepository } from '../data/threadRepository';
import type { AppPaths } from '../env';
import { WorkService } from './workService';

let dir: string;
let db: CompanyDatabase;
let paths: AppPaths;
let work: WorkService;
let tasks: TaskRepository;
let assigneeId: string;

beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), 'opc-del-art-'));
  db = openCompanyDatabase(path.join(dir, 'company.db'));
  paths = {
    userData: dir,
    database: path.join(dir, 'company.db'),
    agentsDir: path.join(dir, 'agents'),
    artifactsDir: path.join(dir, 'artifacts'),
    workspaceDir: path.join(dir, 'workspace'),
    logsDir: path.join(dir, 'logs'),
    probeDir: path.join(dir, 'probe'),
    cacheDir: path.join(dir, 'cache'),
  };
  for (const target of [paths.agentsDir, paths.artifactsDir, paths.workspaceDir, paths.logsDir]) {
    mkdirSync(target, { recursive: true });
  }

  const threads = new ThreadRepository(db);
  const home = threads.createThread({ title: '测试线', goal: '测试' });
  assigneeId = threads.createWorker({ name: '执行体', threadId: home.id }).id;
  tasks = new TaskRepository(db);
  work = new WorkService({
    db,
    threads,
    paths,
    upsertTaskCard: () => undefined,
  });
});

afterEach(() => {
  db.close();
  rmSync(dir, { recursive: true, force: true });
});

function seedTaskWithFiles(taskId: string, relPaths: string[]) {
  const relWs = taskWorkspaceRelPath(taskId);
  const task = tasks.createTask(
    {
      title: `Task ${taskId}`,
      brief: 'test',
      deliverableSpec: 'test',
      assigneeId,
      estTokens: 100,
      acceptanceCommand: ['node', '-e', 'process.exit(0)'],
      acceptanceTemplate: 'http-ok',
    },
    relWs,
    taskId,
  );
  const taskDir = path.join(paths.workspaceDir, relWs);
  mkdirSync(taskDir, { recursive: true });
  for (const relPath of relPaths) {
    const abs = path.join(taskDir, relPath);
    mkdirSync(path.dirname(abs), { recursive: true });
    writeFileSync(abs, relPath.endsWith('.png') ? Buffer.from([137, 80, 78, 71]) : 'content');
    tasks.addArtifact(task.id, relPath, abs);
  }
  return { task, taskDir, relWs };
}

describe('WorkService.deleteArtifacts', () => {
  it('moves files to trash, removes DB rows, revokes opc-media tokens, and emits once per task', async () => {
    const { task, taskDir, relWs } = seedTaskWithFiles('t-batch', [
      'output/report.pdf',
      'output/cover.png',
      'output/keep.md',
    ]);

    const mediaUri = registerArtifactMedia(
      task.id,
      relWs,
      'output/cover.png',
      'image',
      paths.workspaceDir,
    );
    const token = mediaUri.slice(`${CHAT_MEDIA_ORIGIN}/`.length);

    const emittedIds: string[] = [];
    const unsub = work.subscribe((updated) => emittedIds.push(updated.id));
    const trashed: string[] = [];
    const trashFile = vi.fn(async (absPath: string) => {
      trashed.push(absPath);
      rmSync(absPath, { force: true });
    });

    const result = await work.deleteArtifacts(
      [
        { taskId: task.id, relPath: './output/report.pdf' },
        { taskId: task.id, relPath: 'output/cover.png' },
        // Duplicate entry should be deduplicated
        { taskId: task.id, relPath: 'output/cover.png' },
      ],
      { trashFile },
    );
    unsub();

    expect(result).toEqual({ ok: true, deleted: 2, failed: [] });
    expect(trashFile).toHaveBeenCalledTimes(2);
    expect(trashed.every((p) => p.startsWith(taskDir))).toBe(true);
    expect(existsSync(path.join(taskDir, 'output', 'report.pdf'))).toBe(false);
    expect(existsSync(path.join(taskDir, 'output', 'cover.png'))).toBe(false);
    expect(existsSync(path.join(taskDir, 'output', 'keep.md'))).toBe(true);

    // DB rows updated while keeping sibling artifact
    expect(tasks.getTask(task.id)?.artifacts.map((a) => a.relPath)).toEqual(['output/keep.md']);
    // Only one taskChanged emission for the affected task
    expect(emittedIds).toEqual([task.id]);

    // Revoked media token returns 404
    const mediaRes = await handleChatMediaRequest(token, {
      method: 'GET',
      rangeHeader: null,
      signal: new AbortController().signal,
    });
    expect(mediaRes.status).toBe(404);
  });

  it('rejects traversal paths and directories while handling already-missing disk files', async () => {
    const { task, taskDir } = seedTaskWithFiles('t-guard', ['output/stale.txt']);
    rmSync(path.join(taskDir, 'output', 'stale.txt'), { force: true });

    const res = await work.deleteArtifacts([
      { taskId: task.id, relPath: '../../secret.txt' },
      { taskId: task.id, relPath: 'output' },
      { taskId: 'missing-task', relPath: 'a.txt' },
      { taskId: task.id, relPath: 'output/stale.txt' },
    ]);

    expect(res.ok).toBe(false);
    expect(res.deleted).toBe(1);
    expect(res.failed).toEqual([
      { taskId: task.id, relPath: '../../secret.txt', error: '路径越界' },
      { taskId: task.id, relPath: 'output', error: '不支持直接删除目录' },
      { taskId: 'missing-task', relPath: 'a.txt', error: '未知任务' },
    ]);
    expect(tasks.getTask(task.id)?.artifacts).toEqual([]);
  });

  it('TaskRepository.deleteArtifact removes normalized ./ and backslash paths while keeping siblings intact', () => {
    const { task, taskDir } = seedTaskWithFiles('t-repo-norm', [
      './output/report.pdf',
      'output/keep.txt',
    ]);
    expect(existsSync(path.join(taskDir, 'output', 'report.pdf'))).toBe(true);
    expect(tasks.deleteArtifact(task.id, 'output\\report.pdf')).toBe(true);
    expect(tasks.deleteArtifact(task.id, 'output/report.pdf')).toBe(false);
    expect(tasks.getTask(task.id)?.artifacts.map((a) => a.relPath)).toEqual(['output/keep.txt']);
  });
});

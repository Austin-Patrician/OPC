import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  createPublishArtifactToolExtension,
  type PublishArtifactEntry,
} from './publishArtifactTool';

describe('publish_artifact tool', () => {
  const dirs: string[] = [];

  afterEach(() => {
    for (const dir of dirs.splice(0)) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  const makeWorkspace = () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'opc-publish-artifact-'));
    dirs.push(dir);
    return dir;
  };

  function buildTool(workspaceDir: string, taskId: string | undefined = 'task-1') {
    const calls: Array<{
      taskId: string;
      files: readonly PublishArtifactEntry[];
      replace: boolean;
    }> = [];
    const ext = createPublishArtifactToolExtension({
      taskId: () => taskId,
      workspaceDir: () => workspaceDir,
      publish: (id, files, options) => {
        calls.push({ taskId: id, files, replace: Boolean(options?.replace) });
      },
    });
    const tool = ext.tools![0] as unknown as {
      execute: (
        args: { files: Array<{ path: string; title?: string }>; replace?: boolean },
        api?: { conversationId?: unknown },
      ) => Promise<{ isError?: boolean; output: Array<{ type: string; text: string }>; details?: Record<string, unknown> }>;
    };
    return { tool, calls };
  }

  it('publishes existing non-empty workspace files and deduplicates normalized paths', async () => {
    const ws = makeWorkspace();
    fs.mkdirSync(path.join(ws, 'output'), { recursive: true });
    fs.writeFileSync(path.join(ws, 'output', 'deck.pptx'), 'pptx-bytes');
    fs.writeFileSync(path.join(ws, 'output', 'chart.png'), 'png-bytes');

    const { tool, calls } = buildTool(ws);
    const res = await tool.execute({
      files: [
        { path: 'output\\deck.pptx', title: 'ESP32 汇报 PPT' },
        { path: './output/deck.pptx' },
        { path: 'output/chart.png' },
      ],
    });

    expect(res.isError).toBeUndefined();
    expect(calls).toHaveLength(1);
    expect(calls[0]!.taskId).toBe('task-1');
    expect(calls[0]!.replace).toBe(false);
    expect(calls[0]!.files.map((f) => f.relPath)).toEqual(['output/deck.pptx', 'output/chart.png']);
    expect(calls[0]!.files[0]!.title).toBe('ESP32 汇报 PPT');
  });

  it('passes replace=true when replacing intermediate assets with final deliverable', async () => {
    const ws = makeWorkspace();
    fs.mkdirSync(path.join(ws, 'output'), { recursive: true });
    fs.writeFileSync(path.join(ws, 'output', 'final.pdf'), 'pdf-bytes');

    const { tool, calls } = buildTool(ws);
    const res = await tool.execute({
      files: [{ path: 'output/final.pdf' }],
      replace: true,
    });

    expect(res.isError).toBeUndefined();
    expect(calls[0]!.replace).toBe(true);
    expect(calls[0]!.files.map((f) => f.relPath)).toEqual(['output/final.pdf']);
  });

  it('rejects inputs/, path traversal, missing files, and 0-byte files cleanly', async () => {
    const ws = makeWorkspace();
    fs.mkdirSync(path.join(ws, 'inputs'), { recursive: true });
    fs.mkdirSync(path.join(ws, 'output'), { recursive: true });
    fs.writeFileSync(path.join(ws, 'inputs', 'upload.pdf'), 'user-file');
    fs.writeFileSync(path.join(ws, 'output', 'empty.pdf'), '');

    const { tool, calls } = buildTool(ws);

    const inputRes = await tool.execute({ files: [{ path: 'inputs/upload.pdf' }] });
    expect(inputRes.isError).toBe(true);
    expect(inputRes.output[0]?.text).toContain('原始输入文件');

    const escapeRes = await tool.execute({ files: [{ path: '../outside.txt' }] });
    expect(escapeRes.isError).toBe(true);

    const missingRes = await tool.execute({ files: [{ path: 'output/nope.pdf' }] });
    expect(missingRes.isError).toBe(true);
    expect(missingRes.output[0]?.text).toContain('找不到待发布的交付文件');

    const emptyRes = await tool.execute({ files: [{ path: 'output/empty.pdf' }] });
    expect(emptyRes.isError).toBe(true);
    expect(emptyRes.output[0]?.text).toContain('0 字节');

    expect(calls).toHaveLength(0);
  });
});

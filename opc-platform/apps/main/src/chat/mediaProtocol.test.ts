import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Session } from 'electron';
import { afterEach, describe, expect, it } from 'vitest';
import {
  CHAT_MEDIA_SCHEME,
  handleChatMediaProtocol,
  handleChatMediaRequest,
  registerArtifactMedia,
  registerLocalMediaFile,
} from './mediaProtocol';

const roots: string[] = [];

function makeWorkspace() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'opc-media-'));
  roots.push(root);
  const wsRel = path.join('tasks', 'task-1');
  const taskDir = path.join(root, wsRel);
  fs.mkdirSync(path.join(taskDir, 'output'), { recursive: true });
  return { root, wsRel, taskDir };
}

function installHandler(workspaceRoot: string): (request: Request) => Promise<Response> {
  const registered: { fn?: (request: Request) => Promise<Response> } = {};
  const fakeSession = {
    protocol: {
      handle: (scheme: string, fn: (request: Request) => Promise<Response>) => {
        if (scheme === CHAT_MEDIA_SCHEME) registered.fn = fn;
      },
    },
  } as unknown as Session;
  handleChatMediaProtocol(fakeSession, workspaceRoot);
  if (!registered.fn) throw new Error('protocol handler not installed');
  return registered.fn;
}

afterEach(() => {
  for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true });
});

describe('mediaProtocol local artifact media', () => {
  it('serves local workspace GIF artifacts with image/gif', async () => {
    const { root, wsRel, taskDir } = makeWorkspace();
    const gifBytes = Buffer.from('GIF89a\x01\x00\x01\x00\x00\x00\x00;', 'latin1');
    fs.writeFileSync(path.join(taskDir, 'output', 'wave.gif'), gifBytes);

    const handler = installHandler(root);
    const url = registerArtifactMedia('task-1', wsRel, 'output/wave.gif', 'image', root);
    const res = await handler(new Request(url));

    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('image/gif');
    expect(Buffer.from(await res.arrayBuffer())).toEqual(gifBytes);
  });

  it('serves local workspace SVG artifacts with strict CSP sandbox headers', async () => {
    const { root, wsRel, taskDir } = makeWorkspace();
    const svgText = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><circle cx="5" cy="5" r="4"/></svg>';
    fs.writeFileSync(path.join(taskDir, 'output', 'logo.svg'), svgText, 'utf8');

    const handler = installHandler(root);
    const url = registerArtifactMedia('task-1', wsRel, 'output/logo.svg', 'image', root);
    const res = await handler(new Request(url));

    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('image/svg+xml');
    expect(res.headers.get('content-security-policy')).toBe("sandbox; default-src 'none'");
    expect(res.headers.get('x-content-type-options')).toBe('nosniff');
    expect(await res.text()).toBe(svgText);
  });

  it('registers attachment/local mp4 & mov files and supports HEAD + Range requests', async () => {
    const { taskDir } = makeWorkspace();
    const videoBytes = Buffer.from('0123456789abcdef', 'utf8');
    const movPath = path.join(taskDir, 'output', 'clip.mov');
    fs.writeFileSync(movPath, videoBytes);

    const uri = registerLocalMediaFile(movPath, 'video');
    const token = uri.slice('opc-media://asset/'.length);

    const headRes = await handleChatMediaRequest(token, {
      method: 'HEAD',
      rangeHeader: null,
      signal: new AbortController().signal,
    });
    expect(headRes.status).toBe(200);
    expect(headRes.headers.get('content-type')).toBe('video/quicktime');
    expect(headRes.headers.get('accept-ranges')).toBe('bytes');
    expect(headRes.body).toBeNull();

    const rangeRes = await handleChatMediaRequest(token, {
      method: 'GET',
      rangeHeader: 'bytes=0-3',
      signal: new AbortController().signal,
    });
    expect(rangeRes.status).toBe(206);
    expect(Buffer.from(await rangeRes.arrayBuffer()).toString('utf8')).toBe('0123');
  });

  it('registers local BMP image files and serves them with image/bmp', async () => {
    const { taskDir } = makeWorkspace();
    const bmpBytes = Buffer.from('BM\x1a\x00\x00\x00', 'latin1');
    const bmpPath = path.join(taskDir, 'output', 'preview.bmp');
    fs.writeFileSync(bmpPath, bmpBytes);

    const uri = registerLocalMediaFile(bmpPath, 'image');
    const token = uri.slice('opc-media://asset/'.length);

    const res = await handleChatMediaRequest(token, {
      method: 'GET',
      rangeHeader: null,
      signal: new AbortController().signal,
    });
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('image/bmp');
    expect(Buffer.from(await res.arrayBuffer())).toEqual(bmpBytes);
  });
});

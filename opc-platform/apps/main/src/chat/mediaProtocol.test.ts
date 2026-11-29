import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Session } from 'electron';
import { afterEach, describe, expect, it } from 'vitest';
import {
  CHAT_MEDIA_SCHEME,
  handleChatMediaProtocol,
  registerArtifactMedia,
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
});

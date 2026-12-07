import { protocol, type CustomScheme, type Session } from 'electron';
import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';
import { createReadStream, realpathSync, statSync } from 'node:fs';
import path from 'node:path';
import { Readable } from 'node:stream';

export const CHAT_MEDIA_SCHEME = 'opc-media';
export const CHAT_MEDIA_ORIGIN = `${CHAT_MEDIA_SCHEME}://asset`;
const MAX_IMAGE = 25 * 1024 * 1024;
const MAX_AV = 200 * 1024 * 1024;
const MIME_EXT: Record<string, string[]> = {
  image: ['.png', '.jpg', '.jpeg', '.gif', '.webp', '.avif', '.svg', '.bmp'],
  video: ['.mp4', '.webm', '.ogv', '.mov', '.m4v'],
  audio: ['.mp3', '.wav', '.ogg', '.m4a', '.aac', '.flac', '.webm'],
};

export const CHAT_MEDIA_CUSTOM_SCHEME: CustomScheme = {
  scheme: CHAT_MEDIA_SCHEME,
  privileges: {
    standard: true,
    secure: true,
    supportFetchAPI: true,
    corsEnabled: true,
    stream: true,
  },
};

export function registerChatMediaScheme(): void {
  protocol.registerSchemesAsPrivileged([CHAT_MEDIA_CUSTOM_SCHEME]);
}

export async function handleChatMediaRequest(
  id: string,
  request: { method?: string; rangeHeader: string | null; signal: AbortSignal },
): Promise<Response> {
  try {
    const item = registrations.get(id);
    if (!item || item.expiresAt <= Date.now()) { registrations.delete(id); return new Response('not found', { status: 404 }); }
    let response: Response;
    if (item.url) {
      let remote = new URL(item.url);
      const rangeHeader = item.kind !== 'image' ? request.rangeHeader : null;
      for (let i = 0; i < 6; i++) {
        if (remote.protocol !== 'https:' || await isPrivateHost(remote.hostname)) return new Response('forbidden', { status: 403 });
        const headerController = new AbortController();
        const headerTimer = setTimeout(() => headerController.abort(), 15_000);
        const onClientAbort = () => headerController.abort();
        request.signal.addEventListener('abort', onClientAbort, { once: true });
        const upstreamHeaders: Record<string, string> = {
          accept: `${item.kind}/*,*/*;q=0.8`,
          'user-agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
        };
        if (rangeHeader && /^bytes=\d*-\d*$/.test(rangeHeader)) {
          upstreamHeaders.range = rangeHeader;
        }
        try {
          response = await fetch(remote, {
            redirect: 'manual',
            signal: headerController.signal,
            headers: upstreamHeaders,
          });
        } finally {
          clearTimeout(headerTimer);
        }
        if ([301,302,303,307,308].includes(response.status)) {
          request.signal.removeEventListener('abort', onClientAbort);
          void response.body?.cancel().catch(() => undefined);
          const location = response.headers.get('location');
          if (!location) return new Response('bad redirect', { status: 502 });
          remote = new URL(location, remote); continue;
        }
        if (!response.ok) {
          request.signal.removeEventListener('abort', onClientAbort);
          void response.body?.cancel().catch(() => undefined);
          return new Response('upstream failed', { status: response.status === 416 ? 416 : 502 });
        }
        const mime = response.headers.get('content-type')?.split(';')[0]?.trim().toLowerCase() ?? '';
        if (!mime.startsWith(`${item.kind}/`) || mime === 'image/svg+xml') {
          request.signal.removeEventListener('abort', onClientAbort);
          void response.body?.cancel().catch(() => undefined);
          return new Response('unsupported media type', { status: 415 });
        }
        const max = item.kind === 'image' ? MAX_IMAGE : MAX_AV;
        const lengthHeader = response.headers.get('content-length');
        const length = Number(lengthHeader ?? 0);
        if (length > max) {
          request.signal.removeEventListener('abort', onClientAbort);
          void response.body?.cancel().catch(() => undefined);
          return new Response('too large', { status: 413 });
        }
        if (!response.body) {
          request.signal.removeEventListener('abort', onClientAbort);
          return new Response('empty response', { status: 502 });
        }
        // Stream directly through a byte-capped transform instead of buffering up to 200 MB in RAM.
        let streamedBytes = 0;
        const cappedStream = response.body.pipeThrough(
          new TransformStream<Uint8Array, Uint8Array>({
            transform(chunk, controller) {
              streamedBytes += chunk.byteLength;
              if (streamedBytes > max) {
                controller.error(new Error('media exceeds size limit'));
                return;
              }
              controller.enqueue(chunk);
            },
            flush() {
              request.signal.removeEventListener('abort', onClientAbort);
            },
          }),
        );
        const outHeaders = new Headers({
          'Content-Type': mime,
          'Cache-Control': 'no-store',
        });
        if (lengthHeader && Number.isFinite(length) && length > 0) {
          outHeaders.set('Content-Length', String(length));
        }
        const acceptRanges = response.headers.get('accept-ranges');
        if (acceptRanges) outHeaders.set('Accept-Ranges', acceptRanges);
        const contentRange = response.headers.get('content-range');
        if (response.status === 206 && contentRange) {
          outHeaders.set('Content-Range', contentRange);
        }
        return new Response(cappedStream, {
          status: response.status === 206 ? 206 : 200,
          headers: outHeaders,
        });
      }
      return new Response('too many redirects', { status: 502 });
    }
    const file = item.file!;
    const st = statSync(file);
    const ext = path.extname(file).toLowerCase();
    const allowed = MIME_EXT[item.kind]!.includes(ext);
    const max = item.kind === 'image' ? MAX_IMAGE : MAX_AV;
    if (!allowed || st.size > max) return new Response('unsupported artifact', { status: 415 });
    const types: Record<string,string> = { '.png':'image/png','.jpg':'image/jpeg','.jpeg':'image/jpeg','.gif':'image/gif','.webp':'image/webp','.avif':'image/avif','.bmp':'image/bmp','.svg':'image/svg+xml','.mp4':'video/mp4','.m4v':'video/mp4','.mov':'video/quicktime','.webm': item.kind === 'audio' ? 'audio/webm' : 'video/webm','.ogv':'video/ogg','.mp3':'audio/mpeg','.wav':'audio/wav','.ogg':'audio/ogg','.m4a':'audio/mp4','.aac':'audio/aac','.flac':'audio/flac' };
    const range = request.rangeHeader;
    const match = range && /^bytes=(\d*)-(\d*)$/.exec(range);
    let start = 0, end = st.size > 0 ? st.size - 1 : 0, status = 200;
    if (st.size === 0) {
      const emptyHeaders = new Headers({ 'Content-Type': types[ext] ?? 'application/octet-stream', 'Content-Length': '0', 'Accept-Ranges': 'bytes', 'Cache-Control': 'no-store' });
      return new Response(request.method === 'HEAD' ? null : new Uint8Array(0), { status: 200, headers: emptyHeaders });
    }
    if (match) { start = match[1] ? Number(match[1]) : 0; end = match[2] ? Math.min(Number(match[2]), end) : end; if (start > end || start >= st.size) return new Response(null, { status: 416, headers: { 'Content-Range': `bytes */${st.size}` } }); status = 206; }
    const headers = new Headers({ 'Content-Type': types[ext] ?? 'application/octet-stream', 'Content-Length': String(end-start+1), 'Accept-Ranges': 'bytes', 'Cache-Control': 'no-store' });
    if (ext === '.svg') {
      headers.set('Content-Security-Policy', "sandbox; default-src 'none'");
      headers.set('X-Content-Type-Options', 'nosniff');
    }
    if (status === 206) headers.set('Content-Range', `bytes ${start}-${end}/${st.size}`);
    if (request.method === 'HEAD') return new Response(null, { status, headers });
    const stream = Readable.toWeb(createReadStream(file, { start, end })) as ReadableStream<Uint8Array>;
    return new Response(stream, { status, headers });
  } catch { return new Response('media unavailable', { status: 400 }); }
}

export function handleChatMediaProtocol(session: Session, _workspaceRoot: string): void {
  session.protocol.handle(CHAT_MEDIA_SCHEME, async (request) => {
    try {
      const u = new URL(request.url);
      const id = u.pathname.slice(1);
      return await handleChatMediaRequest(id, {
        rangeHeader: request.headers.get('range'),
        signal: request.signal,
      });
    } catch { return new Response('media unavailable', { status: 400 }); }
  });
}

export async function registerRemoteMedia(url: string, kind: 'image' | 'video' | 'audio'): Promise<string> {
  const parsed = new URL(url);
  if (parsed.protocol !== 'https:' || parsed.username || parsed.password || await isPrivateHost(parsed.hostname)) throw new Error('媒体链接必须是可公开访问的 HTTPS 地址');
  const token = crypto.randomUUID();
  // Session is populated by the registrar installed below.
  rememberRegistration(token, { kind, url: parsed.href });
  return `${CHAT_MEDIA_ORIGIN}/${token}`;
}

export function registerLocalMediaFile(absPath: string, kind: 'image' | 'video' | 'audio'): string {
  const file = realpathSync(absPath);
  if (!MIME_EXT[kind]!.includes(path.extname(file).toLowerCase())) {
    throw new Error('unsupported media type');
  }
  const max = kind === 'image' ? MAX_IMAGE : MAX_AV;
  const st = statSync(file);
  if (!st.isFile() || st.size > max) {
    throw new Error('media size or type is not allowed');
  }
  const token = crypto.randomUUID();
  rememberRegistration(token, { kind, file });
  return `${CHAT_MEDIA_ORIGIN}/${token}`;
}

export function registerArtifactMedia(_taskId: string, workspaceRelPath: string, relPath: string, kind: 'image' | 'video' | 'audio', workspaceRoot: string): string {
  const taskDir = path.resolve(workspaceRoot, workspaceRelPath);
  const lexicalFile = path.resolve(taskDir, relPath);
  const root = path.resolve(workspaceRoot);
  if (lexicalFile === taskDir || !lexicalFile.startsWith(`${taskDir}${path.sep}`) || !lexicalFile.startsWith(`${root}${path.sep}`)) throw new Error('artifact path escapes workspace');
  const file = realpathSync(lexicalFile);
  if (!file.startsWith(`${realpathSync(taskDir)}${path.sep}`) || !file.startsWith(`${realpathSync(root)}${path.sep}`)) throw new Error('artifact path escapes workspace');
  if (!MIME_EXT[kind]!.includes(path.extname(file).toLowerCase())) throw new Error('unsupported artifact type');
  const max = kind === 'image' ? MAX_IMAGE : MAX_AV;
  if (!statSync(file).isFile() || statSync(file).size > max) throw new Error('artifact size or type is not allowed');
  const token = crypto.randomUUID();
  rememberRegistration(token, { kind, file });
  return `${CHAT_MEDIA_ORIGIN}/${token}`;
}

/**
 * Reads a previously registered media token into a bounded `data:` URL for E2EE WebSocket
 * transport when direct HTTP streaming is unavailable (e.g. Relay or WebView fallback).
 */
export async function readChatMediaDataUrl(
  tokenOrUri: string,
  maxBytes = 12 * 1024 * 1024,
): Promise<{ ok: true; dataUrl: string; mimeType: string } | { ok: false; error: string }> {
  const token = tokenOrUri.startsWith(`${CHAT_MEDIA_ORIGIN}/`)
    ? tokenOrUri.slice(CHAT_MEDIA_ORIGIN.length + 1)
    : tokenOrUri;
  const controller = new AbortController();
  const res = await handleChatMediaRequest(token, {
    method: 'GET',
    rangeHeader: null,
    signal: controller.signal,
  });
  if (!res.ok || !res.body) {
    return { ok: false, error: `媒体读取失败（HTTP ${res.status}）` };
  }
  const declaredLength = Number(res.headers.get('content-length') ?? 0);
  if (Number.isFinite(declaredLength) && declaredLength > maxBytes) {
    await res.body.cancel().catch(() => undefined);
    return { ok: false, error: `媒体超过安全传输上限（${Math.round(maxBytes / (1024 * 1024))} MB）` };
  }
  const mimeType = res.headers.get('content-type')?.split(';')[0]?.trim().toLowerCase() || 'application/octet-stream';
  const chunks: Buffer[] = [];
  let total = 0;
  const reader = res.body.getReader();
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      total += value.byteLength;
      if (total > maxBytes) {
        controller.abort();
        return { ok: false, error: `媒体超过安全传输上限（${Math.round(maxBytes / (1024 * 1024))} MB）` };
      }
      chunks.push(Buffer.from(value));
    }
  } finally {
    reader.releaseLock();
  }
  const b64 = Buffer.concat(chunks, total).toString('base64');
  return { ok: true, mimeType, dataUrl: `data:${mimeType};base64,${b64}` };
}

const REGISTRATION_TTL_MS = 2 * 60 * 60 * 1000;
const MAX_REGISTRATIONS = 1000;
const registrations = new Map<string, { kind: 'image'|'video'|'audio'; url?: string; file?: string; expiresAt: number }>();

/** Revokes any in-memory `opc-media://` tokens bound to a deleted local file. */
export function revokeMediaForFile(absPath: string): void {
  const normalized = path.resolve(absPath);
  const comparable = process.platform === 'win32' ? normalized.toLowerCase() : normalized;
  for (const [token, entry] of registrations) {
    if (!entry.file) continue;
    const entryPath = path.resolve(entry.file);
    const entryComparable = process.platform === 'win32' ? entryPath.toLowerCase() : entryPath;
    if (entryComparable === comparable) {
      registrations.delete(token);
    }
  }
}
function rememberRegistration(token: string, value: { kind: 'image'|'video'|'audio'; url?: string; file?: string }): void {
  const now = Date.now();
  for (const [key, registration] of registrations) if (registration.expiresAt <= now) registrations.delete(key);
  while (registrations.size >= MAX_REGISTRATIONS) registrations.delete(registrations.keys().next().value!);
  registrations.set(token, { ...value, expiresAt: now + REGISTRATION_TTL_MS });
}
async function isPrivateHost(hostname: string): Promise<boolean> {
  const host = hostname.replace(/^\[|\]$/g, '').toLowerCase();
  if (host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local')) return true;
  const addresses = isIP(host) ? [{ address: host }] : await lookup(host, { all: true }).catch(() => []);
  return addresses.length === 0 || addresses.some(({address}) => {
    const a=address.toLowerCase();
    if (a.includes(':')) return a==='::1'||a==='::'||a.startsWith('fc')||a.startsWith('fd')||a.startsWith('fe80:')||a.startsWith('::ffff:127.')||a.startsWith('::ffff:10.')||a.startsWith('::ffff:192.168.')||a.startsWith('::ffff:169.254:');
    const [x=0,y=0] = a.split('.').map(Number);
    return x===10||x===127||x===0||x===169&&y===254||x===172&&y>=16&&y<=31||x===192&&y===168||x>=224;
  });
}

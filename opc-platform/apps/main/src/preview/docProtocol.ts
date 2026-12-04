import { protocol, type CustomScheme, type Session } from 'electron';
import { createReadStream, existsSync, statSync } from 'node:fs';
import path from 'node:path';
import { Readable } from 'node:stream';
import { DOC_ORIGIN, DOC_PDFJS_ORIGIN, DOC_SCHEME, parseByteRange } from './docTypes';

export { DOC_ORIGIN, DOC_PDFJS_ORIGIN, DOC_SCHEME };

export const DOC_CUSTOM_SCHEME: CustomScheme = {
  scheme: DOC_SCHEME,
  privileges: {
    standard: true,
    secure: true,
    supportFetchAPI: true,
    corsEnabled: true,
    stream: true,
  },
};

export const DOC_CORS_HEADERS: Readonly<Record<string, string>> = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, HEAD, OPTIONS',
  'Access-Control-Allow-Headers': 'Range',
  'Access-Control-Expose-Headers': 'Content-Length, Content-Range, Accept-Ranges, Content-Type',
  'Cross-Origin-Resource-Policy': 'cross-origin',
};

const PDFJS_MIME: Record<string, string> = {
  '.mjs': 'text/javascript; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.wasm': 'application/wasm',
  '.bcmap': 'application/octet-stream',
  '.pfb': 'application/octet-stream',
  '.ttf': 'font/ttf',
  '.otf': 'font/otf',
  '.json': 'application/json; charset=utf-8',
  '.properties': 'text/plain; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
};

export interface DocProtocolOptions {
  /** Directory hosting bundled `pdf.worker.min.mjs`, `cmaps/`, `standard_fonts/`, `wasm/`. */
  pdfjsAssetsDir: string;
  /** Resolves an active preview session id (and optional HTML sub-asset path) to its authorized local file path. */
  resolveSessionFile: (sessionId: string, subPath?: string) => { filePath: string; mimeType: string } | undefined;
}

const HTML_PREVIEW_CSP = [
  'sandbox allow-scripts allow-forms allow-popups allow-popups-to-escape-sandbox',
  "default-src 'none'",
  "script-src 'unsafe-inline' 'unsafe-eval' https: data: blob: opc-doc:",
  "style-src 'unsafe-inline' https: data: blob: opc-doc:",
  "img-src https: data: blob: opc-doc:",
  "font-src https: data: blob: opc-doc:",
  "media-src https: data: blob: opc-doc:",
  "connect-src https: data: blob: opc-doc:",
  'worker-src blob: opc-doc:',
  'frame-src https: data: blob: opc-doc:',
].join('; ');

/** Parses `opc-doc://asset/<sessionId>[/<subPath>]` safely without allowing NUL or malformed escapes. */
export function resolveDocAssetTarget(rawPathname: string): { sessionId: string; subPath?: string } | null {
  const trimmed = rawPathname.replace(/^\/+/, '');
  if (!trimmed) return null;
  const slashIdx = trimmed.indexOf('/');
  const rawSessionId = slashIdx === -1 ? trimmed : trimmed.slice(0, slashIdx);
  const rawSubPath = slashIdx === -1 ? '' : trimmed.slice(slashIdx + 1);
  let sessionId: string;
  let subPath: string | undefined;
  try {
    sessionId = decodeURIComponent(rawSessionId);
    if (rawSubPath) subPath = decodeURIComponent(rawSubPath);
  } catch {
    return null;
  }
  if (!sessionId || sessionId.includes('\0') || (subPath && subPath.includes('\0'))) {
    return null;
  }
  return subPath ? { sessionId, subPath } : { sessionId };
}

/** Must run before `app.whenReady()` so `fetch()`, `Range`, and workers work cleanly. */
export function registerDocScheme(): void {
  protocol.registerSchemesAsPrivileged([DOC_CUSTOM_SCHEME]);
}

/**
 * Resolves the directory containing PDF.js worker/CMap/font assets across dev and packaged builds.
 */
export function resolvePdfjsAssetsDir(input: {
  rendererDir: string;
  appPath: string;
}): string {
  const builtDir = path.join(input.rendererDir, 'pdfjs');
  if (existsSync(path.join(builtDir, 'pdf.worker.min.mjs'))) {
    return builtDir;
  }
  const devNodeModules = path.join(input.appPath, 'node_modules', 'pdfjs-dist');
  if (existsSync(path.join(devNodeModules, 'build', 'pdf.worker.min.mjs'))) {
    return devNodeModules;
  }
  return path.join(process.cwd(), 'node_modules', 'pdfjs-dist');
}

function resolvePdfjsAssetFile(assetsRoot: string, rawPath: string): string | null {
  const rel = decodeURIComponent(rawPath).replace(/^\/+/, '');
  if (!rel) return null;

  const root = path.resolve(assetsRoot);
  // In dev mode, `pdfjsAssetsDir` may point directly to `node_modules/pdfjs-dist`
  // where `pdf.worker.min.mjs` lives under `build/`.
  const mappedRel =
    rel === 'pdf.worker.min.mjs' && !existsSync(path.join(root, rel))
      ? path.join('build', 'pdf.worker.min.mjs')
      : rel;

  const target = path.resolve(root, mappedRel);
  const relative = path.relative(root, target);
  if (!relative || relative === '..' || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) {
    return null;
  }
  if (!existsSync(target) || !statSync(target).isFile()) {
    return null;
  }
  return target;
}

function streamFileResponse(
  filePath: string,
  mimeType: string,
  rangeHeader: string | null,
  options: { cacheControl: string; sandboxSvg?: boolean; method?: string },
): Response {
  const stat = statSync(filePath);
  const parsedRange = parseByteRange(rangeHeader, stat.size);

  if (parsedRange.kind === 'invalid') {
    return new Response(null, {
      status: 416,
      headers: {
        ...DOC_CORS_HEADERS,
        'Content-Range': `bytes */${stat.size}`,
      },
    });
  }

  const isPartial = parsedRange.kind === 'partial';
  const start = isPartial ? parsedRange.start : 0;
  const end = isPartial ? parsedRange.end : Math.max(0, stat.size - 1);
  const contentLength = stat.size === 0 ? 0 : end - start + 1;

  const headers = new Headers({
    ...DOC_CORS_HEADERS,
    'Content-Type': mimeType,
    'Content-Length': String(contentLength),
    'Accept-Ranges': 'bytes',
    'Cache-Control': options.cacheControl,
    'X-Content-Type-Options': 'nosniff',
  });

  if (isPartial) {
    headers.set('Content-Range', `bytes ${start}-${end}/${stat.size}`);
  }
  if (options.sandboxSvg) {
    if (mimeType === 'image/svg+xml') {
      headers.set('Content-Security-Policy', "sandbox; default-src 'none'");
    } else if (mimeType.startsWith('text/html')) {
      headers.set('Content-Security-Policy', HTML_PREVIEW_CSP);
    }
  }

  if (options.method === 'HEAD') {
    return new Response(null, { status: isPartial ? 206 : 200, headers });
  }

  if (stat.size === 0) {
    return new Response(new Uint8Array(0), { status: 200, headers });
  }

  const stream = Readable.toWeb(createReadStream(filePath, { start, end })) as ReadableStream<Uint8Array>;
  return new Response(stream, { status: isPartial ? 206 : 200, headers });
}

/**
 * Transport-agnostic handler for streaming authorized preview documents and PDF.js assets.
 * Shared between Electron's `opc-doc://` custom protocol and the Remote HTTP Gateway.
 */
export function handleDocAssetRequest(
  input: { host: 'pdfjs' | 'asset'; pathname: string; method: string; rangeHeader: string | null },
  options: DocProtocolOptions,
): Response {
  const assetsRoot = path.resolve(options.pdfjsAssetsDir);
  if (input.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: DOC_CORS_HEADERS });
  }
  if (input.method !== 'GET' && input.method !== 'HEAD') {
    return new Response('Method Not Allowed', { status: 405, headers: DOC_CORS_HEADERS });
  }

  try {
    if (input.host === 'pdfjs') {
      const assetFile = resolvePdfjsAssetFile(assetsRoot, input.pathname);
      if (!assetFile) return new Response('not found', { status: 404, headers: DOC_CORS_HEADERS });
      const ext = path.extname(assetFile).toLowerCase();
      const mime = PDFJS_MIME[ext] ?? 'application/octet-stream';
      return streamFileResponse(assetFile, mime, input.rangeHeader, {
        cacheControl: 'public, max-age=3600',
        method: input.method,
      });
    }

    const target = resolveDocAssetTarget(input.pathname);
    if (!target) {
      return new Response('forbidden', { status: 403, headers: DOC_CORS_HEADERS });
    }
    const resolved = options.resolveSessionFile(target.sessionId, target.subPath);
    if (!resolved || !existsSync(resolved.filePath) || !statSync(resolved.filePath).isFile()) {
      return new Response('not found', { status: 404, headers: DOC_CORS_HEADERS });
    }
    return streamFileResponse(
      resolved.filePath,
      resolved.mimeType,
      input.rangeHeader,
      { cacheControl: 'no-store', sandboxSvg: true, method: input.method },
    );
  } catch {
    return new Response('document unavailable', { status: 400, headers: DOC_CORS_HEADERS });
  }
}

/**
 * Installs `opc-doc://` handlers for streaming authorized documents (with HTTP Range
 * support for PDF.js) and serving bundled PDF.js worker/CMap/font assets offline.
 */
export function handleDocProtocol(targetSession: Session, options: DocProtocolOptions): void {
  targetSession.protocol.handle(DOC_SCHEME, async (request) => {
    try {
      const url = new URL(request.url);
      if (url.hostname !== 'pdfjs' && url.hostname !== 'asset') {
        return new Response('not found', { status: 404, headers: DOC_CORS_HEADERS });
      }
      return handleDocAssetRequest(
        {
          host: url.hostname,
          pathname: url.pathname,
          method: request.method,
          rangeHeader: request.headers.get('range'),
        },
        options,
      );
    } catch {
      return new Response('document unavailable', { status: 400, headers: DOC_CORS_HEADERS });
    }
  });
}

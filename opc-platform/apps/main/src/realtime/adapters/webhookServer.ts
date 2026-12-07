import crypto from 'node:crypto';
import http from 'node:http';
import { MAX_HTTP_RESPONSE_BYTES } from '../validation';
import {
  createShortHash,
  tryParseJsonText,
  type RealtimeAdapterCallbacks,
} from './types';

export interface RealtimeWebhookServerOptions {
  host?: string;
  preferredPort?: number;
}

interface RegisteredRoute {
  pathKey: string;
  secret?: string;
  callbacks: RealtimeAdapterCallbacks;
}

const DEFAULT_HOST = '127.0.0.1';
const DEFAULT_PREFERRED_PORT = 19_876;

function safeTokenEqual(expected: string, actual: string): boolean {
  const expectedDigest = crypto.createHash('sha256').update(expected, 'utf8').digest();
  const actualDigest = crypto.createHash('sha256').update(actual, 'utf8').digest();
  return crypto.timingSafeEqual(expectedDigest, actualDigest);
}

function extractSuppliedToken(req: http.IncomingMessage): string {
  const direct = req.headers['x-buddy-token'];
  if (typeof direct === 'string' && direct.length > 0) return direct.trim();
  const auth = req.headers.authorization;
  if (typeof auth === 'string' && /^Bearer\s+/i.test(auth)) {
    return auth.replace(/^Bearer\s+/i, '').trim();
  }
  return '';
}

function readBoundedRequestBody(
  req: http.IncomingMessage,
  maxBytes: number,
): Promise<{ ok: true; text: string } | { ok: false; status: number; message: string }> {
  return new Promise((resolve) => {
    const chunks: Buffer[] = [];
    let total = 0;
    let settled = false;

    const finish = (
      result: { ok: true; text: string } | { ok: false; status: number; message: string },
    ) => {
      if (settled) return;
      settled = true;
      resolve(result);
    };

    req.on('data', (chunk: Buffer) => {
      total += chunk.byteLength;
      if (total > maxBytes) {
        req.destroy();
        finish({ ok: false, status: 413, message: 'Payload Too Large' });
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      finish({ ok: true, text: Buffer.concat(chunks, total).toString('utf8') });
    });
    req.on('error', (err) => {
      finish({ ok: false, status: 400, message: err.message });
    });
  });
}

function sendJson(res: http.ServerResponse, status: number, body: Record<string, unknown>): void {
  const payload = JSON.stringify(body);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': String(Buffer.byteLength(payload, 'utf8')),
  });
  res.end(payload);
}

/**
 * Lazy loopback HTTP server (`127.0.0.1`) for passive `webhook` real-time flows.
 * Starts automatically only when the first webhook route is registered, and shuts
 * down cleanly as soon as the last route unregisters.
 */
export class RealtimeWebhookServer {
  private readonly host: string;
  private readonly preferredPort: number;
  private readonly routes = new Map<string, RegisteredRoute>();
  private server: http.Server | null = null;
  private boundPort: number | null = null;
  private lifecycleChain: Promise<void> = Promise.resolve();

  constructor(options: RealtimeWebhookServerOptions = {}) {
    this.host = options.host ?? DEFAULT_HOST;
    this.preferredPort = options.preferredPort ?? DEFAULT_PREFERRED_PORT;
  }

  getBaseUrl(): string | null {
    return this.boundPort !== null ? `http://${this.host}:${this.boundPort}` : null;
  }

  endpointUrlFor(pathKey: string): string | null {
    const base = this.getBaseUrl();
    return base ? `${base}/hooks/${encodeURIComponent(pathKey)}` : null;
  }

  async register(
    pathKey: string,
    secret: string | undefined,
    callbacks: RealtimeAdapterCallbacks,
  ): Promise<{ endpointUrl: string; unregister: () => Promise<void> }> {
    let endpointUrl = '';
    await this.enqueueLifecycle(async () => {
      if (this.routes.has(pathKey)) {
        throw new Error(`Webhook 路径 "${pathKey}" 已被占用`);
      }
      await this.ensureListening();
      this.routes.set(pathKey, {
        pathKey,
        ...(secret ? { secret } : {}),
        callbacks,
      });
      endpointUrl = `http://${this.host}:${this.boundPort}/hooks/${encodeURIComponent(pathKey)}`;
    });

    let unregistered = false;
    return {
      endpointUrl,
      unregister: async () => {
        if (unregistered) return;
        unregistered = true;
        await this.enqueueLifecycle(async () => {
          this.routes.delete(pathKey);
          if (this.routes.size === 0) {
            await this.closeServer();
          }
        });
      },
    };
  }

  async stop(): Promise<void> {
    await this.enqueueLifecycle(async () => {
      this.routes.clear();
      await this.closeServer();
    });
  }

  private enqueueLifecycle(work: () => Promise<void>): Promise<void> {
    const next = this.lifecycleChain.then(work, work);
    this.lifecycleChain = next.catch(() => undefined);
    return next;
  }

  private async ensureListening(): Promise<void> {
    if (this.server && this.boundPort !== null) return;

    const tryBind = (port: number): Promise<{ server: http.Server; port: number }> =>
      new Promise((resolve, reject) => {
        const srv = http.createServer((req, res) => {
          void this.handleRequest(req, res);
        });
        const onError = (err: Error) => {
          srv.removeListener('listening', onListening);
          reject(err);
        };
        const onListening = () => {
          srv.removeListener('error', onError);
          const addr = srv.address();
          if (!addr || typeof addr === 'string') {
            srv.close(() => reject(new Error('无法解析 Webhook 监听端口')));
            return;
          }
          resolve({ server: srv, port: addr.port });
        };
        srv.once('error', onError);
        srv.once('listening', onListening);
        srv.listen(port, this.host);
      });

    let bound: { server: http.Server; port: number };
    try {
      bound = await tryBind(this.preferredPort);
    } catch {
      bound = await tryBind(0);
    }
    this.server = bound.server;
    this.boundPort = bound.port;
  }

  private async closeServer(): Promise<void> {
    const srv = this.server;
    this.server = null;
    this.boundPort = null;
    if (!srv) return;
    await new Promise<void>((resolve) => {
      srv.close(() => resolve());
    });
  }

  private async handleRequest(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
    if (req.method !== 'POST') {
      sendJson(res, 405, { ok: false, error: 'Method Not Allowed' });
      return;
    }

    const rawUrl = req.url ?? '/';
    const pathname = rawUrl.split('?')[0] ?? '/';
    if (!pathname.startsWith('/hooks/')) {
      sendJson(res, 404, { ok: false, error: 'Not Found' });
      return;
    }

    const pathKey = decodeURIComponent(pathname.slice('/hooks/'.length));
    const route = this.routes.get(pathKey);
    if (!route) {
      sendJson(res, 404, { ok: false, error: 'Unknown webhook path' });
      return;
    }

    if (route.secret) {
      const token = extractSuppliedToken(req);
      if (!token || !safeTokenEqual(route.secret, token)) {
        sendJson(res, 401, { ok: false, error: 'Unauthorized' });
        return;
      }
    }

    const bodyRes = await readBoundedRequestBody(req, MAX_HTTP_RESPONSE_BYTES);
    if (!bodyRes.ok) {
      sendJson(res, bodyRes.status, { ok: false, error: bodyRes.message });
      return;
    }

    const contentType = String(req.headers['content-type'] ?? '');
    const parsed = tryParseJsonText(bodyRes.text, contentType, 'auto');
    const acceptedAt = Date.now();
    sendJson(res, 202, { ok: true, acceptedAt });

    await route.callbacks.onObservation({
      text: bodyRes.text,
      ...(parsed.ok ? { json: parsed.value } : {}),
      meta: {
        status: 202,
        length: Buffer.byteLength(bodyRes.text, 'utf8'),
        hash: createShortHash(bodyRes.text),
        filename: pathKey,
      },
      observedAt: acceptedAt,
    });
  }
}

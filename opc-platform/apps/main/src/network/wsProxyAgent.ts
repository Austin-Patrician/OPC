import type { Agent } from 'node:http';
import { HttpsProxyAgent } from 'https-proxy-agent';
import { getProxyForUrl } from 'proxy-from-env';
import { SocksProxyAgent } from 'socks-proxy-agent';

/**
 * Resolves an HTTP/HTTPS/SOCKS5 proxy agent for a WebSocket URL using
 * Buddy's environment proxy policy (`proxy-from-env`).
 */
export function createWsProxyAgent(wssUrl: string): Agent | undefined {
  const httpEquivalent = wssUrl.replace(/^wss:/i, 'https:').replace(/^ws:/i, 'http:');
  const proxyUrl = getProxyForUrl(httpEquivalent);
  if (!proxyUrl) return undefined;
  if (/^socks/i.test(proxyUrl)) {
    return new SocksProxyAgent(proxyUrl);
  }
  return new HttpsProxyAgent(proxyUrl);
}

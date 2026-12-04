import { describe, expect, it } from 'vitest';
import { httpToWsUrl, relayClientWsUrl, resolveBestEndpoint } from './endpointManager';

describe('mobile endpointManager', () => {
  it('converts HTTP/HTTPS endpoints to WS/WSS and builds relay client URLs', () => {
    expect(httpToWsUrl('http://192.168.1.20:18790/')).toBe('ws://192.168.1.20:18790/ws');
    expect(httpToWsUrl('https://buddy.tail1234.ts.net')).toBe('wss://buddy.tail1234.ts.net/ws');
    expect(relayClientWsUrl('https://relay.example.com/', 'host-1')).toBe(
      'wss://relay.example.com/client?hostId=host-1',
    );
  });

  it('falls back cleanly to relay when direct endpoints are unreachable', async () => {
    const resolved = await resolveBestEndpoint(
      [
        { kind: 'lan', url: 'http://127.0.0.1:1' },
        { kind: 'relay', url: 'wss://relay.example.com', roomId: 'host-9' },
      ],
      'host-9',
    );
    expect(resolved?.endpoint.kind).toBe('relay');
    expect(resolved?.httpBaseUrl).toBeNull();
    expect(resolved?.wsUrl).toBe('wss://relay.example.com/client?hostId=host-9');
  });
});

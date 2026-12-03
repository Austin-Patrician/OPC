import { describe, expect, it } from 'vitest';
import type { McpServerView } from '@opc/shared/ipc';
import {
  authKindOfServer,
  isServerAuthReady,
  matchPresetForServer,
  serverNeedsAttention,
} from './mcpServiceHelpers';

function makeServer(overrides: Partial<McpServerView> = {}): McpServerView {
  return {
    name: 'custom',
    transport: 'http',
    target: 'https://example.com/mcp',
    enabled: true,
    autoApprove: false,
    exposure: 'deferred',
    authStatus: 'none',
    ...overrides,
  };
}

describe('mcpServiceHelpers', () => {
  it('matches catalog presets by connectorId, serverName, or normalized HTTP target', () => {
    expect(matchPresetForServer(makeServer({ connectorId: 'variflight' }))?.id).toBe('variflight');
    expect(matchPresetForServer(makeServer({ name: 'trends_hub', transport: 'stdio', target: 'npx -y mcp-trends-hub' }))?.id).toBe('trends-hub');
    expect(matchPresetForServer(makeServer({ name: 'custom-amap', target: 'https://mcp.amap.com/mcp/?key=***' }))?.id).toBe('amap');
    expect(matchPresetForServer(makeServer()) ).toBeUndefined();
  });

  it('derives authKind, readiness, and attention flags consistently', () => {
    const signedIn = makeServer({ authStatus: 'signed-in' });
    expect(authKindOfServer(signedIn)).toBe('oauth');
    expect(isServerAuthReady(signedIn)).toBe(true);
    expect(serverNeedsAttention(signedIn)).toBe(false);

    const needsReauth = makeServer({ authStatus: 'needs-reauth' });
    expect(authKindOfServer(needsReauth)).toBe('oauth');
    expect(isServerAuthReady(needsReauth)).toBe(false);
    expect(serverNeedsAttention(needsReauth)).toBe(true);

    const missingSecret = makeServer({ authStatus: 'secret-missing' });
    expect(authKindOfServer(missingSecret)).toBe('secret');
    expect(isServerAuthReady(missingSecret)).toBe(false);
    expect(serverNeedsAttention(missingSecret)).toBe(true);

    const errored = makeServer({ authStatus: 'none', error: 'ENOENT' });
    expect(authKindOfServer(errored)).toBe('none');
    expect(isServerAuthReady(errored)).toBe(true);
    expect(serverNeedsAttention(errored)).toBe(true);
  });
});

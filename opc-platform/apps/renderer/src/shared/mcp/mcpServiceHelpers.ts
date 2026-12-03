import type { MouseEvent } from 'react';
import type { McpServerView } from '@opc/shared/ipc';
import {
  findMcpConnectorById,
  findMcpConnectorByServerName,
  findMcpConnectorByUrl,
  type McpConnectorPreset,
} from '@opc/shared/mcpCatalog';

/** Opens an external HTTP(S) URL via Electron's `shell.openExternal` when available. */
export function openMcpExternalUrl(event: MouseEvent<HTMLAnchorElement>, href: string): void {
  const openExternal = window.opc?.app?.openExternal;
  if (!openExternal) return;
  event.preventDefault();
  void openExternal(href);
}

/** Matches a configured server view back to its catalog preset by id, name, or HTTP endpoint URL. */
export function matchPresetForServer(server: McpServerView): McpConnectorPreset | undefined {
  return (
    findMcpConnectorById(server.connectorId) ??
    findMcpConnectorByServerName(server.name) ??
    (server.transport === 'http' ? findMcpConnectorByUrl(server.target) : undefined)
  );
}

/** Normalizes server auth kind for display across Settings and Onboarding. */
export function authKindOfServer(server: McpServerView): 'oauth' | 'secret' | 'none' {
  if (
    server.authStatus === 'signed-in' ||
    server.authStatus === 'signed-out' ||
    server.authStatus === 'needs-reauth' ||
    server.oauthConfigured
  ) {
    return 'oauth';
  }
  if (server.authStatus === 'secret-configured' || server.authStatus === 'secret-missing') {
    return 'secret';
  }
  return 'none';
}

/** True when a configured server's credentials do not require immediate user action. */
export function isServerAuthReady(server: McpServerView): boolean {
  return (
    server.authStatus === 'signed-in' ||
    server.authStatus === 'secret-configured' ||
    server.authStatus === 'none'
  );
}

/** True when a configured server has an error or missing/expired credentials. */
export function serverNeedsAttention(server: McpServerView): boolean {
  return (
    Boolean(server.error) ||
    server.authStatus === 'needs-reauth' ||
    server.authStatus === 'signed-out' ||
    server.authStatus === 'secret-missing'
  );
}

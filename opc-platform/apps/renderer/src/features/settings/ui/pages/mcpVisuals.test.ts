import { describe, expect, it } from 'vitest';
import { MCP_CONNECTOR_CATALOG } from '@opc/shared/mcpCatalog';
import { MCP_BRAND_VISUALS, mcpBrandIconUrl, resolveMcpBrandIcon } from './mcpVisuals';

const iconFiles = new Set(
  Object.keys(import.meta.glob('../../../../../public/mcp-icons/*')).map(
    (key) => key.split('/').pop() ?? '',
  ),
);

describe('MCP official brand icons on disk', () => {
  it('ships an official brand icon asset for every preset in MCP_CONNECTOR_CATALOG', () => {
    const missingFromMap = MCP_CONNECTOR_CATALOG.filter(
      (preset) => !MCP_BRAND_VISUALS[preset.iconId],
    ).map((preset) => preset.iconId);
    expect(missingFromMap).toEqual([]);

    const missingFiles = Object.entries(MCP_BRAND_VISUALS)
      .filter(([, visual]) => !iconFiles.has(visual.file))
      .map(([id, visual]) => `${id} -> ${visual.file}`);
    expect(missingFiles).toEqual([]);
  });

  it('uses relative ./mcp-icons/ URLs so Electron file:// builds resolve properly', () => {
    for (const preset of MCP_CONNECTOR_CATALOG) {
      const url = mcpBrandIconUrl(preset.iconId);
      expect(url).toMatch(/^\.\/mcp-icons\/.+\.(svg|png)$/);
    }
  });

  it('matches known custom MCP brands by server name or URL', () => {
    expect(resolveMcpBrandIcon({ serverName: 'github' })?.initials).toBe('GH');
    expect(resolveMcpBrandIcon({ target: 'https://mcp.figma.com/mcp' })?.initials).toBe('FG');
    expect(resolveMcpBrandIcon({ serverName: 'amap-custom' })?.src).toBe('./mcp-icons/amap.png');
    expect(resolveMcpBrandIcon({ serverName: 'internal-tool', target: 'npx my-mcp' })).toBeUndefined();
  });
});

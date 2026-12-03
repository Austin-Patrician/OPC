import { describe, expect, it } from 'vitest';
import {
  MCP_CONNECTOR_CATALOG,
  MCP_CONNECTOR_CATEGORIES,
  findMcpConnectorById,
  findMcpConnectorByUrl,
  getOnboardingLifestylePresets,
  getPresetTarget,
  getPresetTransport,
  isCommunityPreset,
  matchesConnectorApprovalGuard,
} from './mcpCatalog';

describe('MCP_CONNECTOR_CATALOG', () => {
  it('contains unique ids, valid server names, valid HTTP or stdio specs, and no hardcoded keys', () => {
    const ids = new Set<string>();
    const names = new Set<string>();

    expect(MCP_CONNECTOR_CATALOG.length).toBeGreaterThanOrEqual(25);

    for (const preset of MCP_CONNECTOR_CATALOG) {
      expect(ids.has(preset.id)).toBe(false);
      expect(names.has(preset.serverName)).toBe(false);
      ids.add(preset.id);
      names.add(preset.serverName);

      expect(preset.serverName).toMatch(/^[A-Za-z0-9_-]+$/);
      expect(Boolean(preset.url) !== Boolean(preset.stdio)).toBe(true);
      if (preset.url) {
        expect(preset.url).toMatch(/^https:\/\//);
        expect(getPresetTransport(preset)).toBe('http');
      }
      if (preset.stdio) {
        expect(preset.stdio.command.trim().length).toBeGreaterThan(0);
        expect(preset.stdio.args.length).toBeGreaterThan(0);
        expect(preset.auth.kind).toBe('none');
        expect(getPresetTransport(preset)).toBe('stdio');
        expect(getPresetTarget(preset)).toContain(preset.stdio.command);
      }
      expect(MCP_CONNECTOR_CATEGORIES).toContain(preset.category);
      expect(preset.nameZh.trim().length).toBeGreaterThan(0);
      expect(preset.nameEn.trim().length).toBeGreaterThan(0);

      if (preset.auth.kind === 'secret' && preset.auth.placement === 'query') {
        expect(preset.url).toContain(`\${${preset.auth.secretKey}}`);
      }
    }
  });

  it('includes Luckin Coffee official MCP and free zero-key community connectors (HowToCook, 12306)', () => {
    const luckin = findMcpConnectorById('luckin');
    expect(luckin?.url).toBe('https://gwmcp.lkcoffee.com/order/user/mcp');
    expect(isCommunityPreset(luckin)).toBe(false);

    const howtocook = findMcpConnectorById('howtocook');
    expect(howtocook?.stdio?.command).toBe('npx');
    expect(howtocook?.stdio?.args).toEqual(['-y', 'howtocook-mcp']);
    expect(howtocook?.auth.kind).toBe('none');
    expect(isCommunityPreset(howtocook)).toBe(true);

    const railway = findMcpConnectorById('12306');
    expect(railway?.stdio?.command).toBe('npx');
    expect(railway?.stdio?.args).toEqual(['-y', '12306-mcp']);
    expect(railway?.auth.kind).toBe('none');
    expect(isCommunityPreset(railway)).toBe(true);

    const context7 = findMcpConnectorById('context7');
    expect(context7?.url).toBe('https://mcp.context7.com/mcp');
    expect(context7?.auth.kind).toBe('none');
    expect(getPresetTransport(context7)).toBe('http');
    expect(isCommunityPreset(context7)).toBe(false);

    const deepwiki = findMcpConnectorById('deepwiki');
    expect(deepwiki?.url).toBe('https://mcp.deepwiki.com/mcp');
    expect(deepwiki?.auth.kind).toBe('none');
    expect(getPresetTransport(deepwiki)).toBe('http');
    expect(isCommunityPreset(deepwiki)).toBe(false);

    const trendsHub = findMcpConnectorById('trends-hub');
    expect(trendsHub?.stdio?.command).toBe('npx');
    expect(trendsHub?.stdio?.args).toEqual(['-y', 'mcp-trends-hub']);
    expect(trendsHub?.auth.kind).toBe('none');
    expect(getPresetTransport(trendsHub)).toBe('stdio');
    expect(isCommunityPreset(trendsHub)).toBe(true);
  });

  it('includes empirically verified personal OAuth connectors and excludes allowlisted Figma', () => {
    const oauthIds = MCP_CONNECTOR_CATALOG.filter((item) => item.auth.kind === 'oauth').map(
      (item) => item.id,
    );
    expect(oauthIds).toContain('dida365');
    expect(oauthIds).toContain('variflight');
    expect(oauthIds).toContain('notion');
    expect(oauthIds).toContain('todoist');
    expect(oauthIds).toContain('canva');
    expect(findMcpConnectorById('figma')).toBeUndefined();
  });

  it('matches official URLs regardless of trailing slashes or query parameters', () => {
    expect(findMcpConnectorByUrl('https://mcp.amap.com/mcp?key=abc123')?.id).toBe('amap');
    expect(findMcpConnectorByUrl('https://mcp.notion.com/mcp/')?.id).toBe('notion');
    expect(findMcpConnectorByUrl('https://ai.variflight.com/servers/aviation/mcp')?.id).toBe(
      'variflight',
    );
    expect(findMcpConnectorByUrl('https://gwmcp.lkcoffee.com/order/user/mcp')?.id).toBe('luckin');
    expect(findMcpConnectorByUrl('https://mcp.context7.com/mcp/')?.id).toBe('context7');
    expect(findMcpConnectorByUrl('https://mcp.deepwiki.com/mcp')?.id).toBe('deepwiki');
  });

  it('guards ordering and ride-booking tools on transaction connectors while leaving read-only tools unblocked', () => {
    expect(matchesConnectorApprovalGuard('mcdonalds', 'create_order')).toBe(true);
    expect(matchesConnectorApprovalGuard('mcdonalds', 'claim_coupon')).toBe(true);
    expect(matchesConnectorApprovalGuard('mcdonalds', 'list_menu_items')).toBe(false);

    expect(matchesConnectorApprovalGuard('luckin', 'createOrder')).toBe(true);
    expect(matchesConnectorApprovalGuard('luckin', 'create_order')).toBe(true);
    expect(matchesConnectorApprovalGuard('luckin', 'submit_order')).toBe(true);
    expect(matchesConnectorApprovalGuard('luckin', 'cancelOrder')).toBe(true);
    expect(matchesConnectorApprovalGuard('luckin', 'previewOrder')).toBe(false);
    expect(matchesConnectorApprovalGuard('luckin', 'queryOrderDetailInfo')).toBe(false);
    expect(matchesConnectorApprovalGuard('luckin', 'getOrderStatus')).toBe(false);
    expect(matchesConnectorApprovalGuard('luckin', 'list_stores')).toBe(false);
    expect(matchesConnectorApprovalGuard('mcdonalds', 'query_orders')).toBe(false);
    expect(matchesConnectorApprovalGuard('mcdonalds', 'list_coupons')).toBe(false);

    expect(matchesConnectorApprovalGuard('didi', 'call_car_now')).toBe(true);
    expect(matchesConnectorApprovalGuard('didi', 'cancel_order')).toBe(true);
    expect(matchesConnectorApprovalGuard('didi', 'estimate_price')).toBe(false);

    expect(matchesConnectorApprovalGuard('amap', 'maps_geo')).toBe(false);
    expect(matchesConnectorApprovalGuard('howtocook', 'get_recipe')).toBe(false);
    expect(matchesConnectorApprovalGuard('12306', 'get_tickets')).toBe(false);
  });

  it('returns curated locale-aware onboarding lifestyle recommendations without RollingGo or keys in quick list', () => {
    const zh = getOnboardingLifestylePresets('zh-CN');
    expect(zh.quickPresets.map((p) => p.id)).toEqual([
      'trends-hub',
      'howtocook',
      '12306',
      'variflight',
      'dida365',
      'notion',
    ]);
    expect(zh.quickPresets.every((p) => p.auth.kind !== 'secret')).toBe(true);
    expect(zh.keyPresets.map((p) => p.id)).toEqual([
      'amap',
      'mcdonalds',
      'luckin',
      'didi',
      'fliggy',
    ]);
    expect(zh.keyPresets.some((p) => p.id === 'rollinggo')).toBe(false);

    const en = getOnboardingLifestylePresets('en-US');
    expect(en.quickPresets.map((p) => p.id)).toEqual([
      'todoist',
      'ticktick',
      'notion',
      'readwise',
      'trends-hub',
      'variflight',
    ]);
    expect(en.quickPresets.every((p) => p.auth.kind !== 'secret')).toBe(true);
    expect(en.keyPresets).toHaveLength(0);
  });
});

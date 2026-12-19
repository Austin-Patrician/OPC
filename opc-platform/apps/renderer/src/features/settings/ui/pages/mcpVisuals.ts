import feishuSvg from '@/shared/icons/mcp/飞书.svg';
import dingtalkSvg from '@/shared/icons/mcp/钉钉.svg';
import wecomSvg from '@/shared/icons/mcp/企业微信.svg';
import figmaSvg from '@/shared/icons/mcp/figma-color.svg';
import firecrawlSvg from '@/shared/icons/mcp/firecrawl-color.svg';
import githubSvg from '@/shared/icons/mcp/github-fill.svg';
import postgresSvg from '@/shared/icons/mcp/PostgreSQL.svg';
import slackSvg from '@/shared/icons/channels/slack.svg';
import telegramSvg from '@/shared/icons/channels/telegram.svg';

export interface McpBrandVisual {
  /** File name inside `public/mcp-icons/`. */
  file: string;
  /** Brand tint used only for initials fallback if the image fails to load. */
  color: string;
  /** Short fallback initials (1–2 chars). */
  initials: string;
  /** Full-bleed square badge fills the rounded frame without extra white inset padding. */
  fullBleed?: boolean;
}

/**
 * Official brand marks for every preset in `MCP_CONNECTOR_CATALOG`.
 *
 * Files live in `apps/renderer/public/mcp-icons/` and are referenced with relative
 * URLs (`./mcp-icons/…`) so packaged Electron builds over `file://` resolve them.
 */
export const MCP_BRAND_VISUALS: Record<string, McpBrandVisual> = {
  dida365: { file: 'dida365.png', color: '#4772FA', initials: 'DD' },
  ticktick: { file: 'ticktick.png', color: '#4772FA', initials: 'TT' },
  variflight: { file: 'variflight.png', color: '#248BF5', initials: 'VF', fullBleed: true },
  notion: { file: 'notion.svg', color: '#191919', initials: 'N' },
  todoist: { file: 'todoist.svg', color: '#E44332', initials: 'TD', fullBleed: true },
  canva: { file: 'canva.svg', color: '#00C4CC', initials: 'C' },
  dropbox: { file: 'dropbox.svg', color: '#0061FF', initials: 'DB' },
  miro: { file: 'miro.svg', color: '#FFD02F', initials: 'M', fullBleed: true },
  readwise: { file: 'readwise.png', color: '#0B3B3C', initials: 'RW', fullBleed: true },
  airtable: { file: 'airtable.svg', color: '#18BFFF', initials: 'AT' },
  linear: { file: 'linear.svg', color: '#222326', initials: 'LN' },
  huggingface: { file: 'huggingface.svg', color: '#FFD21E', initials: 'HF' },
  amap: { file: 'amap.png', color: '#1677FF', initials: 'AM', fullBleed: true },
  'baidu-maps': { file: 'baidu-maps.png', color: '#E5322D', initials: 'BD', fullBleed: true },
  'tencent-lbs': { file: 'tencent-lbs.png', color: '#006EFF', initials: 'TX', fullBleed: true },
  mcdonalds: { file: 'mcdonalds.svg', color: '#DA291C', initials: 'M', fullBleed: true },
  luckin: { file: 'luckin.png', color: '#1428A0', initials: 'LK', fullBleed: true },
  didi: { file: 'didi.png', color: '#FF6400', initials: 'DD', fullBleed: true },
  fliggy: { file: 'fliggy.png', color: '#FFC900', initials: 'FG', fullBleed: true },
  rollinggo: { file: 'rollinggo.png', color: '#1B8DFF', initials: 'RG', fullBleed: true },
  context7: { file: 'context7.svg', color: '#059669', initials: 'C7', fullBleed: true },
  deepwiki: { file: 'deepwiki.svg', color: '#4338CA', initials: 'DW', fullBleed: true },
  'health-vietnam': { file: 'health-vietnam.svg', color: '#0D9488', initials: 'HV', fullBleed: true },
  'trends-hub': { file: 'trends-hub.svg', color: '#E11D48', initials: 'TH', fullBleed: true },
  howtocook: { file: 'howtocook.svg', color: '#EA580C', initials: 'HC', fullBleed: true },
  '12306': { file: '12306.png', color: '#0093E9', initials: '12', fullBleed: true },
};

export interface ResolvedMcpBrandIcon {
  src: string;
  fullBleed: boolean;
  color: string;
  initials: string;
}

interface CustomBrandRule {
  tokens: readonly string[];
  src: string;
  color: string;
  initials: string;
  fullBleed?: boolean;
}

const CUSTOM_BRAND_RULES: readonly CustomBrandRule[] = [
  { tokens: ['github', 'githubcopilot'], src: githubSvg, color: '#181717', initials: 'GH' },
  { tokens: ['figma'], src: figmaSvg, color: '#A259FF', initials: 'FG' },
  { tokens: ['firecrawl'], src: firecrawlSvg, color: '#FF4D00', initials: 'FC' },
  { tokens: ['feishu', 'lark', 'larksuite', 'larkoffice'], src: feishuSvg, color: '#3370FF', initials: 'FS' },
  { tokens: ['dingtalk'], src: dingtalkSvg, color: '#0089FF', initials: 'DT' },
  { tokens: ['wecom', 'work.weixin'], src: wecomSvg, color: '#2A7DE1', initials: 'WC' },
  { tokens: ['slack'], src: slackSvg, color: '#4A154B', initials: 'SL' },
  { tokens: ['telegram'], src: telegramSvg, color: '#26A5E4', initials: 'TG' },
  { tokens: ['postgres', 'postgresql', 'supabase'], src: postgresSvg, color: '#336791', initials: 'PG' },
  { tokens: ['cloudflare'], src: './provider-icons/cloudflare-color.svg', color: '#F38020', initials: 'CF' },
  { tokens: ['vercel'], src: './provider-icons/vercel.svg', color: '#111827', initials: 'V' },
  { tokens: ['exa'], src: './provider-icons/exa-color.svg', color: '#1F40ED', initials: 'EX' },
  { tokens: ['tavily'], src: './provider-icons/tavily-color.svg', color: '#468BFF', initials: 'TV' },
  { tokens: ['openai'], src: './provider-icons/openai.svg', color: '#10A37F', initials: 'AI' },
  { tokens: ['anthropic', 'claude'], src: './provider-icons/anthropic.svg', color: '#D97757', initials: 'AN' },
];

export function mcpBrandIconUrl(iconId: string | undefined): string | undefined {
  if (!iconId) return undefined;
  const spec = MCP_BRAND_VISUALS[iconId];
  return spec ? `./mcp-icons/${spec.file}` : undefined;
}

/**
 * Resolves the best bundled official brand icon for a connector preset or custom MCP server
 * (matching preset `iconId`, server name, or target endpoint host).
 */
export function resolveMcpBrandIcon(params: {
  iconId?: string;
  serverName?: string;
  target?: string;
}): ResolvedMcpBrandIcon | undefined {
  const direct = params.iconId ? MCP_BRAND_VISUALS[params.iconId] : undefined;
  if (direct) {
    return {
      src: `./mcp-icons/${direct.file}`,
      fullBleed: Boolean(direct.fullBleed),
      color: direct.color,
      initials: direct.initials,
    };
  }

  const haystack = `${params.iconId ?? ''} ${params.serverName ?? ''} ${params.target ?? ''}`.toLowerCase();
  if (!haystack.trim()) return undefined;

  // Match official catalog ids even for manually imported servers without connectorId.
  for (const [id, visual] of Object.entries(MCP_BRAND_VISUALS)) {
    const normalizedId = id.replaceAll('-', '');
    if (haystack.includes(id) || haystack.includes(normalizedId)) {
      return {
        src: `./mcp-icons/${visual.file}`,
        fullBleed: Boolean(visual.fullBleed),
        color: visual.color,
        initials: visual.initials,
      };
    }
  }

  for (const rule of CUSTOM_BRAND_RULES) {
    if (rule.tokens.some((token) => haystack.includes(token))) {
      return {
        src: rule.src,
        fullBleed: Boolean(rule.fullBleed),
        color: rule.color,
        initials: rule.initials,
      };
    }
  }

  return undefined;
}

export function extractTargetHost(target: string | undefined): string | null {
  if (!target) return null;
  try {
    const parsed = new URL(target.replace(/\$\{[A-Za-z0-9_]+\}/g, 'placeholder'));
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    const host = parsed.hostname.replace(/\.+$/, '').toLowerCase();
    return host || null;
  } catch {
    return null;
  }
}

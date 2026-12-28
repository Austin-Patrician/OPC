/**
 * Provider visuals: icon file, brand color and display name.
 *
 * Icons live in `public/provider-icons/` (copied from the design bundle) and are
 * referenced by filename, so a provider can be added by dropping a file and one
 * entry here — no import graph to maintain.
 */

export interface ProviderVisual {
  /** File name inside `public/provider-icons/`. */
  icon?: string;
  /** Brand color, used when the icon is missing and for tinted backgrounds. */
  color: string;
  /** Fallback initials (1–2 chars) when no icon matches. */
  initials: string;
  /** Self-contained badge icon fills the avatar frame without an extra white card or inset padding. */
  fullBleed?: boolean;
}

/**
 * Every provider mark this app ships, keyed by pi provider id.
 *
 * Exported so a test can check each `icon` against the files on disk: a typo
 * here degrades silently to initials, which reads as "the icon I added does not
 * show up" rather than as an error.
 */
export const PROVIDER_VISUALS: Record<string, ProviderVisual> = {
  wordless: { icon: 'wordless-brand.svg', color: '#18181B', initials: 'WL', fullBleed: true },
  openai: { icon: 'openai.svg', color: '#10A37F', initials: 'AI' },
  anthropic: { icon: 'anthropic.svg', color: '#D97757', initials: 'AN' },
  google: { icon: 'gemini-color.svg', color: '#4285F4', initials: 'G' },
  deepseek: { icon: 'deepseek-color.svg', color: '#4D6BFE', initials: 'DS' },
  moonshotai: { icon: 'moonshot.svg', color: '#1A1A1A', initials: 'K' },
  kimi: { icon: 'kimi-color.svg', color: '#1A1A1A', initials: 'K' },
  openrouter: { icon: 'openrouter.svg', color: '#6467F2', initials: 'OR' },
  groq: { icon: 'groq.svg', color: '#F55036', initials: 'GQ' },
  xai: { icon: 'grok.svg', color: '#111827', initials: 'X' },
  zai: { icon: 'zai.svg', color: '#1F2937', initials: 'Z' },
  mistral: { icon: 'mistral-color.svg', color: '#FA520F', initials: 'M' },
  minimax: { icon: 'minimax-color.svg', color: '#F23F5D', initials: 'MM' },
  qwen: { icon: 'qwen-color.svg', color: '#615CED', initials: 'Q' },
  bailian: { icon: 'bailian-color.svg', color: '#615CED', initials: 'BL' },
  volcengine: { icon: 'volcengine-color.svg', color: '#1664FF', initials: 'VE' },
  bytedance: { icon: 'bytedance-color.svg', color: '#325AB4', initials: 'BD' },
  hunyuan: { icon: 'hunyuan-color.svg', color: '#0052D9', initials: 'HY' },
  jimeng: { icon: 'jimeng-color.svg', color: '#0F172A', initials: 'JM' },
  kling: { icon: 'kling-color.svg', color: '#111827', initials: 'KL' },
  stepfun: { icon: 'stepfun.svg', color: '#1F2937', initials: 'SF' },
  baai: { icon: 'baai.svg', color: '#0E7490', initials: 'BA' },
  longcat: { icon: 'longcat-color.svg', color: '#F59E0B', initials: 'LC' },
  together: { icon: 'together-color.svg', color: '#0F172A', initials: 'TG' },
  fireworks: { icon: 'fireworks-color.svg', color: '#F97316', initials: 'FW' },
  cerebras: { icon: 'cerebras-color.svg', color: '#F97316', initials: 'CB' },
  huggingface: { icon: 'huggingface-color.svg', color: '#FFD21E', initials: 'HF' },
  nvidia: { icon: 'nvidia-color.svg', color: '#76B900', initials: 'NV' },
  'github-copilot': { icon: 'copilot-color.svg', color: '#1F2328', initials: 'GH' },
  azure: { icon: 'azure-color.svg', color: '#0078D4', initials: 'AZ' },
  'amazon-bedrock': { icon: 'amazon-bedrock.png', color: '#FF9900', initials: 'BR' },
  'cloudflare-workers-ai': { icon: 'workersai-color.svg', color: '#F38020', initials: 'CF' },
  'cloudflare-ai-gateway': { icon: 'cloudflare-color.svg', color: '#F38020', initials: 'CF' },
  ollama: { icon: 'ollama.svg', color: '#111827', initials: 'OL' },
  opencode: { icon: 'opencode.svg', color: '#111827', initials: 'OC' },
  'vercel-ai-gateway': { icon: 'vercel.svg', color: '#111827', initials: 'V' },
  xiaomi: { icon: 'xiaomimimo.svg', color: '#FF6900', initials: 'MI' },
  'ant-ling': { icon: 'ant-ling.svg', color: '#1677FF', initials: 'AL' },
  // Single-colour marks (`fill="currentColor"`), so the tint only shows on the
  // initials fallback; `meta-color.svg` carries Meta's own blue.
  baseten: { icon: 'baseten.svg', color: '#111827', initials: 'BT' },
  meta: { icon: 'meta-color.svg', color: '#0082FB', initials: 'ME' },
  // TypeSafe is classifier-only, so this mark shows on Settings → Decision.
  typesafe: { icon: 'typesafeai.svg', color: '#1F2937', initials: 'TS' },
  fal: { icon: 'fal.svg', color: '#111827', initials: 'FA' },
  radius: { icon: 'radius.svg', color: '#5B5BD6', initials: 'R' },
  'new-api-video': { color: '#4F46E5', initials: 'NA' },
  // Web search providers used in Onboarding & Settings → 联网与常用工具.
  exa: { icon: 'exa-color.svg', color: '#1F40ED', initials: 'EX' },
  tavily: { icon: 'tavily-color.svg', color: '#468BFF', initials: 'TV' },
  firecrawl: { icon: 'firecrawl-color.svg', color: '#FF4D00', initials: 'FC' },
};

/** Ids that appear in configs under different names than the icon files. */
const ALIASES: Record<string, string> = {
  'azure-openai': 'azure',
  'amazon': 'amazon-bedrock',
  bedrock: 'amazon-bedrock',
  'github': 'github-copilot',
  copilot: 'github-copilot',
  moonshot: 'moonshotai',
  'moonshot-ai': 'moonshotai',
  'kimi-coding': 'kimi',
  'qwen-token-plan': 'qwen',
  'qwen-token-plan-cn': 'qwen',
  'qwen-token-plan-individual': 'qwen',
  'qwen-token-plan-individual-cn': 'qwen',
  grok: 'xai',
  gemini: 'google',
  'google-ai-ultra': 'google',
  'google-vertex': 'google',
  workersai: 'cloudflare-workers-ai',
  'vercel': 'vercel-ai-gateway',
  'xiaomi-token-plan-cn': 'xiaomi',
  'xiaomi-token-plan-ams': 'xiaomi',
  'xiaomi-token-plan-sgp': 'xiaomi',
  'minimax-cn': 'minimax',
  'volcengine-ark': 'volcengine',
  'volcengine-speech': 'volcengine',
  dashscope: 'bailian',
  'openai-video': 'openai',
  'moonshotai-cn': 'moonshotai',
  'zai-coding-cn': 'zai',
  // Same brand, different spelling in provider rows and pi's data.
  'typesafe-ai': 'typesafe',
  typesafeai: 'typesafe',
  'typesafe-ai-system-one': 'typesafe',
  'baseten-ai': 'baseten',
  'meta-ai': 'meta',
  'meta-llama': 'meta',
};

const normalize = (value: string) => value.toLowerCase().replaceAll('_', '-').trim();

/**
 * Image-model vendors → provider id. pi routes every image model through
 * OpenRouter, but the row still shows the model's *own* brand, which is what the
 * design asks for.
 */
const VENDOR_PROVIDERS: Record<string, string> = {
  'black forest labs': 'black-forest-labs',
  'bytedance seed': 'bytedance',
  'bytedance-seed': 'bytedance',
  bytedance: 'bytedance',
  google: 'google',
  krea: 'krea',
  meta: 'meta',
  'microsoft ai': 'microsoft',
  openai: 'openai',
  openrouter: 'openrouter',
  qwen: 'qwen',
  recraft: 'recraft',
  sourceful: 'sourceful',
  tencent: 'hunyuan',
  typesafe: 'typesafe',
  'x-ai': 'xai',
  xai: 'xai',
};

const MODEL_VENDOR_PREFIXES: readonly [prefix: string, providerId: string][] = [
  ['gpt-', 'openai'],
  ['dall-e', 'openai'],
  ['chatgpt-image', 'openai'],
  ['gemini-', 'google'],
  ['imagen-', 'google'],
  ['nano-banana', 'google'],
  ['jev-', 'typesafe'],
  ['typesafe', 'typesafe'],
  ['claude-', 'anthropic'],
  ['deepseek-', 'deepseek'],
  ['qwen', 'qwen'],
  ['wanx', 'qwen'],
  ['wan-', 'qwen'],
  ['wan2', 'qwen'],
  ['jimeng', 'jimeng'],
  ['doubao-seedream', 'bytedance'],
  ['seedream', 'bytedance'],
  ['doubao-', 'volcengine'],
  ['grok-', 'xai'],
  ['kling-', 'kling'],
  ['hunyuan-', 'hunyuan'],
  ['hy-image', 'hunyuan'],
  ['hy-world', 'hunyuan'],
  ['kimi-', 'kimi'],
  ['moonshot-', 'moonshotai'],
  ['glm-', 'zai'],
  ['minimax-', 'minimax'],
  ['mimo-', 'xiaomi'],
  ['mistral-', 'mistral'],
  ['pixtral-', 'mistral'],
  ['codestral-', 'mistral'],
  ['muse-', 'meta'],
  ['llama-3', 'meta'],
  ['llama-4', 'meta'],
  ['bge-', 'baai'],
  ['flux', 'black-forest-labs'],
  ['recraft', 'recraft'],
  ['riverflow', 'sourceful'],
];

const isKnownVendor = (candidate: string): boolean => {
  const key = normalize(candidate);
  return Boolean(VENDOR_PROVIDERS[key] || PROVIDER_VISUALS[key] || ALIASES[key]);
};

const inferVendorFromModelName = (name: string): string | undefined => {
  const normalized = normalize(name);
  if (normalized === 'jev') return 'typesafe';
  return MODEL_VENDOR_PREFIXES.find(([prefix]) => normalized.startsWith(prefix))?.[1];
};

/** Resolves a human vendor name (`ByteDance Seed`) to a provider id. */
export function vendorProviderId(vendor: string): string {
  return VENDOR_PROVIDERS[normalize(vendor)] ?? normalize(vendor);
}

/**
 * Resolves the underlying model vendor id for a model row (falling back to the
 * hosting provider id only when the model id carries no recognizable brand).
 */
export function modelVendorProviderId(modelId: string, fallbackProviderId: string): string {
  const trimmed = modelId.trim();
  if (!trimmed) return vendorProviderId(fallbackProviderId);

  if (trimmed.includes('/')) {
    const segments = trimmed.split('/').map((part) => part.trim()).filter(Boolean);
    const first = segments[0] ?? '';
    // Cloudflare Workers AI ids use `@cf/<vendor>/<model>`.
    const vendorCandidate = first.startsWith('@') && segments.length >= 2 ? (segments[1] ?? first) : first;
    if (isKnownVendor(vendorCandidate)) return vendorProviderId(vendorCandidate);
    const tail = segments[segments.length - 1] ?? '';
    const inferredFromTail = inferVendorFromModelName(tail);
    if (inferredFromTail) return inferredFromTail;
    return vendorProviderId(vendorCandidate || fallbackProviderId);
  }

  return inferVendorFromModelName(trimmed) ?? vendorProviderId(fallbackProviderId);
}

/** Resolves a provider id to visuals, tolerating `-color` suffixes and aliases. */
export function providerVisual(providerId: string): ProviderVisual {
  const id = normalize(providerId);
  if (PROVIDER_VISUALS[id]) return PROVIDER_VISUALS[id] as ProviderVisual;

  const aliased = ALIASES[id];
  if (aliased && PROVIDER_VISUALS[aliased]) return PROVIDER_VISUALS[aliased] as ProviderVisual;

  // Longest prefix wins: a future `typesafe-ai` key must not be shadowed by `typesafe`.
  const prefix = Object.keys(PROVIDER_VISUALS)
    .filter((key) => id.startsWith(key))
    .sort((left, right) => right.length - left.length)[0];
  if (prefix) return PROVIDER_VISUALS[prefix] as ProviderVisual;

  const initials = providerId
    .replace(/[^a-zA-Z0-9\u4e00-\u9fa5]/g, '')
    .slice(0, 2)
    .toUpperCase();

  return { color: '#8E8E93', initials: initials || '?' };
}

/**
 * URL of a provider icon, or undefined when the id has none.
 *
 * Relative on purpose: the packaged app loads the renderer over `file://`, where an
 * absolute `/provider-icons/…` would resolve to the filesystem root.
 */
export function providerIconUrl(providerId: string): string | undefined {
  const icon = providerVisual(providerId).icon;
  return icon ? `./provider-icons/${icon}` : undefined;
}

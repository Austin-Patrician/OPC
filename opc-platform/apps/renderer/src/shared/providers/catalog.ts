/**
 * Curated snapshot of the built-in catalog shipped in `@earendil-works/pi-ai` 1.12.0
 * (https://github.com/earendil-works/pi, packages/ai).
 *
 * Provider IDs, API identifiers, base URLs, environment variables and model IDs are copied
 * verbatim from the published package. Only a representative subset of chat models is listed
 * per provider; `modelCount` is the size of that provider's full built-in chat catalog.
 */

export const PI_AI_PACKAGE = '@earendil-works/pi-ai';
export const PI_AI_VERSION = '1.12.0';
export const PI_REPO_URL = 'https://github.com/earendil-works/pi';
export const PI_SITE_URL = 'https://pi.dev';
export const PI_NPM_URL = 'https://www.npmjs.com/package/@earendil-works/pi-ai';
export const PI_AGENT_DIR = '~/.pi/agent';
/** Built-in providers that ship chat models (`typesafe` is classifier-only and excluded). */
export const PI_CHAT_PROVIDER_TOTAL = 43;

export type AuthMode = 'apiKey' | 'oauth' | 'ambient';

export type ProviderGroup = 'default' | 'official' | 'subscription' | 'cloud' | 'gateway' | 'china';

export interface PiModel {
  id: string;
  name: string;
  /** Context window in thousands of tokens. */
  context: number;
  reasoning: boolean;
  vision: boolean;
}

export interface ProviderField {
  env: string;
  label: string;
  placeholder: string;
  required?: boolean;
}

export interface ProviderRegion {
  id: string;
  label: string;
  baseUrl: string;
  envVar: string;
}

export interface PiProvider {
  id: string;
  name: string;
  group: ProviderGroup;
  mark: string;
  color: string;
  description: string;
  apis: string[];
  baseUrl: string;
  /** Environment variable that supplies the API key / token (first entry is canonical). */
  envVars: string[];
  auth: AuthMode[];
  keyLabel?: string;
  oauthLabel?: string;
  ambientEnv?: string[];
  fields?: ProviderField[];
  regions?: ProviderRegion[];
  modelCount: number;
  models: PiModel[];
}

export const PROVIDER_GROUPS: { id: ProviderGroup; label: string }[] = [
  { id: 'default', label: '默认提供商' },
  { id: 'official', label: '官方 API' },
  { id: 'subscription', label: '订阅登录' },
  { id: 'cloud', label: '云平台' },
  { id: 'gateway', label: '聚合网关' },
  { id: 'china', label: '国内模型' },
];

export const AUTH_MODE_LABEL: Record<AuthMode, string> = {
  apiKey: 'API Key',
  oauth: '订阅登录',
  ambient: '云凭据',
};

const m = (
  id: string,
  name: string,
  context: number,
  reasoning = true,
  vision = true
): PiModel => ({ id, name, context, reasoning, vision });

export const LLM_PROVIDERS: PiProvider[] = [
  {
    id: 'anthropic',
    name: 'Anthropic',
    group: 'official',
    mark: 'A',
    color: '#D97757',
    description: 'Claude 系列模型，支持 API Key 或 Claude Pro / Max 订阅登录。',
    apis: ['anthropic-messages'],
    baseUrl: 'https://api.anthropic.com',
    envVars: ['ANTHROPIC_API_KEY'],
    auth: ['apiKey', 'oauth'],
    oauthLabel: 'Claude Pro / Max',
    modelCount: 18,
    models: [
      m('claude-opus-5-6', 'Claude Opus 5.6', 1000),
      m('claude-sonnet-5-6', 'Claude Sonnet 5.6', 1000),
      m('claude-opus-5-5', 'Claude Opus 5.5', 1000),
      m('claude-sonnet-5-5', 'Claude Sonnet 5.5', 1000),
      m('claude-haiku-5-5', 'Claude Haiku 5.5', 1000),
    ],
  },
  {
    id: 'openai',
    name: 'OpenAI',
    group: 'official',
    mark: 'O',
    color: '#10A37F',
    description: 'GPT 与 o 系列模型，通过 Responses API 调用。',
    apis: ['openai-responses'],
    baseUrl: 'https://api.openai.com/v1',
    envVars: ['OPENAI_API_KEY'],
    auth: ['apiKey'],
    modelCount: 39,
    models: [
      m('gpt-6.3-astra', 'GPT-6.3 Astra', 272),
      m('gpt-6.2-sol', 'GPT-6.2 Sol', 272),
      m('gpt-6.1-sol', 'GPT-6.1 Sol', 272),
      m('gpt-5.6-sol', 'GPT-5.6 Sol', 272),
      m('gpt-5.4-mini', 'GPT-5.4 mini', 400),
    ],
  },
  {
    id: 'google',
    name: 'Google Gemini',
    group: 'official',
    mark: 'G',
    color: '#4285F4',
    description: 'Gemini API（Google AI Studio），百万级上下文窗口。',
    apis: ['google-generative-ai'],
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
    envVars: ['GEMINI_API_KEY'],
    auth: ['apiKey'],
    modelCount: 25,
    models: [
      m('gemini-helium', 'Gemini Helium', 1049),
      m('gemini-4-carbon', 'Gemini 4 Carbon', 1049),
      m('gemini-4-neon', 'Gemini 4 Neon', 1049),
      m('gemini-4-argon', 'Gemini 4 Argon', 1049),
      m('gemini-4-hydrogen', 'Gemini 4 Hydrogen', 1049),
    ],
  },
  {
    id: 'xai',
    name: 'xAI',
    group: 'official',
    mark: 'x',
    color: '#1C1C1E',
    description: 'Grok 系列模型，支持 API Key 或 Grok / X 订阅登录。',
    apis: ['openai-responses'],
    baseUrl: 'https://api.x.ai/v1',
    envVars: ['XAI_API_KEY'],
    auth: ['apiKey', 'oauth'],
    oauthLabel: 'Grok / X 订阅',
    modelCount: 4,
    models: [
      m('grok-4.7', 'Grok 4.7', 500),
      m('grok-4.6', 'Grok 4.6', 500),
      m('grok-4.5', 'Grok 4.5', 500),
      m('grok-4.3', 'Grok 4.3', 1000),
    ],
  },
  {
    id: 'mistral',
    name: 'Mistral',
    group: 'official',
    mark: 'M',
    color: '#FA520F',
    description: 'Mistral 5 / Large 4、Medium 与 Codestral 编程模型。',
    apis: ['mistral-conversations'],
    baseUrl: 'https://api.mistral.ai',
    envVars: ['MISTRAL_API_KEY'],
    auth: ['apiKey'],
    modelCount: 24,
    models: [
      m('mistral-large-4', 'Mistral Large 4', 1049),
      m('mistral-5-flash', 'Mistral 5 Flash', 1049),
      m('mistral-5-nano', 'Mistral 5 Nano', 1049),
      m('mistral-medium-2604', 'Mistral Medium 3.5', 262),
      m('codestral-latest', 'Codestral (latest)', 256, false, false),
    ],
  },
  {
    id: 'groq',
    name: 'Groq',
    group: 'official',
    mark: 'g',
    color: '#F55036',
    description: 'LPU 低延迟推理，托管开源模型。',
    apis: ['openai-completions'],
    baseUrl: 'https://api.groq.com/openai/v1',
    envVars: ['GROQ_API_KEY'],
    auth: ['apiKey'],
    modelCount: 4,
    models: [
      m('openai/gpt-oss-120b', 'GPT OSS 120B', 131, true, false),
      m('openai/gpt-oss-20b', 'GPT OSS 20B', 131, true, false),
      m('qwen/qwen3.8-27b', 'Qwen3.8 27B', 131),
    ],
  },
  {
    id: 'openai-codex',
    name: 'ChatGPT (Codex)',
    group: 'subscription',
    mark: 'C',
    color: '#0D0D0D',
    description: '使用 ChatGPT Plus / Pro 订阅额度调用 Codex 模型，仅支持登录授权。',
    apis: ['openai-codex-responses'],
    baseUrl: 'https://chatgpt.com/backend-api',
    envVars: [],
    auth: ['oauth'],
    oauthLabel: 'ChatGPT Plus / Pro',
    modelCount: 11,
    models: [
      m('gpt-6.2-sol', 'GPT-6.2 Sol', 272),
      m('gpt-6.1-sol', 'GPT-6.1 Sol', 500),
      m('gpt-6-astra', 'GPT-6 Astra', 272),
      m('gpt-5.6-sol', 'GPT-5.6 Sol', 272),
    ],
  },
  {
    id: 'github-copilot',
    name: 'GitHub Copilot',
    group: 'subscription',
    mark: 'GH',
    color: '#24292F',
    description: '复用 GitHub Copilot 订阅，可调用 Claude、GPT、Gemini 与 Grok。',
    apis: ['anthropic-messages', 'openai-responses', 'openai-completions'],
    baseUrl: 'https://api.individual.githubcopilot.com',
    envVars: ['COPILOT_GITHUB_TOKEN'],
    auth: ['oauth', 'apiKey'],
    keyLabel: 'GitHub Token',
    oauthLabel: 'GitHub Copilot',
    modelCount: 32,
    models: [
      m('claude-opus-5.6', 'Claude Opus 5.6', 1000),
      m('claude-sonnet-5.6', 'Claude Sonnet 5.6', 1000),
      m('gpt-6.3-astra', 'GPT-6.3 Astra', 1050),
      m('gemini-helium', 'Gemini Helium', 1049),
      m('grok-4.7', 'Grok 4.7', 500),
    ],
  },
  {
    id: 'radius',
    name: 'Radius',
    group: 'subscription',
    mark: 'R',
    color: '#5B5BD6',
    description: 'pi.dev 官方模型服务，聚合 Claude、GPT、Gemini、DeepSeek、Kimi 与 Mistral 主流模型。',
    apis: ['pi-messages'],
    baseUrl: 'https://radius.pi.dev/v1',
    envVars: ['RADIUS_API_KEY'],
    auth: ['oauth', 'apiKey'],
    oauthLabel: 'Radius',
    modelCount: 43,
    models: [
      m('claude-opus-5-6', 'Claude Opus 5.6', 1000),
      m('claude-sonnet-5-6', 'Claude Sonnet 5.6', 1000),
      m('gpt-6.3-astra', 'GPT 6.3 Astra', 272),
      m('gemini-helium', 'Gemini Helium', 1049),
    ],
  },
  {
    id: 'amazon-bedrock',
    name: 'Amazon Bedrock',
    group: 'cloud',
    mark: 'AWS',
    color: '#FF9900',
    description: '读取本机 AWS 凭据链（Profile、IAM 密钥、Bearer Token、ECS / IRSA 角色）。',
    apis: ['bedrock-converse-stream'],
    baseUrl: 'https://bedrock-runtime.us-east-1.amazonaws.com',
    envVars: [],
    auth: ['ambient'],
    ambientEnv: [
      'AWS_PROFILE',
      'AWS_ACCESS_KEY_ID',
      'AWS_SECRET_ACCESS_KEY',
      'AWS_BEARER_TOKEN_BEDROCK',
    ],
    fields: [
      { env: 'AWS_PROFILE', label: '配置档案', placeholder: 'default' },
      { env: 'AWS_REGION', label: '区域', placeholder: 'us-east-1' },
    ],
    modelCount: 209,
    models: [
      m('global.anthropic.claude-opus-5-6', 'Claude Opus 5.6 (Global)', 1000),
      m('global.anthropic.claude-sonnet-5-6', 'Claude Sonnet 5.6 (Global)', 1000),
      m('global.openai.gpt-6.3-astra', 'GPT-6.3 Astra (Global)', 1050),
    ],
  },
  {
    id: 'google-vertex',
    name: 'Google Vertex AI',
    group: 'cloud',
    mark: 'V',
    color: '#34A853',
    description: '使用 Application Default Credentials 或 Cloud API Key 访问 Vertex 上的 Gemini。',
    apis: ['google-vertex'],
    baseUrl: 'https://{location}-aiplatform.googleapis.com',
    envVars: ['GOOGLE_CLOUD_API_KEY'],
    auth: ['ambient', 'apiKey'],
    ambientEnv: ['GOOGLE_CLOUD_PROJECT', 'GOOGLE_CLOUD_LOCATION'],
    fields: [
      {
        env: 'GOOGLE_CLOUD_PROJECT',
        label: '项目 ID',
        placeholder: 'my-gcp-project',
        required: true,
      },
      {
        env: 'GOOGLE_CLOUD_LOCATION',
        label: '区域',
        placeholder: 'us-central1',
        required: true,
      },
    ],
    modelCount: 14,
    models: [
      m('gemini-4-carbon', 'Gemini 4 Carbon', 1049),
      m('gemini-4-neon', 'Gemini 4 Neon', 1049),
      m('gemini-4-argon', 'Gemini 4 Argon', 1049),
      m('gemini-3.8-flash', 'Gemini 3.8 Flash', 1049),
    ],
  },
  {
    id: 'azure',
    name: 'Azure OpenAI',
    group: 'cloud',
    mark: 'Az',
    color: '#0078D4',
    description: 'Azure 托管的 OpenAI 模型，需提供资源名称或自定义 Base URL。',
    apis: ['azure-openai-responses', 'openai-completions'],
    baseUrl: '',
    envVars: ['AZURE_OPENAI_API_KEY'],
    auth: ['apiKey'],
    fields: [
      { env: 'AZURE_OPENAI_RESOURCE_NAME', label: '资源名称', placeholder: 'my-openai-resource' },
      { env: 'AZURE_OPENAI_API_VERSION', label: 'API 版本', placeholder: '可选' },
    ],
    modelCount: 40,
    models: [
      m('gpt-6.2-sol', 'GPT-6.2 Sol', 272),
      m('gpt-6.1-sol', 'GPT-6.1 Sol', 272),
      m('gpt-5.5', 'GPT-5.5', 1050),
      m('gpt-5.4-mini', 'GPT-5.4 mini', 400),
    ],
  },
  {
    id: 'openrouter',
    name: 'OpenRouter',
    group: 'gateway',
    mark: 'OR',
    color: '#6467F2',
    description: '一个密钥访问数百个模型；同时是 pi 图像生成的 Provider。',
    apis: ['openai-completions', 'anthropic-messages'],
    baseUrl: 'https://openrouter.ai/api/v1',
    envVars: ['OPENROUTER_API_KEY'],
    auth: ['apiKey', 'oauth'],
    oauthLabel: 'OpenRouter',
    modelCount: 435,
    models: [
      m('~anthropic/claude-sonnet-latest', 'Anthropic: Claude Sonnet Latest', 1000),
      m('~openai/gpt-sol-latest', 'OpenAI: GPT Sol Latest', 1050),
      m('~google/gemini-helium-latest', 'Google: Gemini Helium Latest', 1049),
      m('~deepseek/deepseek-pro-latest', 'DeepSeek: DeepSeek Pro Latest', 1049, true, false),
      m('~moonshotai/kimi-latest', 'MoonshotAI: Kimi Latest', 1049),
    ],
  },
  {
    id: 'vercel-ai-gateway',
    name: 'Vercel AI Gateway',
    group: 'gateway',
    mark: 'VC',
    color: '#000000',
    description: 'Vercel 统一模型网关，按用量计费并支持故障转移。',
    apis: ['anthropic-messages'],
    baseUrl: 'https://ai-gateway.vercel.sh',
    envVars: ['AI_GATEWAY_API_KEY'],
    auth: ['apiKey'],
    modelCount: 313,
    models: [
      m('anthropic/claude-sonnet-5.6', 'Claude Sonnet 5.6', 1000),
      m('openai/gpt-6.2-sol', 'GPT-6.2 Sol', 1050),
      m('google/gemini-helium', 'Gemini Helium', 1049),
      m('deepseek/deepseek-v4.1-flash-1214', 'DeepSeek V4.1 Flash 1214', 1049),
    ],
  },
  {
    id: 'deepseek',
    name: 'DeepSeek',
    group: 'china',
    mark: 'DS',
    color: '#4D6BFE',
    description: 'DeepSeek V4 系列，百万上下文与深度推理。',
    apis: ['openai-completions'],
    baseUrl: 'https://api.deepseek.com',
    envVars: ['DEEPSEEK_API_KEY'],
    auth: ['apiKey'],
    modelCount: 2,
    models: [
      m('deepseek-v4-pro', 'DeepSeek V4 Pro', 1000, true, false),
      m('deepseek-flash', 'DeepSeek V4.1 Flash', 1000),
    ],
  },
  {
    id: 'moonshotai',
    name: 'Moonshot AI (Kimi)',
    group: 'china',
    mark: 'K',
    color: '#16191E',
    description: 'Kimi K3 与 K2.7 Code 编程模型，可选国际站或中国站。',
    apis: ['openai-completions'],
    baseUrl: 'https://api.moonshot.ai/v1',
    envVars: ['MOONSHOT_API_KEY'],
    auth: ['apiKey'],
    regions: [
      {
        id: 'moonshotai',
        label: '国际站',
        baseUrl: 'https://api.moonshot.ai/v1',
        envVar: 'MOONSHOT_API_KEY',
      },
      {
        id: 'moonshotai-cn',
        label: '中国站',
        baseUrl: 'https://api.moonshot.cn/v1',
        envVar: 'MOONSHOT_API_KEY',
      },
    ],
    modelCount: 6,
    models: [
      m('kimi-k3.1-pro', 'Kimi K3.1 Pro', 1049),
      m('kimi-k3.1-pro-highspeed', 'Kimi K3.1 Pro Highspeed', 1049),
      m('kimi-k3', 'Kimi K3', 1049),
      m('kimi-k2.7-code', 'Kimi K2.7 Code', 262),
    ],
  },
  {
    id: 'zai',
    name: 'Z.ai (GLM)',
    group: 'china',
    mark: 'Z',
    color: '#3859FF',
    description: '智谱 GLM-5 系列模型（Coding 端点）。',
    apis: ['openai-completions'],
    baseUrl: 'https://api.z.ai/api/coding/paas/v4',
    envVars: ['ZAI_API_KEY'],
    auth: ['apiKey'],
    modelCount: 3,
    models: [
      m('glm-5.4', 'GLM-5.4', 1000),
      m('glm-5.3', 'GLM-5.3', 1000, true, false),
      m('glm-5.3-flash', 'GLM-5.3-Flash', 1000),
    ],
  },
  {
    id: 'minimax',
    name: 'MiniMax',
    group: 'china',
    mark: 'MM',
    color: '#E2445C',
    description: 'MiniMax M4 / M3 系列，兼容 Anthropic Messages 协议，可选国际站或中国站。',
    apis: ['anthropic-messages'],
    baseUrl: 'https://api.minimax.io/anthropic',
    envVars: ['MINIMAX_API_KEY'],
    auth: ['apiKey'],
    regions: [
      {
        id: 'minimax',
        label: '国际站',
        baseUrl: 'https://api.minimax.io/anthropic',
        envVar: 'MINIMAX_API_KEY',
      },
      {
        id: 'minimax-cn',
        label: '中国站',
        baseUrl: 'https://api.minimaxi.com/anthropic',
        envVar: 'MINIMAX_CN_API_KEY',
      },
    ],
    modelCount: 7,
    models: [
      m('MiniMax-M4', 'MiniMax-M4', 1000),
      m('MiniMax-M4-Highspeed', 'MiniMax-M4-Highspeed', 1000),
      m('MiniMax-M3', 'MiniMax-M3', 1000),
      m('MiniMax-M3.1-Flash', 'MiniMax-M3.1-Flash', 1000),
    ],
  },
];

export const findProvider = (id: string) =>
  LLM_PROVIDERS.find((p) => p.id === id || p.regions?.some((r) => r.id === id));

/**
 * Group + display metadata for the rest of pi's built-in catalog.
 *
 * `LLM_PROVIDERS` above is the curated shortlist used by onboarding and the
 * featured cards. Settings, however, lists **every** built-in provider; without
 * this map the 24 providers missing above would all collapse into "其他".
 */
export const PROVIDER_EXTRA_META: Record<
  string,
  { name: string; group: ProviderGroup; description: string }
> = {
  // Default gateway
  wordless: {
    name: 'Wordless',
    group: 'default',
    description: 'Wordless 默认 AI 聚合服务中心（New API），统一提供对话、图像与决策模型（不可删除）。',
  },

  // Official APIs (direct model / inference vendors)
  cerebras: {
    name: 'Cerebras',
    group: 'official',
    description: 'Cerebras 推理云，托管 Llama、Qwen 等开源模型。',
  },
  meta: {
    name: 'Meta',
    group: 'official',
    description: 'Meta Muse 系列模型，支持 API Key 或 Meta 订阅登录。',
  },
  typesafe: {
    name: 'TypeSafe',
    group: 'official',
    description: 'TypeSafe System One 分类模型（不可用于对话）。',
  },

  // Subscription plans
  'google-ai-ultra': {
    name: 'Google AI Ultra',
    group: 'subscription',
    description: 'Google AI Ultra 订阅配额，通过 Google Interactions API 访问 Gemini 4 系列模型。',
  },
  'kimi-coding': {
    name: 'Kimi For Coding',
    group: 'subscription',
    description: 'Kimi 编程订阅，支持 OAuth 登录或 API Key。',
  },

  // Cloud platforms
  baseten: {
    name: 'Baseten',
    group: 'cloud',
    description: 'Baseten 托管的开源模型推理服务。',
  },
  'cloudflare-workers-ai': {
    name: 'Cloudflare Workers AI',
    group: 'cloud',
    description: 'Cloudflare 边缘推理平台。',
  },
  fireworks: {
    name: 'Fireworks AI',
    group: 'cloud',
    description: 'Fireworks 托管的开源模型推理服务。',
  },
  nvidia: {
    name: 'NVIDIA NIM',
    group: 'cloud',
    description: 'NVIDIA 托管的 NIM 推理端点。',
  },
  together: {
    name: 'Together AI',
    group: 'cloud',
    description: 'Together 托管的开源模型推理服务。',
  },

  // Aggregation gateways
  'cloudflare-ai-gateway': {
    name: 'Cloudflare AI Gateway',
    group: 'gateway',
    description: 'Cloudflare 统一 AI 网关，可代理多家服务商。',
  },
  huggingface: {
    name: 'Hugging Face',
    group: 'gateway',
    description: 'Hugging Face Inference Providers，路由多家推理服务。',
  },
  opencode: {
    name: 'OpenCode Zen',
    group: 'gateway',
    description: 'OpenCode Zen 聚合网关，一个 Key 调用多家模型。',
  },
  'opencode-go': {
    name: 'OpenCode Go',
    group: 'gateway',
    description: 'OpenCode Go 聚合网关。',
  },

  // Chinese vendors and their regional / plan endpoints
  'ant-ling': {
    name: 'Ant Ling（蚂蚁百灵）',
    group: 'china',
    description: '蚂蚁百灵 Ling 系列模型。',
  },
  bailian: {
    name: '阿里云百炼（DashScope）',
    group: 'china',
    description: '阿里云百炼 / DashScope 平台，提供通义千问 Qwen-Image 生图与 Qwen3-ASR / Fun-ASR 实时语音识别模型。',
  },
  'minimax-cn': {
    name: 'MiniMax（中国站）',
    group: 'china',
    description: 'MiniMax 中国站 Anthropic 兼容端点。',
  },
  'moonshotai-cn': {
    name: 'Moonshot AI（中国站）',
    group: 'china',
    description: 'Kimi 中国站端点。',
  },
  'qwen-token-plan': {
    name: 'Qwen Token Plan（国际站）',
    group: 'china',
    description: '通义千问 Token 套餐，国际站端点。',
  },
  'qwen-token-plan-cn': {
    name: 'Qwen Token Plan（中国站）',
    group: 'china',
    description: '通义千问 Token 套餐，中国站端点。',
  },
  'qwen-token-plan-individual': {
    name: 'Qwen Token Plan（个人版）',
    group: 'china',
    description: '通义千问 Token 套餐，个人版端点。',
  },
  'qwen-token-plan-individual-cn': {
    name: 'Qwen Token Plan（个人版·中国站）',
    group: 'china',
    description: '通义千问 Token 套餐，个人版中国站端点。',
  },
  'volcengine-ark': {
    name: '火山引擎方舟（Volcengine Ark）',
    group: 'china',
    description: '火山引擎方舟大模型平台，提供豆包 Seedream 生图与 Seedance 视频模型。',
  },
  'volcengine-speech': {
    name: '豆包语音（火山引擎）',
    group: 'china',
    description: '火山引擎 OpenSpeech 语音平台，提供豆包 Seed-ASR 2.0 等实时流式语音识别服务。',
  },
  xiaomi: {
    name: 'Xiaomi MiMo',
    group: 'china',
    description: '小米 MiMo 系列模型。',
  },
  'xiaomi-token-plan-ams': {
    name: 'Xiaomi Token Plan（AMS）',
    group: 'china',
    description: '小米 Token 套餐，阿姆斯特丹节点。',
  },
  'xiaomi-token-plan-cn': {
    name: 'Xiaomi Token Plan（中国站）',
    group: 'china',
    description: '小米 Token 套餐，中国站节点。',
  },
  'xiaomi-token-plan-sgp': {
    name: 'Xiaomi Token Plan（新加坡）',
    group: 'china',
    description: '小米 Token 套餐，新加坡节点。',
  },
  'zai-coding-cn': {
    name: 'Z.AI Coding（中国站）',
    group: 'china',
    description: '智谱 BigModel Coding 端点。',
  },
};

/** Design metadata for any built-in provider id, curated or not. */
export function providerMeta(providerId: string) {
  const curated = LLM_PROVIDERS.find((provider) => provider.id === providerId);
  if (curated) {
    return { name: curated.name, group: curated.group, description: curated.description };
  }
  return PROVIDER_EXTRA_META[providerId];
}

/** pi `defaultThinkingLevel` values, in order. */
export const THINKING_LEVELS = [
  { value: 'off', label: '关闭' },
  { value: 'minimal', label: '极少' },
  { value: 'low', label: '低' },
  { value: 'medium', label: '中' },
  { value: 'high', label: '高' },
  { value: 'xhigh', label: '超高' },
  { value: 'max', label: '最大' },
] as const;

export type ThinkingLevel = (typeof THINKING_LEVELS)[number]['value'];

// ---------------------------------------------------------------------------
// Image generation: pi-ai registers a single image API, `openrouter-images`,
// and every built-in image model is served by the `openrouter` provider.
// ---------------------------------------------------------------------------
export const IMAGE_API = 'openrouter-images';

export const IMAGE_PROVIDER_ID = 'openrouter';

export const IMAGE_BASE_URL = 'https://openrouter.ai/api/v1';

export interface PiImageModel {
  id: string;
  name: string;
  vendor: string;
  /** Accepts reference images in addition to a text prompt. */
  imageInput: boolean;
}

const IMAGE_VENDORS: Record<string, string> = {
  'black-forest-labs': 'Black Forest Labs',
  'bytedance-seed': 'ByteDance Seed',
  google: 'Google',
  krea: 'Krea',
  meta: 'Meta',
  microsoft: 'Microsoft AI',
  minimax: 'MiniMax',
  openai: 'OpenAI',
  openrouter: 'OpenRouter',
  qwen: 'Qwen',
  recraft: 'Recraft',
  sourceful: 'Sourceful',
  tencent: 'Tencent',
  'x-ai': 'xAI',
};
// [id, display name] – the catalog prefixes names with the vendor, which the UI shows separately.
const RAW_IMAGE_MODELS: [string, string][] = [
  ['black-forest-labs/flux-3-1-image', 'FLUX 3.1 Image'],
  ['black-forest-labs/flux-3-image', 'FLUX 3 Image'],
  ['black-forest-labs/flux-3-image-klein', 'FLUX 3 Image Klein'],
  ['black-forest-labs/flux.2-flex', 'FLUX.2 Flex'],
  ['black-forest-labs/flux.2-klein-4b', 'FLUX.2 Klein 4B'],
  ['black-forest-labs/flux.2-max', 'FLUX.2 Max'],
  ['black-forest-labs/flux.2-pro', 'FLUX.2 Pro'],
  ['bytedance-seed/seedream-4.5', 'Seedream 4.5'],
  ['bytedance-seed/seedream-5-0-flash', 'Seedream 5.0 Flash'],
  ['bytedance-seed/seedream-5-0-lite', 'Seedream 5.0 Lite'],
  ['bytedance-seed/seedream-5-0-pro', 'Seedream 5.0 Pro'],
  ['bytedance-seed/seedream-5-5', 'Seedream 5.5'],
  ['google/gemini-2.5-flash-image', 'Nano Banana (Gemini 2.5 Flash Image)'],
  ['google/gemini-3-pro-image', 'Nano Banana Pro (Gemini 3 Pro Image)'],
  ['google/gemini-3-pro-image-preview', 'Nano Banana Pro (Gemini 3 Pro Image Preview)'],
  ['google/gemini-3.1-flash-image', 'Nano Banana 2 (Gemini 3.1 Flash Image)'],
  ['google/gemini-3.1-flash-image-preview', 'Nano Banana 2 (Gemini 3.1 Flash Image Preview)'],
  ['google/gemini-3.1-flash-lite-image', 'Nano Banana 2 Lite (Gemini 3.1 Flash Lite Image)'],
  ['google/gemini-3.1-flash-lite-image:batch', 'Nano Banana 2 Lite (Gemini 3.1 Flash Lite Image) (batch)'],
  ['google/gemini-nano-banana-2.1', 'Nano Banana 2.1'],
  ['google/gemini-nano-banana-2.1:batch', 'Nano Banana 2.1 (batch)'],
  ['google/gemini-nano-banana-3', 'Nano Banana 3'],
  ['google/gemini-nano-banana-3:batch', 'Nano Banana 3 (batch)'],
  ['krea/k3-edit', 'K3 Edit'],
  ['krea/krea-2-large', 'Krea 2 Large'],
  ['krea/krea-2-medium', 'Krea 2 Medium'],
  ['krea/krea-2-medium-turbo', 'Krea 2 Medium Turbo'],
  ['meta/muse-image', 'Muse Image'],
  ['meta/muse-image-2', 'Muse Image 2'],
  ['microsoft/mai-image-2.6', 'MAI-Image-2.6'],
  ['microsoft/mai-image-2.6-flash', 'MAI-Image-2.6 Flash'],
  ['microsoft/mai-image-2.7', 'MAI-Image-2.7'],
  ['microsoft/mai-image-2.7-flash', 'MAI-Image-2.7 Flash'],
  ['minimax/minimax-h3-image', 'MiniMax H3 Image'],
  ['minimax/minimax-h3-image-highspeed', 'MiniMax H3 Image Highspeed'],
  ['openai/gpt-5.4-image-2', 'GPT-5.4 Image 2'],
  ['openai/gpt-image-2', 'GPT Image 2'],
  ['openai/gpt-image-2.5-flare', 'GPT Image 2.5 Flare'],
  ['openai/gpt-image-2.5-flare:batch', 'GPT Image 2.5 Flare (batch)'],
  ['openai/gpt-image-2.5-sunburst', 'GPT Image 2.5 Sunburst'],
  ['openai/gpt-image-2.5-sunburst:batch', 'GPT Image 2.5 Sunburst (batch)'],
  ['openai/gpt-image-2.6-flare', 'GPT Image 2.6 Flare'],
  ['openai/gpt-image-2.6-flare:batch', 'GPT Image 2.6 Flare (batch)'],
  ['openai/gpt-image-2.6-sunburst', 'GPT Image 2.6 Sunburst'],
  ['openai/gpt-image-2.6-sunburst:batch', 'GPT Image 2.6 Sunburst (batch)'],
  ['openrouter/auto', 'Auto Router'],
  ['openrouter/auto-beta', 'Auto Router (Beta)'],
  ['openrouter/auto-code', 'Auto Code'],
  ['qwen/qwen-image-2.1-pro', 'Qwen Image 2.1 Pro'],
  ['qwen/qwen-image-2.1-turbo', 'Qwen Image 2.1 Turbo'],
  ['qwen/qwen-image-3', 'Qwen Image 3'],
  ['qwen/qwen-image-3-pro', 'Qwen Image 3 Pro'],
  ['recraft/recraft-v2', 'Recraft V2'],
  ['recraft/recraft-v3', 'Recraft V3'],
  ['recraft/recraft-v4', 'Recraft V4'],
  ['recraft/recraft-v4-pro', 'Recraft V4 Pro'],
  ['recraft/recraft-v4-pro-vector', 'Recraft V4 Pro Vector'],
  ['recraft/recraft-v4-styles', 'Recraft V4 Styles'],
  ['recraft/recraft-v4-styles-pro', 'Recraft V4 Styles Pro'],
  ['recraft/recraft-v4-styles-pro-vector', 'Recraft V4 Styles Pro Vector'],
  ['recraft/recraft-v4-styles-vector', 'Recraft V4 Styles Vector'],
  ['recraft/recraft-v4-vector', 'Recraft V4 Vector'],
  ['recraft/recraft-v4.1', 'Recraft V4.1'],
  ['recraft/recraft-v4.1-flash', 'Recraft V4.1 Flash'],
  ['recraft/recraft-v4.1-flash-v2', 'Recraft V4.1 Flash V2'],
  ['recraft/recraft-v4.1-pro', 'Recraft V4.1 Pro'],
  ['recraft/recraft-v4.1-pro-vector', 'Recraft V4.1 Pro Vector'],
  ['recraft/recraft-v4.1-utility', 'Recraft V4.1 Utility'],
  ['recraft/recraft-v4.1-utility-pro', 'Recraft V4.1 Utility Pro'],
  ['recraft/recraft-v4.1-vector', 'Recraft V4.1 Vector'],
  ['recraft/remove-background', 'Remove Background'],
  ['sourceful/riverflow-v2-fast', 'Riverflow V2 Fast'],
  ['sourceful/riverflow-v2-pro', 'Riverflow V2 Pro'],
  ['sourceful/riverflow-v2.5-fast', 'Riverflow V2.5 Fast'],
  ['sourceful/riverflow-v2.5-pro', 'Riverflow V2.5 Pro'],
  ['sourceful/riverflow-v2.6-pro', 'Riverflow V2.6 Pro'],
  ['sourceful/riverflow-v2.7-pro', 'Riverflow V2.7 Pro'],
  ['tencent/hy-image-v3.5-preview', 'Hy Image 3.5 Preview'],
  ['tencent/hy-world-2.1-panorama', 'HY-World 2.1 Panorama'],
  ['x-ai/grok-imagine-image-2.0', 'Grok Imagine Image 2.0'],
  ['x-ai/grok-imagine-image-2.0:batch', 'Grok Imagine Image 2.0 (batch)'],
];

/** Built-in image models that take a text prompt alone without image inputs. */
const TEXT_ONLY_IMAGE_MODELS = new Set([
  'recraft/recraft-v2',
  'recraft/recraft-v4.1-flash',
  'recraft/recraft-v4.1-flash-v2',
  'tencent/hy-world-2.1-panorama',
]);

export const IMAGE_MODELS: PiImageModel[] = RAW_IMAGE_MODELS.map(([id, name]) => {
  const prefix = id.split('/')[0] ?? '';
  return {
    id,
    name,
    vendor: IMAGE_VENDORS[prefix] ?? prefix,
    imageInput: !TEXT_ONLY_IMAGE_MODELS.has(id),
  };
});

export const IMAGE_VENDOR_LIST = Array.from(new Set(IMAGE_MODELS.map((im) => im.vendor)));

export const formatContext = (k: number) =>
  k >= 1000 ? `${(k / 1000).toFixed(k % 1000 === 0 ? 0 : 2).replace(/\.?0+$/, '')}M` : `${k}K`;

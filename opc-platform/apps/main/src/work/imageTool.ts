import path from 'node:path';
import { Type } from 'typebox';
import { defineExtension, defineTool, type ToolExecutionResult } from '@earendil-works/pi-durable';
import type { ImageModelCapabilities, ImageParameterName, ImageParameterSpec } from '@opc/shared/domain';
import { validateDashscopeImageSize, validateGptImageSize } from '../models/imageCapabilities';
import type { GenerateImageOptions } from '../models/imageGeneration';

export interface GeneratedBytes {
  ok: boolean;
  bytes?: Uint8Array;
  mimeType?: string;
  model?: string;
  error?: string;
}

export interface ImageToolDeps {
  /** Resolves the configured image provider/model and returns the raw bytes. */
  generate: (input: { prompt: string; modelId?: string; options?: GenerateImageOptions }) => Promise<GeneratedBytes>;
  capabilities: () => ImageModelCapabilities | null;
  /** Fallback workspace root when the conversation has no explicit cwd. */
  defaultRoot?: string;
  /** Publishes the generated image as a task artifact when `publish !== false`. */
  onPublishArtifact?: (input: {
    relPath: string;
    absolutePath: string;
    conversationId?: unknown;
  }) => void | Promise<void>;
}

type ImageExt = 'png' | 'jpg' | 'webp' | 'gif' | 'svg';

const FORMAT_BY_EXTENSION: Record<string, string> = {
  '.png': 'png',
  '.jpg': 'jpeg',
  '.jpeg': 'jpeg',
  '.webp': 'webp',
  '.gif': 'gif',
  '.svg': 'svg',
};

const EXTENSION_BY_FORMAT: Record<string, ImageExt> = {
  png: 'png',
  jpeg: 'jpg',
  jpg: 'jpg',
  webp: 'webp',
  gif: 'gif',
  svg: 'svg',
};

const EXTENSION_BY_MIME: Record<string, ImageExt> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/jpg': 'jpg',
  'image/webp': 'webp',
  'image/gif': 'gif',
  'image/svg+xml': 'svg',
};

function buildDescription(capabilities: ImageModelCapabilities | null): string {
  const formats = capabilities?.parameters.output_format?.values ?? [];
  const extras: string[] = [];
  if (formats.includes('gif')) {
    extras.push('output_format="gif" (with optional frame_count 2-16 and frame_duration_ms 20-655350ms)');
  }
  if (formats.includes('svg')) {
    extras.push('output_format="svg" (vector graphics)');
  }
  const suffix = extras.length > 0 ? ` Supports ${extras.join(' and ')}.` : '';
  return `Generate an image from a text prompt and save it directly into the workspace (supports safe relative subdirectories like output/character.png). Returns the saved file path.${suffix}`;
}

/**
 * `generate_image`: the agent-facing tool.
 *
 * The model only decides *what* to draw and *where* to put it; provider
 * resolution, credentials and the HTTP call stay in the host. The file is written
 * through the execution environment, so it lands in the conversation workspace at
 * the exact requested relative path and the artifact/acceptance pipeline picks it up.
 */
export function createImageToolExtension(deps: ImageToolDeps) {
  const capabilities = deps.capabilities();
  const imageProperties = Object.fromEntries(
    Object.entries(capabilities?.parameters ?? {}).map(([name, spec]) => [name, toSchema(spec!)]),
  );
  return defineExtension({
    name: 'opc.image',
    tools: [
      defineTool({
        name: 'generate_image',
        description: buildDescription(capabilities),
        parameters: Type.Object({
          prompt: Type.String({ description: 'What the image should contain, in detail.' }),
          filename: Type.Optional(
            Type.String({
              description:
                'Target workspace-relative file path, e.g. output/character.png, output/wave.gif, or output/logo.svg. Defaults to a timestamped name matching output_format.',
            }),
          ),
          publish: Type.Optional(
            Type.Boolean({
              description:
                'Whether to publish the generated image as a user-facing deliverable (default true). Set false for intermediate assets such as PPT backgrounds or video keyframes.',
            }),
          ),
          ...imageProperties,
        }),
        execute: async (args, api, context): Promise<ToolExecutionResult> => {
          const normalized = normalizeArgsWithFilename(args, capabilities);
          if ('error' in normalized) {
            return { isError: true, output: [{ type: 'text' as const, text: normalized.error }] };
          }
          const options = parseOptions(normalized.args, capabilities);
          if ('error' in options) {
            return { isError: true, output: [{ type: 'text' as const, text: options.error }] };
          }
          const requestedFormat =
            typeof options.value.output_format === 'string' ? options.value.output_format : undefined;
          const fileExt = path.posix.extname((args.filename ?? '').trim().toLowerCase());
          const preflightExt: ImageExt =
            (requestedFormat ? EXTENSION_BY_FORMAT[requestedFormat] : undefined) ??
            (fileExt ? EXTENSION_BY_FORMAT[FORMAT_BY_EXTENSION[fileExt] ?? ''] : undefined) ??
            'png';
          const preflight = sanitizeRelativeImagePath(args.filename, preflightExt);
          if ('error' in preflight) {
            return { isError: true, output: [{ type: 'text' as const, text: preflight.error }] };
          }

          const generated = await deps.generate({ prompt: args.prompt, options: options.value });
          if (!generated.ok || !generated.bytes) {
            return {
              isError: true,
              output: [{ type: 'text' as const, text: `图像生成失败：${generated.error ?? '未知错误'}` }],
            };
          }

          const actualExt: ImageExt =
            (generated.mimeType ? EXTENSION_BY_MIME[generated.mimeType.toLowerCase()] : undefined) ?? preflightExt;
          const sanitized = sanitizeRelativeImagePath(args.filename, actualExt);
          if ('error' in sanitized) {
            return { isError: true, output: [{ type: 'text' as const, text: sanitized.error }] };
          }
          const targetPath = alignExtensionWithActualMime(sanitized.path, generated.mimeType, actualExt);
          const written = await api.env?.writeFile(targetPath, generated.bytes, context);
          if (!written || !written.ok) {
            return {
              isError: true,
              output: [{ type: 'text' as const, text: `写入文件失败：${targetPath}` }],
            };
          }

          const shouldPublish = args.publish !== false;
          if (shouldPublish && deps.onPublishArtifact) {
            const agent = typeof api.agent === 'function' ? await api.agent(context) : undefined;
            const root = path.resolve(agent?.cwd ?? deps.defaultRoot ?? process.cwd());
            await deps.onPublishArtifact({
              relPath: targetPath,
              absolutePath: path.resolve(root, targetPath),
              conversationId: api.conversationId,
            });
          }

          return {
            output: [
              {
                type: 'text' as const,
                text: `已生成 ${targetPath}（${generated.bytes.byteLength} B，模型 ${generated.model ?? 'unknown'}${shouldPublish ? '，已发布为交付物' : '，仅落盘作中间素材'}）`,
              },
            ],
            details: {
              file: targetPath,
              bytes: generated.bytes.byteLength,
              mimeType: generated.mimeType ?? 'image/png',
              model: generated.model ?? 'unknown',
              published: shouldPublish,
            },
          };
        },
      }),
    ],
  });
}

function normalizeArgsWithFilename(
  args: Record<string, unknown>,
  capabilities: ImageModelCapabilities | null,
): { args: Record<string, unknown> } | { error: string } {
  const filename = typeof args.filename === 'string' ? args.filename.trim() : '';
  const ext = path.posix.extname(filename).toLowerCase();
  const inferred = FORMAT_BY_EXTENSION[ext];
  if (!inferred) return { args };

  const formatSpec = capabilities?.parameters.output_format;
  const supportedFormats = formatSpec?.values;
  if ((inferred === 'gif' || inferred === 'svg') && (!supportedFormats || !supportedFormats.includes(inferred))) {
    return {
      error: `当前生图模型不支持 ${ext} 输出格式，请在 设置 → 模型 → Image 切换至支持 ${inferred.toUpperCase()} 的模型（例如 gpt-image-2.6-flare 或 gpt-image-2.6-sunburst）`,
    };
  }
  if (args.output_format === undefined && supportedFormats?.includes(inferred)) {
    return { args: { ...args, output_format: inferred } };
  }
  return { args };
}

function toSchema(spec: ImageParameterSpec) {
  const options = {
    description: spec.description,
    ...(spec.default !== undefined ? { default: spec.default } : {}),
  };
  switch (spec.type) {
    case 'enum':
      if (!spec.values?.length) return Type.Optional(Type.String(options));
      return Type.Optional(
        Type.Union(
          (spec.values ?? []).map((value) => Type.Literal(value)) as [
            ReturnType<typeof Type.Literal>,
            ...ReturnType<typeof Type.Literal>[],
          ],
          options,
        ),
      );
    case 'number':
      return Type.Optional(Type.Number({ ...options, minimum: spec.minimum, maximum: spec.maximum }));
    case 'integer':
      return Type.Optional(Type.Integer({ ...options, minimum: spec.minimum, maximum: spec.maximum }));
    case 'boolean':
      return Type.Optional(Type.Boolean(options));
    default:
      return Type.Optional(Type.String(options));
  }
}

function parseOptions(
  args: Record<string, unknown>,
  capabilities: ImageModelCapabilities | null,
): { value: GenerateImageOptions } | { error: string } {
  const options: GenerateImageOptions = {};
  const names = Object.keys(args).filter((name) => name !== 'prompt' && name !== 'filename' && name !== 'publish');
  for (const rawName of names) {
    const value = args[rawName];
    if (value === undefined) continue;
    const name = rawName as ImageParameterName;
    const spec = capabilities?.parameters[name];
    if (!spec) return { error: `当前图片模型不支持参数：${rawName}` };
    if (spec.type === 'enum' && (typeof value !== 'string' || !spec.values?.includes(value))) {
      return { error: `参数 ${rawName} 的值不受支持` };
    }
    if (spec.type === 'string' && typeof value !== 'string') return { error: `参数 ${rawName} 必须是字符串` };
    if (spec.type === 'string' && spec.format === 'gpt-image-size') {
      const sizeError = validateGptImageSize(value as string);
      if (sizeError) return { error: sizeError };
    }
    if (spec.type === 'string' && spec.format === 'dashscope-image-size') {
      const sizeError = validateDashscopeImageSize(value as string);
      if (sizeError) return { error: sizeError };
    }
    if (spec.type === 'boolean' && typeof value !== 'boolean') return { error: `参数 ${rawName} 必须是布尔值` };
    if ((spec.type === 'number' || spec.type === 'integer') && typeof value !== 'number') {
      return { error: `参数 ${rawName} 必须是数字` };
    }
    if (spec.type === 'integer' && !Number.isInteger(value)) return { error: `参数 ${rawName} 必须是整数` };
    if (
      typeof value === 'number' &&
      ((spec.minimum !== undefined && value < spec.minimum) || (spec.maximum !== undefined && value > spec.maximum))
    ) {
      return { error: `参数 ${rawName} 超出允许范围` };
    }
    options[name] = value as GenerateImageOptions[ImageParameterName];
  }

  const outputFormat = typeof options.output_format === 'string' ? options.output_format : undefined;
  if ((options.frame_count !== undefined || options.frame_duration_ms !== undefined) && outputFormat !== 'gif') {
    return {
      error: '参数 frame_count 和 frame_duration_ms 仅支持在 output_format 为 "gif" 时使用，请设置 output_format: "gif"',
    };
  }
  if (options.background === 'transparent' && (outputFormat === 'jpeg' || outputFormat === 'gif')) {
    return {
      error: `透明背景（background: "transparent"）不支持 ${outputFormat} 输出格式，请改用 "png"、"webp" 或 "svg"`,
    };
  }

  return { value: options };
}

/** Allows safe workspace-relative subdirectories while blocking traversal and absolute paths. */
function sanitizeRelativeImagePath(
  filename: string | undefined,
  fallbackExtension: ImageExt,
): { path: string } | { error: string } {
  if (!filename || !filename.trim()) {
    return { path: `image-${Date.now()}.${fallbackExtension}` };
  }
  const raw = filename.trim();
  if (path.isAbsolute(raw) || raw.startsWith('~') || raw.startsWith('/') || /^[A-Za-z]:/.test(raw)) {
    return { error: `输出路径必须使用工作区相对路径：${raw}` };
  }
  const normalized = raw.replace(/\\/g, '/').replace(/^\.\//, '');
  const segments = normalized.split('/').filter(Boolean);
  if (segments.length === 0 || segments.some((seg) => seg === '..' || seg === '.')) {
    return { error: `输出路径包含非法路径段：${raw}` };
  }
  const safeSegments = segments.map((seg) => seg.replace(/[^\w.-]+/g, '_'));
  if (safeSegments.some((seg) => !seg || seg === '.' || seg === '..')) {
    return { error: `输出路径包含非法文件名：${raw}` };
  }
  const last = safeSegments[safeSegments.length - 1]!;
  if (!/\.(png|jpe?g|webp|gif|svg)$/i.test(last)) {
    safeSegments[safeSegments.length - 1] = `${last}.${fallbackExtension}`;
  }
  return { path: safeSegments.join('/') };
}

function alignExtensionWithActualMime(
  relPath: string,
  mimeType: string | undefined,
  actualExt: ImageExt,
): string {
  if (mimeType !== 'image/gif' && mimeType !== 'image/svg+xml') return relPath;
  const currentExt = path.posix.extname(relPath).toLowerCase();
  if (currentExt === `.${actualExt}`) return relPath;
  return `${relPath.slice(0, relPath.length - currentExt.length)}.${actualExt}`;
}

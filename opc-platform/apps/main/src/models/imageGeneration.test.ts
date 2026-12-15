import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { generateImage } from './imageGeneration';

// 1×1 transparent PNG.
const PNG_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';
// Minimal GIF89a header + trailer.
const GIF_BASE64 = Buffer.from('GIF89a\x01\x00\x01\x00\x00\x00\x00;', 'latin1').toString('base64');
// Minimal SVG document.
const SVG_BASE64 = Buffer.from(
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16"><circle cx="8" cy="8" r="6"/></svg>',
  'utf8',
).toString('base64');

let server: http.Server;
let baseUrl = '';
let lastBody: unknown = null;
let lastHeaders: http.IncomingHttpHeaders = {};
let lastPath = '';
type Mode =
  | 'b64'
  | 'gif-b64'
  | 'svg-b64'
  | 'url'
  | 'http500'
  | 'garbage'
  | 'chat-ok'
  | 'chat-text'
  | 'gemini-ok'
  | 'gemini-text';

let mode: Mode = 'b64';

beforeAll(async () => {
  server = http.createServer((request, response) => {
    if (request.url?.endsWith('/image.png')) {
      response
        .writeHead(200, { 'content-type': 'image/png' })
        .end(Buffer.from(PNG_BASE64, 'base64'));
      return;
    }

    lastPath = request.url ?? '';
    lastHeaders = request.headers;

    let body = '';
    request.on('data', (chunk) => (body += chunk));
    request.on('end', () => {
      try {
        lastBody = JSON.parse(body) as unknown;
      } catch {
        lastBody = body;
      }

      if (request.url === '/v1/images/generations' || request.url === '/api/v3/images/generations') {
        if (mode === 'http500') {
          response.writeHead(500, { 'content-type': 'text/plain' }).end('boom');
          return;
        }
        if (mode === 'garbage') {
          response.writeHead(200, { 'content-type': 'text/plain' }).end('not json');
          return;
        }
        const payload =
          mode === 'url'
            ? { data: [{ url: `${baseUrl}/image.png` }] }
            : mode === 'gif-b64'
              ? { output_format: 'gif', data: [{ b64_json: GIF_BASE64 }] }
              : mode === 'svg-b64'
                ? { output_format: 'svg', data: [{ b64_json: SVG_BASE64 }] }
                : { data: [{ b64_json: PNG_BASE64 }] };
        response.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(payload));
        return;
      }

      if (request.url === '/api/v1/services/aigc/multimodal-generation/generation') {
        const payload =
          mode === 'chat-text'
            ? {
                code: 'InvalidParameter',
                message: 'invalid size',
                output: { choices: [{ message: { content: [{ text: 'refused' }] } }] },
              }
            : mode === 'url'
              ? {
                  output: {
                    choices: [{ message: { content: [{ image: `${baseUrl}/image.png` }] } }],
                  },
                }
              : {
                  output: {
                    choices: [
                      {
                        message: {
                          content: [{ image: `data:image/png;base64,${PNG_BASE64}` }],
                        },
                      },
                    ],
                  },
                };
        response.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(payload));
        return;
      }

      if (request.url === '/v1/chat/completions') {
        const payload =
          mode === 'chat-text'
            ? { choices: [{ message: { content: 'I cannot draw that.' } }] }
            : {
                choices: [
                  {
                    message: {
                      images: [{ image_url: { url: `data:image/png;base64,${PNG_BASE64}` } }],
                    },
                  },
                ],
              };
        response.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(payload));
        return;
      }

      if (request.url?.includes(':generateContent')) {
        const payload =
          mode === 'gemini-text'
            ? { candidates: [{ content: { parts: [{ text: 'blocked by policy' }] } }] }
            : {
                candidates: [
                  {
                    content: {
                      parts: [{ inlineData: { mimeType: 'image/png', data: PNG_BASE64 } }],
                    },
                  },
                ],
              };
        response.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(payload));
        return;
      }

      response.writeHead(404).end();
    });
  });

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  baseUrl = `http://127.0.0.1:${port}/v1`;
});

afterAll(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

describe('generateImage · openai-images', () => {
  it('posts an OpenAI-compatible payload and decodes b64_json', async () => {
    mode = 'b64';
    const result = await generateImage({
      baseUrl,
      apiKey: 'test-key',
      model: 'gpt-image-1',
      prompt: 'a red cube',
      protocol: 'openai-images',
      options: { size: '1536x1024', quality: 'high', style: 'natural' },
    });

    expect(lastPath).toBe('/v1/images/generations');
    expect(lastBody).toMatchObject({
      model: 'gpt-image-1',
      prompt: 'a red cube',
      n: 1,
      size: '1536x1024',
      quality: 'high',
      style: 'natural',
    });
    // gpt-image-* rejects response_format; DALL·E-style URLs are still handled.
    expect(lastBody).not.toHaveProperty('response_format');
    expect(result.bytes.subarray(0, 8)).toEqual(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
    expect(result.mimeType).toBe('image/png');
  });

  it('downloads the image when the provider returns a url instead', async () => {
    mode = 'url';
    const result = await generateImage({ baseUrl, apiKey: 'k', model: 'm', prompt: 'p' });
    expect(result.bytes.byteLength).toBeGreaterThan(0);
    expect(result.mimeType).toBe('image/png');
  });

  it('surfaces HTTP errors with the response body', async () => {
    mode = 'http500';
    await expect(generateImage({ baseUrl, apiKey: 'k', model: 'm', prompt: 'p' })).rejects.toThrow(
      /HTTP 500: boom/,
    );
  });

  it('rejects a non-JSON response instead of returning empty bytes', async () => {
    mode = 'garbage';
    await expect(generateImage({ baseUrl, apiKey: 'k', model: 'm', prompt: 'p' })).rejects.toThrow(
      /不是 JSON/,
    );
  });

  it('forwards GPT Image 2.6 GIF parameters, defaults size to auto, and sniffs image/gif bytes', async () => {
    mode = 'gif-b64';
    const result = await generateImage({
      baseUrl,
      apiKey: 'k',
      model: 'gpt-image-2.6-flare',
      prompt: 'an orange cat waving gently',
      protocol: 'openai-images',
      options: {
        output_format: 'gif',
        frame_count: 12,
        frame_duration_ms: 156,
        complexity: 'high',
        quality: 'xhigh',
      },
    });

    expect(lastBody).toMatchObject({
      model: 'gpt-image-2.6-flare',
      size: 'auto',
      output_format: 'gif',
      frame_count: 12,
      frame_duration_ms: 160,
      complexity: 'high',
      quality: 'xhigh',
    });
    expect(result.mimeType).toBe('image/gif');
    expect(result.bytes.subarray(0, 6).toString('ascii')).toBe('GIF89a');
  });

  it('supports SVG output on GPT Image 2.6 and strips GIF-only params when output_format is not gif', async () => {
    mode = 'svg-b64';
    const result = await generateImage({
      baseUrl,
      apiKey: 'k',
      model: 'gpt-image-2.6-sunburst',
      prompt: 'minimal geometric sun mark',
      protocol: 'openai-images',
      options: {
        output_format: 'svg',
        complexity: 'low',
        frame_count: 8,
        frame_duration_ms: 200,
      },
    });

    expect(lastBody).toMatchObject({
      model: 'gpt-image-2.6-sunburst',
      size: 'auto',
      output_format: 'svg',
      complexity: 'low',
    });
    expect(lastBody).not.toHaveProperty('frame_count');
    expect(lastBody).not.toHaveProperty('frame_duration_ms');
    expect(result.mimeType).toBe('image/svg+xml');
    expect(result.bytes.toString('utf8')).toContain('<svg');
  });
});

describe('generateImage · openrouter-images', () => {
  it('uses chat completions with the image modality', async () => {
    mode = 'chat-ok';
    const result = await generateImage({
      baseUrl,
      apiKey: 'or-key',
      model: 'google/gemini-2.5-flash-image',
      prompt: 'a blue circle',
      protocol: 'openrouter-images',
    });

    expect(lastPath).toBe('/v1/chat/completions');
    expect(lastHeaders.authorization).toBe('Bearer or-key');
    expect(lastBody).toMatchObject({
      model: 'google/gemini-2.5-flash-image',
      modalities: ['image', 'text'],
    });
    expect(result.bytes.byteLength).toBeGreaterThan(0);
    expect(result.mimeType).toBe('image/png');
  });

  it('routes openrouter-chat-images through the OpenRouter chat completions path', async () => {
    mode = 'chat-ok';
    const result = await generateImage({
      baseUrl,
      apiKey: 'or-key',
      model: 'google/gemini-nano-banana-3',
      prompt: 'a golden banana',
      protocol: 'openrouter-chat-images',
    });

    expect(lastPath).toBe('/v1/chat/completions');
    expect(lastBody).toMatchObject({
      model: 'google/gemini-nano-banana-3',
      modalities: ['image', 'text'],
    });
    expect(result.bytes.byteLength).toBeGreaterThan(0);
  });

  it('reports a text-only refusal instead of returning empty bytes', async () => {
    mode = 'chat-text';
    await expect(
      generateImage({ baseUrl, apiKey: 'k', model: 'm', prompt: 'p', protocol: 'openrouter-images' }),
    ).rejects.toThrow(/I cannot draw that/);
  });
});

describe('generateImage · google-images', () => {
  it('calls Gemini generateContent with the model in the path', async () => {
    mode = 'gemini-ok';
    const result = await generateImage({
      baseUrl,
      apiKey: 'gem-key',
      model: 'gemini-2.5-flash-image',
      prompt: 'a green triangle',
      protocol: 'google-images',
    });

    expect(lastPath).toBe('/v1/models/gemini-2.5-flash-image:generateContent');
    expect(lastHeaders['x-goog-api-key']).toBe('gem-key');
    expect(lastBody).toMatchObject({
      contents: [{ role: 'user', parts: [{ text: 'a green triangle' }] }],
      generationConfig: { responseModalities: ['TEXT', 'IMAGE'] },
    });
    expect(result.bytes.byteLength).toBeGreaterThan(0);
    expect(result.mimeType).toBe('image/png');
  });

  it('reports a blocked prompt instead of returning empty bytes', async () => {
    mode = 'gemini-text';
    await expect(
      generateImage({ baseUrl, apiKey: 'k', model: 'm', prompt: 'p', protocol: 'google-images' }),
    ).rejects.toThrow(/blocked by policy/);
  });
});

describe('generateImage · volcengine-ark-images', () => {
  it('posts Seedream payload to Ark /images/generations with 2K default and watermark=false', async () => {
    mode = 'url';
    const arkBase = baseUrl.replace(/\/v1$/, '/api/v3');
    const result = await generateImage({
      baseUrl: arkBase,
      apiKey: 'ark-key',
      model: 'doubao-seedream-5-5-261028',
      prompt: 'a transparent sticker',
      protocol: 'volcengine-ark-images',
      options: { background: 'transparent' },
    });

    expect(lastPath).toBe('/api/v3/images/generations');
    expect(lastHeaders.authorization).toBe('Bearer ark-key');
    expect(lastBody).toEqual({
      model: 'doubao-seedream-5-5-261028',
      prompt: 'a transparent sticker',
      size: '2K',
      watermark: false,
      output_format: 'png',
      background: 'transparent',
    });
    expect(result.bytes.byteLength).toBeGreaterThan(0);
    expect(result.mimeType).toBe('image/png');
  });

  it('defaults Seedream 3.0 to 1024x1024 and preserves explicit size', async () => {
    mode = 'b64';
    const arkBase = baseUrl.replace(/\/v1$/, '/api/v3');
    await generateImage({
      baseUrl: arkBase,
      apiKey: 'ark-key',
      model: 'doubao-seedream-3-0-t2i-250415',
      prompt: 'a portrait',
      protocol: 'volcengine-ark-images',
    });
    expect(lastBody).toMatchObject({ size: '1024x1024', watermark: false });

    await generateImage({
      baseUrl: arkBase,
      apiKey: 'ark-key',
      model: 'doubao-seedream-4-5-251128',
      prompt: 'a skyline',
      protocol: 'volcengine-ark-images',
      options: { size: '2560x1440' },
    });
    expect(lastBody).toMatchObject({ size: '2560x1440', watermark: false });
    expect(lastBody).not.toHaveProperty('output_format');
  });
});

describe('generateImage · dashscope-images', () => {
  it('calls Bailian multimodal-generation endpoint, normalizes size, and downloads output.choices image', async () => {
    mode = 'url';
    const dashBase = baseUrl.replace(/\/v1$/, '/api/v1');
    const result = await generateImage({
      baseUrl: dashBase,
      apiKey: 'dash-key',
      model: 'qwen-image-3.0-pro',
      prompt: 'cyberpunk poster',
      protocol: 'dashscope-images',
      options: { size: '1664x928', negative_prompt: 'blurry', seed: 42 },
    });

    expect(lastPath).toBe('/api/v1/services/aigc/multimodal-generation/generation');
    expect(lastHeaders.authorization).toBe('Bearer dash-key');
    expect(lastBody).toEqual({
      model: 'qwen-image-3.0-pro',
      input: { messages: [{ role: 'user', content: [{ text: 'cyberpunk poster' }] }] },
      parameters: {
        n: 1,
        watermark: false,
        size: '1664*928',
        negative_prompt: 'blurry',
        seed: 42,
      },
    });
    expect(result.bytes.byteLength).toBeGreaterThan(0);
    expect(result.mimeType).toBe('image/png');
  });

  it('normalizes compatible-mode baseUrl and omits size when set to auto', async () => {
    mode = 'b64';
    const compatBase = baseUrl.replace(/\/v1$/, '/compatible-mode/v1');
    const result = await generateImage({
      baseUrl: compatBase,
      apiKey: 'dash-key',
      model: 'qwen-image-2.1-turbo',
      prompt: 'neon city',
      protocol: 'dashscope-images',
      options: { size: 'auto' },
    });

    expect(lastPath).toBe('/api/v1/services/aigc/multimodal-generation/generation');
    expect(lastBody).toMatchObject({ parameters: { n: 1, watermark: false } });
    expect((lastBody as { parameters: Record<string, unknown> }).parameters).not.toHaveProperty('size');
    expect(result.mimeType).toBe('image/png');
  });

  it('surfaces DashScope error code and message when no image is returned', async () => {
    mode = 'chat-text';
    const dashBase = baseUrl.replace(/\/v1$/, '/api/v1');
    await expect(
      generateImage({
        baseUrl: dashBase,
        apiKey: 'dash-key',
        model: 'qwen-image-3.0',
        prompt: 'test',
        protocol: 'dashscope-images',
      }),
    ).rejects.toThrow(/InvalidParameter: invalid size/);
  });
});

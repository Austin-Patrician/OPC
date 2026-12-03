import { describe, expect, it } from 'vitest';
import {
  buildKlingAuthHeader,
  extractNewApiFailureReason,
  extractNewApiVideoUrl,
  extractOpenRouterDownloadCandidates,
  generateVideo,
  inferVideoProtocol,
  isMeaiccBaseUrl,
  resolveOpenAiVideoSize,
  shouldAttachAuthHeaders,
  VideoGenerationError,
} from './videoGeneration';
import type { NetworkClient } from '../network/networkClient';

interface MockStep {
  match: (url: string, init?: RequestInit) => boolean;
  handle: (url: string, init?: RequestInit) => Response;
}

function mockNetwork(steps: MockStep[]): {
  network: NetworkClient;
  calls: Array<{ url: string; method: string; headers: Record<string, string>; body?: string; rawBody?: RequestInit['body'] }>;
} {
  const calls: Array<{ url: string; method: string; headers: Record<string, string>; body?: string; rawBody?: RequestInit['body'] }> = [];
  let cursor = 0;

  const network: NetworkClient = {
    childEnv: (base = process.env) => ({ ...base }),
    fetch: async (input, init) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      const method = (init?.method ?? 'GET').toUpperCase();
      const rawHeaders = (init?.headers ?? {}) as Record<string, string>;
      const headers = Object.fromEntries(
        Object.entries(rawHeaders).map(([k, v]) => [k.toLowerCase(), v]),
      );
      const body = typeof init?.body === 'string' ? init.body : undefined;
      calls.push({ url, method, headers, body, rawBody: init?.body });

      const step = steps[cursor];
      if (!step || !step.match(url, init)) {
        throw new Error(`Unexpected network call #${cursor}: ${method} ${url}`);
      }
      cursor += 1;
      return step.handle(url, init);
    },
  };

  return { network, calls };
}

const jsonResponse = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), {
    status,
    headers: { 'content-type': 'application/json' },
  });

const mp4Response = (bytes: number[] = [0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70]) =>
  new Response(new Uint8Array(bytes), {
    status: 200,
    headers: { 'content-type': 'video/mp4' },
  });

describe('generateVideo multi-protocol engine', () => {
  it('supports fal-queue with I2V start/end frames, polling, and download', async () => {
    const { network, calls } = mockNetwork([
      {
        match: (url, init) => url === 'https://queue.fal.run/fal-ai/kling-video/v3/pro/image-to-video' && init?.method === 'POST',
        handle: () =>
          jsonResponse({
            request_id: 'req-123',
            status_url: 'https://queue.fal.run/fal-ai/kling-video/requests/req-123/status',
            response_url: 'https://queue.fal.run/fal-ai/kling-video/requests/req-123',
          }),
      },
      {
        match: (url) => url.endsWith('/status'),
        handle: () => jsonResponse({ status: 'IN_PROGRESS' }),
      },
      {
        match: (url) => url.endsWith('/status'),
        handle: () => jsonResponse({ status: 'COMPLETED' }),
      },
      {
        match: (url) => url.endsWith('/requests/req-123'),
        handle: () => jsonResponse({ video: { url: 'https://cdn.fal.media/out.mp4' } }),
      },
      {
        match: (url) => url === 'https://cdn.fal.media/out.mp4',
        handle: () => mp4Response([1, 2, 3, 4]),
      },
    ]);

    const result = await generateVideo(
      {
        baseUrl: 'https://queue.fal.run',
        apiKey: 'fal-secret',
        providerId: 'fal',
        protocol: 'fal-queue',
        model: 'fal-ai/kling-video/v3/pro/image-to-video',
        prompt: 'Slow dolly in',
        duration: 5,
        aspectRatio: '16:9',
        startImage: { bytes: new Uint8Array([9, 8]), mimeType: 'image/png' },
        endImage: { bytes: new Uint8Array([7, 6]), mimeType: 'image/jpeg' },
        pollIntervalMs: 1,
      },
      network,
    );

    expect(Array.from(result.bytes)).toEqual([1, 2, 3, 4]);
    expect(result.mimeType).toBe('video/mp4');
    expect(calls[0]?.headers.authorization).toBe('Key fal-secret');
    const submitted = JSON.parse(calls[0]!.body!) as Record<string, unknown>;
    expect(submitted.image_url).toBe('data:image/png;base64,CQg=');
    expect(submitted.tail_image_url).toBe('data:image/jpeg;base64,BwY=');
  });

  it('supports volcengine-ark-video Seedance first/last frames and status polling', async () => {
    const { network, calls } = mockNetwork([
      {
        match: (url, init) => url === 'https://ark.cn-beijing.volces.com/api/v3/contents/generations/tasks' && init?.method === 'POST',
        handle: () => jsonResponse({ id: 'ark-task-1' }),
      },
      {
        match: (url) => url.endsWith('/contents/generations/tasks/ark-task-1'),
        handle: () => jsonResponse({ status: 'running' }),
      },
      {
        match: (url) => url.endsWith('/contents/generations/tasks/ark-task-1'),
        handle: () =>
          jsonResponse({
            status: 'succeeded',
            duration: 5,
            content: { video_url: 'https://tos.volces.com/seedance.mp4' },
          }),
      },
      {
        match: (url) => url === 'https://tos.volces.com/seedance.mp4',
        handle: () => mp4Response([5, 6, 7]),
      },
    ]);

    const result = await generateVideo(
      {
        baseUrl: 'https://ark.cn-beijing.volces.com/api/v3',
        apiKey: 'ark-token',
        providerId: 'volcengine-ark',
        protocol: 'volcengine-ark-video',
        model: 'doubao-seedance-2-5-260628',
        prompt: 'Camera pans right',
        startImage: { bytes: new Uint8Array([1, 2]), mimeType: 'image/png' },
        pollIntervalMs: 1,
      },
      network,
    );

    expect(Array.from(result.bytes)).toEqual([5, 6, 7]);
    expect(result.durationSeconds).toBe(5);
    const submitted = JSON.parse(calls[0]!.body!) as { content: Array<{ role?: string }> };
    expect(submitted.content[1]?.role).toBe('first_frame');
  });

  it('supports kling-video both with AccessKey:SecretKey JWT signing and Bearer tokens', async () => {
    const authHeader = buildKlingAuthHeader('ak123:sk456');
    expect(authHeader.startsWith('Bearer ')).toBe(true);
    expect(authHeader.slice(7).split('.')).toHaveLength(3);
    expect(buildKlingAuthHeader('relay-bearer-token')).toBe('Bearer relay-bearer-token');

    const { network, calls } = mockNetwork([
      {
        match: (url, init) => url === 'https://api.klingai.com/v1/videos/text2video' && init?.method === 'POST',
        handle: () => jsonResponse({ code: 0, data: { task_id: 'kl-9' } }),
      },
      {
        match: (url) => url === 'https://api.klingai.com/v1/videos/text2video/kl-9',
        handle: () =>
          jsonResponse({
            code: 0,
            data: {
              task_status: 'succeed',
              task_result: { videos: [{ url: 'https://cdn.klingai.com/kl-9.mp4', duration: '5' }] },
            },
          }),
      },
      {
        match: (url) => url === 'https://cdn.klingai.com/kl-9.mp4',
        handle: () => mp4Response([10, 20]),
      },
    ]);

    const result = await generateVideo(
      {
        baseUrl: 'https://api.klingai.com',
        apiKey: 'ak123:sk456',
        providerId: 'kling',
        protocol: 'kling-video',
        model: 'kling-3.0',
        prompt: 'Rain on neon street',
        generateAudio: true,
        pollIntervalMs: 1,
      },
      network,
    );

    expect(Array.from(result.bytes)).toEqual([10, 20]);
    expect(result.durationSeconds).toBe(5);
    expect(calls[0]?.headers.authorization?.startsWith('Bearer ')).toBe(true);
  });

  it('supports minimax-video submit, query polling, files/retrieve, and download', async () => {
    const { network } = mockNetwork([
      {
        match: (url, init) => url === 'https://api.minimaxi.com/v1/video_generation' && init?.method === 'POST',
        handle: () => jsonResponse({ task_id: 'mm-1', base_resp: { status_code: 0 } }),
      },
      {
        match: (url) => url === 'https://api.minimaxi.com/v1/query/video_generation?task_id=mm-1',
        handle: () => jsonResponse({ status: 'Processing', base_resp: { status_code: 0 } }),
      },
      {
        match: (url) => url === 'https://api.minimaxi.com/v1/query/video_generation?task_id=mm-1',
        handle: () => jsonResponse({ status: 'Success', file_id: 'file-77', base_resp: { status_code: 0 } }),
      },
      {
        match: (url) => url === 'https://api.minimaxi.com/v1/files/retrieve?file_id=file-77',
        handle: () => jsonResponse({ file: { download_url: 'https://cdn.minimaxi.com/mm-1.mp4' }, base_resp: { status_code: 0 } }),
      },
      {
        match: (url) => url === 'https://cdn.minimaxi.com/mm-1.mp4',
        handle: () => mp4Response([3, 4, 5]),
      },
    ]);

    const result = await generateVideo(
      {
        baseUrl: 'https://api.minimaxi.com/v1',
        apiKey: 'mm-key',
        providerId: 'minimax',
        protocol: 'minimax-video',
        model: 'MiniMax-H3',
        prompt: 'Cat leaps onto windowsill',
        pollIntervalMs: 1,
      },
      network,
    );

    expect(Array.from(result.bytes)).toEqual([3, 4, 5]);
  });

  it('supports google-veo predictLongRunning and authenticated URI download', async () => {
    const { network, calls } = mockNetwork([
      {
        match: (url, init) =>
          url === 'https://generativelanguage.googleapis.com/v1beta/models/veo-3.1-generate-001:predictLongRunning' &&
          init?.method === 'POST',
        handle: () => jsonResponse({ name: 'operations/veo-op-1', done: false }),
      },
      {
        match: (url) => url === 'https://generativelanguage.googleapis.com/v1beta/operations/veo-op-1',
        handle: () =>
          jsonResponse({
            name: 'operations/veo-op-1',
            done: true,
            response: {
              generateVideoResponse: {
                generatedSamples: [{ video: { uri: 'https://generativelanguage.googleapis.com/v1beta/files/v1:download' } }],
              },
            },
          }),
      },
      {
        match: (url) => url === 'https://generativelanguage.googleapis.com/v1beta/files/v1:download',
        handle: () => mp4Response([9, 9]),
      },
    ]);

    const result = await generateVideo(
      {
        baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
        apiKey: 'goog-key',
        providerId: 'google',
        protocol: 'google-veo',
        model: 'veo-3.1-generate-001',
        prompt: 'Ocean waves at golden hour',
        duration: 6,
        pollIntervalMs: 1,
      },
      network,
    );

    expect(Array.from(result.bytes)).toEqual([9, 9]);
    expect(calls[2]?.headers['x-goog-api-key']).toBe('goog-key');
  });

  it('supports openai-videos gateway and /content download fallback', async () => {
    const { network } = mockNetwork([
      {
        match: (url, init) => url === 'https://relay.example.com/v1/videos' && init?.method === 'POST',
        handle: () => jsonResponse({ id: 'vid-88', status: 'queued' }),
      },
      {
        match: (url) => url === 'https://relay.example.com/v1/videos/vid-88',
        handle: () => jsonResponse({ id: 'vid-88', status: 'completed' }),
      },
      {
        match: (url) => url === 'https://relay.example.com/v1/videos/vid-88/content',
        handle: () => mp4Response([42, 43]),
      },
    ]);

    const result = await generateVideo(
      {
        baseUrl: 'https://relay.example.com/v1',
        apiKey: 'relay-key',
        providerId: 'openai-video',
        protocol: 'openai-videos',
        model: 'sora-2',
        prompt: 'Drone flyover',
        duration: 8,
        pollIntervalMs: 1,
      },
      network,
    );

    expect(Array.from(result.bytes)).toEqual([42, 43]);
  });

  it('aborts cleanly when signal is triggered during polling', async () => {
    const controller = new AbortController();
    const { network } = mockNetwork([
      {
        match: () => true,
        handle: () => {
          setTimeout(() => controller.abort(), 5);
          return jsonResponse({ id: 'vid-abort', status: 'queued' });
        },
      },
      {
        match: () => true,
        handle: () => jsonResponse({ id: 'vid-abort', status: 'in_progress' }),
      },
    ]);

    await expect(
      generateVideo(
        {
          baseUrl: 'https://relay.example.com/v1',
          apiKey: 'relay-key',
          providerId: 'openai-video',
          protocol: 'openai-videos',
          model: 'sora-2',
          prompt: 'Abort test',
          signal: controller.signal,
          pollIntervalMs: 500,
        },
        network,
      ),
    ).rejects.toThrow(/取消/);
  });

  it('sends strict OpenAI /v1/videos multipart input_reference for I2V and standard size mapping', async () => {
    expect(resolveOpenAiVideoSize('16:9', '720p')).toBe('1280x720');
    expect(resolveOpenAiVideoSize('9:16', '1080p')).toBe('1080x1920');
    expect(inferVideoProtocol('openrouter')).toBe('openrouter-videos');
    expect(inferVideoProtocol('new-api-video')).toBe('new-api-videos');
    expect(inferVideoProtocol('openai-video')).toBe('openai-videos');

    const { network, calls } = mockNetwork([
      {
        match: (url, init) => url === 'https://api.openai.com/v1/videos' && init?.method === 'POST',
        handle: () => jsonResponse({ id: 'sora_1', object: 'video', status: 'queued' }),
      },
      {
        match: (url) => url === 'https://api.openai.com/v1/videos/sora_1',
        handle: () => jsonResponse({ id: 'sora_1', object: 'video', status: 'completed', seconds: '8' }),
      },
      {
        match: (url) => url === 'https://api.openai.com/v1/videos/sora_1/content',
        handle: () => mp4Response([10, 11, 12]),
      },
    ]);

    const result = await generateVideo(
      {
        baseUrl: 'https://api.openai.com/v1',
        apiKey: 'sk-openai',
        providerId: 'openai-video',
        protocol: 'openai-videos',
        model: 'sora-2',
        prompt: 'Drone over snow peaks',
        startImage: { bytes: new Uint8Array([0x89, 0x50, 0x4e, 0x47]), mimeType: 'image/png' },
        duration: 8,
        aspectRatio: '16:9',
        resolution: '720p',
        pollIntervalMs: 1,
      },
      network,
    );

    expect(Array.from(result.bytes)).toEqual([10, 11, 12]);
    expect(result.durationSeconds).toBe(8);
    expect(calls[0]?.rawBody).toBeInstanceOf(FormData);
    const form = calls[0]!.rawBody as FormData;
    expect(form.get('model')).toBe('sora-2');
    expect(form.get('seconds')).toBe('8');
    expect(form.get('size')).toBe('1280x720');
    expect(form.get('input_reference')).toBeInstanceOf(Blob);
    expect(calls[0]?.headers['content-type']).toBeUndefined();
    expect(calls[2]?.headers.authorization).toBe('Bearer sk-openai');
  });

  it('supports openrouter-videos frame_images, polling_url, unauthenticated urls[], and unsigned_urls[] fallback', async () => {
    const signedUrl = 'https://storage.openrouter.ai/signed/vid.mp4?signature=abc';
    const unsignedUrl = 'https://openrouter.ai/api/v1/videos/or-1/content';
    const { network, calls } = mockNetwork([
      {
        match: (url, init) => url === 'https://openrouter.ai/api/v1/videos' && init?.method === 'POST',
        handle: () =>
          jsonResponse(
            {
              id: 'or-1',
              status: 'processing',
              polling_url: 'https://openrouter.ai/api/v1/videos/or-1?region=us',
            },
            202,
          ),
      },
      {
        match: (url) => url === 'https://openrouter.ai/api/v1/videos/or-1?region=us',
        handle: () => jsonResponse({ id: 'or-1', status: 'processing' }),
      },
      {
        match: (url) => url === 'https://openrouter.ai/api/v1/videos/or-1?region=us',
        handle: () =>
          jsonResponse({
            id: 'or-1',
            status: 'completed',
            duration: 10,
            urls: [signedUrl],
            unsigned_urls: [unsignedUrl],
          }),
      },
      {
        match: (url) => url === signedUrl,
        handle: () => new Response('expired', { status: 410 }),
      },
      {
        match: (url) => url === unsignedUrl,
        handle: () => mp4Response([21, 22, 23]),
      },
    ]);

    const result = await generateVideo(
      {
        baseUrl: 'https://openrouter.ai/api/v1',
        apiKey: 'sk-or-v1-key',
        providerId: 'openrouter',
        protocol: 'openrouter-videos',
        model: 'bytedance/seedance-2.5',
        prompt: 'Dawn to dusk courtyard',
        startImage: { bytes: new Uint8Array([1, 2]), mimeType: 'image/png' },
        endImage: { bytes: new Uint8Array([3, 4]), mimeType: 'image/jpeg' },
        duration: 10,
        aspectRatio: '16:9',
        resolution: '720p',
        generateAudio: true,
        pollIntervalMs: 1,
      },
      network,
    );

    expect(Array.from(result.bytes)).toEqual([21, 22, 23]);
    expect(result.durationSeconds).toBe(10);
    const submitted = JSON.parse(calls[0]!.body!) as {
      model: string;
      duration: number;
      aspect_ratio: string;
      resolution: string;
      generate_audio: boolean;
      frame_images: Array<{ frame_type: string; image_url: { url: string } }>;
    };
    expect(submitted.duration).toBe(10);
    expect(submitted.aspect_ratio).toBe('16:9');
    expect(submitted.resolution).toBe('720p');
    expect(submitted.generate_audio).toBe(true);
    expect(submitted.frame_images).toEqual([
      { frame_type: 'first_frame', image_url: { url: 'data:image/png;base64,AQI=' } },
      { frame_type: 'last_frame', image_url: { url: 'data:image/jpeg;base64,AwQ=' } },
    ]);
    // Signed storage URL is fetched without Bearer auth; unsigned /content fallback carries Bearer auth.
    expect(calls[3]?.headers.authorization).toBeUndefined();
    expect(calls[4]?.headers.authorization).toBe('Bearer sk-or-v1-key');
    expect(
      extractOpenRouterDownloadCandidates(
        { urls: [signedUrl], unsigned_urls: [unsignedUrl] },
        'https://openrouter.ai/api/v1',
        'or-1',
      ),
    ).toEqual([signedUrl, unsignedUrl]);
  });

  it('extracts CDN URL from non-standard object/result_url fields under new-api-videos and omits Authorization cross-origin', async () => {
    const cdnUrl = 'https://plcdn.meaicc.com/ssp/task_abc123/artifacts/video/content';
    const { network, calls } = mockNetwork([
      {
        match: (url, init) => url === 'https://api.meaicc.com/v1/videos' && init?.method === 'POST',
        handle: () => jsonResponse({ id: 'task_abc123', status: 'queued', object: 'video' }),
      },
      {
        match: (url) => url === 'https://api.meaicc.com/v1/videos/task_abc123',
        handle: () =>
          jsonResponse({
            id: 'task_abc123',
            status: 'SUCCEEDED',
            seconds: 5,
            object: cdnUrl,
          }),
      },
      {
        match: (url) => url === cdnUrl,
        handle: () => mp4Response([7, 8, 9]),
      },
    ]);

    const result = await generateVideo(
      {
        baseUrl: 'https://api.meaicc.com/v1',
        apiKey: 'sk-secret-key',
        providerId: 'custom-meaicc',
        protocol: 'new-api-videos',
        model: 'cc-sd2-mini-480',
        prompt: '1980s rural China courtyard',
        pollIntervalMs: 1,
      },
      network,
    );

    expect(Array.from(result.bytes)).toEqual([7, 8, 9]);
    expect(result.durationSeconds).toBe(5);
    expect(result.taskId).toBe('task_abc123');
    expect(calls[2]?.url).toBe(cdnUrl);
    expect(calls[2]?.headers.authorization).toBeUndefined();
  });

  it('strips Authorization header when same-origin /content redirects to presigned object storage', async () => {
    const presigned =
      'https://tos-cn-beijing.volces.com/bucket/out.mp4?X-Tos-Algorithm=TOS4-HMAC-SHA256&X-Tos-Signature=deadbeef';
    const { network, calls } = mockNetwork([
      {
        match: (url, init) => url === 'https://relay.example.com/v1/videos' && init?.method === 'POST',
        handle: () => jsonResponse({ id: 'vid-redir', status: 'queued' }),
      },
      {
        match: (url) => url === 'https://relay.example.com/v1/videos/vid-redir',
        handle: () => jsonResponse({ id: 'vid-redir', status: 'completed', object: 'video' }),
      },
      {
        match: (url) => url === 'https://relay.example.com/v1/videos/vid-redir/content',
        handle: () => new Response(null, { status: 302, headers: { location: presigned } }),
      },
      {
        match: (url) => url === presigned,
        handle: () => mp4Response([11, 12]),
      },
    ]);

    const result = await generateVideo(
      {
        baseUrl: 'https://relay.example.com/v1',
        apiKey: 'relay-secret',
        providerId: 'openai-video',
        protocol: 'openai-videos',
        model: 'sora-2',
        prompt: 'Redirect test',
        pollIntervalMs: 1,
      },
      network,
    );

    expect(Array.from(result.bytes)).toEqual([11, 12]);
    expect(calls[2]?.headers.authorization).toBe('Bearer relay-secret');
    expect(calls[3]?.headers.authorization).toBeUndefined();
  });

  it('captures response body, redacted URL, taskId, and mayBeBilled on download HTTP 400', async () => {
    const presigned = 'https://oss.example.com/video.mp4?OSSAccessKeyId=abc&Signature=xyz';
    const { network } = mockNetwork([
      {
        match: (url, init) => url === 'https://relay.example.com/v1/videos' && init?.method === 'POST',
        handle: () => jsonResponse({ id: 'vid-400', status: 'queued' }),
      },
      {
        match: (url) => url === 'https://relay.example.com/v1/videos/vid-400',
        handle: () => jsonResponse({ id: 'vid-400', status: 'succeeded', result_url: presigned }),
      },
      {
        match: (url) => url === presigned,
        handle: () => new Response('<Error><Message>Expired signature</Message></Error>', { status: 400 }),
      },
    ]);

    let caught: unknown;
    try {
      await generateVideo(
        {
          baseUrl: 'https://relay.example.com/v1',
          apiKey: 'relay-secret',
          providerId: 'new-api-video',
          protocol: 'new-api-videos',
          model: 'sora-2',
          prompt: 'Failure diagnostics test',
          pollIntervalMs: 1,
        },
        network,
      );
    } catch (error) {
      caught = error;
    }

    expect(caught).toBeInstanceOf(VideoGenerationError);
    const err = caught as VideoGenerationError;
    expect(err.stage).toBe('download');
    expect(err.taskId).toBe('vid-400');
    expect(err.mayBeBilled).toBe(true);
    expect(err.downloadUrl).toBe('https://oss.example.com/video.mp4?<redacted>');
    expect(err.message).toContain('HTTP 400');
    expect(err.message).toContain('Expired signature');
    expect(err.message).toContain('vid-400');
    expect(err.message).not.toContain('OSSAccessKeyId=abc');
  });

  it('rejects non-video JSON/HTML payloads returned with HTTP 200 during download', async () => {
    const { network } = mockNetwork([
      {
        match: (url, init) => url === 'https://relay.example.com/v1/videos' && init?.method === 'POST',
        handle: () => jsonResponse({ id: 'vid-json', status: 'queued' }),
      },
      {
        match: (url) => url === 'https://relay.example.com/v1/videos/vid-json',
        handle: () => jsonResponse({ id: 'vid-json', status: 'completed' }),
      },
      {
        match: (url) => url === 'https://relay.example.com/v1/videos/vid-json/content',
        handle: () => jsonResponse({ error: { message: 'task not synced yet' } }, 200),
      },
    ]);

    await expect(
      generateVideo(
        {
          baseUrl: 'https://relay.example.com/v1',
          apiKey: 'relay-secret',
          providerId: 'openai-video',
          protocol: 'openai-videos',
          model: 'sora-2',
          prompt: 'JSON disguised as video',
          pollIntervalMs: 1,
        },
        network,
      ),
    ).rejects.toMatchObject({
      stage: 'download',
      taskId: 'vid-json',
      mayBeBilled: true,
      message: expect.stringContaining('非视频内容'),
    });
  });

  it('marks explicit remote task failure as mayBeBilled=false', async () => {
    const { network } = mockNetwork([
      {
        match: (url, init) => url === 'https://relay.example.com/v1/videos' && init?.method === 'POST',
        handle: () => jsonResponse({ id: 'vid-fail', status: 'queued' }),
      },
      {
        match: (url) => url === 'https://relay.example.com/v1/videos/vid-fail',
        handle: () => jsonResponse({ id: 'vid-fail', status: 'failed', error: { message: 'content policy' } }),
      },
    ]);

    await expect(
      generateVideo(
        {
          baseUrl: 'https://relay.example.com/v1',
          apiKey: 'relay-secret',
          providerId: 'openai-video',
          protocol: 'openai-videos',
          model: 'sora-2',
          prompt: 'Policy fail',
          pollIntervalMs: 1,
        },
        network,
      ),
    ).rejects.toMatchObject({
      stage: 'poll',
      taskId: 'vid-fail',
      mayBeBilled: false,
    });
  });

  it('extractNewApiVideoUrl handles nested relay shapes and ignores non-URL object values', () => {
    expect(extractNewApiVideoUrl({ object: 'video' })).toBeUndefined();
    expect(
      extractNewApiVideoUrl({
        object: 'https://plcdn.meaicc.com/ssp/task_1/artifacts/video/content',
      }),
    ).toBe('https://plcdn.meaicc.com/ssp/task_1/artifacts/video/content');
    expect(
      extractNewApiVideoUrl({
        data: { object: 'https://plcdn.meaicc.com/ssp/task_2/artifacts/video/content' },
      }),
    ).toBe('https://plcdn.meaicc.com/ssp/task_2/artifacts/video/content');
    expect(
      extractNewApiVideoUrl({
        result_url: 'https://cdn.example.com/r.mp4',
      }),
    ).toBe('https://cdn.example.com/r.mp4');
    expect(
      extractNewApiVideoUrl({
        metadata: { video_url: 'https://cdn.example.com/m.mp4' },
      }),
    ).toBe('https://cdn.example.com/m.mp4');
    expect(
      extractNewApiVideoUrl({
        content: { video_url: 'https://cdn.example.com/c.mp4' },
      }),
    ).toBe('https://cdn.example.com/c.mp4');
    expect(
      extractNewApiVideoUrl({
        video_urls: ['https://cdn.example.com/list0.mp4'],
      }),
    ).toBe('https://cdn.example.com/list0.mp4');
  });

  it('shouldAttachAuthHeaders allows only same-origin non-presigned URLs', () => {
    expect(
      shouldAttachAuthHeaders('https://api.meaicc.com/v1/videos/t1/content', 'https://api.meaicc.com/v1'),
    ).toBe(true);
    expect(
      shouldAttachAuthHeaders('https://plcdn.meaicc.com/ssp/t1/content', 'https://api.meaicc.com/v1'),
    ).toBe(false);
    expect(
      shouldAttachAuthHeaders(
        'https://api.meaicc.com/download/t1.mp4?X-Amz-Signature=deadbeef',
        'https://api.meaicc.com/v1',
      ),
    ).toBe(false);
    expect(
      shouldAttachAuthHeaders(
        'https://api.meaicc.com/download/t1.mp4?X-Tos-Signature=deadbeef',
        'https://api.meaicc.com/v1',
      ),
    ).toBe(false);
  });

  it('uploads meaicc first/last frames via MinIO presigned PUT and submits input.media protocol under new-api-videos', async () => {
    const cdnUrl = 'https://plcdn.meaicc.com/ssp/task_i2v/artifacts/video/content';
    const { network, calls } = mockNetwork([
      {
        match: (url, init) =>
          url.startsWith('https://minioapi.meaicc.com/api/get-upload-url?filename=first_frame-') &&
          (init?.method ?? 'GET') === 'GET',
        handle: () =>
          jsonResponse({
            uploadUrl: 'https://minio.meaicc.com/bucket/first.png?X-Amz-Signature=sig1',
            viewUrl: 'https://minio.meaicc.com/public/first.png',
          }),
      },
      {
        match: (url, init) =>
          url === 'https://minio.meaicc.com/bucket/first.png?X-Amz-Signature=sig1' &&
          init?.method === 'PUT',
        handle: () => new Response('', { status: 200 }),
      },
      {
        match: (url, init) =>
          url.startsWith('https://minioapi.meaicc.com/api/get-upload-url?filename=last_frame-') &&
          (init?.method ?? 'GET') === 'GET',
        handle: () =>
          jsonResponse({
            uploadUrl: 'https://minio.meaicc.com/bucket/last.jpg?X-Amz-Signature=sig2',
            viewUrl: 'https://minio.meaicc.com/public/last.jpg',
          }),
      },
      {
        match: (url, init) =>
          url === 'https://minio.meaicc.com/bucket/last.jpg?X-Amz-Signature=sig2' &&
          init?.method === 'PUT',
        handle: () => new Response('', { status: 200 }),
      },
      {
        match: (url, init) => url === 'https://api.meaicc.com/v1/videos' && init?.method === 'POST',
        handle: () => jsonResponse({ id: 'task_i2v', task_id: 'task_i2v', status: 'RUNNING', object: '' }),
      },
      {
        match: (url) => url === 'https://api.meaicc.com/v1/videos/task_i2v',
        handle: () => jsonResponse({ id: 'task_i2v', status: 'RUNNING', object: '', seconds: 0 }),
      },
      {
        match: (url) => url === 'https://api.meaicc.com/v1/videos/task_i2v',
        handle: () => jsonResponse({ id: 'task_i2v', status: 'SUCCEEDED', object: cdnUrl, seconds: 15 }),
      },
      {
        match: (url) => url === cdnUrl,
        handle: () => mp4Response([1, 2, 3, 4, 5]),
      },
    ]);

    const result = await generateVideo(
      {
        baseUrl: 'https://api.meaicc.com/v1',
        apiKey: 'sk-meaicc',
        providerId: 'custom-meaicc',
        protocol: 'new-api-videos',
        model: 'cc-sd2-mini-480',
        prompt: 'Dawn to dusk rural courtyard',
        startImage: { bytes: new Uint8Array([0x89, 0x50]), mimeType: 'image/png' },
        endImage: { bytes: new Uint8Array([0xff, 0xd8]), mimeType: 'image/jpeg' },
        duration: 15,
        aspectRatio: '16:9',
        resolution: '480p',
        pollIntervalMs: 1,
      },
      network,
    );

    expect(isMeaiccBaseUrl('https://api.meaicc.com/v1')).toBe(true);
    expect(isMeaiccBaseUrl('https://api.openai.com/v1')).toBe(false);
    expect(Array.from(result.bytes)).toEqual([1, 2, 3, 4, 5]);
    expect(result.durationSeconds).toBe(15);
    // Presigned MinIO PUT requests must not carry Bearer Authorization header.
    expect(calls[0]?.headers.authorization).toBe('Bearer sk-meaicc');
    expect(calls[1]?.headers.authorization).toBeUndefined();
    expect(calls[1]?.headers['content-type']).toBe('image/png');
    expect(calls[3]?.headers.authorization).toBeUndefined();
    expect(calls[3]?.headers['content-type']).toBe('image/jpeg');

    const submitted = JSON.parse(calls[4]!.body!) as {
      model: string;
      input: { prompt: string; media: Array<{ type: string; url: string }> };
      parameters: { resolution: string; ratio: string; duration: number };
    };
    expect(submitted).toEqual({
      model: 'cc-sd2-mini-480',
      input: {
        prompt: 'Dawn to dusk rural courtyard',
        media: [
          { type: 'first_frame', url: 'https://minio.meaicc.com/public/first.png' },
          { type: 'last_frame', url: 'https://minio.meaicc.com/public/last.jpg' },
        ],
      },
      parameters: {
        resolution: '480p',
        ratio: '16:9',
        duration: 15,
      },
    });
  });

  it('recognizes meaicc "FAILED: reason" statuses under new-api-videos and recovers from transient 502 polling errors', async () => {
    expect(
      extractNewApiFailureReason({
        code: 'fail_to_fetch_task',
        message: JSON.stringify({ status: 'FAILED: 提示词触发安全审核' }),
        data: null,
      }),
    ).toBe('提示词触发安全审核');

    const { network: failNet } = mockNetwork([
      {
        match: (url, init) => url === 'https://api.meaicc.com/v1/videos' && init?.method === 'POST',
        handle: () => jsonResponse({ id: 'task_bad', status: 'RUNNING' }),
      },
      {
        match: (url) => url === 'https://api.meaicc.com/v1/videos/task_bad',
        handle: () => new Response('Bad Gateway', { status: 502 }),
      },
      {
        match: (url) => url === 'https://api.meaicc.com/v1/videos/task_bad',
        handle: () => jsonResponse({ id: 'task_bad', status: 'FAILED: 触发敏感词', object: '' }),
      },
    ]);

    await expect(
      generateVideo(
        {
          baseUrl: 'https://api.meaicc.com/v1',
          apiKey: 'sk-meaicc',
          providerId: 'custom-meaicc',
          protocol: 'new-api-videos',
          model: 'cc-sd2-mini-480',
          prompt: 'Sensitive test',
          pollIntervalMs: 1,
        },
        failNet,
      ),
    ).rejects.toMatchObject({
      stage: 'poll',
      taskId: 'task_bad',
      mayBeBilled: false,
      message: expect.stringContaining('触发敏感词'),
    });
  });

  it('marks POST submit timeout as stage=submit and mayBeBilled=true to prevent blind retries', async () => {
    const timeoutNetwork: NetworkClient = {
      childEnv: (base = process.env) => ({ ...base }),
      fetch: async () => {
        const err = new Error('The operation was aborted due to timeout');
        err.name = 'TimeoutError';
        throw err;
      },
    };

    await expect(
      generateVideo(
        {
          baseUrl: 'https://relay.example.com/v1',
          apiKey: 'relay-key',
          providerId: 'openai-video',
          protocol: 'openai-videos',
          model: 'sora-2',
          prompt: 'Slow submit',
          pollIntervalMs: 1,
        },
        timeoutNetwork,
      ),
    ).rejects.toMatchObject({
      stage: 'submit',
      mayBeBilled: true,
      message: expect.stringContaining('提交视频任务超时'),
    });
  });
});

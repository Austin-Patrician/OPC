import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { WORDLESS_PROVIDER_ID } from '@opc/shared/domain';
import { openCompanyDatabase, type CompanyDatabase } from '../data/companyDatabase';
import { DecisionService } from './decisionService';
import { ImageService } from './imageService';
import { ModelConfigService } from './modelConfigService';
import { SpeechService } from './speechService';

vi.mock('electron', () => ({
  safeStorage: {
    isEncryptionAvailable: () => true,
    encryptString: (plain: string) => Buffer.from(plain, 'utf8'),
    decryptString: (cipher: Buffer) => cipher.toString('utf8'),
  },
}));

describe('per-capability provider credential isolation', () => {
  let dir = '';
  let db: CompanyDatabase;
  let service: ModelConfigService;

  beforeEach(() => {
    dir = mkdtempSync(path.join(tmpdir(), 'opc-scoped-keys-'));
    db = openCompanyDatabase(path.join(dir, 'company.db'));
    service = new ModelConfigService(db);
  });

  afterEach(() => {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  });

  it('按能力页独立隔离保存同一个提供商（wordless）的 API Key', () => {
    service.setKey(WORDLESS_PROVIDER_ID, 'sk-llm-only', 'llm');
    expect(service.readKey(WORDLESS_PROVIDER_ID, 'llm')).toBe('sk-llm-only');
    expect(service.readKey(WORDLESS_PROVIDER_ID, 'decision')).toBeUndefined();
    expect(service.readKey(WORDLESS_PROVIDER_ID, 'image')).toBeUndefined();
    expect(service.readKey(WORDLESS_PROVIDER_ID, 'video')).toBeUndefined();
    expect(service.readKey(WORDLESS_PROVIDER_ID, 'voice')).toBeUndefined();

    const afterLlm = service.listProviders().find((entry) => entry.id === WORDLESS_PROVIDER_ID);
    expect(afterLlm?.hasKey).toBe(true);
    expect(afterLlm?.keyScopes).toEqual({
      llm: true,
      decision: false,
      image: false,
      video: false,
      voice: false,
    });

    service.setKey(WORDLESS_PROVIDER_ID, 'sk-decision-only', 'decision');
    service.setKey(WORDLESS_PROVIDER_ID, 'sk-image-only', 'image');
    service.setKey(WORDLESS_PROVIDER_ID, 'sk-video-only', 'video');
    service.setKey(WORDLESS_PROVIDER_ID, 'sk-voice-only', 'voice');

    expect(service.readKey(WORDLESS_PROVIDER_ID, 'llm')).toBe('sk-llm-only');
    expect(service.readKey(WORDLESS_PROVIDER_ID, 'decision')).toBe('sk-decision-only');
    expect(service.readKey(WORDLESS_PROVIDER_ID, 'image')).toBe('sk-image-only');
    expect(service.readKey(WORDLESS_PROVIDER_ID, 'video')).toBe('sk-video-only');
    expect(service.readKey(WORDLESS_PROVIDER_ID, 'voice')).toBe('sk-voice-only');

    service.setKey(WORDLESS_PROVIDER_ID, '', 'decision');
    expect(service.readKey(WORDLESS_PROVIDER_ID, 'decision')).toBeUndefined();
    expect(service.readKey(WORDLESS_PROVIDER_ID, 'llm')).toBe('sk-llm-only');

    const afterClear = service.listProviders().find((entry) => entry.id === WORDLESS_PROVIDER_ID);
    expect(afterClear?.keyScopes).toEqual({
      llm: true,
      decision: false,
      image: true,
      video: true,
      voice: true,
    });
  });

  it('saveProvider 根据 apiKeyScope 将新自定义提供商的 API Key 写入指定能力域', () => {
    service.saveProvider({
      id: 'custom-vision',
      name: 'Custom Vision',
      baseUrl: 'https://vision.example.com/v1',
      api: 'openai-completions',
      isCustom: true,
      apiKey: 'sk-img-custom',
      apiKeyScope: 'image',
    });

    expect(service.readKey('custom-vision', 'image')).toBe('sk-img-custom');
    expect(service.readKey('custom-vision', 'llm')).toBeUndefined();
    const saved = service.listProviders().find((entry) => entry.id === 'custom-vision');
    expect(saved?.hasKey).toBe(false);
    expect(saved?.keyScopes?.image).toBe(true);
    expect(saved?.keyScopes?.llm).toBe(false);
  });

  it('LLM Key 不会自动解锁 Decision、Image 或 Voice 服务', async () => {
    service.setKey(WORDLESS_PROVIDER_ID, 'sk-llm-only', 'llm');
    service.setModels(WORDLESS_PROVIDER_ID, [
      {
        id: 'gpt-6-luna',
        name: 'GPT-6 Luna',
        capability: 'classifier',
        api: 'openai-decisions',
        decisionEnabled: true,
      },
      {
        id: 'gpt-image-2.6-flare',
        name: 'GPT Image',
        capability: 'image',
        api: 'openai-images',
        imageEnabled: true,
      },
      {
        id: 'whisper-1',
        name: 'Whisper',
        capability: 'asr',
        api: 'openai-audio',
        voiceEnabled: true,
      },
    ]);

    const decisions = new DecisionService(service);
    const images = new ImageService(service);
    const speech = new SpeechService(service);

    expect(decisions.isAvailable()).toBe(false);
    const speechResult = await speech.transcribe({
      audio: new Uint8Array([1, 2, 3]),
      mimeType: 'audio/wav',
    });
    expect(speechResult.ok).toBe(false);
    if (!speechResult.ok) {
      expect(speechResult.error).toContain('Voice');
    }
    const imageError = await images.generateBytes({
      prompt: 'test',
      modelId: 'gpt-image-2.6-flare',
    });
    expect(imageError.ok).toBe(false);
    if (!imageError.ok) {
      expect(imageError.error).toContain('Image');
    }
  });
});

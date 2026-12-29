import { setDeploymentConfigForTests } from '@/lib/server/model-config/runtime';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { TTSRateLimitError, TTSRequestTimeoutError } from '@/lib/audio/tts-providers';
import { StepRefusal } from '@/lib/server/generation/steps/context';
import { synthesizeNarration } from '@/lib/server/generation/steps/narration';
import type { MediaConnection } from '@/lib/server/model-config/media';

import { jsonRequest, testLogger } from './helpers';

const mocks = vi.hoisted(() => ({
  generateTTS: vi.fn(),
  resolveMediaSlot: vi.fn(),
  recordGenerationUsage: vi.fn(),
  isServerConfiguredProvider: vi.fn(),
  isServerTTSProviderDisabled: vi.fn(),
  resolveTTSApiKey: vi.fn(),
  resolveTTSBaseUrl: vi.fn(),
}));

vi.mock('@/lib/audio/tts-providers', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/audio/tts-providers')>()),
  generateTTS: mocks.generateTTS,
}));
vi.mock('@/lib/server/model-config/media', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/server/model-config/media')>()),
  resolveMediaSlot: mocks.resolveMediaSlot,
}));
vi.mock('@/lib/server/usage-storage', () => ({
  recordGenerationUsage: mocks.recordGenerationUsage,
}));
vi.mock('@/lib/server/provider-config', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/server/provider-config')>()),
  isServerConfiguredProvider: mocks.isServerConfiguredProvider,
  isServerTTSProviderDisabled: mocks.isServerTTSProviderDisabled,
  resolveTTSApiKey: mocks.resolveTTSApiKey,
  resolveTTSBaseUrl: mocks.resolveTTSBaseUrl,
}));

const connection: MediaConnection = {
  providerId: 'openai-tts',
  modelId: 'gpt-4o-mini-tts',
  apiKey: 'server-key',
  managed: true,
  userEndpoint: false,
  origin: 'configuration',
};

describe('narration step', () => {
  beforeEach(() => {
    vi.resetModules();
    setDeploymentConfigForTests({
      layer: {
        source: 'deployment',
        config: {
          providers: {
            seedream: { preset: 'seedream', apiKey: 'image-key' },
            seedance: { preset: 'seedance', apiKey: 'video-key' },
            'openai-tts': { preset: 'openai-tts', apiKey: 'server-key' },
          },
          slots: { image: 'seedream', video: 'seedance', tts: 'openai-tts:gpt-4o-mini-tts' },
        },
      },
      legacy: false,
      notices: [],
    });
    mocks.generateTTS.mockReset();
    mocks.generateTTS.mockResolvedValue({ audio: new Uint8Array([1, 2, 3]), format: 'mp3' });
    mocks.resolveMediaSlot.mockReset();
    mocks.resolveMediaSlot.mockResolvedValue(connection);
    mocks.recordGenerationUsage.mockReset();
    mocks.isServerConfiguredProvider.mockReset();
    mocks.isServerConfiguredProvider.mockReturnValue(false);
    mocks.isServerTTSProviderDisabled.mockReset();
    mocks.isServerTTSProviderDisabled.mockReturnValue(false);
    mocks.resolveTTSApiKey.mockReset();
    mocks.resolveTTSApiKey.mockReturnValue('');
    mocks.resolveTTSBaseUrl.mockReset();
    mocks.resolveTTSBaseUrl.mockReturnValue('https://api.elevenlabs.io/v1');
  });

  it('uses the connection default voice while preserving explicit requests', async () => {
    for (const [requestedVoice, expected] of [
      [undefined, 'vivian'],
      ['alloy', 'alloy'],
    ] as const) {
      await synthesizeNarration(
        {
          text: 'Hello',
          audioId: 'default-voice-test',
          connection: { ...connection, options: { defaultVoice: 'vivian' } },
          requestedVoice,
        },
        { log: testLogger() },
      );
      expect(mocks.generateTTS.mock.calls.at(-1)?.[0].voice).toBe(expected);
    }
  });

  it('uses the configured catalogue fallback without an explicit default', async () => {
    await synthesizeNarration(
      {
        text: 'Hello',
        audioId: 'catalogue-default-test',
        connection: { ...connection, voices: [{ id: 'vivian', name: 'Vivian' }] },
      },
      { log: testLogger() },
    );
    expect(mocks.generateTTS.mock.calls.at(-1)?.[0].voice).toBe('vivian');
  });

  it('speaks with the requested voice through the slot provider and records the usage', async () => {
    const trace: { providerId?: string; voice?: string } = {};
    const result = await synthesizeNarration(
      { text: 'Hello class', audioId: 'a1', connection, requestedVoice: 'nova', speed: 1.2, trace },
      { log: testLogger() },
    );

    expect(result).toEqual({
      audio: new Uint8Array([1, 2, 3]),
      format: 'mp3',
      providerId: 'openai-tts',
      modelId: 'gpt-4o-mini-tts',
    });
    expect(mocks.generateTTS).toHaveBeenCalledWith(
      expect.objectContaining({
        providerId: 'openai-tts',
        voice: 'nova',
        speed: 1.2,
        apiKey: 'server-key',
        managed: true,
      }),
      'Hello class',
    );
    expect(trace).toEqual({ providerId: 'openai-tts', voice: 'nova' });
    expect(mocks.recordGenerationUsage).toHaveBeenCalledWith(
      expect.objectContaining({ kind: 'tts', quantity: 'Hello class'.length }),
    );
  });

  it("uses the provider's default voice for a voice chosen for another provider", async () => {
    await synthesizeNarration(
      {
        text: 'Hello',
        audioId: 'a1',
        connection,
        requestedProviderId: 'another-tts',
        requestedVoice: 'someone',
      },
      { log: testLogger() },
    );
    expect(mocks.generateTTS).toHaveBeenCalledWith(
      expect.objectContaining({ voice: 'alloy' }),
      'Hello',
    );
  });

  it.each([
    [{ ...connection, apiKey: undefined }, 'missing-api-key'],
    [{ ...connection, providerId: 'browser-native-tts' }, 'client-side-provider'],
  ] as const)('refuses what it cannot synthesize (%#)', async (refused, reason) => {
    const failure = await synthesizeNarration(
      { text: 'Hello', audioId: 'a1', connection: refused, requestedVoice: 'nova' },
      { log: testLogger() },
    ).catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(StepRefusal);
    expect((failure as StepRefusal).reason).toBe(reason);
    expect(mocks.generateTTS).not.toHaveBeenCalled();
  });

  it('answers the route exactly as the step does', async () => {
    const body = { text: 'Hello class', audioId: 'a1', ttsVoice: 'nova', ttsSpeed: 1.2 };
    const { POST } = await import('@/app/api/generate/tts/route');
    const response = await POST(jsonRequest('http://localhost/api/generate/tts', body));
    expect(response.status).toBe(200);
    const routedCall = mocks.generateTTS.mock.calls[0];

    mocks.generateTTS.mockClear();
    const stepped = await synthesizeNarration(
      { text: 'Hello class', audioId: 'a1', connection, requestedVoice: 'nova', speed: 1.2 },
      { log: testLogger() },
    );
    expect(await response.json()).toEqual({
      success: true,
      audioId: 'a1',
      base64: Buffer.from(stepped.audio).toString('base64'),
      format: stepped.format,
    });
    // Only the wait differs: a listener is served ahead of a run.
    const [{ pacing, ...routedConfig }, text] = routedCall;
    expect(pacing).toMatchObject({ urgent: true });
    expect(mocks.generateTTS.mock.calls[0]).toEqual([routedConfig, text]);
  });

  it('answers a refusal with the 400 the route always answered', async () => {
    mocks.resolveMediaSlot.mockResolvedValue({ ...connection, apiKey: undefined });
    const { POST } = await import('@/app/api/generate/tts/route');
    const response = await POST(
      jsonRequest('http://localhost/api/generate/tts', { text: 'Hi', audioId: 'a1' }),
    );
    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({
      success: false,
      errorCode: 'MISSING_API_KEY',
      error: 'No API key configured for TTS provider: openai-tts',
    });
  });

  it('falls back to ElevenLabs when MERaLiON fails and ElevenLabs is keyed', async () => {
    setDeploymentConfigForTests({
      layer: {
        source: 'deployment',
        config: {
          providers: {
            'meralion-tts': { preset: 'meralion-tts', apiKey: 'meralion-key' },
            'elevenlabs-tts': { preset: 'elevenlabs-tts', apiKey: 'eleven-key' },
          },
          slots: { tts: 'meralion-tts' },
        },
      },
      legacy: false,
      notices: [],
    });
    const meralion: MediaConnection = {
      providerId: 'meralion-tts',
      modelId: 'sg-english',
      apiKey: 'meralion-key',
      managed: true,
      userEndpoint: false,
      origin: 'configuration',
    };
    mocks.generateTTS
      .mockRejectedValueOnce(new Error('MERaLiON TTS API error: 503'))
      .mockResolvedValueOnce({ audio: new Uint8Array([9, 9, 9]), format: 'mp3' });
    mocks.isServerConfiguredProvider.mockImplementation(
      (_section: string, providerId: string) => providerId === 'elevenlabs-tts',
    );
    mocks.resolveTTSApiKey.mockImplementation((providerId: string) =>
      providerId === 'elevenlabs-tts' ? 'eleven-key' : '',
    );

    const result = await synthesizeNarration(
      { text: 'Hello SG', audioId: 'a-sg', connection: meralion, requestedVoice: 'default' },
      { log: testLogger() },
    );

    expect(result).toEqual({
      audio: new Uint8Array([9, 9, 9]),
      format: 'mp3',
      providerId: 'elevenlabs-tts',
      modelId: 'eleven_multilingual_v2',
    });
    expect(mocks.generateTTS).toHaveBeenCalledTimes(2);
    expect(mocks.generateTTS.mock.calls[0][0]).toEqual(
      expect.objectContaining({ providerId: 'meralion-tts', voice: 'default' }),
    );
    expect(mocks.generateTTS.mock.calls[1][0]).toEqual(
      expect.objectContaining({
        providerId: 'elevenlabs-tts',
        apiKey: 'eleven-key',
        voice: 'EXAVITQu4vr4xnSDxMaL',
      }),
    );
    expect(mocks.recordGenerationUsage).toHaveBeenCalledWith(
      expect.objectContaining({ providerId: 'elevenlabs-tts', quantity: 'Hello SG'.length }),
    );
  });

  describe('with a deployment ElevenLabs voice', () => {
    const meralion: MediaConnection = {
      providerId: 'meralion-tts',
      modelId: 'sg-english',
      apiKey: 'meralion-key',
      managed: true,
      userEndpoint: false,
      origin: 'configuration',
    };
    const narrate = () =>
      synthesizeNarration(
        { text: 'Hello', audioId: 'a1', connection: meralion, requestedVoice: 'default' },
        { log: testLogger() },
      );

    beforeEach(() => {
      setDeploymentConfigForTests({
        layer: {
          source: 'deployment',
          config: {
            providers: {
              'meralion-tts': { preset: 'meralion-tts', apiKey: 'meralion-key' },
              voices: {
                preset: 'elevenlabs-tts',
                apiKey: 'eleven-key',
                models: ['eleven_flash_v2_5'],
                options: { defaultVoice: 'kopi' },
              },
            },
            slots: { tts: 'meralion-tts' },
          },
        },
        legacy: false,
        notices: [],
      });
      mocks.isServerConfiguredProvider.mockReturnValue(true);
      mocks.resolveTTSApiKey.mockReturnValue('eleven-key');
    });

    it('fails over after a timeout, with the deployment voice and model', async () => {
      mocks.generateTTS.mockRejectedValueOnce(
        new TTSRequestTimeoutError('meralion-tts', 'TTS request timed out'),
      );
      expect(await narrate()).toMatchObject({
        providerId: 'elevenlabs-tts',
        modelId: 'eleven_flash_v2_5',
      });
      expect(mocks.generateTTS.mock.calls[1][0]).toMatchObject({ voice: 'kopi' });
    });

    it('reports the retryable failure when the failover key is refused too', async () => {
      const limited = new TTSRateLimitError('meralion-tts', 'rate limit');
      mocks.generateTTS
        .mockRejectedValueOnce(limited)
        .mockRejectedValue(new Error('invalid_api_key'));
      await expect(narrate()).rejects.toBe(limited);
    });
  });

  it('does not fall back when the caller aborted', async () => {
    setDeploymentConfigForTests({
      layer: {
        source: 'deployment',
        config: {
          providers: {
            'meralion-tts': { preset: 'meralion-tts', apiKey: 'meralion-key' },
            'elevenlabs-tts': { preset: 'elevenlabs-tts', apiKey: 'eleven-key' },
          },
          slots: { tts: 'meralion-tts' },
        },
      },
      legacy: false,
      notices: [],
    });
    const meralion: MediaConnection = {
      providerId: 'meralion-tts',
      modelId: 'sg-english',
      apiKey: 'meralion-key',
      managed: true,
      userEndpoint: false,
      origin: 'configuration',
    };
    const controller = new AbortController();
    controller.abort();
    mocks.generateTTS.mockRejectedValueOnce(new Error('aborted'));
    mocks.isServerConfiguredProvider.mockReturnValue(true);
    mocks.resolveTTSApiKey.mockReturnValue('eleven-key');

    await expect(
      synthesizeNarration(
        { text: 'Hello', audioId: 'a1', connection: meralion, requestedVoice: 'default' },
        { log: testLogger(), signal: controller.signal },
      ),
    ).rejects.toThrow(/aborted/);
    expect(mocks.generateTTS).toHaveBeenCalledTimes(1);
  });

  it('does not fall back when the primary provider is already ElevenLabs', async () => {
    setDeploymentConfigForTests({
      layer: {
        source: 'deployment',
        config: {
          providers: {
            'elevenlabs-tts': { preset: 'elevenlabs-tts', apiKey: 'eleven-key' },
          },
          slots: { tts: 'elevenlabs-tts:eleven_multilingual_v2' },
        },
      },
      legacy: false,
      notices: [],
    });
    const eleven: MediaConnection = {
      providerId: 'elevenlabs-tts',
      modelId: 'eleven_multilingual_v2',
      apiKey: 'eleven-key',
      managed: true,
      userEndpoint: false,
      origin: 'configuration',
    };
    mocks.generateTTS.mockRejectedValueOnce(new Error('ElevenLabs down'));
    mocks.isServerConfiguredProvider.mockReturnValue(true);
    mocks.resolveTTSApiKey.mockReturnValue('eleven-key');

    await expect(
      synthesizeNarration(
        {
          text: 'Hello',
          audioId: 'a1',
          connection: eleven,
          requestedVoice: 'EXAVITQu4vr4xnSDxMaL',
        },
        { log: testLogger() },
      ),
    ).rejects.toThrow(/ElevenLabs down/);
    expect(mocks.generateTTS).toHaveBeenCalledTimes(1);
  });

  describe('failover to the deployment ElevenLabs voice', () => {
    const meralion: MediaConnection = {
      providerId: 'meralion-tts',
      modelId: 'sg-english',
      apiKey: 'meralion-key',
      managed: true,
      userEndpoint: false,
      origin: 'configuration',
    };

    beforeEach(() => {
      setDeploymentConfigForTests({
        layer: {
          source: 'deployment',
          config: {
            providers: {
              'meralion-tts': { preset: 'meralion-tts', apiKey: 'meralion-key' },
              'elevenlabs-tts': {
                preset: 'elevenlabs-tts',
                apiKey: 'eleven-key',
                models: ['eleven_v4', 'eleven_multilingual_v2'],
                options: { defaultVoice: 'kopi-voice' },
                voices: [{ id: 'kopi-voice', name: 'Kopi' }],
              },
            },
            slots: { tts: 'meralion-tts' },
          },
        },
        legacy: false,
        notices: [],
      });
      mocks.isServerConfiguredProvider.mockImplementation(
        (_section: string, providerId: string) => providerId === 'elevenlabs-tts',
      );
      mocks.resolveTTSApiKey.mockImplementation((providerId: string) =>
        providerId === 'elevenlabs-tts' ? 'eleven-key' : '',
      );
    });

    it('uses the configured voice after a primary request timeout', async () => {
      const { TTSRequestTimeoutError } = await import('@/lib/audio/tts-providers');
      mocks.generateTTS
        .mockRejectedValueOnce(new TTSRequestTimeoutError('meralion-tts', 'timed out'))
        .mockResolvedValueOnce({ audio: new Uint8Array([1]), format: 'mp3' });

      const result = await synthesizeNarration(
        { text: 'Hello', audioId: 'a1', connection: meralion, requestedVoice: 'default' },
        { log: testLogger(), signal: new AbortController().signal },
      );

      expect(result).toMatchObject({
        providerId: 'elevenlabs-tts',
        modelId: 'eleven_multilingual_v2',
      });
      expect(mocks.generateTTS.mock.calls[1][0]).toMatchObject({
        providerId: 'elevenlabs-tts',
        voice: 'kopi-voice',
      });
    });

    it('falls back to the catalogue voice when the account refuses the configured one', async () => {
      mocks.generateTTS
        .mockRejectedValueOnce(new Error('MERaLiON TTS API error: 429'))
        .mockRejectedValueOnce(new Error('Free users cannot use library voices via the API'))
        .mockResolvedValueOnce({ audio: new Uint8Array([2]), format: 'mp3' });

      await synthesizeNarration(
        { text: 'Hello', audioId: 'a1', connection: meralion, requestedVoice: 'default' },
        { log: testLogger() },
      );

      expect(mocks.generateTTS.mock.calls.map(([config]) => config.voice)).toEqual([
        'default',
        'kopi-voice',
        'EXAVITQu4vr4xnSDxMaL',
      ]);
    });

    it('does not try another voice when ElevenLabs is rate limited', async () => {
      mocks.generateTTS
        .mockRejectedValueOnce(new Error('MERaLiON TTS API error: 429'))
        .mockRejectedValueOnce(new Error('ElevenLabs TTS API error: 429 too_many_requests'));

      await expect(
        synthesizeNarration(
          { text: 'Hello', audioId: 'a1', connection: meralion, requestedVoice: 'default' },
          { log: testLogger() },
        ),
      ).rejects.toThrow(/too_many_requests/);
      expect(mocks.generateTTS).toHaveBeenCalledTimes(2);
    });

    it('keeps a rate-limited line retryable when the ElevenLabs account has no credits', async () => {
      const { isPermanentTtsFailure } = await import('@/lib/audio/tts-failure');
      const noCredits = Object.assign(
        new Error('ElevenLabs TTS API error: {"detail":{"code":"quota_exceeded"}}'),
        { statusCode: 401 },
      );
      mocks.generateTTS
        .mockRejectedValueOnce(new Error('MERaLiON TTS rate limit exceeded (HTTP 429)'))
        .mockRejectedValueOnce(noCredits)
        .mockRejectedValueOnce(noCredits);

      const failure = await synthesizeNarration(
        { text: 'Hello', audioId: 'a1', connection: meralion, requestedVoice: 'default' },
        { log: testLogger() },
      ).catch((error: unknown) => error);

      expect(failure).toBeInstanceOf(Error);
      expect((failure as Error).message).toMatch(/MERaLiON TTS rate limit/);
      expect(isPermanentTtsFailure(failure)).toBe(false);
    });
  });
});

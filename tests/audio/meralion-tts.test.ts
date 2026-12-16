import { beforeEach, describe, expect, it, vi, type Mock } from 'vitest';
import { generateTTS, TTSRateLimitError } from '@/lib/audio/tts-providers';

const mockFetch = vi.hoisted(() => vi.fn() as Mock);
vi.mock('undici', async (importOriginal) => {
  const actual = await importOriginal<typeof import('undici')>();
  return { ...actual, fetch: mockFetch };
});

function wavResponse(bytes = new Uint8Array([1, 2, 3, 4])) {
  return {
    transcript: 'hello',
    audio_base64: Buffer.from(bytes).toString('base64'),
    sample_rate: 24_000,
    duration_sec: 0.1,
  };
}

describe('MERaLiON TTS', () => {
  beforeEach(() => {
    mockFetch.mockReset();
  });

  it('posts sg-english text and returns decoded WAV', async () => {
    const wav = new Uint8Array([0x52, 0x49, 0x46, 0x46, 9, 8, 7, 6]);
    mockFetch.mockResolvedValueOnce({
      ok: true,
      json: async () => wavResponse(wav),
      headers: { get: () => null },
    });

    const result = await generateTTS(
      {
        providerId: 'meralion-tts',
        apiKey: 'meralion-key',
        voice: 'default',
        modelId: 'sg-english',
        speed: 1.25,
      },
      'Climb flight level zero nine zero.',
    );

    expect(mockFetch).toHaveBeenCalledWith(
      'https://api.meralion.ai/v1/audio/speech',
      expect.objectContaining({ method: 'POST' }),
    );
    const init = mockFetch.mock.calls[0][1];
    expect(init.headers.Authorization).toBe('Bearer meralion-key');
    expect(init.headers['X-API-Key']).toBe('meralion-key');
    expect(JSON.parse(init.body)).toEqual({
      language: 'sg-english',
      text: 'Climb flight level zero nine zero.',
      speed: 1.25,
    });
    expect(result.format).toBe('wav');
    expect(Array.from(result.audio)).toEqual(Array.from(wav));
  });

  it('omits the default voice and speed 1.0 from the body', async () => {
    mockFetch.mockResolvedValueOnce({
      ok: true,
      json: async () => wavResponse(),
      headers: { get: () => null },
    });

    await generateTTS(
      { providerId: 'meralion-tts', apiKey: 'k', voice: 'default', speed: 1 },
      'hello',
    );

    expect(JSON.parse(mockFetch.mock.calls[0][1].body)).toEqual({
      language: 'sg-english',
      text: 'hello',
    });
  });

  it('sends a non-default voice id', async () => {
    mockFetch.mockResolvedValueOnce({
      ok: true,
      json: async () => wavResponse(),
      headers: { get: () => null },
    });

    await generateTTS(
      { providerId: 'meralion-tts', apiKey: 'k', voice: 'speaker-a', modelId: 'sg-english' },
      'hi',
    );

    expect(JSON.parse(mockFetch.mock.calls[0][1].body).voice).toBe('speaker-a');
  });

  it('uses hokkien when the model id says so', async () => {
    mockFetch.mockResolvedValueOnce({
      ok: true,
      json: async () => wavResponse(),
      headers: { get: () => null },
    });

    await generateTTS(
      { providerId: 'meralion-tts', apiKey: 'k', voice: 'default', modelId: 'hokkien' },
      '你好',
    );

    expect(JSON.parse(mockFetch.mock.calls[0][1].body).language).toBe('hokkien');
  });

  it('respects a custom base URL', async () => {
    mockFetch.mockResolvedValueOnce({
      ok: true,
      json: async () => wavResponse(),
      headers: { get: () => null },
    });

    await generateTTS(
      {
        providerId: 'meralion-tts',
        apiKey: 'k',
        voice: 'default',
        baseUrl: 'https://example.test/v1/',
      },
      'hi',
    );

    expect(mockFetch.mock.calls[0][0]).toBe('https://example.test/v1/audio/speech');
  });

  it('requires an API key', async () => {
    await expect(
      generateTTS({ providerId: 'meralion-tts', voice: 'default' }, 'hi'),
    ).rejects.toThrow(/API key required/);
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it('maps HTTP 429 to TTSRateLimitError', async () => {
    mockFetch.mockResolvedValueOnce({
      ok: false,
      status: 429,
      text: async () => 'slow down',
      statusText: 'Too Many Requests',
      headers: { get: () => '2' },
    });

    const error = await generateTTS(
      { providerId: 'meralion-tts', apiKey: 'k', voice: 'default' },
      'hi',
    ).catch((err: unknown) => err);

    expect(error).toBeInstanceOf(TTSRateLimitError);
    expect((error as TTSRateLimitError).provider).toBe('MERaLiON');
  });

  it('throws when audio_base64 is missing', async () => {
    mockFetch.mockResolvedValueOnce({
      ok: true,
      json: async () => ({ transcript: 'x' }),
      headers: { get: () => null },
    });

    await expect(
      generateTTS({ providerId: 'meralion-tts', apiKey: 'k', voice: 'default' }, 'hi'),
    ).rejects.toThrow(/no audio_base64/);
  });
});

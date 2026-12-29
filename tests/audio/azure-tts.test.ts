import { beforeEach, describe, expect, it, vi, type Mock } from 'vitest';
import { DEFAULT_TTS_VOICES, TTS_PROVIDERS } from '@/lib/audio/constants';
import { isPermanentTtsFailure } from '@/lib/audio/tts-failure';
import { generateTTS, TTSRateLimitError } from '@/lib/audio/tts-providers';

const mockFetch = vi.hoisted(() => vi.fn() as Mock);

vi.mock('undici', async (importOriginal) => {
  const actual = await importOriginal<typeof import('undici')>();
  return { ...actual, fetch: mockFetch };
});

function audioResponse() {
  return {
    ok: true,
    status: 200,
    headers: { get: () => 'audio/mpeg' },
    arrayBuffer: async () => new Uint8Array([0xff, 0xfb, 0x90, 0x64]).buffer,
  };
}

describe('Azure TTS SSML locale', () => {
  beforeEach(() => {
    mockFetch.mockReset();
    mockFetch.mockResolvedValue(audioResponse());
  });

  it('uses the selected non-Chinese voice locale in both SSML language attributes', async () => {
    await generateTTS(
      {
        providerId: 'azure-tts',
        apiKey: 'azure-key',
        baseUrl: 'https://eastus.tts.speech.microsoft.com',
        voice: 'en-US-JennyNeural',
      },
      'Hello',
    );

    const ssml = mockFetch.mock.calls[0][1].body as string;
    expect(ssml).toContain("<speak version='1.0' xml:lang='en-US'>");
    expect(ssml).toContain("<voice xml:lang='en-US' name='en-US-JennyNeural'>");
    expect(ssml).not.toContain("xml:lang='zh-CN'");
  });

  it('keeps zh-CN for the default Chinese voice', async () => {
    await generateTTS(
      {
        providerId: 'azure-tts',
        apiKey: 'azure-key',
        baseUrl: 'https://eastus.tts.speech.microsoft.com',
        voice: 'zh-CN-XiaoxiaoNeural',
      },
      '你好',
    );

    const ssml = mockFetch.mock.calls[0][1].body as string;
    expect(ssml).toContain("<speak version='1.0' xml:lang='zh-CN'>");
    expect(ssml).toContain("<voice xml:lang='zh-CN' name='zh-CN-XiaoxiaoNeural'>");
  });

  it('derives the locale from an otherwise unlisted Azure voice ID', async () => {
    await generateTTS(
      {
        providerId: 'azure-tts',
        apiKey: 'azure-key',
        baseUrl: 'https://eastus.tts.speech.microsoft.com',
        voice: 'fr-FR-DeniseNeural',
      },
      'Bonjour',
    );

    const ssml = mockFetch.mock.calls[0][1].body as string;
    expect(ssml).toContain("xml:lang='fr-FR'");
  });

  it.each([
    ['sr-Latn-RS-SophieNeural', 'sr-Latn-RS'],
    ['iu-Cans-CA-SiqiniqNeural', 'iu-Cans-CA'],
  ])('preserves the script subtag for %s', async (voice, locale) => {
    await generateTTS(
      {
        providerId: 'azure-tts',
        apiKey: 'azure-key',
        baseUrl: 'https://eastus.tts.speech.microsoft.com',
        voice,
      },
      'Hello',
    );

    const ssml = mockFetch.mock.calls[0][1].body as string;
    expect(ssml).toContain(`<speak version='1.0' xml:lang='${locale}'>`);
    expect(ssml).toContain(`<voice xml:lang='${locale}' name='${voice}'>`);
  });
});

describe('Azure TTS Singapore English', () => {
  const config = {
    providerId: 'azure-tts' as const,
    apiKey: 'azure-key',
    baseUrl: 'https://southeastasia.tts.speech.microsoft.com',
    voice: 'en-SG-LunaNeural',
  };

  function refusal(status: number, statusText = '', retryAfter: string | null = null) {
    return { ok: false, status, statusText, headers: { get: () => retryAfter } };
  }

  beforeEach(() => mockFetch.mockReset());

  it('offers a female and a male en-SG voice and narrates with the first by default', () => {
    const singapore = TTS_PROVIDERS['azure-tts'].voices.filter((v) => v.language === 'en-SG');
    expect(singapore.map(({ id, gender }) => [id, gender])).toEqual([
      ['en-SG-LunaNeural', 'female'],
      ['en-SG-WayneNeural', 'male'],
    ]);
    expect(DEFAULT_TTS_VOICES['azure-tts']).toBe('en-SG-LunaNeural');
  });

  it('sends the en-SG voice to the regional endpoint', async () => {
    mockFetch.mockResolvedValue(audioResponse());
    await generateTTS(config, 'Bravo & Charlie');

    const [url, init] = mockFetch.mock.calls[0];
    expect(String(url)).toBe('https://southeastasia.tts.speech.microsoft.com/cognitiveservices/v1');
    expect(init.body).toContain("<voice xml:lang='en-SG' name='en-SG-LunaNeural'>");
    expect(init.body).toContain('Bravo &amp; Charlie');
  });

  it.each([401, 403])('treats HTTP %i as permanent even without a status text', async (status) => {
    mockFetch.mockResolvedValue(refusal(status));
    const error = await generateTTS(config, 'Hello').catch((e: unknown) => e);
    expect((error as Error).message).toContain(`HTTP ${status}`);
    expect(isPermanentTtsFailure(error)).toBe(true);
  });

  it('keeps an outage retryable, and a 429 a rate limit with its wait', async () => {
    mockFetch.mockResolvedValue(refusal(503, 'Service Unavailable'));
    const outage = await generateTTS(config, 'Hello').catch((e: unknown) => e);
    expect(isPermanentTtsFailure(outage)).toBe(false);

    mockFetch.mockResolvedValue(refusal(429, 'Too Many Requests', '7'));
    const limited = await generateTTS(config, 'Hello').catch((e: unknown) => e);
    expect(limited).toBeInstanceOf(TTSRateLimitError);
    expect((limited as TTSRateLimitError).retryAfterMs).toBe(7000);
  });
});

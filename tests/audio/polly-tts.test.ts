import { beforeEach, describe, expect, it, vi, type Mock } from 'vitest';
import { DEFAULT_TTS_VOICES, TTS_PROVIDERS } from '@/lib/audio/constants';
import { parsePollyKey, pollyRegion, signPollyRequest } from '@/lib/audio/polly';
import { isPermanentTtsFailure } from '@/lib/audio/tts-failure';
import { generateTTS, TTSRateLimitError } from '@/lib/audio/tts-providers';

const mockFetch = vi.hoisted(() => vi.fn() as Mock);

vi.mock('undici', async (importOriginal) => {
  const actual = await importOriginal<typeof import('undici')>();
  return { ...actual, fetch: mockFetch };
});

const SECRET = 'wJalrXUtnFEMI/K7MDENG+bPxRfiCYEXAMPLEKEY';
const ENDPOINT = 'https://polly.ap-southeast-1.amazonaws.com';

describe('Amazon Polly request signing', () => {
  it('matches the signature an independent signer (aws4) produces', () => {
    const headers = signPollyRequest({
      url: `${ENDPOINT}/v1/speech`,
      body: '{"Text":"Hello"}',
      region: 'ap-southeast-1',
      credentials: { accessKeyId: 'AKIDEXAMPLE', secretAccessKey: SECRET },
      now: new Date('2026-12-29T06:00:00.123Z'),
    });
    expect(headers['X-Amz-Date']).toBe('20261229T060000Z');
    expect(headers.Authorization).toBe(
      'AWS4-HMAC-SHA256 Credential=AKIDEXAMPLE/20261229/ap-southeast-1/polly/aws4_request, ' +
        'SignedHeaders=content-type;host;x-amz-date, ' +
        'Signature=e97586860e0accd8a0562db2aa6fb0d667e0dfbe0e17c527ec3d83c779dada5d',
    );
  });

  it('reads the region from the endpoint', () => {
    expect(pollyRegion('https://polly.eu-west-1.amazonaws.com')).toBe('eu-west-1');
    expect(pollyRegion('http://127.0.0.1:8899/polly')).toBe('ap-southeast-1');
  });

  it.each(['no-colon', ':secret', 'id:', ''])('refuses a malformed key (%j)', (key) => {
    expect(() => parsePollyKey(key)).toThrow(/accessKeyId:secretAccessKey/);
  });
});

describe('Amazon Polly TTS', () => {
  const config = {
    providerId: 'polly-tts' as const,
    apiKey: `AKIDEXAMPLE:${SECRET}`,
    voice: 'Jasmine',
  };

  function refusal(status: number, kind: string) {
    const headers = new Headers({ 'x-amzn-errortype': kind });
    return { ok: false, status, statusText: '', headers };
  }

  beforeEach(() => mockFetch.mockReset());

  it('narrates with the en-SG voice by default', () => {
    expect(DEFAULT_TTS_VOICES['polly-tts']).toBe('Jasmine');
    expect(
      TTS_PROVIDERS['polly-tts'].voices.filter((v) => v.language === 'en-SG').map((v) => v.id),
    ).toEqual(['Jasmine']);
  });

  it('asks the Singapore region for neural speech without sending the secret', async () => {
    mockFetch.mockResolvedValue({
      ok: true,
      status: 200,
      headers: new Headers({ 'content-type': 'audio/mpeg' }),
      arrayBuffer: async () => new Uint8Array([0xff, 0xfb, 0x90, 0x64]).buffer,
    });
    const result = await generateTTS({ ...config, speed: 1.15 }, 'Bravo & Charlie');

    expect(result.format).toBe('mp3');
    const [url, init] = mockFetch.mock.calls[0];
    expect(String(url)).toBe(`${ENDPOINT}/v1/speech`);
    expect(JSON.parse(init.body)).toEqual({
      Engine: 'neural',
      OutputFormat: 'mp3',
      SampleRate: '24000',
      TextType: 'ssml',
      Text: '<speak><prosody rate="115%">Bravo &amp; Charlie</prosody></speak>',
      VoiceId: 'Jasmine',
    });
    expect(JSON.stringify(init)).not.toContain(SECRET);
  });

  it('stops on a refused key, and waits on throttling even when AWS sends a 400', async () => {
    mockFetch.mockResolvedValue(refusal(403, 'UnrecognizedClientException:http://aws/'));
    const refused = await generateTTS(config, 'Hello').catch((e: unknown) => e);
    expect((refused as Error).message).toContain('HTTP 403): UnrecognizedClientException');
    expect(isPermanentTtsFailure(refused)).toBe(true);

    mockFetch.mockResolvedValue(refusal(400, 'ThrottlingException'));
    const throttled = await generateTTS(config, 'Hello').catch((e: unknown) => e);
    expect(throttled).toBeInstanceOf(TTSRateLimitError);
  });
});

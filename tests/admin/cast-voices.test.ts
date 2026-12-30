import { describe, expect, it } from 'vitest';

import { castVoices } from '@/lib/admin/cast-voices';
import { getSelectableProvidersWithVoices } from '@/lib/audio/voice-resolver';

const KOKORO = 'lemonade-tts';
const providers = getSelectableProvidersWithVoices({
  [KOKORO]: {
    enabled: true,
    isServerConfigured: true,
    modelId: 'kokoro-v1',
    voices: [
      { id: 'bf_emma', name: 'Emma', gender: 'female' },
      { id: 'bm_george', name: 'George', gender: 'male' },
    ],
  } as never,
});
const active = { providerId: KOKORO, voiceId: 'bf_emma' };
const old = { providerId: 'meralion-tts', voiceId: 'default' };

describe('castVoices', () => {
  it('shows the voices in use when the picked ones belong to a service no longer used', () => {
    const voices = castVoices(
      [
        { id: 'i', role: 'teacher', voiceConfig: old },
        { id: 'w', role: 'assistant', voiceConfig: old },
      ],
      providers,
      active,
    );
    expect(voices.get('i')).toEqual({ ...active, automatic: true });
    expect(voices.get('w')).toMatchObject({
      providerId: KOKORO,
      voiceId: 'bm_george',
      automatic: true,
    });
  });

  it('keeps voices picked for the active service', () => {
    const george = { providerId: KOKORO, voiceId: 'bm_george' };
    const voices = castVoices(
      [
        { id: 'i', role: 'teacher', voiceConfig: george },
        { id: 'w', role: 'assistant', voiceConfig: active },
      ],
      providers,
      active,
    );
    expect(voices.get('i')).toEqual({ ...george, automatic: false });
    expect(voices.get('w')).toMatchObject({ voiceId: 'bf_emma', automatic: false });
  });

  it('shows none when no voice service is in use', () => {
    expect(castVoices([{ id: 'i', role: 'teacher', voiceConfig: old }], [], null).size).toBe(0);
  });
});

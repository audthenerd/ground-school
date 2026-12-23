import { describe, expect, it } from 'vitest';

import {
  auditNarration,
  describeNarrationGaps,
  describeNarrationVoices,
  formatSlideRanges,
  summarizeNarrationGaps,
  summarizeNarrationVoices,
} from '@/lib/ground-school/narration-audit';

const speech = (id: string, text: string, audioId?: string) => ({
  id,
  type: 'speech',
  text,
  ...(audioId ? { audioId } : {}),
});

/** Slides 1–6 voiced, slide 7 onwards silent: the shape of the MERaLiON cutoff. */
const scenes = Array.from({ length: 9 }, (_, i) => ({
  id: `s${i + 1}`,
  title: `Slide ${i + 1}`,
  // Stored out of order: the audit must follow `order`.
  order: 8 - i,
  actions: [
    { id: `sp${i}`, type: 'spotlight' },
    speech(`a${i}`, 'Narration.', 8 - i < 6 ? `clip-${8 - i}` : undefined),
    speech(`b${i}`, '   '),
  ],
}));

describe('auditNarration', () => {
  it('counts narrated lines per slide in classroom order and finds the silent slides', async () => {
    const audit = await auditNarration('stage-1', scenes);
    expect(audit.slides.map((s) => s.sceneId)).toEqual([
      's9',
      's8',
      's7',
      's6',
      's5',
      's4',
      's3',
      's2',
      's1',
    ]);
    expect(audit.slides[0]).toMatchObject({ slide: 1, narrationLines: 1, withAudio: 1 });
    expect(audit.silentSlides).toEqual([7, 8, 9]);
    expect(audit).toMatchObject({ narrationLines: 9, voicedLines: 6, silentLines: 3 });
    expect(audit.clipsChecked).toBe(false);
  });

  it('treats a named clip the asset store lacks as silent', async () => {
    const audit = await auditNarration('stage-1', scenes, async (id) =>
      id === 'clip-2' ? 'missing' : id === 'clip-4' ? 'empty' : 'present',
    );
    expect(audit.slides[2]).toMatchObject({ withAudio: 1, missingClips: 1, silentLines: 1 });
    expect(audit.silentSlides).toEqual([3, 5, 7, 8, 9]);
    expect(audit.clipsChecked).toBe(true);
  });

  it('ignores blank speech and non-speech actions', async () => {
    const audit = await auditNarration('s', [
      { id: 'q', order: 0, actions: [speech('x', ''), { type: 'discussion', text: 'Hi' }] },
      { id: 'n', order: 1 },
    ]);
    expect(audit.narrationLines).toBe(0);
    expect(describeNarrationGaps(audit)).toBeNull();
  });
});

describe('describeNarrationGaps', () => {
  it('names the silent slides as ranges', async () => {
    const audit = await auditNarration('stage-1', scenes);
    expect(describeNarrationGaps(audit)).toMatch(
      /^Slides 7–9: 3 of 9 narration lines have no audio/,
    );
  });

  it('formats ranges', () => {
    expect(formatSlideRanges([9, 4, 7, 8, 1])).toBe('1, 4, 7–9');
    expect(formatSlideRanges([3])).toBe('3');
  });
});

describe('narration voices', () => {
  const voiced = (id: string, provider?: string) => ({
    ...speech(id, 'Narration.', `clip-${id}`),
    ...(provider ? { audioProvider: provider } : {}),
  });
  /** MERaLiON on slides 1–3, the ElevenLabs fallback on 4–5. */
  const mixed = [1, 2, 3, 4, 5].map((n) => ({
    id: `s${n}`,
    order: n,
    actions: [voiced(`a${n}`, n <= 3 ? 'meralion-tts' : 'elevenlabs-tts'), voiced(`b${n}`)],
  }));

  it('counts lines by the provider that voiced them, and finds the slides in another voice', async () => {
    const audit = await auditNarration('stage-1', mixed);
    expect(audit.providers).toEqual({ 'meralion-tts': 3, 'elevenlabs-tts': 2 });
    expect(audit.slides[3].providers).toEqual({ 'elevenlabs-tts': 1 });
    expect(audit).toMatchObject({ mainProvider: 'meralion-tts', otherVoiceSlides: [4, 5] });
    expect(summarizeNarrationVoices(audit)).toBe(
      'Mixed voices: 3 MERaLiON, 2 ElevenLabs (another voice on slides 4–5)',
    );
    expect(describeNarrationVoices(audit)).toMatch(
      /^Slides 4–5 have lines voiced by another provider than MERaLiON/,
    );
  });

  it('breaks a tie for the earliest provider, and skips clips that are gone', async () => {
    const audit = await auditNarration(
      'stage-1',
      [
        { id: 'x', order: 1, actions: [voiced('x', 'meralion-tts')] },
        { id: 'y', order: 2, actions: [voiced('y', 'elevenlabs-tts'), voiced('z', 'openai-tts')] },
      ],
      async (id) => (id === 'clip-z' ? 'missing' : 'present'),
    );
    expect(audit.providers).toEqual({ 'meralion-tts': 1, 'elevenlabs-tts': 1 });
    expect(audit).toMatchObject({ mainProvider: 'meralion-tts', otherVoiceSlides: [2] });
    expect(describeNarrationVoices(audit)).toMatch(/^Slide 2 has lines/);
  });

  it('says nothing when one provider, or none recorded, voiced the classroom', async () => {
    const one = await auditNarration('s', [
      { id: 'x', order: 1, actions: [voiced('x', 'meralion-tts'), voiced('y')] },
    ]);
    expect(one.otherVoiceSlides).toEqual([]);
    expect(summarizeNarrationVoices(one)).toBeNull();
    const none = await auditNarration('s', scenes);
    expect(none).toMatchObject({ mainProvider: null, providers: {} });
    expect(describeNarrationVoices(none)).toBeNull();
  });
});

describe('slides with no narration written', () => {
  it('flags lecture slides only, apart from missing audio', async () => {
    const audit = await auditNarration('s', [
      { id: 'a', type: 'slide', order: 1, actions: [{ type: 'spotlight' }] },
      { id: 'b', type: 'slide', order: 2, actions: [{ type: 'speech', text: 'x', audioId: 'c' }] },
      { id: 'c', type: 'probe_pack', order: 3, actions: [] },
    ]);
    expect(audit.unnarratedSlides).toEqual([1]);
    expect(summarizeNarrationGaps(audit)).toBe('No narration written on slide 1');
    expect(describeNarrationGaps(audit)).toMatch(/^Slide 1 has no narration written/);
  });
});

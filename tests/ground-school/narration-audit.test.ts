import { describe, expect, it } from 'vitest';

import {
  auditNarration,
  describeNarrationGaps,
  formatSlideRanges,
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

import { describe, expect, it } from 'vitest';
import { readBriefing } from '@/components/canvas/briefing-slide';
import type { Scene } from '@/lib/types/stage';

function slide(...blocks: string[]) {
  const elements = blocks.map((content, top) => ({ type: 'text', content, top }));
  return { title: 'Lesson', content: { type: 'slide', canvas: { elements } } } as Scene;
}

describe('classroom briefing layout', () => {
  it('keeps references and handles lists without a separate heading', () => {
    expect(readBriefing(slide('<ul><li>One (Q041)</li><li>Two</li></ul>'))).toEqual({
      title: 'Lesson',
      items: ['One (Q041)', 'Two'],
    });
  });
  it('supports title pages', () => {
    expect(readBriefing(slide('Overview'))).toEqual({ title: 'Overview', items: [] });
  });
  it('retains every paragraph in longer lessons', () => {
    const points = Array.from({ length: 15 }, (_, i) => 'Point ' + i);
    expect(readBriefing(slide('Overview', ...points))?.items).toEqual(points);
  });
  it('leaves interactive markup and animations in the native player', () => {
    expect(readBriefing(slide('Overview', '<a href="/">Details</a>'))).toBeUndefined();
    const animated = slide('Overview');
    if (animated.content.type === 'slide')
      Object.assign(animated.content.canvas, { animations: [{}] });
    expect(readBriefing(animated)).toBeUndefined();
  });
});

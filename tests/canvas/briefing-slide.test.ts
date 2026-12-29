import { describe, expect, it } from 'vitest';
import { readBriefing } from '@/components/canvas/briefing-slide';
import { briefingSize } from '@/lib/classroom/briefing';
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
  it('joins hand-wrapped points and drops rules and author notes', () => {
    const wrapped = slide(
      'Why it matters',
      '<p>RSAF commands define who owns</p><p>operational control.</p><p>Mixing them up leads to</p><p>missed alerts</p><p>Unlocks: Q280, Q282</p>',
    );
    if (wrapped.content.type === 'slide')
      wrapped.content.canvas.elements.push({
        type: 'shape',
        top: 300,
        width: 880,
        height: 3,
      } as never);
    expect(readBriefing(wrapped)?.items).toEqual([
      'RSAF commands define who owns operational control.',
      'Mixing them up leads to missed alerts',
    ]);
  });
  it('makes room for more and longer points', () => {
    const point =
      'Provides air traffic control, weather monitoring and flight information to commands';
    const sizes = [3, 5, 8].map((count) => briefingSize(Array(count).fill(point)).font);
    expect(sizes[0]).toBeGreaterThan(sizes[2]!);
    expect(sizes[1]).toBeGreaterThanOrEqual(sizes[2]!);
  });
  it('leaves interactive markup and animations in the native player', () => {
    expect(readBriefing(slide('Overview', '<a href="/">Details</a>'))).toBeUndefined();
    const animated = slide('Overview');
    if (animated.content.type === 'slide')
      Object.assign(animated.content.canvas, { animations: [{}] });
    expect(readBriefing(animated)).toBeUndefined();
  });
});

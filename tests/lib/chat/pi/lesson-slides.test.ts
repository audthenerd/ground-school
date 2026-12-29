import { expect, it } from 'vitest';

import { buildLessonSlidesEvidence } from '@/lib/chat/pi/lesson-slides';

const slide = (order: number, title: string, points: string[]) => ({
  id: `s${order}`,
  order,
  title,
  type: 'slide',
  content: {
    type: 'slide',
    canvas: {
      elements: [
        {
          id: 't',
          type: 'text',
          left: 60,
          top: 50,
          width: 880,
          height: 76,
          content: `<p>${title}</p>`,
        },
        {
          id: 'b',
          type: 'text',
          left: 60,
          top: 150,
          width: 880,
          height: 200,
          content: points.map((point) => `<p>• ${point}</p>`).join(''),
        },
      ],
    },
  },
});
const evidence = (scenes: unknown[]) =>
  buildLessonSlidesEvidence({ storeState: { scenes } } as never);

it('gives the points of every slide in lesson order, and nothing of the quiz', () => {
  const text = evidence([
    slide(1, 'APGC', ['APGC runs the air bases']),
    {
      id: 'q',
      order: 2,
      title: 'Quiz',
      type: 'quiz',
      content: { type: 'quiz', questions: ['SECRET'] },
    },
    slide(0, 'ADOC', ['ADG provides air defence under ADOC']),
  ])!;
  expect(text).toContain('Slide 1: ADOC\n- ADG provides air defence under ADOC');
  expect(text.indexOf('ADOC')).toBeLessThan(text.indexOf('Slide 2: APGC'));
  expect(text).not.toContain('SECRET');
});

it('has nothing to attach for a lesson without slides', () => {
  expect(evidence([])).toBeUndefined();
});

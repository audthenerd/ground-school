import { describe, expect, it } from 'vitest';

import { unspokenPoints } from '@/lib/ground-school/narration-coverage';

const points = [
  'PC delivers air power to support land and maritime campaigns',
  'HG raises, trains and sustains the helicopter force',
  "DAG provides low-level air defence for the Army's area of operations",
];

describe('narration coverage', () => {
  it('names the points an introduction leaves out', () => {
    expect(
      unspokenPoints(points, [
        "Let's look at the Participation Command. It delivers air power to support land and maritime campaigns.",
        "Let's go through its groups one by one.",
      ]),
    ).toEqual(points.slice(1));
  });

  it('accepts a point in other words', () => {
    expect(
      unspokenPoints(points, [
        'The command delivers air power in support of land and maritime campaigns.',
        'The Helicopter Group, or HG, is raising, training and sustaining our helicopter force.',
        'DAG gives the Army low-level air defence over its area of operations.',
      ]),
    ).toEqual([]);
  });
});

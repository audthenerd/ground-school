import { describe, expect, it } from 'vitest';

import { normalizeSortieOutlines } from '@/lib/ground-school/classroom-format';
import {
  ACTIVITY_FORMAT_MARKER,
  applySortieActivity,
  pickSortieActivity,
  SORTIE_ACTIVITY_VARIANTS,
} from '@/lib/ground-school/sortie-activities';
import type { AssessmentLevel } from '@/lib/ground-school/assessment-level';
import type { SceneOutline } from '@/lib/types/generation';

const LEVELS: AssessmentLevel[] = ['L1', 'L2', 'L3'];

function course(seed: string, interactive?: Partial<SceneOutline>): SceneOutline[] {
  const slides = Array.from({ length: 9 }, (_, i) => ({
    id: `s${i + 1}`,
    type: 'slide' as const,
    title: `${seed} slide ${i + 1}`,
    description: 'desc',
    keyPoints: ['a'],
    order: i + 1,
  }));
  return [
    ...slides,
    {
      id: 'ix',
      type: 'interactive',
      title: 'RSAF Commands Structure Map',
      description: 'An interactive hierarchy diagram of the commands.',
      keyPoints: ['a'],
      order: 10,
      widgetType: 'diagram',
      widgetOutline: {
        concept: 'Commands',
        diagramType: 'hierarchy',
        nodes: [{ id: 'n1', label: 'ADOC' }],
      },
      ...interactive,
    },
    {
      id: 'q',
      type: 'quiz',
      title: 'Quiz',
      description: 'd',
      keyPoints: ['k'],
      order: 11,
      quizConfig: { questionCount: 20, difficulty: 'medium', questionTypes: ['single'] },
    },
  ];
}

const activityOf = (outlines: SceneOutline[]) => outlines.find((o) => o.type === 'interactive')!;

describe('sortie activity variety', () => {
  it.each(LEVELS)('%s only picks from its own options', (level) => {
    const ids = new Set(SORTIE_ACTIVITY_VARIANTS[level].map((v) => v.id));
    for (let n = 0; n < 40; n += 1) {
      expect(ids.has(pickSortieActivity([`course ${n}`], level).id)).toBe(true);
    }
  });

  it.each(LEVELS)('%s courses get more than one kind of activity', (level) => {
    const picked = new Set(
      Array.from({ length: 40 }, (_, n) => {
        const ix = activityOf(normalizeSortieOutlines(course(`course ${n}`), level));
        return `${ix.widgetType}:${ix.widgetOutline?.diagramType ?? ix.widgetOutline?.gameType}`;
      }),
    );
    expect(picked.size).toBeGreaterThan(1);
  });

  it.each(LEVELS)('%s normalizing twice gives the same activity', (level) => {
    for (let n = 0; n < 20; n += 1) {
      const once = normalizeSortieOutlines(course(`course ${n}`), level);
      const twice = normalizeSortieOutlines(once, level);
      expect(twice).toEqual(once);
      expect(activityOf(twice).description.split(ACTIVITY_FORMAT_MARKER)).toHaveLength(2);
    }
  });

  it('keeps widget settings consistent with the kind', () => {
    for (const level of LEVELS) {
      for (const activity of SORTIE_ACTIVITY_VARIANTS[level]) {
        const ix = applySortieActivity(activityOf(course('x')), activity);
        expect(ix.widgetType).toBe(activity.widgetType);
        if (activity.widgetType === 'game') {
          expect(ix.widgetOutline?.gameType).toBe(activity.gameType);
          expect(ix.widgetOutline?.diagramType).toBeUndefined();
          expect(ix.widgetOutline?.nodes).toBeUndefined();
        } else {
          expect(ix.widgetOutline?.diagramType).toBe(activity.diagramType);
          expect(ix.widgetOutline?.gameType).toBeUndefined();
          expect(ix.widgetOutline?.nodes).toEqual([{ id: 'n1', label: 'ADOC' }]);
        }
        expect(ix.description).toContain('An interactive hierarchy diagram of the commands.');
        expect(ix.description).toContain(activity.directive);
        expect(ix.description).toMatch(/Do not invent/);
      }
    }
  });

  it('replaces a title that names a different format and keeps one that fits', () => {
    const variants = SORTIE_ACTIVITY_VARIANTS.L1;
    const card = variants.find((v) => v.id === 'card-match')!;
    const hierarchy = variants.find((v) => v.id === 'hierarchy-diagram')!;
    const ix = activityOf(course('x'));
    expect(applySortieActivity(ix, card).title).toBe(card.title);
    expect(applySortieActivity(ix, hierarchy).title).toBe('RSAF Commands Structure Map');
    // The page never traces an event: the app builds the assigned format.
    const system = SORTIE_ACTIVITY_VARIANTS.L3.find((v) => v.id === 'system-diagram')!;
    expect(
      applySortieActivity({ ...ix, title: 'Apply: Trace an Unknown-Air-Track Event' }, system)
        .title,
    ).toBe(system.title);
  });

  it('assigns a format to the padded activity when the model planned none', () => {
    const outlines = course('pad').filter((o) => o.type !== 'interactive');
    const ix = activityOf(normalizeSortieOutlines(outlines, 'L2'));
    expect(SORTIE_ACTIVITY_VARIANTS.L2.map((v) => v.widgetType)).toContain(ix.widgetType);
    expect(ix.description).toContain(ACTIVITY_FORMAT_MARKER);
  });
});

describe('sortie activity reaches the content generator', () => {
  it.each(LEVELS)('%s: every option builds its own content prompt', async (level) => {
    const { generateWidgetContent } = await import('@openmaic/generation');
    for (const activity of SORTIE_ACTIVITY_VARIANTS[level]) {
      const outline = applySortieActivity(activityOf(course('x')), activity);
      let system = '';
      let user = '';
      await generateWidgetContent(outline, async (s, u) => {
        system = s;
        user = u;
        return '<!DOCTYPE html><html><body><p>ok</p></body></html>';
      });
      // Diagram and game each have their own system prompt.
      expect(system).toMatch(activity.widgetType === 'game' ? /game/i : /diagram/i);
      expect(user).toContain(activity.directive);
      expect(user).toContain(activity.gameType ?? activity.diagramType!);
    }
  });
});

import { describe, expect, it } from 'vitest';

import {
  candidateCurrentScene,
  candidateProgressPercent,
  candidateProgressPhase,
  estimateGenerationRemainingMs,
  formatRemainingDuration,
  summarizeCandidateActivity,
} from '@/lib/ground-school/candidate-progress';

describe('candidateProgressPhase', () => {
  it('maps run state and step to a coarse phase', () => {
    expect(
      candidateProgressPhase({ runState: 'preparing', step: 'research', scenesTotal: 0 }),
    ).toBe('preparing');
    expect(
      candidateProgressPhase({ runState: 'outlining', step: 'outline', scenesTotal: 0 }),
    ).toBe('outlining');
    expect(
      candidateProgressPhase({ runState: 'generating', step: 'agents', scenesTotal: 8 }),
    ).toBe('agents');
    expect(
      candidateProgressPhase({
        runState: 'generating',
        step: 'scene:0:content',
        scenesTotal: 8,
      }),
    ).toBe('scenes');
  });
});

describe('candidateCurrentScene', () => {
  it('uses the scene step when present', () => {
    expect(
      candidateCurrentScene({
        step: 'scene:2:narration',
        scenesCompleted: 2,
        scenesTotal: 8,
      }),
    ).toEqual({ current: 3, total: 8 });
  });

  it('falls back to scenesCompleted + 1', () => {
    expect(
      candidateCurrentScene({
        step: 'agents',
        scenesCompleted: 0,
        scenesTotal: 5,
      }),
    ).toEqual({ current: 1, total: 5 });
  });
});

describe('candidateProgressPercent', () => {
  it('returns null before the outline is known', () => {
    expect(candidateProgressPercent({ scenesCompleted: 0, scenesTotal: 0 })).toBeNull();
    expect(candidateProgressPercent({ scenesCompleted: null, scenesTotal: null })).toBeNull();
  });

  it('keeps a small fill while the first scene is in flight', () => {
    expect(candidateProgressPercent({ scenesCompleted: 0, scenesTotal: 8 })).toBe(4);
  });

  it('reports completed / total', () => {
    expect(candidateProgressPercent({ scenesCompleted: 2, scenesTotal: 8 })).toBe(25);
    expect(candidateProgressPercent({ scenesCompleted: 8, scenesTotal: 8 })).toBe(100);
  });
});

describe('estimateGenerationRemainingMs', () => {
  const createdAt = new Date('2026-01-01T00:00:00.000Z').toISOString();

  it('returns null until a scene has completed', () => {
    expect(
      estimateGenerationRemainingMs({
        createdAt,
        scenesCompleted: 0,
        scenesTotal: 8,
        nowMs: Date.parse(createdAt) + 60_000,
      }),
    ).toBeNull();
  });

  it('estimates from average ms per completed scene', () => {
    expect(
      estimateGenerationRemainingMs({
        createdAt,
        scenesCompleted: 2,
        scenesTotal: 8,
        nowMs: Date.parse(createdAt) + 120_000,
      }),
    ).toBe(360_000);
  });
});

describe('formatRemainingDuration', () => {
  it('formats compact remaining times', () => {
    expect(formatRemainingDuration(1_000)).toBe('1s');
    expect(formatRemainingDuration(45_000)).toBe('45s');
    expect(formatRemainingDuration(60_000)).toBe('1m');
    expect(formatRemainingDuration(200_000)).toBe('3m 20s');
    expect(formatRemainingDuration(3_600_000)).toBe('1h');
    expect(formatRemainingDuration(3_900_000)).toBe('1h 5m');
  });
});

describe('summarizeCandidateActivity', () => {
  it('keeps recent retries and failures with causes', () => {
    const lines = summarizeCandidateActivity(
      [
        { ts: 1_000, type: 'step_started', data: { step: 'outline' } },
        { ts: 2_000, type: 'outline_item', data: { index: 0 } },
        {
          ts: 3_000,
          type: 'step_retry',
          data: {
            step: 'outline',
            attempt: 2,
            maxAttempts: 3,
            cause: 'provider timeout',
          },
        },
        {
          ts: 4_000,
          type: 'step_failed',
          data: { step: 'outline', message: 'outline did not finish within 300 s' },
        },
      ],
      12,
    );
    expect(lines.map((line) => line.summary)).toEqual([
      'Started outline',
      'Retry outline 2/3: provider timeout',
      'Failed outline: outline did not finish within 300 s',
    ]);
  });
});

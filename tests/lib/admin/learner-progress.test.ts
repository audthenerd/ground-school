import { describe, expect, it } from 'vitest';

import {
  buildSceneProgress,
  computeLearnerProgress,
  computeProgressByOwner,
  EMPTY_LEARNER_PROGRESS,
  type ProgressQuizResult,
  type ProgressScene,
  type ProgressVisit,
} from '@/lib/admin/learner-progress';
import { buildLearnerSummaries } from '@/lib/admin/learner-timeline';

const scenes: ProgressScene[] = [
  { id: 's1', type: 'slide', title: 'Intro' },
  { id: 's2', type: 'quiz', title: 'Quiz 1' },
  { id: 's3', type: 'slide', title: 'Deep dive' },
  { id: 's4', type: 'quiz', title: 'Quiz 2' },
];

const visit = (ownerId: string, sceneId: string, at: string): ProgressVisit => ({
  ownerId,
  sceneId,
  visitCount: 1,
  totalDwellMs: 5_000,
  lastEnteredAt: new Date(at),
});

const result = (
  ownerId: string,
  sceneId: string,
  attempts = 1,
  at = '2026-01-01T10:30:00Z',
): ProgressQuizResult => ({
  ownerId,
  sceneId,
  attempts,
  latestEarned: 2,
  latestTotal: 3,
  latestAt: new Date(at),
});

describe('computeLearnerProgress', () => {
  it('is not started with no activity', () => {
    const progress = computeLearnerProgress({ scenes, visits: [], quizResults: [] });
    expect(progress).toEqual(EMPTY_LEARNER_PROGRESS(scenes));
    expect(progress.status).toBe('not_started');
    expect(progress.quizzesTotal).toBe(2);
  });

  it('reports the most recently entered scene as current and counts partial progress', () => {
    const progress = computeLearnerProgress({
      scenes,
      visits: [
        visit('u1', 's1', '2026-01-01T10:00:00Z'),
        visit('u1', 's3', '2026-01-01T10:20:00Z'),
        visit('u1', 's2', '2026-01-01T10:10:00Z'),
      ],
      quizResults: [result('u1', 's2')],
    });
    expect(progress.status).toBe('in_progress');
    expect(progress.scenesVisited).toBe(3);
    expect(progress.quizzesCompleted).toBe(1);
    expect(progress.currentSceneId).toBe('s3');
    expect(progress.currentSceneIndex).toBe(3);
    expect(progress.currentSceneTitle).toBe('Deep dive');
    expect(progress.courseComplete).toBe(false);
  });

  it('is completed once every scene is visited and every quiz reviewed', () => {
    const progress = computeLearnerProgress({
      scenes,
      visits: scenes.map((s, i) => visit('u1', s.id, `2026-01-01T10:0${i}:00Z`)),
      quizResults: [result('u1', 's2', 2), result('u1', 's4')],
    });
    expect(progress.status).toBe('completed');
    expect(progress.courseComplete).toBe(true);
    expect(progress.currentSceneId).toBe('s4');
  });

  it('stays in progress when all scenes are visited but a quiz is not reviewed', () => {
    const progress = computeLearnerProgress({
      scenes,
      visits: scenes.map((s, i) => visit('u1', s.id, `2026-01-01T10:0${i}:00Z`)),
      quizResults: [result('u1', 's2')],
    });
    expect(progress.status).toBe('in_progress');
    expect(progress.quizzesCompleted).toBe(1);
  });

  it('ignores visits and quiz results for scenes no longer in the classroom', () => {
    const progress = computeLearnerProgress({
      scenes,
      visits: [
        visit('u1', 'deleted', '2026-01-01T11:00:00Z'),
        visit('u1', 's1', '2026-01-01T10:00:00Z'),
      ],
      quizResults: [result('u1', 'deleted-quiz')],
    });
    expect(progress.scenesVisited).toBe(1);
    expect(progress.quizzesCompleted).toBe(0);
    expect(progress.currentSceneId).toBe('s1');
  });
});

describe('buildSceneProgress', () => {
  it('builds an ordered checklist with quiz completion details', () => {
    const rows = buildSceneProgress({
      scenes,
      visits: [
        visit('u1', 's1', '2026-01-01T10:00:00Z'),
        visit('u1', 's2', '2026-01-01T10:05:00Z'),
      ],
      quizResults: [result('u1', 's2', 3)],
    });
    expect(rows.map((r) => r.index)).toEqual([1, 2, 3, 4]);
    expect(rows[0]).toMatchObject({ sceneId: 's1', visited: true, dwellMs: 5_000 });
    expect(rows[1]).toMatchObject({
      sceneId: 's2',
      quizCompleted: true,
      quizAttempts: 3,
      quizEarned: 2,
      quizTotal: 3,
    });
    expect(rows[2]).toMatchObject({ visited: false, lastVisitedAt: null });
    expect(rows[3]).toMatchObject({ quizCompleted: false, quizAttempts: 0 });
    expect(rows[0]).not.toHaveProperty('quizCompleted');
  });
});

describe('computeProgressByOwner', () => {
  it('groups by owner', () => {
    const map = computeProgressByOwner({
      scenes,
      visits: [
        visit('u1', 's1', '2026-01-01T10:00:00Z'),
        visit('u2', 's1', '2026-01-01T10:00:00Z'),
      ],
      quizResults: [result('u2', 's2')],
    });
    expect([...map.keys()].sort()).toEqual(['u1', 'u2']);
    expect(map.get('u1')?.quizzesCompleted).toBe(0);
    expect(map.get('u2')?.quizzesCompleted).toBe(1);
  });
});

describe('buildLearnerSummaries with profiles and progress', () => {
  it('attaches identity and progress', () => {
    const progressByOwner = computeProgressByOwner({
      scenes,
      visits: [visit('u1', 's1', '2026-01-01T10:00:00Z')],
      quizResults: [],
    });
    const learners = buildLearnerSummaries({
      visits: [
        {
          ownerId: 'u1',
          visitCount: 1,
          totalDwellMs: 5_000,
          lastEnteredAt: new Date('2026-01-01T10:00:00Z'),
        },
        {
          ownerId: 'u2',
          visitCount: 1,
          totalDwellMs: 0,
          lastEnteredAt: new Date('2026-01-01T09:00:00Z'),
        },
      ],
      scores: [],
      prompts: [],
      profiles: [{ ownerId: 'u1', name: 'Ada', email: 'ada@example.com' }],
      progressByOwner,
    });
    const u1 = learners.find((l) => l.ownerId === 'u1')!;
    const u2 = learners.find((l) => l.ownerId === 'u2')!;
    expect(u1).toMatchObject({ name: 'Ada', email: 'ada@example.com' });
    expect(u1.progress?.scenesVisited).toBe(1);
    expect(u2).toMatchObject({ name: null, email: null, progress: null });
  });

  it('flags admin learners via isAdminLearner and defaults to nobody', () => {
    const base = {
      visits: [
        {
          ownerId: 'admin1',
          visitCount: 1,
          totalDwellMs: 0,
          lastEnteredAt: new Date('2026-01-01T10:00:00Z'),
        },
        {
          ownerId: 'u1',
          visitCount: 1,
          totalDwellMs: 0,
          lastEnteredAt: new Date('2026-01-01T09:00:00Z'),
        },
      ],
      scores: [],
      prompts: [],
      profiles: [{ ownerId: 'admin1', name: 'Root', email: 'root@example.com' }],
    };
    expect(buildLearnerSummaries(base).every((l) => !l.isAdmin)).toBe(true);

    const flagged = buildLearnerSummaries({
      ...base,
      isAdminLearner: ({ email }) => email === 'root@example.com',
    });
    expect(flagged.find((l) => l.ownerId === 'admin1')?.isAdmin).toBe(true);
    expect(flagged.find((l) => l.ownerId === 'u1')?.isAdmin).toBe(false);
  });
});

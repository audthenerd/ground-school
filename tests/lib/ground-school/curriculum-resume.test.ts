import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  run: null as unknown,
  retry: vi.fn(),
}));

vi.mock('@/lib/ground-school/curriculum-models', () => ({
  currentCurriculumLlmModel: () => null,
  listCurriculumChatModels: () => [],
  resolveCurriculumLlmModel: (model: string) => {
    if (model === 'other:model') return model;
    throw Object.assign(new Error('Not allowed'), { name: 'CurriculumModelRefusal' });
  },
}));
vi.mock('@/lib/server/generate-classroom-job', () => ({ requiredModelRefusal: async () => null }));
vi.mock('@/lib/server/generation/run/start', () => ({
  startGenerationRun: vi.fn(),
  startRefusal: () => null,
}));
vi.mock('@/lib/server/generation/run/runner', () => ({ wakeGenerationRunner: vi.fn() }));
vi.mock('@/lib/server/generation/run/store', () => ({
  ActiveRunLimitError: class extends Error {},
  RunCommandConflictError: class extends Error {},
  discardGenerationRun: vi.fn(),
  readGenerationRun: async () => mocks.run,
  readGenerationRunEvents: async () => [],
  retryGenerationRun: mocks.retry,
}));
vi.mock('@/lib/persistence/curriculum', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/persistence/curriculum')>();
  return {
    ...actual,
    getCurriculumCandidate: async (id: string) => ({
      id,
      slot: actual.CURRICULUM_SLOT_RSAF_COMMANDS,
      stageId: 'stage',
      runId: 'run',
      createdBy: 'admin',
      createdAt: new Date(0),
      label: 'Draft',
      status: 'failed' as const,
      assessmentLevel: 'L1' as const,
    }),
    updateCurriculumCandidate: vi.fn(async () => undefined),
  };
});

import { resumeCurriculumCandidate } from '@/lib/ground-school/curriculum-service';

function pausedAt(index: number) {
  const step = `scene:${index}:content`;
  mocks.run = {
    id: 'run',
    state: 'paused',
    stageId: 'stage',
    step,
    seq: 1,
    input: { requirement: 'x', llmModel: 'first:model' },
    outline: {
      outlines: [
        { id: 'a', type: 'slide', title: 'Intro' },
        { id: 'b', type: 'interactive', title: 'Game' },
        { id: 'c', type: 'quiz', title: 'Quiz' },
      ],
    },
    progress: { scenesCompleted: index, scenesTotal: 3 },
    error: { step, message: 'bad', errorCode: 'GENERATION_FAILED', attempts: 6 },
    updatedAt: new Date(0).toISOString(),
  };
}

describe('resuming a candidate', () => {
  beforeEach(() => {
    mocks.retry.mockReset().mockResolvedValue({});
  });

  it('reports the failed scene and passes on a new model and a skip', async () => {
    pausedAt(1);
    const view = await resumeCurriculumCandidate({
      candidateId: 'c1',
      model: ' other:model ',
      skipScene: 1,
    });
    expect(mocks.retry.mock.calls[0]![2]).toMatchObject({ llmModel: 'other:model', skipScene: 1 });
    expect(view).toMatchObject({
      errorCode: 'GENERATION_FAILED',
      failedScene: { index: 1, title: 'Game', type: 'interactive' },
      attempts: 6,
      model: 'first:model',
    });
  });

  it.each([
    [1, { model: 'unknown:model' }],
    [1, { skipScene: 2 }],
    [0, { skipScene: 0 }],
    [2, { skipScene: 2 }],
  ])('refuses invalid options for a run paused at %i: %o', async (index, options) => {
    pausedAt(index);
    await expect(
      resumeCurriculumCandidate({ candidateId: 'c1', ...options }),
    ).rejects.toMatchObject({ code: 'invalid_request' });
    expect(mocks.retry).not.toHaveBeenCalled();
  });
});

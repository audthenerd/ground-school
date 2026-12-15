import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  requiredModelRefusal: vi.fn(),
  resolveSortieRequirement: vi.fn(),
  startGenerationRun: vi.fn(),
  insertCurriculumCandidate: vi.fn(),
  readGenerationRun: vi.fn(),
}));

vi.mock('@/lib/server/generate-classroom-job', () => ({
  requiredModelRefusal: mocks.requiredModelRefusal,
}));
vi.mock('@/lib/ground-school/curriculum-models', () => ({
  currentCurriculumLlmModel: () => null,
  resolveCurriculumLlmModel: (model: string) => model,
}));
vi.mock('@/lib/server/prompt-settings', () => ({
  resolveSortieRequirement: mocks.resolveSortieRequirement,
}));
vi.mock('@/lib/server/generation/run/start', () => ({
  startGenerationRun: mocks.startGenerationRun,
  startRefusal: () => null,
}));
vi.mock('@/lib/persistence/curriculum', async () => {
  const actual = await vi.importActual<typeof import('@/lib/persistence/curriculum')>(
    '@/lib/persistence/curriculum',
  );
  return {
    ...actual,
    insertCurriculumCandidate: mocks.insertCurriculumCandidate,
    updateCurriculumCandidate: vi.fn(),
  };
});
vi.mock('@/lib/server/generation/run/store', async () => {
  const actual = await vi.importActual<typeof import('@/lib/server/generation/run/store')>(
    '@/lib/server/generation/run/store',
  );
  return {
    ...actual,
    readGenerationRun: mocks.readGenerationRun,
    readGenerationRunEvents: vi.fn().mockResolvedValue([]),
  };
});

import { createCurriculumCandidates } from '@/lib/ground-school/curriculum-service';
import { buildSortieRequirement } from '@/lib/ground-school/sortie-briefing';

describe('curriculum candidate generation requirement', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.requiredModelRefusal.mockResolvedValue(null);
    mocks.resolveSortieRequirement.mockResolvedValue(`${buildSortieRequirement('L2')}\nAdmin L2`);
    mocks.startGenerationRun.mockResolvedValue({
      id: 'run-1',
      state: 'queued',
      input: { requirement: 'x' },
    });
    mocks.insertCurriculumCandidate.mockResolvedValue({
      id: 'cand-1',
      slot: 'rsaf-commands',
      stageId: null,
      runId: 'run-1',
      createdBy: 'google:admin',
      createdAt: new Date('2026-12-15T00:00:00.000Z'),
      label: 'L2 Candidate 1',
      status: 'generating',
      assessmentLevel: 'L2',
    });
    mocks.readGenerationRun.mockResolvedValue({
      id: 'run-1',
      state: 'queued',
      stageId: null,
      step: null,
      seq: 0,
      input: { requirement: 'x' },
      progress: { scenesCompleted: 0, scenesTotal: 0 },
      outline: null,
      error: null,
      updatedAt: '2026-12-15T00:00:00.000Z',
    });
  });

  it('starts generation with the saved sortie requirement for the selected level', async () => {
    await createCurriculumCandidates({
      principal: {
        ownerId: 'google:admin',
        kind: 'google',
        roles: ['admin'],
      } as never,
      request: new Request('http://localhost/api/admin/curriculum/rsaf-commands/candidates'),
      count: 1,
      assessmentLevel: 'L2',
    });

    expect(mocks.resolveSortieRequirement).toHaveBeenCalledWith('L2');
    expect(mocks.startGenerationRun).toHaveBeenCalledWith(
      'google:admin',
      expect.objectContaining({
        requirement: `${buildSortieRequirement('L2')}\nAdmin L2`,
      }),
      expect.anything(),
    );
  });
});

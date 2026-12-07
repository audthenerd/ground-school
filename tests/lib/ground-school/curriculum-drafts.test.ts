import { describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  start: vi.fn(),
  insert: vi.fn(),
}));

vi.mock('@/lib/ground-school/curriculum-models', () => ({
  currentCurriculumLlmModel: () => null,
}));
vi.mock('@/lib/ground-school/sortie-briefing', () => ({
  buildSortieRequirement: () => 'Teach how to care for houseplants.',
}));
vi.mock('@/lib/server/generate-classroom-job', () => ({
  requiredModelRefusal: async () => null,
}));
vi.mock('@/lib/server/generation/run/start', () => ({
  startGenerationRun: mocks.start,
  startRefusal: () => null,
}));
vi.mock('@/lib/server/generation/run/store', () => ({
  readGenerationRun: async () => null,
}));
vi.mock(import('@/lib/persistence/curriculum'), async (importOriginal) => ({
  ...(await importOriginal()),
  insertCurriculumCandidate: mocks.insert,
}));

import { createCurriculumCandidates } from '@/lib/ground-school/curriculum-service';

describe('default curriculum draft count', () => {
  it('queues one Level 1 draft for one request', async () => {
    mocks.start.mockResolvedValueOnce({ id: 'run-first' });
    mocks.insert.mockImplementation(async (input: { runId: string }) => ({
      ...input,
      id: 'candidate-' + input.runId,
      status: 'generating',
      stageId: null,
      createdAt: new Date(0),
    }));

    const result = await createCurriculumCandidates({
      principal: {
        ownerId: 'test-admin',
        kind: 'user',
        roles: new Set(['admin']),
        assurance: 'verified',
      },
      request: new Request('http://localhost'),
      assessmentLevel: 'L1',
    });

    expect(mocks.start).toHaveBeenCalledOnce();
    expect(result.level).toBe('L1');
    expect(result.candidates.map(({ runId }) => runId)).toEqual(['run-first']);
  });
});

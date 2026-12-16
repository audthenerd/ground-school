import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  getCurriculumCandidate: vi.fn(),
  loadDocument: vi.fn(),
  getOwnerScopedDocumentStore: vi.fn(),
  synthesizeSceneNarration: vi.fn(),
  putSceneBringingCurrent: vi.fn(),
}));

vi.mock('@/lib/persistence/curriculum', () => ({
  CURRICULUM_SLOT_RSAF_COMMANDS: 'rsaf-commands',
  getCurriculumCandidate: mocks.getCurriculumCandidate,
}));

vi.mock('@/lib/server/agent-runtime/owner-scoped-documents', () => ({
  getOwnerScopedDocumentStore: mocks.getOwnerScopedDocumentStore,
}));

vi.mock('@/lib/server/agent-runtime/scene-tts', () => ({
  synthesizeSceneNarration: mocks.synthesizeSceneNarration,
}));

vi.mock('@/lib/server/agent-runtime/document-writes', () => ({
  putSceneBringingCurrent: mocks.putSceneBringingCurrent,
}));

vi.mock('@/lib/logger', () => ({
  createLogger: () => ({
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
  }),
}));

import {
  CurriculumRegenerateSpeechError,
  regenerateStageSpeech,
} from '@/lib/ground-school/regenerate-stage-speech';

const roster = [
  {
    id: 'teacher-1',
    name: 'Instructor',
    role: 'teacher',
    persona: 'plain',
    avatar: '/avatars/teacher.png',
    color: '#3b82f6',
    priority: 10,
    voiceConfig: { providerId: 'meralion', voiceId: 'en-SG' },
  },
];

describe('regenerateStageSpeech', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.getOwnerScopedDocumentStore.mockResolvedValue({
      loadDocument: mocks.loadDocument,
    });
    mocks.putSceneBringingCurrent.mockResolvedValue(undefined);
  });

  it('refuses unknown candidates', async () => {
    mocks.getCurriculumCandidate.mockResolvedValue(null);
    await expect(regenerateStageSpeech({ candidateId: 'missing' })).rejects.toMatchObject({
      code: 'not_found',
    });
  });

  it('refuses candidates that are still generating', async () => {
    mocks.getCurriculumCandidate.mockResolvedValue({
      id: 'c1',
      slot: 'rsaf-commands',
      stageId: 'stage-1',
      status: 'generating',
      createdBy: 'owner-1',
    });
    await expect(regenerateStageSpeech({ candidateId: 'c1' })).rejects.toBeInstanceOf(
      CurriculumRegenerateSpeechError,
    );
    await expect(regenerateStageSpeech({ candidateId: 'c1' })).rejects.toMatchObject({
      code: 'not_ready',
    });
  });

  it('force-synthesizes every scene in order and persists changed pages', async () => {
    const sceneA = {
      id: 's-a',
      stageId: 'stage-1',
      title: 'Intro',
      order: 1,
      actions: [{ type: 'speech', id: 'a1', text: 'Hello' }],
    };
    const sceneB = {
      id: 's-b',
      stageId: 'stage-1',
      title: 'Body',
      order: 0,
      actions: [{ type: 'speech', id: 'b1', text: 'World' }],
    };
    mocks.getCurriculumCandidate.mockResolvedValue({
      id: 'c1',
      slot: 'rsaf-commands',
      stageId: 'stage-1',
      status: 'ready',
      createdBy: 'owner-1',
    });
    mocks.loadDocument.mockResolvedValue({
      stage: {
        id: 'stage-1',
        name: 'RSAF Commands',
        generatedAgentConfigs: roster,
      },
      scenes: [sceneA, sceneB],
    });
    mocks.synthesizeSceneNarration
      .mockResolvedValueOnce({
        available: true,
        changed: true,
        generated: 1,
        skipped: 0,
        failed: [],
        voice: { binding: 'meralion::en-SG', source: 'roster-teacher', teacher: 'Instructor' },
      })
      .mockResolvedValueOnce({
        available: true,
        changed: false,
        generated: 0,
        skipped: 0,
        failed: [{ id: 'a1', reason: 'upstream_error' }],
        voice: { binding: 'meralion::en-SG', source: 'roster-teacher', teacher: 'Instructor' },
      });

    const result = await regenerateStageSpeech({ candidateId: 'c1' });

    expect(mocks.synthesizeSceneNarration).toHaveBeenCalledTimes(2);
    expect(mocks.synthesizeSceneNarration.mock.calls[0]?.[0]).toMatchObject({
      scene: sceneB,
      force: true,
      roster,
      ownerId: 'owner-1',
    });
    expect(mocks.synthesizeSceneNarration.mock.calls[1]?.[0]).toMatchObject({
      scene: sceneA,
      force: true,
    });
    expect(mocks.putSceneBringingCurrent).toHaveBeenCalledTimes(1);
    expect(mocks.putSceneBringingCurrent).toHaveBeenCalledWith(
      expect.anything(),
      'stage-1',
      sceneB,
    );
    expect(result).toMatchObject({
      stageId: 'stage-1',
      pages: 2,
      generated: 1,
      skipped: 0,
      failed: 1,
      available: true,
      voice: { binding: 'meralion::en-SG', source: 'roster-teacher' },
    });
  });

  it('returns tts_unavailable when synthesis reports unavailable before any work', async () => {
    mocks.getCurriculumCandidate.mockResolvedValue({
      id: 'c1',
      slot: 'rsaf-commands',
      stageId: 'stage-1',
      status: 'ready',
      createdBy: 'owner-1',
    });
    mocks.loadDocument.mockResolvedValue({
      stage: {
        id: 'stage-1',
        name: 'Course',
        generatedAgentConfigs: roster,
      },
      scenes: [{ id: 's1', stageId: 'stage-1', title: 'Intro', order: 0, actions: [] }],
    });
    mocks.synthesizeSceneNarration.mockResolvedValue({
      available: false,
      changed: false,
      generated: 0,
      skipped: 0,
      failed: [],
    });

    await expect(regenerateStageSpeech({ candidateId: 'c1' })).rejects.toMatchObject({
      code: 'tts_unavailable',
    });
    expect(mocks.putSceneBringingCurrent).not.toHaveBeenCalled();
  });
});

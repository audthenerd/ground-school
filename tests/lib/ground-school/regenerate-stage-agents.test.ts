import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  getCurriculumCandidate: vi.fn(),
  loadDocument: vi.fn(),
  saveDocument: vi.fn(),
  getOwnerScopedDocumentStore: vi.fn(),
  agentProfiles: vi.fn(),
  narrationTarget: vi.fn(),
  mediaConnections: vi.fn(),
  generateImage: vi.fn(),
  storeGeneratedAssetOrThrow: vi.fn(),
  advertisedVoices: vi.fn(() => []),
  narratorVoiceForGeneration: vi.fn(() => undefined),
}));

vi.mock('@/lib/persistence/curriculum', () => ({
  CURRICULUM_SLOT_RSAF_COMMANDS: 'rsaf-commands',
  getCurriculumCandidate: mocks.getCurriculumCandidate,
}));

vi.mock('@/lib/server/agent-runtime/owner-scoped-documents', () => ({
  getOwnerScopedDocumentStore: mocks.getOwnerScopedDocumentStore,
}));

vi.mock('@/lib/server/generation/run/services', () => ({
  defaultRunStepServices: {
    agentProfiles: mocks.agentProfiles,
    narrationTarget: mocks.narrationTarget,
    mediaConnections: mocks.mediaConnections,
    generateImage: mocks.generateImage,
  },
}));

vi.mock('@/lib/server/generation/run/narration-voice', () => ({
  advertisedVoices: mocks.advertisedVoices,
  narratorVoiceForGeneration: mocks.narratorVoiceForGeneration,
}));

vi.mock('@/lib/server/store-generated-asset', () => ({
  storeGeneratedAssetOrThrow: mocks.storeGeneratedAssetOrThrow,
}));

vi.mock('@/lib/logger', () => ({
  createLogger: () => ({
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
  }),
}));

import {
  CurriculumRegenerateAgentsError,
  regenerateStageAgents,
} from '@/lib/ground-school/regenerate-stage-agents';

describe('regenerateStageAgents', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.getOwnerScopedDocumentStore.mockResolvedValue({
      loadDocument: mocks.loadDocument,
      saveDocument: mocks.saveDocument,
    });
    mocks.narrationTarget.mockResolvedValue(null);
    mocks.mediaConnections.mockResolvedValue({
      image: { status: 'ready', connection: { providerId: 'nano-banana' } },
      video: { status: 'off' },
    });
  });

  it('refuses unknown candidates', async () => {
    mocks.getCurriculumCandidate.mockResolvedValue(null);
    await expect(regenerateStageAgents({ candidateId: 'missing' })).rejects.toMatchObject({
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
    await expect(regenerateStageAgents({ candidateId: 'c1' })).rejects.toBeInstanceOf(
      CurriculumRegenerateAgentsError,
    );
    await expect(regenerateStageAgents({ candidateId: 'c1' })).rejects.toMatchObject({
      code: 'not_ready',
    });
  });

  it('writes regenerated profiles and AI avatars onto the stage', async () => {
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
        languageDirective: 'Teach in English.',
        createdAt: 1,
        updatedAt: 1,
      },
      scenes: [{ id: 's1', title: 'Intro', order: 0 }],
    });
    mocks.agentProfiles.mockResolvedValue([
      {
        id: 'gen-teacher',
        name: 'Instructor',
        role: 'teacher',
        persona: 'plain authority',
        avatar: '/avatars/teacher.png',
        color: '#3b82f6',
        priority: 10,
      },
      {
        id: 'gen-wingman',
        name: 'Wingman',
        role: 'assistant',
        persona: 'curious peer',
        avatar: '/avatars/assist.png',
        color: '#10b981',
        priority: 7,
      },
    ]);
    mocks.generateImage
      .mockResolvedValueOnce({ bytes: Buffer.from('teacher'), mimeType: 'image/png' })
      .mockResolvedValueOnce({ bytes: Buffer.from('wingman'), mimeType: 'image/png' });
    mocks.storeGeneratedAssetOrThrow
      .mockResolvedValueOnce('ast_teacher')
      .mockResolvedValueOnce('ast_wingman');
    mocks.saveDocument.mockResolvedValue(undefined);

    const result = await regenerateStageAgents({ candidateId: 'c1' });

    expect(result.stageId).toBe('stage-1');
    expect(result.agents.map((agent) => agent.avatar)).toEqual(['ast_teacher', 'ast_wingman']);
    expect(mocks.generateImage).toHaveBeenCalledWith(
      'owner-1',
      expect.objectContaining({
        request: expect.objectContaining({ width: 512, height: 512 }),
      }),
      expect.anything(),
    );
    expect(mocks.saveDocument).toHaveBeenCalledWith(
      expect.objectContaining({
        stage: expect.objectContaining({
          agentIds: ['gen-teacher', 'gen-wingman'],
          generatedAgentConfigs: expect.arrayContaining([
            expect.objectContaining({ id: 'gen-teacher', avatar: 'ast_teacher' }),
            expect.objectContaining({ id: 'gen-wingman', avatar: 'ast_wingman' }),
          ]),
        }),
      }),
    );
  });

  it('keeps static avatars when image generation fails', async () => {
    mocks.getCurriculumCandidate.mockResolvedValue({
      id: 'c1',
      slot: 'rsaf-commands',
      stageId: 'stage-1',
      status: 'ready',
      createdBy: 'owner-1',
    });
    mocks.loadDocument.mockResolvedValue({
      stage: { id: 'stage-1', name: 'Course', createdAt: 1, updatedAt: 1 },
      scenes: [],
    });
    mocks.agentProfiles.mockResolvedValue([
      {
        id: 'gen-teacher',
        name: 'Instructor',
        role: 'teacher',
        persona: 'plain',
        avatar: '/avatars/teacher.png',
        color: '#3b82f6',
        priority: 10,
      },
      {
        id: 'gen-wingman',
        name: 'Wingman',
        role: 'assistant',
        persona: 'curious',
        avatar: '/avatars/assist.png',
        color: '#10b981',
        priority: 7,
      },
    ]);
    mocks.generateImage.mockRejectedValue(new Error('image provider down'));
    mocks.saveDocument.mockResolvedValue(undefined);

    const result = await regenerateStageAgents({ candidateId: 'c1' });

    expect(result.agents.map((agent) => agent.avatar)).toEqual([
      '/avatars/teacher.png',
      '/avatars/assist.png',
    ]);
    expect(mocks.storeGeneratedAssetOrThrow).not.toHaveBeenCalled();
  });
});

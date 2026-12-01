/**
 * Load and update curriculum-stage character voices (generatedAgentConfigs.voiceConfig).
 */
import type { AgentVoiceConfig, GeneratedAgentConfig } from '@openmaic/dsl';

import { getCurriculumCandidate } from '@/lib/persistence/curriculum';
import { getOwnerScopedDocumentStore } from '@/lib/server/agent-runtime/owner-scoped-documents';

export type StageAgentVoicesCode = 'not_found' | 'not_ready' | 'no_stage' | 'unknown_agent';

export class StageAgentVoicesError extends Error {
  readonly code: StageAgentVoicesCode;

  constructor(code: StageAgentVoicesCode, message: string) {
    super(message);
    this.name = 'StageAgentVoicesError';
    this.code = code;
  }
}

export interface StageCastResult {
  candidateId: string;
  stageId: string;
  agents: GeneratedAgentConfig[];
}

async function loadCandidateStage(candidateId: string) {
  const candidate = await getCurriculumCandidate(candidateId);
  if (!candidate) {
    throw new StageAgentVoicesError('not_found', 'Candidate not found');
  }
  if (candidate.status === 'generating' || candidate.status === 'failed') {
    throw new StageAgentVoicesError(
      'not_ready',
      `Candidate is ${candidate.status}; wait until it is ready`,
    );
  }
  if (!candidate.stageId) {
    throw new StageAgentVoicesError('no_stage', 'Candidate has no classroom stage yet');
  }

  const store = await getOwnerScopedDocumentStore(candidate.createdBy);
  const doc = await store.loadDocument(candidate.stageId);
  if (!doc?.stage) {
    throw new StageAgentVoicesError('no_stage', 'Stage document not found');
  }

  return { candidate, stageId: candidate.stageId, store, doc };
}

export async function getStageCast(candidateId: string): Promise<StageCastResult> {
  const { candidate, stageId, doc } = await loadCandidateStage(candidateId);
  return {
    candidateId: candidate.id,
    stageId,
    agents: doc.stage.generatedAgentConfigs ?? [],
  };
}

export async function updateStageAgentVoice(input: {
  candidateId: string;
  agentId: string;
  voiceConfig: AgentVoiceConfig;
}): Promise<StageCastResult> {
  const { candidate, stageId, store, doc } = await loadCandidateStage(input.candidateId);
  const agents = [...(doc.stage.generatedAgentConfigs ?? [])];
  const index = agents.findIndex((agent) => agent.id === input.agentId);
  if (index < 0) {
    throw new StageAgentVoicesError('unknown_agent', `Agent ${input.agentId} not found on stage`);
  }

  agents[index] = {
    ...agents[index]!,
    voiceConfig: {
      providerId: input.voiceConfig.providerId,
      voiceId: input.voiceConfig.voiceId,
      ...(input.voiceConfig.modelId ? { modelId: input.voiceConfig.modelId } : {}),
    },
  };

  const now = Date.now();
  await store.saveDocument({
    ...doc,
    stage: {
      ...doc.stage,
      generatedAgentConfigs: agents,
      updatedAt: now,
    },
  });

  return {
    candidateId: candidate.id,
    stageId,
    agents,
  };
}

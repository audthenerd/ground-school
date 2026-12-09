/**
 * Regenerate Instructor + Wingman profiles for a curriculum candidate stage,
 * optionally minting AI portrait avatars via the image media slot.
 */
import type { GeneratedAgentConfig } from '@openmaic/dsl';
import { DEFAULT_LANGUAGE_DIRECTIVE } from '@openmaic/generation';

import { AGENT_DEFAULT_AVATARS } from '@/lib/constants/agent-defaults';
import {
  CURRICULUM_SLOT_RSAF_COMMANDS,
  getCurriculumCandidate,
} from '@/lib/persistence/curriculum';
import { createLogger } from '@/lib/logger';
import { getOwnerScopedDocumentStore } from '@/lib/server/agent-runtime/owner-scoped-documents';
import {
  advertisedVoices,
  narratorVoiceForGeneration,
} from '@/lib/server/generation/run/narration-voice';
import { defaultRunStepServices } from '@/lib/server/generation/run/services';
import type { GeneratedAgentProfile } from '@/lib/server/generation/steps/agent-profiles';
import type { MediaConnection } from '@/lib/server/model-config/media';
import { storeGeneratedAssetOrThrow } from '@/lib/server/store-generated-asset';

const log = createLogger('RegenerateStageAgents');

export type CurriculumRegenerateAgentsCode =
  | 'not_found'
  | 'not_ready'
  | 'no_stage'
  | 'profiles_failed';

export class CurriculumRegenerateAgentsError extends Error {
  readonly code: CurriculumRegenerateAgentsCode;

  constructor(code: CurriculumRegenerateAgentsCode, message: string) {
    super(message);
    this.name = 'CurriculumRegenerateAgentsError';
    this.code = code;
  }
}

export interface RegenerateStageAgentsInput {
  candidateId: string;
  /** When false, keep static pool avatars from profile generation. Default true. */
  generateAvatars?: boolean;
  signal?: AbortSignal;
}

export interface RegenerateStageAgentsResult {
  stageId: string;
  agents: GeneratedAgentConfig[];
}

const FALLBACK_AVATARS = [...AGENT_DEFAULT_AVATARS];

function avatarCatalog() {
  return FALLBACK_AVATARS.map((path) => ({
    path,
    desc: path
      .replace(/^\/avatars\//, '')
      .replace(/\.png$/, '')
      .replace(/-/g, ' '),
  }));
}

function portraitPrompt(agent: GeneratedAgentProfile): string {
  const roleLabel =
    agent.role === 'teacher'
      ? 'subject-matter instructor'
      : agent.role === 'assistant'
        ? 'curious peer learning companion'
        : 'classroom guide';
  const identity = agent.voiceDesign?.identity?.trim();
  return [
    'Square 1:1 character portrait for an adult professional training classroom.',
    `Role: ${roleLabel} named "${agent.name}".`,
    identity ? `Appearance cue: ${identity}.` : '',
    `Persona: ${agent.persona}`,
    'Friendly illustrated style, clear face, soft solid background, no text, no logo, no watermark.',
  ]
    .filter(Boolean)
    .join(' ');
}

async function generatePortraitAvatar(input: {
  ownerId: string;
  stageId: string;
  agent: GeneratedAgentProfile;
  connection: MediaConnection;
  signal?: AbortSignal;
}): Promise<string | null> {
  try {
    const { bytes, mimeType } = await defaultRunStepServices.generateImage(
      input.ownerId,
      {
        stageId: input.stageId,
        connection: input.connection,
        request: {
          type: 'image',
          elementId: `avatar-${input.agent.id}`,
          prompt: portraitPrompt(input.agent),
          width: 512,
          height: 512,
          aspectRatio: '1:1',
          style: 'illustrated character portrait',
        },
      },
      { log, signal: input.signal },
    );
    return await storeGeneratedAssetOrThrow({
      ownerId: input.ownerId,
      stageId: input.stageId,
      bytes,
      mimeType,
      kind: 'image',
    });
  } catch (error) {
    log.warn(`Avatar generation failed for ${input.agent.name}; keeping static avatar`, error);
    return null;
  }
}

/**
 * Re-run agent profile generation for a curriculum candidate's stage and
 * optionally replace each avatar with an AI portrait.
 */
export async function regenerateStageAgents(
  input: RegenerateStageAgentsInput,
): Promise<RegenerateStageAgentsResult> {
  const candidate = await getCurriculumCandidate(input.candidateId);
  if (!candidate || candidate.slot !== CURRICULUM_SLOT_RSAF_COMMANDS) {
    throw new CurriculumRegenerateAgentsError('not_found', 'Candidate not found');
  }
  // Ready (including the live release) and superseded candidates still hold a
  // stage that can be previewed. Generating/failed do not.
  if (candidate.status === 'generating' || candidate.status === 'failed') {
    throw new CurriculumRegenerateAgentsError(
      'not_ready',
      `Candidate is ${candidate.status}; wait until it is ready`,
    );
  }
  if (!candidate.stageId) {
    throw new CurriculumRegenerateAgentsError('no_stage', 'Candidate has no classroom stage yet');
  }

  const ownerId = candidate.createdBy;
  const stageId = candidate.stageId;
  const store = await getOwnerScopedDocumentStore(ownerId);
  const doc = await store.loadDocument(stageId);
  if (!doc?.stage) {
    throw new CurriculumRegenerateAgentsError('no_stage', 'Stage document not found');
  }

  const catalog = avatarCatalog();
  const target = await defaultRunStepServices.narrationTarget(ownerId);

  let profiles: GeneratedAgentProfile[];
  try {
    profiles = await defaultRunStepServices.agentProfiles(
      ownerId,
      {
        stageInfo: {
          name: doc.stage.name,
          ...(doc.stage.description ? { description: doc.stage.description } : {}),
        },
        sceneOutlines: doc.scenes.map((scene) => ({
          title: scene.title,
        })),
        languageDirective: doc.stage.languageDirective || DEFAULT_LANGUAGE_DIRECTIVE,
        availableAvatars: catalog.map((entry) => entry.path),
        avatarDescriptions: catalog,
        availableVoices: target ? advertisedVoices(target) : [],
        narratorVoice: target ? narratorVoiceForGeneration(target, undefined) : undefined,
      },
      { log, signal: input.signal },
    );
  } catch (error) {
    log.error('Agent profile regeneration failed', error);
    throw new CurriculumRegenerateAgentsError(
      'profiles_failed',
      error instanceof Error ? error.message : 'Failed to generate agent profiles',
    );
  }

  const generateAvatars = input.generateAvatars !== false;
  let imageConnection: MediaConnection | null = null;

  if (generateAvatars) {
    const media = await defaultRunStepServices.mediaConnections(ownerId);
    if (media.image.status === 'ready') {
      imageConnection = media.image.connection;
    } else {
      log.warn('Image slot unavailable; regenerating profiles with static avatars only');
    }
  }

  const agents: GeneratedAgentConfig[] = [];
  for (const profile of profiles) {
    let avatar = profile.avatar || FALLBACK_AVATARS[0]!;
    if (imageConnection) {
      const generated = await generatePortraitAvatar({
        ownerId,
        stageId,
        agent: profile,
        connection: imageConnection,
        signal: input.signal,
      });
      if (generated) avatar = generated;
    }
    agents.push({
      id: profile.id,
      name: profile.name,
      role: profile.role,
      persona: profile.persona,
      avatar,
      color: profile.color,
      priority: profile.priority,
      ...(profile.voiceConfig ? { voiceConfig: profile.voiceConfig } : {}),
      ...(profile.voiceDesign ? { voiceDesign: profile.voiceDesign } : {}),
    });
  }

  const now = Date.now();
  await store.saveDocument({
    ...doc,
    stage: {
      ...doc.stage,
      generatedAgentConfigs: agents,
      agentIds: agents.map((agent) => agent.id),
      updatedAt: now,
    },
  });

  log.info(`Regenerated ${agents.length} agents for stage ${stageId}`);
  return { stageId, agents };
}

/**
 * Force-regenerate every speech clip on a curriculum candidate stage using
 * the current cast roster and active TTS slot.
 */
import {
  CURRICULUM_SLOT_RSAF_COMMANDS,
  getCurriculumCandidate,
} from '@/lib/persistence/curriculum';
import { createLogger } from '@/lib/logger';
import { putSceneBringingCurrent } from '@/lib/server/agent-runtime/document-writes';
import { getOwnerScopedDocumentStore } from '@/lib/server/agent-runtime/owner-scoped-documents';
import {
  synthesizeSceneNarration,
  type SceneTtsFailure,
  type SceneTtsVoice,
} from '@/lib/server/agent-runtime/scene-tts';

const log = createLogger('RegenerateStageSpeech');

export type CurriculumRegenerateSpeechCode =
  | 'not_found'
  | 'not_ready'
  | 'no_stage'
  | 'tts_unavailable';

export class CurriculumRegenerateSpeechError extends Error {
  readonly code: CurriculumRegenerateSpeechCode;

  constructor(code: CurriculumRegenerateSpeechCode, message: string) {
    super(message);
    this.name = 'CurriculumRegenerateSpeechError';
    this.code = code;
  }
}

export interface RegenerateStageSpeechInput {
  candidateId: string;
  signal?: AbortSignal;
}

export interface RegenerateStageSpeechResult {
  stageId: string;
  pages: number;
  generated: number;
  skipped: number;
  failed: number;
  failures: SceneTtsFailure[];
  voice?: SceneTtsVoice;
  available: boolean;
}

function isAbortError(error: unknown): boolean {
  if (error instanceof DOMException && error.name === 'AbortError') return true;
  if (error instanceof Error && (error.name === 'AbortError' || error.message === 'aborted')) {
    return true;
  }
  return false;
}

/**
 * Re-synthesize narration for every scene on a curriculum candidate's stage
 * with `force: true`, persisting each scene that changed.
 */
export async function regenerateStageSpeech(
  input: RegenerateStageSpeechInput,
): Promise<RegenerateStageSpeechResult> {
  const candidate = await getCurriculumCandidate(input.candidateId);
  if (!candidate || candidate.slot !== CURRICULUM_SLOT_RSAF_COMMANDS) {
    throw new CurriculumRegenerateSpeechError('not_found', 'Candidate not found');
  }
  // Ready (including the live release) and superseded candidates still hold a
  // stage that can be previewed. Generating/failed do not.
  if (candidate.status === 'generating' || candidate.status === 'failed') {
    throw new CurriculumRegenerateSpeechError(
      'not_ready',
      `Candidate is ${candidate.status}; wait until it is ready`,
    );
  }
  if (!candidate.stageId) {
    throw new CurriculumRegenerateSpeechError('no_stage', 'Candidate has no classroom stage yet');
  }

  const ownerId = candidate.createdBy;
  const stageId = candidate.stageId;
  const store = await getOwnerScopedDocumentStore(ownerId);
  const doc = await store.loadDocument(stageId);
  if (!doc?.stage) {
    throw new CurriculumRegenerateSpeechError('no_stage', 'Stage document not found');
  }

  const scenes = [...doc.scenes].sort((a, b) => a.order - b.order);
  const roster = doc.stage.generatedAgentConfigs;

  let pages = 0;
  let generated = 0;
  let skipped = 0;
  const failures: SceneTtsFailure[] = [];
  let voice: SceneTtsVoice | undefined;
  let sawAvailable = false;

  for (const scene of scenes) {
    if (input.signal?.aborted) break;

    pages += 1;
    let summary;
    try {
      summary = await synthesizeSceneNarration({
        scene,
        force: true,
        roster,
        ownerId,
        signal: input.signal,
      });
    } catch (error) {
      if (isAbortError(error) || input.signal?.aborted) break;
      throw error;
    }

    if (!summary.available) {
      if (!sawAvailable && generated === 0 && failures.length === 0) {
        throw new CurriculumRegenerateSpeechError(
          'tts_unavailable',
          'No enabled server TTS capability is available',
        );
      }
      // Mid-run unavailability: stop without further mutations.
      break;
    }

    sawAvailable = true;
    generated += summary.generated;
    skipped += summary.skipped;
    failures.push(...summary.failed);
    if (summary.voice) voice = summary.voice;

    if (summary.changed) {
      await putSceneBringingCurrent(store, stageId, scene);
    }
  }

  const result: RegenerateStageSpeechResult = {
    stageId,
    pages,
    generated,
    skipped,
    failed: failures.length,
    failures,
    available: sawAvailable,
    ...(voice ? { voice } : {}),
  };

  log.info(
    `Regenerated speech for stage ${stageId}: ${generated} generated, ${failures.length} failed across ${pages} pages`,
  );
  return result;
}

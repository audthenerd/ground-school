/**
 * Admin curriculum operations: start candidate generation runs, refresh
 * candidate status from generation runs, approve a shared release per level.
 */
import { refreshDeploymentConfig } from '@/lib/server/model-config/runtime';
import { randomUUID } from 'node:crypto';

import {
  approveCurriculumCandidate,
  CurriculumApproveError,
  CurriculumDeleteError,
  CURRICULUM_SLOT_RSAF_COMMANDS,
  deleteCurriculumCandidate as deleteCurriculumCandidateRow,
  getCurriculumCandidate,
  getCurriculumRelease,
  insertCurriculumCandidate,
  listCurriculumCandidates,
  listCurriculumReleases,
  updateCurriculumCandidate,
  type CurriculumCandidateRow,
  type CurriculumReleaseRow,
  type CurriculumSlot,
} from '@/lib/persistence/curriculum';
import {
  type AssessmentLevel,
  ASSESSMENT_LEVELS,
  DEFAULT_CURRICULUM_DRAFT_COUNT,
  assessmentLevelHelperText,
  parseAssessmentLevel,
} from '@/lib/ground-school/assessment-level';
import { bankReadinessForLevels } from '@/lib/ground-school/bank-readiness';
import {
  currentCurriculumLlmModel,
  listCurriculumChatModels,
  resolveCurriculumLlmModel,
  type CurriculumModelOption,
} from '@/lib/ground-school/curriculum-models';
import {
  summarizeCandidateActivity,
  type CandidateActivityLine,
} from '@/lib/ground-school/candidate-progress';
import type { FailedScene } from '@/lib/ground-school/candidate-issues';
import { isSkippableScene, sceneIndexOfStep } from '@/lib/ground-school/skippable-scene';
import { resolveSortieRequirement } from '@/lib/server/prompt-settings';
import { createLogger } from '@/lib/logger';
import { getOwnerScopedDocumentStore } from '@/lib/server/agent-runtime/owner-scoped-documents';
import { parseRunInput } from '@/lib/server/generation/run/input';
import { startGenerationRun, startRefusal } from '@/lib/server/generation/run/start';
import { generationRunConfig } from '@/lib/server/generation/run/config';
import { wakeGenerationRunner } from '@/lib/server/generation/run/runner';
import {
  ActiveRunLimitError,
  discardGenerationRun,
  readGenerationRun,
  readGenerationRunEvents,
  retryGenerationRun,
  RunCommandConflictError,
} from '@/lib/server/generation/run/store';
import type { OwnerPrincipal } from '@/lib/server/identity/types';
import { requiredModelRefusal } from '@/lib/server/generate-classroom-job';

export { CURRICULUM_SLOT_RSAF_COMMANDS, CurriculumApproveError, CurriculumDeleteError };
export type { CurriculumSlot, CandidateActivityLine };

export class CurriculumResumeError extends Error {
  constructor(
    readonly code: 'not_found' | 'not_paused' | 'active_run_limit' | 'conflict' | 'invalid_request',
    message: string,
  ) {
    super(message);
    this.name = 'CurriculumResumeError';
  }
}

const log = createLogger('CurriculumService');

export interface CurriculumCandidateView {
  id: string;
  slot: string;
  stageId: string | null;
  runId: string;
  createdBy: string;
  createdAt: string;
  label: string | null;
  status: CurriculumCandidateRow['status'];
  assessmentLevel: AssessmentLevel;
  runState: string | null;
  /** Current run step id (e.g. `outline`, `agents`, `scene:2:content`), when known. */
  step: string | null;
  scenesCompleted: number | null;
  scenesTotal: number | null;
  outlineTitle: string | null;
  /** Why a failed/paused run stopped, when the generation run recorded one. */
  errorMessage: string | null;
  /** Step id the run paused on (from `run.error.step`), when known. */
  errorStep: string | null;
  /** The failure's error code (e.g. `GENERATION_FAILED`, `PROVIDER_QUOTA_EXHAUSTED`). */
  errorCode: string | null;
  /** The scene the run failed at, when it failed on one. */
  failedScene: FailedScene | null;
  /** How many times the failed step was tried. */
  attempts: number | null;
  /** The `provider:model` this run generates with, when it names one. */
  model: string | null;
  /** Last time the generation run row advanced (ISO), when known. */
  runUpdatedAt: string | null;
  /** Recent step/retry/failure lines from the run event log. */
  activity: CandidateActivityLine[];
}

export interface CurriculumReleaseView {
  stageId: string;
  candidateId: string;
  approvedBy: string;
  approvedAt: string;
  assessmentLevel: AssessmentLevel;
}

export interface CurriculumOverview {
  slot: typeof CURRICULUM_SLOT_RSAF_COMMANDS;
  /** @deprecated Prefer `releases` — kept as the L1 release for older clients. */
  release: CurriculumReleaseView | null;
  releases: CurriculumReleaseView[];
  candidates: CurriculumCandidateView[];
  /** Authorized chat models admins may pick for generation. */
  models: CurriculumModelOption[];
  /** Current deployment default / last-applied llm slot. */
  currentModel: string | null;
  bankReadiness: ReturnType<typeof bankReadinessForLevels>;
  levelHelpers: Record<AssessmentLevel, string>;
}

function releaseView(row: CurriculumReleaseRow): CurriculumReleaseView {
  return {
    stageId: row.stageId,
    candidateId: row.candidateId,
    approvedBy: row.approvedBy,
    approvedAt: row.approvedAt.toISOString(),
    assessmentLevel: row.assessmentLevel,
  };
}

async function loadCandidateActivity(
  runId: string,
  seq: number,
  status: CurriculumCandidateRow['status'],
): Promise<CandidateActivityLine[]> {
  // Generating / failed / ready all get a trailing event window for the admin
  // diagnostics panel. Superseded rows skip the run read entirely upstream.
  if (status !== 'generating' && status !== 'failed' && status !== 'ready') return [];
  // Read a trailing window of the event log (seq is the last event).
  const afterSeq = Math.max(0, seq - 80);
  try {
    const events = await readGenerationRunEvents(runId, afterSeq, 80);
    return summarizeCandidateActivity(events, 12);
  } catch (error) {
    log.warn(`Failed to read generation run activity for ${runId}`, error);
    return [];
  }
}

async function syncCandidateFromRun(
  candidate: CurriculumCandidateRow,
  ownerId: string,
): Promise<CurriculumCandidateView> {
  if (candidate.status === 'superseded') {
    return {
      id: candidate.id,
      slot: candidate.slot,
      stageId: candidate.stageId,
      runId: candidate.runId,
      createdBy: candidate.createdBy,
      createdAt: candidate.createdAt.toISOString(),
      label: candidate.label,
      status: candidate.status,
      assessmentLevel: candidate.assessmentLevel,
      runState: null,
      step: null,
      scenesCompleted: null,
      scenesTotal: null,
      outlineTitle: null,
      errorMessage: null,
      errorStep: null,
      errorCode: null,
      failedScene: null,
      attempts: null,
      model: null,
      runUpdatedAt: null,
      activity: [],
    };
  }

  const run = await readGenerationRun(candidate.runId, ownerId);
  let status = candidate.status;
  let stageId = candidate.stageId;

  if (run) {
    stageId = run.stageId ?? stageId;
    if (run.state === 'completed' && run.stageId) {
      status = 'ready';
    } else if (run.state === 'paused' || run.state === 'ended') {
      status = 'failed';
    } else {
      status = 'generating';
    }

    if (status !== candidate.status || stageId !== candidate.stageId) {
      await updateCurriculumCandidate(candidate.id, { status, stageId });
    }
  }

  const activity = run ? await loadCandidateActivity(run.id, run.seq, status) : [];
  const errorStep = run?.error?.step?.trim()
    ? run.error.step.trim()
    : status === 'failed' && run?.step?.trim()
      ? run.step.trim()
      : null;
  const failedIndex = status === 'failed' ? sceneIndexOfStep(errorStep) : null;
  const failedOutline = failedIndex === null ? undefined : run?.outline?.outlines?.[failedIndex];

  return {
    id: candidate.id,
    slot: candidate.slot,
    stageId,
    runId: candidate.runId,
    createdBy: candidate.createdBy,
    createdAt: candidate.createdAt.toISOString(),
    label: candidate.label,
    status,
    assessmentLevel: candidate.assessmentLevel,
    runState: run?.state ?? null,
    step: run?.step ?? null,
    scenesCompleted: run?.progress.scenesCompleted ?? null,
    scenesTotal: run?.progress.scenesTotal ?? null,
    outlineTitle: run?.outline?.courseTitle ?? run?.outline?.outlines?.[0]?.title ?? null,
    errorMessage: run?.error?.message?.trim() ? run.error.message.trim() : null,
    errorStep,
    errorCode: run?.error?.errorCode ?? null,
    failedScene:
      failedOutline && failedIndex !== null
        ? { index: failedIndex, title: failedOutline.title, type: failedOutline.type }
        : null,
    attempts: run?.error?.attempts ?? (run?.error ? 1 : null),
    model: run?.input?.llmModel ?? null,
    runUpdatedAt: run?.updatedAt ?? null,
    activity,
  };
}

export async function getCurriculumOverview(
  slot: CurriculumSlot,
  filterLevel?: AssessmentLevel,
): Promise<CurriculumOverview> {
  const [releases, candidates] = await Promise.all([
    listCurriculumReleases(slot),
    listCurriculumCandidates(slot, filterLevel),
    refreshDeploymentConfig(),
  ]);
  const views = await Promise.all(candidates.map((c) => syncCandidateFromRun(c, c.createdBy)));
  const releaseViews = releases.map(releaseView);
  const l1 = releaseViews.find((r) => r.assessmentLevel === 'L1') ?? null;
  return {
    slot: CURRICULUM_SLOT_RSAF_COMMANDS,
    release: l1,
    releases: releaseViews,
    candidates: views,
    models: listCurriculumChatModels(),
    currentModel: currentCurriculumLlmModel(),
    bankReadiness: bankReadinessForLevels(),
    levelHelpers: Object.fromEntries(
      ASSESSMENT_LEVELS.map((level) => [level, assessmentLevelHelperText(level)]),
    ) as Record<AssessmentLevel, string>,
  };
}

export async function createCurriculumCandidates(input: {
  principal: OwnerPrincipal;
  request: Request;
  count?: number;
  /** Optional `provider:model` from the deployment allowlist. */
  model?: string;
  assessmentLevel?: AssessmentLevel;
}): Promise<{
  candidates: CurriculumCandidateView[];
  model: string | null;
  level: AssessmentLevel;
}> {
  const count = Math.min(Math.max(input.count ?? DEFAULT_CURRICULUM_DRAFT_COUNT, 1), 5);
  const level = parseAssessmentLevel(input.assessmentLevel, 'L1');
  const { ownerId } = input.principal;

  await refreshDeploymentConfig();
  const refused = await requiredModelRefusal(ownerId);
  if (refused) {
    throw Object.assign(new Error(refused.message), {
      name: 'CurriculumModelRefusal',
      code: refused.code,
      status: 400,
    });
  }

  let appliedModel: string | null = currentCurriculumLlmModel();
  if (input.model?.trim()) {
    appliedModel = resolveCurriculumLlmModel(input.model.trim());
  }

  const parsed = parseRunInput({
    requirement: await resolveSortieRequirement(level),
    materialIds: [],
    outlineReview: 'auto',
    ...(appliedModel ? { llmModel: appliedModel } : {}),
  });
  if (!parsed.ok) {
    throw Object.assign(new Error(parsed.message), {
      name: 'CurriculumInputError',
      code: 'INVALID_REQUEST',
      status: 400,
    });
  }

  const modelLabel = appliedModel ? ` · ${appliedModel}` : '';
  const created: CurriculumCandidateView[] = [];
  for (let i = 0; i < count; i += 1) {
    try {
      const run = await startGenerationRun(ownerId, parsed.value, {
        principal: input.principal,
        request: input.request,
        origin: 'generate-classroom',
      });
      const row = await insertCurriculumCandidate({
        slot: CURRICULUM_SLOT_RSAF_COMMANDS,
        runId: run.id,
        createdBy: ownerId,
        label: `${level} Candidate ${i + 1}${modelLabel}`,
        assessmentLevel: level,
      });
      created.push(await syncCandidateFromRun(row, ownerId));
    } catch (error) {
      const refusal = startRefusal(error);
      if (refusal) {
        throw Object.assign(new Error(refusal.message), {
          name: 'CurriculumStartRefusal',
          code: refusal.code,
          status: refusal.status,
        });
      }
      throw error;
    }
  }

  return { candidates: created, model: appliedModel, level };
}

export async function approveCurriculumRelease(input: {
  candidateId: string;
  approvedBy: string;
}): Promise<CurriculumReleaseView> {
  const candidate = await getCurriculumCandidate(input.candidateId);
  if (candidate) {
    await syncCandidateFromRun(candidate, candidate.createdBy);
  }
  const release = await approveCurriculumCandidate({
    slot: CURRICULUM_SLOT_RSAF_COMMANDS,
    candidateId: input.candidateId,
    approvedBy: input.approvedBy,
  });
  return releaseView(release);
}

export async function getPublicCurriculumStageId(
  slot: CurriculumSlot = CURRICULUM_SLOT_RSAF_COMMANDS,
  assessmentLevel: AssessmentLevel = 'L1',
): Promise<string | null> {
  const release = await getCurriculumRelease(slot, assessmentLevel);
  return release?.stageId ?? null;
}

export async function getPublicCurriculumReleases(
  slot: CurriculumSlot = CURRICULUM_SLOT_RSAF_COMMANDS,
): Promise<CurriculumReleaseView[]> {
  const releases = await listCurriculumReleases(slot);
  return releases.map(releaseView);
}

/**
 * Delete a curriculum candidate classroom: clear live release if needed,
 * delete the stage document (or discard an in-progress run), then drop the row.
 */
export async function deleteCurriculumCandidate(input: {
  candidateId: string;
}): Promise<{ clearedRelease: boolean; stageId: string | null }> {
  const existing = await getCurriculumCandidate(input.candidateId);
  if (!existing || existing.slot !== CURRICULUM_SLOT_RSAF_COMMANDS) {
    throw new CurriculumDeleteError('not_found', 'Candidate not found');
  }

  const { deleted, clearedRelease, stageId } = await deleteCurriculumCandidateRow({
    slot: CURRICULUM_SLOT_RSAF_COMMANDS,
    candidateId: input.candidateId,
  });

  if (stageId) {
    try {
      const store = await getOwnerScopedDocumentStore(deleted.createdBy);
      await store.deleteDocument(stageId);
    } catch (error) {
      log.warn(`Failed to delete classroom stage ${stageId} for candidate ${deleted.id}`, error);
    }
  } else {
    try {
      await discardGenerationRun(deleted.runId, deleted.createdBy);
    } catch (error) {
      if (!(error instanceof RunCommandConflictError)) {
        log.warn(`Failed to discard run ${deleted.runId} for candidate ${deleted.id}`, error);
      }
    }
  }

  return { clearedRelease, stageId };
}

/**
 * Resume a failed/paused candidate generation run at the step it stopped on.
 * Uses the candidate owner's run identity so an admin can retry any candidate.
 */
export async function resumeCurriculumCandidate(input: {
  candidateId: string;
  /** Another authorized `provider:model` for the rest of the run. */
  model?: string;
  /** The failed scene to leave out of the course. */
  skipScene?: number;
}): Promise<CurriculumCandidateView> {
  const existing = await getCurriculumCandidate(input.candidateId);
  if (!existing || existing.slot !== CURRICULUM_SLOT_RSAF_COMMANDS) {
    throw new CurriculumResumeError('not_found', 'Candidate not found');
  }

  await refreshDeploymentConfig();
  const synced = await syncCandidateFromRun(existing, existing.createdBy);
  if (synced.runState !== 'paused') {
    throw new CurriculumResumeError(
      'not_paused',
      synced.runState
        ? `Run is ${synced.runState.replaceAll('_', ' ')}, not paused`
        : 'Generation run is not paused',
    );
  }

  let llmModel: string | undefined;
  if (input.model !== undefined) {
    try {
      llmModel = resolveCurriculumLlmModel(input.model.trim());
    } catch (error) {
      if ((error as { name?: string })?.name !== 'CurriculumModelRefusal') throw error;
      throw new CurriculumResumeError('invalid_request', (error as Error).message);
    }
  }
  if (input.skipScene !== undefined) {
    const scene = synced.failedScene;
    if (!scene || scene.index !== input.skipScene) {
      throw new CurriculumResumeError(
        'invalid_request',
        'Only the scene this run failed at can be skipped',
      );
    }
    if (!isSkippableScene(scene.index, scene.type)) {
      throw new CurriculumResumeError(
        'invalid_request',
        'Only a later slide or an interactive activity can be skipped',
      );
    }
  }

  try {
    const result = await retryGenerationRun(
      existing.runId,
      existing.createdBy,
      {
        commandId: `curriculum-resume-${existing.id}-${randomUUID()}`,
        ...(llmModel ? { llmModel } : {}),
        ...(input.skipScene !== undefined ? { skipScene: input.skipScene } : {}),
      },
      { maxActiveRunsPerOwner: generationRunConfig().maxActiveRunsPerOwner },
    );
    if (!result) {
      throw new CurriculumResumeError('not_found', 'Generation run not found');
    }
  } catch (error) {
    if (error instanceof CurriculumResumeError) throw error;
    if (error instanceof ActiveRunLimitError) {
      throw new CurriculumResumeError('active_run_limit', error.message);
    }
    if (error instanceof RunCommandConflictError) {
      throw new CurriculumResumeError('conflict', error.message);
    }
    throw error;
  }

  wakeGenerationRunner();
  await updateCurriculumCandidate(existing.id, { status: 'generating' });
  const refreshed = await getCurriculumCandidate(existing.id);
  if (!refreshed) {
    throw new CurriculumResumeError('not_found', 'Candidate not found after resume');
  }
  return syncCandidateFromRun(refreshed, refreshed.createdBy);
}

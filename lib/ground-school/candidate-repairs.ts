/**
 * Background repairs of a finished curriculum candidate.
 *
 * Each scene is saved as soon as its repair is done, with a targeted update
 * of that scene. Progress lives in this server process only: after a restart
 * the checklist shows what is left.
 */
import { refreshDeploymentConfig } from '@/lib/server/model-config/runtime';
import { randomUUID } from 'node:crypto';

import type { Queryable } from '@openmaic/storage/document/pg';

import { splitLongSpeechActions } from '@/lib/audio/tts-utils';
import type { FlashcardDeck } from '@/lib/classroom/flashcards';
import type { AppDocumentOutline, AppStage } from '@/lib/document-store/persistence-types';
import { validateAppScene } from '@/lib/document-store/validators';
import type { CandidateRepairJob, CandidateRepairKind } from '@/lib/ground-school/candidate-issues';
import {
  listCurriculumChatModels,
  resolveCurriculumLlmModel,
} from '@/lib/ground-school/curriculum-models';
import {
  auditNarration,
  lacksNarrationScript,
  narratedLines,
  type ClipChecker,
} from '@/lib/ground-school/narration-audit';
import { createLogger } from '@/lib/logger';
import { replaceClassroomFlashcardDeckIn } from '@/lib/persistence/classroom-flashcards';
import {
  CURRICULUM_SLOT_RSAF_COMMANDS,
  getCurriculumCandidate,
  listCurriculumReleases,
} from '@/lib/persistence/curriculum';
import { forwardOwnerWrite } from '@/lib/persistence/owner-merges';
import { getServerPersistenceProvider } from '@/lib/persistence/server-provider';
import { readStageMeta } from '@/lib/persistence/stage-meta';
import { classroomClipChecker } from '@/lib/server/admin/narration-audit';
import { getBackgroundDocumentStore } from '@/lib/server/agent-runtime/owner-scoped-documents';
import { buildClassroomFlashcardDeck } from '@/lib/server/classroom-flashcard-deck';
import { STEP_DEADLINES_MS, withDeadline } from '@/lib/server/generation/run/deadline';
import { touchRunCourseIn } from '@/lib/server/generation/run/document';
import { runFailureCode } from '@/lib/server/generation/run/failure-code';
import { withGenerationLlmOverride } from '@/lib/server/generation/run/llm-override';
import {
  clipNarrator,
  newClipSession,
  runNarrator,
} from '@/lib/server/generation/run/narration-clip';
import { FIRST_SCENE_MAX_RETRIES } from '@/lib/server/generation/run/retry';
import {
  defaultRunStepServices,
  type NarratedClip,
  type RunStepServices,
} from '@/lib/server/generation/run/services';
import {
  assertCourseWritableIn,
  currentOwnerOf,
  readGenerationRun,
  type StoredRun,
} from '@/lib/server/generation/run/store';
import { refreshGenerationSystemPromptCache } from '@/lib/server/prompt-settings';
import type { Action, SpeechAction } from '@/lib/types/action';
import type { SceneOutline } from '@/lib/types/generation';
import type { AppScene } from '@/lib/types/stage';

const log = createLogger('CandidateRepairs');

const REPAIR_TIMEOUT_MS = 30 * 60_000;
/** A transiently failing voice provider stops the repair after this many lines in a row. */
const MAX_CONSECUTIVE_CLIP_FAILURES = 3;

export type CandidateRepairErrorCode =
  | 'not_found'
  | 'not_ready'
  | 'busy'
  | 'invalid_model'
  | 'confirmation_required';

export class CandidateRepairError extends Error {
  constructor(
    readonly code: CandidateRepairErrorCode,
    message: string,
  ) {
    super(message);
    this.name = 'CandidateRepairError';
  }
}

type CourseDocument = { stage: AppStage; scenes: AppScene[]; outline?: unknown };

export interface RepairDeps {
  services: Pick<
    RunStepServices,
    'narrationTarget' | 'narrateClip' | 'releaseAssets' | 'sceneActions' | 'sleep'
  >;
  document: CourseDocument;
  run: Pick<StoredRun, 'input' | 'outline' | 'agents'> | null;
  ownerId: string;
  stageId: string;
  checkClip: ClipChecker;
  /** Targeted read-modify-write of one scene as it is now. */
  mutateScene: (
    sceneId: string,
    mutate: (scene: AppScene | null) => AppScene | null,
  ) => Promise<boolean>;
  buildDeck: typeof buildClassroomFlashcardDeck;
  replaceDeck: (deck: FlashcardDeck) => Promise<void>;
}

type Progress = Pick<CandidateRepairJob, 'done' | 'total'>;

const JOBS_KEY = Symbol.for('ground-school.candidate-repairs');
const holder = globalThis as typeof globalThis & { [JOBS_KEY]?: Map<string, CandidateRepairJob> };
const jobs: Map<string, CandidateRepairJob> = (holder[JOBS_KEY] ??= new Map());

export function getCandidateRepair(candidateId: string): CandidateRepairJob | null {
  const job = jobs.get(candidateId);
  return job ? { ...job } : null;
}

const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error));

function orderedScenes(document: CourseDocument): AppScene[] {
  return [...document.scenes].sort((a, b) => a.order - b.order);
}

function speechLines(scene: AppScene): SpeechAction[] {
  return narratedLines(scene) as SpeechAction[];
}

async function isPlayable(line: SpeechAction, checkClip: ClipChecker): Promise<boolean> {
  return !!line.audioId && (await checkClip(line.audioId)) === 'present';
}

async function voiceRecorder(deps: RepairDeps, signal: AbortSignal, onlyProvider?: string) {
  const target = await deps.services.narrationTarget(deps.ownerId);
  if (!target) return null;
  const session = newClipSession();
  const { stage } = deps.document;
  const narrate = clipNarrator({
    services: deps.services,
    ownerId: deps.ownerId,
    target,
    teacher: runNarrator({
      customAgents: deps.run?.agents?.customAgents,
      generatedAgentConfigs: stage.generatedAgentConfigs ?? deps.run?.agents?.generatedAgentConfigs,
    }),
    preference: deps.run?.input.voice,
    stageId: deps.stageId,
    languageDirective: stage.languageDirective ?? deps.run?.outline?.languageDirective,
    fence: async (tx: Queryable) => {
      await tx.query('SELECT 1 FROM stage_meta WHERE stage_id = $1 FOR UPDATE', [deps.stageId]);
      await assertCourseWritableIn(tx, deps.stageId);
    },
    retry: {
      label: `repair ${deps.stageId}`,
      maxRetries: FIRST_SCENE_MAX_RETRIES,
      refusalStatus: 400,
      sleep: deps.services.sleep,
      signal,
    },
    label: `repair ${deps.stageId} clip`,
    signal,
    log,
    session,
    guarded: true,
    ...(onlyProvider ? { onlyProvider } : {}),
  });

  let failures = 0;
  let lastFailure: string | null = null;
  let streak = 0;

  /** Voice one scene's lines and save them together. Throws on a permanent refusal or an outage. */
  const recordScene = async (
    scene: AppScene,
    lines: SpeechAction[],
    progress?: Progress,
  ): Promise<void> => {
    const made: Array<{ line: SpeechAction; clip: NarratedClip }> = [];
    let stop: Error | null = null;
    try {
      for (const line of lines) {
        const outcome = await narrate(line, `tts_s${scene.order}_${line.id}`);
        if (progress) progress.done += 1;
        if ('failure' in outcome) {
          failures += 1;
          streak += 1;
          lastFailure = outcome.failure.reason;
          if (outcome.failure.permanent || session.refusal) {
            stop = new Error(
              `The voice provider refused to record more audio: ${session.refusal ?? lastFailure}`,
            );
            break;
          }
          if (outcome.failure.refused || streak >= MAX_CONSECUTIVE_CLIP_FAILURES) {
            stop = new Error(`Audio recording stopped: ${lastFailure}`);
            break;
          }
          continue;
        }
        streak = 0;
        made.push({ line: { ...line }, clip: outcome.clip });
      }

      if (!made.length) return;
      const kept = new Set<string>();
      await deps.mutateScene(scene.id, (current) => {
        kept.clear();
        if (!current) return null;
        const byId = new Map(made.map((entry) => [entry.line.id, entry]));
        let changed = false;
        const actions = (current.actions ?? []).map((action) => {
          const entry = byId.get(action.id);
          if (!entry || action.type !== 'speech') return action;
          // Drop the clip when the line's text, or its audio, changed meanwhile.
          if (action.text !== entry.line.text || action.audioId !== entry.line.audioId) {
            return action;
          }
          changed = true;
          kept.add(entry.clip.assetId);
          const next: SpeechAction & { audioUrl?: string } = {
            ...action,
            audioId: entry.clip.assetId,
            audioProvider: entry.clip.providerId,
          };
          delete next.audioInvalidated;
          delete next.audioUrl;
          return next;
        });
        return changed ? ({ ...current, actions, updatedAt: Date.now() } as AppScene) : null;
      });
      const dropped = made.filter(({ clip }) => !kept.has(clip.assetId));
      made.splice(0, made.length, ...dropped);
    } finally {
      if (made.length) {
        await deps.services.releaseAssets(
          deps.ownerId,
          made.map(({ clip }) => clip.assetId),
          { log },
        );
      }
    }
    if (stop) throw stop;
  };

  const settle = () => {
    if (failures) {
      throw new Error(
        `${failures} ${failures === 1 ? 'line' : 'lines'} could not be recorded: ${lastFailure}`,
      );
    }
  };
  return { target, recordScene, settle };
}

async function repairClips(
  deps: RepairDeps,
  progress: Progress,
  signal: AbortSignal,
  mode: 'audio' | 'voices',
): Promise<void> {
  const scenes = orderedScenes(deps.document);
  let main: string | undefined;
  if (mode === 'voices') {
    const audit = await auditNarration(deps.stageId, scenes, deps.checkClip);
    if (!audit.mainProvider || !audit.otherVoiceSlides.length) return;
    main = audit.mainProvider;
  }
  const work: Array<{ scene: AppScene; lines: SpeechAction[] }> = [];
  for (const scene of scenes) {
    const lines: SpeechAction[] = [];
    for (const line of speechLines(scene)) {
      if (mode === 'audio') {
        if (!(await isPlayable(line, deps.checkClip))) lines.push(line);
      } else if (
        line.audioProvider &&
        line.audioProvider !== main &&
        (await isPlayable(line, deps.checkClip))
      ) {
        lines.push(line);
      }
    }
    if (lines.length) work.push({ scene, lines });
  }
  progress.total = work.reduce((sum, { lines }) => sum + lines.length, 0);
  if (!progress.total) return;
  const recorder = await voiceRecorder(deps, signal, main);
  if (!recorder) throw new Error('No server voice provider is enabled.');
  for (const { scene, lines } of work) await recorder.recordScene(scene, lines, progress);
  recorder.settle();
}

/** The generation input of a stored slide, from its canvas and the document outline. */
export function storedSlideInput(scene: AppScene, outlines: readonly SceneOutline[]) {
  const matched = scene.outlineId ? outlines.find((o) => o.id === scene.outlineId) : undefined;
  const outline: SceneOutline =
    matched && matched.type === 'slide'
      ? matched
      : {
          id: scene.outlineId ?? scene.id,
          type: 'slide',
          title: scene.title,
          description: scene.title,
          keyPoints: [],
          order: scene.order,
        };
  if (scene.content.type !== 'slide') throw new Error(`${scene.title} is not a slide`);
  const { canvas } = scene.content;
  return {
    outline,
    allOutlines: outlines.some((o) => o.id === outline.id) ? [...outlines] : [outline],
    content: {
      elements: structuredClone(canvas.elements),
      ...(canvas.background ? { background: canvas.background } : {}),
    },
  };
}

async function repairScripts(deps: RepairDeps, progress: Progress, signal: AbortSignal) {
  const scenes = orderedScenes(deps.document);
  const missing = scenes.filter((scene) => lacksNarrationScript(scene));
  progress.total = missing.length;
  if (!missing.length) return;
  const outlines = (deps.document.outline as AppDocumentOutline | undefined)?.outlines ?? [];
  const { stage } = deps.document;
  const agents = stage.generatedAgentConfigs?.length
    ? stage.generatedAgentConfigs.map(({ id, name, role, persona }) => ({
        id,
        name,
        role,
        persona: persona ?? '',
      }))
    : deps.run?.agents?.agents;
  const recorder = await voiceRecorder(deps, signal);
  const previousSpeeches = (scene: AppScene): string[] => {
    for (let i = scenes.indexOf(scene) - 1; i >= 0; i -= 1) {
      const lines = speechLines(scenes[i]!);
      if (lines.length) return lines.map((line) => line.text);
    }
    return [];
  };

  const failed: string[] = [];
  let audioStopped: string | null = null;
  for (const scene of missing) {
    signal.throwIfAborted();
    let actions: Action[];
    try {
      const generated = await withDeadline(
        `repair narration ${scene.id}`,
        STEP_DEADLINES_MS.sceneActions,
        signal,
        (callSignal) =>
          deps.services.sceneActions(
            deps.ownerId,
            {
              ...storedSlideInput(scene, outlines),
              stageId: deps.stageId,
              agents,
              previousSpeeches: previousSpeeches(scene),
              languageDirective: stage.languageDirective ?? deps.run?.outline?.languageDirective,
              requireNarration: true,
              requirement: deps.run?.input.requirement,
            },
            { log, signal: callSignal },
          ),
      );
      actions = (generated.scene.actions ?? []) as Action[];
      if (recorder) actions = splitLongSpeechActions(actions, recorder.target.providerId);
      const next = { ...scene, actions } as AppScene;
      if (!narratedLines(next).length) throw new Error('the model returned no narration');
      if (!validateAppScene(next).valid) throw new Error('the model returned invalid actions');
    } catch (error) {
      if (signal.aborted) throw error;
      failed.push(`${scene.title}: ${errorText(error)}`);
      progress.done += 1;
      const code = runFailureCode(error);
      if (
        code.errorCode === 'PROVIDER_QUOTA_EXHAUSTED' ||
        code.statusCode === 401 ||
        code.statusCode === 403
      ) {
        break;
      }
      continue;
    }
    const wrote = await deps.mutateScene(scene.id, (current) =>
      current && lacksNarrationScript(current)
        ? ({ ...current, actions, updatedAt: Date.now() } as AppScene)
        : null,
    );
    if (wrote) {
      const repaired = { ...scene, actions } as AppScene;
      scenes[scenes.indexOf(scene)] = repaired;
      if (recorder && !audioStopped) {
        try {
          await recorder.recordScene(repaired, speechLines(repaired));
        } catch (error) {
          if (signal.aborted) throw error;
          audioStopped = errorText(error);
        }
      }
    }
    progress.done += 1;
  }
  if (failed.length) {
    throw new Error(
      `Could not write narration for ${failed.length} of ${missing.length} ${
        missing.length === 1 ? 'slide' : 'slides'
      }. ${failed[0]}`,
    );
  }
  if (audioStopped) throw new Error(`Narration was written, but audio is missing. ${audioStopped}`);
  recorder?.settle();
}

async function repairFlashcards(deps: RepairDeps, progress: Progress, signal: AbortSignal) {
  progress.total = 1;
  let reason = 'The model did not return a usable deck.';
  const deck = await deps.buildDeck(orderedScenes(deps.document), signal, deps.ownerId, {
    onFallback: (why) => {
      reason = why;
    },
  });
  signal.throwIfAborted();
  if (deck.method !== 'ai') {
    throw new Error(`The current flashcards were kept. ${reason}`);
  }
  await deps.replaceDeck(deck);
  progress.done = 1;
}

/** Run one repair to completion; throws with the reason it failed. */
export async function executeRepair(
  kind: CandidateRepairKind,
  deps: RepairDeps,
  progress: Progress,
  signal: AbortSignal,
  model?: string | null,
): Promise<void> {
  const body = () => {
    switch (kind) {
      case 'audio':
      case 'voices':
        return repairClips(deps, progress, signal, kind);
      case 'narration-script':
        return repairScripts(deps, progress, signal);
      case 'flashcards':
        return repairFlashcards(deps, progress, signal);
    }
  };
  await (model ? withGenerationLlmOverride(model, body) : body());
}

async function productionDeps(ownerOf: string, stageId: string): Promise<Omit<RepairDeps, 'run'>> {
  const ownerId = await currentOwnerOf(ownerOf);
  const store = await getBackgroundDocumentStore(ownerOf);
  const document = await store.loadDocument(stageId);
  if (!document) throw new Error('The classroom no longer exists.');
  return {
    services: defaultRunStepServices,
    document,
    ownerId,
    stageId,
    checkClip: await classroomClipChecker(stageId),
    mutateScene: (sceneId, mutate) =>
      store.mutateScene(stageId, sceneId, mutate, async (tx, wrote) => {
        if (wrote) await touchRunCourseIn(tx, stageId);
      }),
    buildDeck: buildClassroomFlashcardDeck,
    replaceDeck: async (deck) => {
      const { withTransaction } = await getServerPersistenceProvider(
        process.env.DATABASE_URL ?? '',
      );
      await withTransaction(async (tx) => {
        await forwardOwnerWrite(tx, ownerId);
        await tx.query('SELECT 1 FROM stage_meta WHERE stage_id = $1 FOR UPDATE', [stageId]);
        const meta = await readStageMeta(tx, stageId);
        if (!meta || meta.deletedAt !== null) throw new Error('The classroom no longer exists.');
        await assertCourseWritableIn(tx, stageId);
        await replaceClassroomFlashcardDeckIn(tx, stageId, deck);
      });
    },
  };
}

/** The candidate's original model, while it is still authorized. */
function originalModel(model: string | undefined): string | null {
  if (!model) return null;
  return listCurriculumChatModels().some((option) => option.id === model) ? model : null;
}

export async function startCandidateRepair(input: {
  candidateId: string;
  kind: CandidateRepairKind;
  model?: string;
  confirmLive?: boolean;
}): Promise<CandidateRepairJob> {
  const candidate = await getCurriculumCandidate(input.candidateId);
  if (!candidate || candidate.slot !== CURRICULUM_SLOT_RSAF_COMMANDS) {
    throw new CandidateRepairError('not_found', 'Candidate not found');
  }
  const { stageId } = candidate;
  if ((candidate.status !== 'ready' && candidate.status !== 'superseded') || !stageId) {
    throw new CandidateRepairError(
      'not_ready',
      `Only finished candidates can be repaired (this one is ${candidate.status})`,
    );
  }
  await refreshDeploymentConfig();
  let chosen: string | null = null;
  if (input.model !== undefined) {
    try {
      chosen = resolveCurriculumLlmModel(input.model.trim());
    } catch (error) {
      if ((error as { name?: string })?.name !== 'CurriculumModelRefusal') throw error;
      throw new CandidateRepairError('invalid_model', errorText(error));
    }
  }
  const releases = await listCurriculumReleases(CURRICULUM_SLOT_RSAF_COMMANDS);
  const live = releases.some((r) => r.candidateId === candidate.id || r.stageId === stageId);
  if (live && !input.confirmLive) {
    throw new CandidateRepairError(
      'confirmation_required',
      'This classroom is live. Confirm before repairing it.',
    );
  }
  const run = await readGenerationRun(candidate.runId, candidate.createdBy);

  // Checked after the awaits, so two requests cannot both start.
  if (jobs.get(candidate.id)?.status === 'running') {
    throw new CandidateRepairError('busy', 'A repair is already running on this candidate');
  }
  const job: CandidateRepairJob = {
    id: randomUUID(),
    kind: input.kind,
    status: 'running',
    done: 0,
    total: 0,
    model: chosen ?? originalModel(run?.input.llmModel),
    error: null,
    startedAt: new Date().toISOString(),
    finishedAt: null,
  };
  jobs.set(candidate.id, job);

  const signal = AbortSignal.timeout(REPAIR_TIMEOUT_MS);
  void (async () => {
    try {
      await refreshGenerationSystemPromptCache();
      const deps = await productionDeps(candidate.createdBy, stageId);
      await executeRepair(input.kind, { ...deps, run }, job, signal, job.model);
      job.status = 'succeeded';
    } catch (error) {
      log.warn(`Repair ${input.kind} of candidate ${candidate.id} failed`, error);
      job.status = 'failed';
      job.error = signal.aborted
        ? 'The repair took too long. Finished work was saved.'
        : errorText(error);
    } finally {
      job.finishedAt = new Date().toISOString();
    }
  })();
  return { ...job };
}

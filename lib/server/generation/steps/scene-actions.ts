/**
 * Scene actions: generate the playback actions (speech, spotlights, ...) for
 * one scene from its outline and content, with the course context (the
 * scene's place among all outlines and the speeches of the scenes before it),
 * and assemble the complete scene. The logic of 1.1.x's
 * POST /api/generate/scene-actions.
 */
import { prepareVisionImages } from '../vision-images';
import { callLLM } from '@/lib/ai/llm';
import {
  generateSceneActions as generateActions,
  isAbortError,
  buildCompleteScene,
  buildVisionUserContent,
  type SceneGenerationContext,
  type AgentInfo,
} from '@openmaic/generation';
import type {
  SceneOutline,
  GeneratedSlideContent,
  GeneratedQuizContent,
  GeneratedInteractiveContent,
  GeneratedPBLContent,
  GeneratedProbePackContent,
} from '@/lib/types/generation';
import type { SpeechAction } from '@/lib/types/action';
import type { PBLContent } from '@/lib/types/stage';
import { normalizeLegacyPBLContent } from '@/lib/pbl/legacy/read';
import { withGenerationSystemPrompt } from '@/lib/ground-school/generation-system-prompt';
import { DEFAULT_SORTIE_TOPICS, isScenarioItemId } from '@/lib/ground-school/question-bank';
import { teachesFactsOnly } from '@/lib/ground-school/sortie-presence';
import { lectureSlidePoints } from '@/lib/ground-school/lecture-slides';
import { narratedLines } from '@/lib/ground-school/narration-audit';
import {
  missedPointsCorrection,
  NARRATE_EVERY_POINT,
  unspokenPoints,
} from '@/lib/ground-school/narration-coverage';
import { validateAppScene } from '@/lib/document-store/validators';
import { withoutQuestionIdsInOutline, withoutQuestionTalk } from '@/lib/ground-school/question-ids';

import { StepRefusal, type StepContext, type StepLanguageModel } from './context';

export interface SceneActionsInput {
  outline: SceneOutline;
  /** Every outline of the course, for the scene's page index and the titles around it. */
  allOutlines: SceneOutline[];
  content:
    | GeneratedSlideContent
    | GeneratedQuizContent
    | GeneratedInteractiveContent
    | GeneratedPBLContent
    | GeneratedProbePackContent
    | PBLContent;
  stageId: string;
  agents?: AgentInfo[];
  /** What the scenes before this one said, for continuity. */
  previousSpeeches?: string[];
  userProfile?: string;
  languageDirective?: string;
  /**
   * Sortie classrooms: when a slide comes back without speech, or with speech
   * that leaves points of the slide out, ask once more before settling for the
   * better answer.
   */
  requireNarration?: boolean;
  /** What the course was asked to be; an L1 sortie is given no scenario items. */
  requirement?: string;
  /** The scene-actions stage's model. */
  model: StepLanguageModel;
}

const NARRATION_CORRECTION = `# Narration required

Your previous answer for this slide had no spoken narration. Every slide must be
narrated: include at least one speech action whose text explains this slide aloud.`;

/** The narration retry's own budget, so a slow retry still leaves the first answer. */
const NARRATION_RETRY_BUDGET_MS = 60_000;
/** The whole step's time with the retry, short of the run's 180-second step deadline. */
const NARRATION_STEP_BUDGET_MS = 165_000;

export type SceneActionsRefusal = 'assembly-failed';

export type GeneratedScene = NonNullable<ReturnType<typeof buildCompleteScene>>;

export interface SceneActionsResult {
  scene: GeneratedScene;
  /** This scene's speeches, for the scenes after it. */
  previousSpeeches: string[];
}

export async function generateSceneActions(
  input: SceneActionsInput,
  ctx: StepContext,
): Promise<SceneActionsResult> {
  const { outline, allOutlines, content, stageId, agents, userProfile, languageDirective } = input;
  const {
    model: languageModel,
    modelInfo,
    modelString,
    thinkingConfig,
    serverManaged,
  } = input.model;
  const { log } = ctx;

  // Detect vision capability
  const hasVision = !!modelInfo?.capabilities?.vision;

  // AI call function (actions typically don't use vision, but kept for consistency)
  const points =
    input.requireNarration && outline.type === 'slide' && 'elements' in content
      ? lectureSlidePoints(outline.title, content)
      : [];
  let override: { instruction: string; signal?: AbortSignal } | undefined =
    points.length > 1 ? { instruction: NARRATE_EVERY_POINT } : undefined;
  const aiCall = async (
    systemPrompt: string,
    userPrompt: string,
    images?: Array<{ id: string; src: string }>,
  ): Promise<string> => {
    const base = withGenerationSystemPrompt(systemPrompt, {
      questionBankTopics: DEFAULT_SORTIE_TOPICS,
      factsOnly: teachesFactsOnly(input.requirement),
    });
    const system = override ? `${base}\n\n${override.instruction}` : base;
    const abortSignal = override?.signal ?? ctx.signal;
    if (images?.length && hasVision) {
      const safeImages = await prepareVisionImages(images, log);
      const result = await callLLM(
        {
          model: languageModel,
          // A run cancels the call when it loses its lease or its course.
          abortSignal,
          system,
          messages: [
            {
              role: 'user' as const,
              content: buildVisionUserContent(userPrompt, safeImages),
            },
          ],
          maxOutputTokens: modelInfo?.outputWindow,
          maxRetries: 0,
        },
        'scene-actions',
        undefined,
        thinkingConfig,
        { serverManaged },
      );
      return result.text;
    }
    const result = await callLLM(
      {
        model: languageModel,
        abortSignal,
        system,
        prompt: userPrompt,
        maxOutputTokens: modelInfo?.outputWindow,
        maxRetries: 0,
      },
      'scene-actions',
      undefined,
      thinkingConfig,
      { serverManaged },
    );
    return result.text;
  };

  // ── Build cross-scene context ──
  const allTitles = allOutlines.map((o) => o.title);
  const pageIndex = allOutlines.findIndex((o) => o.id === outline.id);
  const generationCtx: SceneGenerationContext = {
    pageIndex: (pageIndex >= 0 ? pageIndex : 0) + 1,
    totalPages: allOutlines.length,
    allTitles,
    previousSpeeches: input.previousSpeeches ?? [],
  };

  // Assessor probe packs are interview instruments — no agent narration.
  if (outline.type === 'probe_pack' && 'probes' in content && content.type === 'probe_pack') {
    log.info(`Assembling probe pack without actions: "${outline.title}"`);
    const scene = buildCompleteScene(outline, content, [], stageId);
    if (!scene) {
      throw new StepRefusal<SceneActionsRefusal>(
        'assembly-failed',
        `Failed to build probe pack scene: ${outline.title}`,
      );
    }
    return { scene, previousSpeeches: [] };
  }

  // ── Generate actions ──
  log.info(`Generating actions: "${outline.title}" (${outline.type}) [model=${modelString}]`);

  const generationContent = (
    'type' in content && content.type === 'pbl' ? normalizeLegacyPBLContent(content) : content
  ) as
    | GeneratedSlideContent
    | GeneratedQuizContent
    | GeneratedInteractiveContent
    | GeneratedPBLContent;

  const spokenOutline = withoutQuestionIdsInOutline(outline, isScenarioItemId);
  const writeActions = async () => {
    const written = await generateActions(spokenOutline, generationContent, aiCall, {
      ctx: generationCtx,
      agents,
      userProfile,
      languageDirective,
    });
    // A line that was only about a question-bank item goes with it.
    return written.flatMap((action): typeof written => {
      if (action.type !== 'speech') return [action];
      const text = withoutQuestionTalk(action.text);
      return text ? [{ ...action, text }] : [];
    });
  };
  const startedAt = Date.now();
  const actions = await writeActions();

  log.info(`Generated ${actions.length} actions for: "${outline.title}"`);

  // ── Build complete scene ──
  let scene = buildCompleteScene(outline, generationContent, actions, stageId);

  const retryMs = Math.min(
    NARRATION_RETRY_BUDGET_MS,
    NARRATION_STEP_BUDGET_MS - (Date.now() - startedAt),
  );
  const missedIn = (made: GeneratedScene) =>
    unspokenPoints(
      points,
      narratedLines(made).map((line) => String(line.text)),
    );
  const silent = scene && !narratedLines(scene).length;
  const missed = scene ? missedIn(scene) : [];
  if (
    scene &&
    input.requireNarration &&
    retryMs > 0 &&
    outline.type === 'slide' &&
    (silent || missed.length)
  ) {
    log.warn(
      silent
        ? `Slide "${outline.title}" has no narration; retrying once`
        : `The narration of "${outline.title}" leaves out ${missed.length} of ${points.length} points; retrying once`,
    );
    const budget = AbortSignal.timeout(retryMs);
    override = {
      instruction: silent ? NARRATION_CORRECTION : missedPointsCorrection(missed),
      signal: ctx.signal ? AbortSignal.any([ctx.signal, budget]) : budget,
    };
    try {
      const retried = await writeActions();
      const repaired = buildCompleteScene(outline, generationContent, retried, stageId, {
        sceneId: scene.id,
      });
      if (repaired && narratedLines(repaired).length && validateAppScene(repaired).valid) {
        const left = missedIn(repaired).length;
        if (silent || left < missed.length) scene = repaired;
        if (left) {
          log.warn(
            `The narration of "${outline.title}" still leaves out ${Math.min(left, missed.length)} of ${points.length} points`,
          );
        }
      } else {
        log.warn(`Slide "${outline.title}" got no better narration from the retry`);
      }
    } catch (error) {
      if (ctx.signal?.aborted || (isAbortError(error) && !budget.aborted)) throw error;
      log.warn(`Narration retry for "${outline.title}" failed; keeping the first answer`, error);
    }
  }

  if (!scene) {
    log.error(`Failed to build scene: "${outline.title}"`);
    throw new StepRefusal<SceneActionsRefusal>(
      'assembly-failed',
      `Failed to build scene: ${outline.title}`,
    );
  }

  // ── Extract speeches for cross-scene coherence ──
  const previousSpeeches = (scene.actions || [])
    .filter((a): a is SpeechAction => a.type === 'speech')
    .map((a) => a.text);

  log.info(
    `Scene assembled successfully: "${outline.title}" — ${scene.actions?.length ?? 0} actions`,
  );

  return { scene, previousSpeeches };
}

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
import { DEFAULT_SORTIE_TOPICS } from '@/lib/ground-school/question-bank';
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
  /** The scene-actions stage's model. */
  model: StepLanguageModel;
}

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
  const aiCall = async (
    systemPrompt: string,
    userPrompt: string,
    images?: Array<{ id: string; src: string }>,
  ): Promise<string> => {
    const system = withGenerationSystemPrompt(systemPrompt, {
      questionBankTopics: DEFAULT_SORTIE_TOPICS,
    });
    if (images?.length && hasVision) {
      const safeImages = await prepareVisionImages(images, log);
      const result = await callLLM(
        {
          model: languageModel,
          // A run cancels the call when it loses its lease or its course.
          abortSignal: ctx.signal,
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
        abortSignal: ctx.signal,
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

  const written = await generateActions(
    withoutQuestionIdsInOutline(outline),
    generationContent,
    aiCall,
    {
      ctx: generationCtx,
      agents,
      userProfile,
      languageDirective,
    },
  );
  // A line that was only about a question-bank item goes with it.
  const actions = written.flatMap((action): typeof written => {
    if (action.type !== 'speech') return [action];
    const text = withoutQuestionTalk(action.text);
    return text ? [{ ...action, text }] : [];
  });

  log.info(`Generated ${actions.length} actions for: "${outline.title}"`);

  // ── Build complete scene ──
  const scene = buildCompleteScene(outline, generationContent, actions, stageId);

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

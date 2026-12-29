/**
 * Per-run chat model override for generation (e.g. admin curriculum picker).
 *
 * Stored on {@link GenerationRunInput.llmModel} and applied while the runner
 * executes that claim, so locked deployment `llm` slots do not block switching
 * among authorized deployment models.
 */
import { AsyncLocalStorage } from 'node:async_hooks';

import { attachModelFallback } from '@/lib/ai/model-fallbacks';
import { languageModelFor } from '@/lib/server/model-config/llm';
import { deploymentConfig, lookupStage } from '@/lib/server/model-config/runtime';
import {
  resolveModelReference,
  type ResolvedModelTarget,
} from '@/lib/server/model-config/resolve-slot';
import type { LlmStage } from '@/lib/server/model-routes';
import type { ResolvedModel } from '@/lib/server/resolve-model';

const storage = new AsyncLocalStorage<string>();

/** Run `fn` with a chat model override (`provider:model`). */
export function withGenerationLlmOverride<T>(modelRef: string, fn: () => T): T {
  return storage.run(modelRef, fn);
}

export function generationLlmOverride(): string | undefined {
  return storage.getStore();
}

/**
 * Resolve an authorized deployment chat model for the current override, or
 * null when none is set. Only the model is overridden: the stage's slot still
 * decides the thinking mode, and a retry still goes to a configured model.
 */
export async function resolveGenerationLlmOverride(
  stage: LlmStage,
  workspaceId: string | null,
): Promise<ResolvedModel | null> {
  const ref = generationLlmOverride();
  if (!ref) return null;
  // Resolving the stage first also refreshes the deployment configuration.
  const resolution = await lookupStage(stage, workspaceId);
  const { layer } = deploymentConfig();
  if (!layer) {
    throw new Error(`No deployment model configuration to resolve ${ref}`);
  }
  const target = resolveModelReference(ref, 'chat', [layer]);
  const slot = resolution.status === 'assigned' ? resolution : undefined;
  const resolved = await languageModelFor(target, slot?.thinking);
  // The slot's own fallback; when that is the model already chosen, the slot's
  // model takes its place, so a retry never repeats the one that just failed.
  const retry = [slot?.fallback, slot].find(
    (candidate) => candidate && !sameModel(candidate, target),
  );
  attachModelFallback(resolved.model, async () => {
    if (!slot?.fallback || !retry) return null;
    const built = await languageModelFor(retry, slot.thinking);
    return { model: built.model, modelString: built.modelString };
  });
  return resolved;
}

function sameModel(a: ResolvedModelTarget, b: ResolvedModelTarget): boolean {
  return a.providerId === b.providerId && a.modelId === b.modelId;
}

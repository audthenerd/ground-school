/**
 * Per-run chat model override for generation (e.g. admin curriculum picker).
 *
 * Stored on {@link GenerationRunInput.llmModel} and applied while the runner
 * executes that claim, so locked deployment `llm` slots do not block switching
 * among authorized deployment models.
 */
import { AsyncLocalStorage } from 'node:async_hooks';

import { attachModelFallback } from '@/lib/ai/model-fallbacks';
import { slotForStage } from '@/lib/config/model-slots';
import { languageModelFor } from '@/lib/server/model-config/llm';
import { deploymentConfig } from '@/lib/server/model-config/runtime';
import {
  resolveModelReference,
  resolveSlot,
  type ResolvedModelTarget,
} from '@/lib/server/model-config/resolve-slot';
import type { LlmStage } from '@/lib/server/model-routes';
import type { ResolvedModel } from '@/lib/server/resolve-model';
import type { ThinkingConfig } from '@/lib/types/provider';

const storage = new AsyncLocalStorage<string>();

/** Run `fn` with a chat model override (`provider:model`). */
export function withGenerationLlmOverride<T>(modelRef: string, fn: () => T): T {
  return storage.run(modelRef, fn);
}

export function generationLlmOverride(): string | undefined {
  return storage.getStore();
}

function sameTarget(a: ResolvedModelTarget, b: ResolvedModelTarget): boolean {
  return a.providerId === b.providerId && a.modelId === b.modelId;
}

/**
 * Resolve an authorized deployment chat model for the current override, or
 * null when none is set. The stage's deployment slot still supplies its
 * thinking config and its fallback model, so picking a model does not drop
 * "thinking off" on long structured stages or the retry on a second model.
 */
export async function resolveGenerationLlmOverride(
  stage: LlmStage = 'scene-content',
): Promise<ResolvedModel | null> {
  const ref = generationLlmOverride();
  if (!ref) return null;
  const { layer } = deploymentConfig();
  if (!layer) {
    throw new Error(`No deployment model configuration to resolve ${ref}`);
  }
  const target = resolveModelReference(ref, 'chat', [layer]);

  let thinking: ThinkingConfig | undefined;
  let fallback: ResolvedModelTarget | undefined;
  try {
    const slot = resolveSlot(slotForStage(stage), [layer]);
    if (slot.status === 'assigned') {
      thinking = slot.thinking;
      fallback = slot.fallback;
    }
  } catch {
    // A slot the deployment cannot resolve leaves the override as chosen.
  }

  const resolved = await languageModelFor(target, thinking);
  attachModelFallback(resolved.model, async () => {
    if (!fallback || sameTarget(fallback, target)) return null;
    const built = await languageModelFor(fallback, thinking);
    return { model: built.model, modelString: built.modelString };
  });
  return resolved;
}

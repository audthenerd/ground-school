import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ lookupStage: vi.fn() }));
const target = (modelId: string) => ({ providerId: 'nvidia', registryId: 'openai', modelId });

vi.mock('@/lib/server/model-config/runtime', () => ({
  deploymentConfig: () => ({ layer: {} }),
  lookupStage: mocks.lookupStage,
}));
vi.mock('@/lib/server/model-config/resolve-slot', () => ({
  resolveModelReference: (ref: string) => target(ref.slice('nvidia:'.length)),
}));
vi.mock('@/lib/server/model-config/llm', () => ({
  languageModelFor: async (t: { modelId: string }, thinkingConfig: unknown) => ({
    model: { modelId: t.modelId },
    modelString: t.modelId,
    thinkingConfig,
  }),
}));

import { attachedModelFallback } from '@/lib/ai/model-fallbacks';
import {
  resolveGenerationLlmOverride,
  withGenerationLlmOverride,
} from '@/lib/server/generation/run/llm-override';

const resolve = (ref: string) =>
  withGenerationLlmOverride(ref, () => resolveGenerationLlmOverride('scene-actions', 'ws'));
const retryOf = async (resolved: Awaited<ReturnType<typeof resolve>>) =>
  (await attachedModelFallback(resolved!.model)?.())?.modelString;

describe('generation model override', () => {
  beforeEach(() => {
    mocks.lookupStage.mockResolvedValue({
      status: 'assigned',
      ...target('main'),
      thinking: { mode: 'disabled' },
      fallback: target('backup'),
    });
  });

  it('keeps the slot thinking mode and fallback for the chosen model', async () => {
    const resolved = await resolve('nvidia:picked');
    expect(resolved).toMatchObject({
      modelString: 'picked',
      thinkingConfig: { mode: 'disabled' },
    });
    expect(await retryOf(resolved)).toBe('backup');
    expect(mocks.lookupStage).toHaveBeenCalledWith('scene-actions', 'ws');
  });

  it('retries on the slot model when the chosen model is the fallback', async () => {
    expect(await retryOf(await resolve('nvidia:backup'))).toBe('main');
  });

  it('has no fallback when the slot configures none', async () => {
    mocks.lookupStage.mockResolvedValue({ status: 'assigned', ...target('main') });
    expect(await retryOf(await resolve('nvidia:picked'))).toBeUndefined();
  });

  it('resolves nothing without an override', async () => {
    expect(await resolveGenerationLlmOverride('scene-actions', 'ws')).toBeNull();
  });
});

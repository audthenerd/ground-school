import { afterEach, describe, expect, it } from 'vitest';
import { attachedModelFallback } from '@/lib/ai/model-fallbacks';
import { setDeploymentConfigForTests } from '@/lib/server/model-config/runtime';
import {
  resolveGenerationLlmOverride,
  withGenerationLlmOverride,
} from '@/lib/server/generation/run/llm-override';
import {
  listCurriculumChatModels,
  resolveCurriculumLlmModel,
} from '@/lib/ground-school/curriculum-models';

function deploy() {
  setDeploymentConfigForTests({
    layer: {
      source: 'deployment',
      config: {
        providers: {
          nvidia: {
            preset: 'openai-compatible',
            baseUrl: 'https://integrate.api.nvidia.com/v1',
            apiKey: 'nvapi-test',
            models: ['nvidia/nemotron-lightning', 'nvidia/nemotron-bolt'],
          },
          google: { preset: 'google', apiKey: 'g-test', models: ['gemini-3.5-flash-lite'] },
          'elevenlabs-tts': {
            preset: 'elevenlabs-tts',
            apiKey: 'eleven-test',
            models: ['eleven_multilingual_v2', 'eleven_flash_v2_5'],
          },
        },
        slots: {
          llm: {
            model: 'nvidia:nvidia/nemotron-lightning',
            fallback: 'nvidia:nvidia/nemotron-bolt',
          },
          'course.actions': {
            model: 'nvidia:nvidia/nemotron-lightning',
            fallback: 'nvidia:nvidia/nemotron-bolt',
            thinking: { enabled: false },
          },
          tts: 'elevenlabs-tts:eleven_multilingual_v2',
        },
      },
    },
    legacy: false,
    notices: [],
  });
}

afterEach(() => setDeploymentConfigForTests());

describe('generation LLM override', () => {
  it('keeps the stage thinking config and fallback for the chosen model', async () => {
    deploy();
    const resolved = await withGenerationLlmOverride('google:gemini-3.5-flash-lite', () =>
      resolveGenerationLlmOverride('scene-actions', null),
    );

    expect(resolved?.modelString).toBe('google:gemini-3.5-flash-lite');
    expect(resolved?.thinkingConfig).toEqual({ enabled: false });
    const fallback = await attachedModelFallback(resolved!.model)?.();
    expect(fallback?.modelString).toBe('openai:nvidia/nemotron-bolt');
  });

  it('falls back to the slot model when its fallback was the one chosen', async () => {
    deploy();
    const resolved = await withGenerationLlmOverride('nvidia:nvidia/nemotron-bolt', () =>
      resolveGenerationLlmOverride('scene-actions', null),
    );

    const fallback = await attachedModelFallback(resolved!.model)?.();
    expect(fallback?.modelString).toBe('openai:nvidia/nemotron-lightning');
  });

  it('returns null without an override', async () => {
    deploy();
    expect(await resolveGenerationLlmOverride('scene-actions', null)).toBeNull();
  });
});

describe('curriculum chat models', () => {
  it('lists chat models only, never TTS models', () => {
    deploy();
    const ids = listCurriculumChatModels().map((model) => model.id);

    expect(ids).toEqual([
      'google:gemini-3.5-flash-lite',
      'nvidia:nvidia/nemotron-bolt',
      'nvidia:nvidia/nemotron-lightning',
    ]);
    expect(() => resolveCurriculumLlmModel('elevenlabs-tts:eleven_multilingual_v2')).toThrow(
      /not authorized/,
    );
  });
});

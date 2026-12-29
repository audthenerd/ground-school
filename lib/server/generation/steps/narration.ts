import { configuredDefaultVoice } from '@/lib/audio/provider-default-voice';
/**
 * Narration: synthesize one speech line through the tts slot's provider.
 * Moved from POST /api/generate/tts, which keeps resolving the slot (with the
 * request's deprecated provider fields) and mapping provider errors to its
 * responses.
 *
 * When the slot is MERaLiON and synthesis fails (quota, 5xx, timeout), retry
 * once with ElevenLabs if that provider is server-configured. TTS slots cannot
 * declare YAML fallbacks (LLM-only), so this is the classroom failover path.
 */
import { authorizeMediaModel } from '@/lib/server/model-config/media';
import {
  generateTTS,
  TTSRequestTimeoutError,
  type TTSGenerationResult,
} from '@/lib/audio/tts-providers';
import {
  TTS_PROVIDERS,
  DEFAULT_TTS_MODELS,
  DEFAULT_TTS_VOICES,
  isQwenCloneVoice,
} from '@/lib/audio/constants';
import type { ConfiguredTTSVoice, TTSModelConfig, TTSProviderId } from '@/lib/audio/types';
import { isPermanentTtsFailure } from '@/lib/audio/tts-failure';
import { deploymentConfig } from '@/lib/server/model-config/runtime';
import { storedDeploymentActive } from '@/lib/server/model-config/stored-state';
import { getProviderPreset, registryDefaultBaseUrl } from '@/lib/config/provider-presets';
import { VOXCPM_AUTO_VOICE_ID, VOXCPM_TTS_PROVIDER_ID } from '@/lib/audio/voxcpm';
import { recordGenerationUsage } from '@/lib/server/usage-storage';
import {
  isServerConfiguredProvider,
  isServerTTSProviderDisabled,
  resolveTTSApiKey,
  resolveTTSBaseUrl,
  resolveTTSModel,
  slotTTSModel,
} from '@/lib/server/provider-config';
import { adapterOptions, type MediaConnection } from '@/lib/server/model-config/media';

import { StepRefusal, type StepContext } from './context';

export interface NarrationInput {
  text: string;
  /** The audio's id, for the log. */
  audioId: string;
  /** The tts slot's connection. */
  connection: MediaConnection;
  /** The provider the voice was chosen for, when the caller names one. */
  requestedProviderId?: string;
  /** The voice to speak with; the provider's default when absent or chosen for another provider. */
  requestedVoice?: string;
  /** The model a deprecated request names; it applies only to a requested provider. */
  requestedModelId?: string;
  speed?: number;
  /** How to wait for a provider that limits requests a minute. */
  pacing?: TTSModelConfig['pacing'];
  /** The voice's provider options (a VoxCPM voice prompt or registered voice, say). */
  providerOptions?: Record<string, unknown>;
  /** Filled in as the provider and voice resolve, for the caller's failure log. */
  trace?: { providerId?: string; voice?: string };
  /** Voice with this provider alone, without falling back to another. */
  onlyProvider?: string;
}

export type NarrationRefusal =
  /** Neither the request nor the provider has a voice. */
  | 'voice-missing'
  /** The slot's provider speaks in the browser, not on the server. */
  | 'client-side-provider'
  /** The automatic voice needs the agent's voice context. */
  | 'voice-context-required'
  /** The provider needs a key and none is configured. */
  | 'missing-api-key';

export interface NarrationResult extends TTSGenerationResult {
  providerId: string;
  modelId?: string;
}

export async function synthesizeNarration(
  input: NarrationInput,
  ctx: StepContext,
): Promise<NarrationResult> {
  const { text, audioId, connection, requestedProviderId, requestedVoice } = input;
  const ttsProviderOptions = input.providerOptions;
  const trace = input.trace ?? {};
  const ttsProviderId = connection.providerId;
  trace.providerId = ttsProviderId;
  // A voice belongs to its provider: the request's voice unless it was
  // chosen for another provider, in which case the provider's default.
  const ttsVoice =
    requestedVoice && (!requestedProviderId || requestedProviderId === ttsProviderId)
      ? requestedVoice
      : configuredDefaultVoice(connection.options, connection.voices) ||
        DEFAULT_TTS_VOICES[ttsProviderId as keyof typeof DEFAULT_TTS_VOICES] ||
        requestedVoice;
  trace.voice = ttsVoice;
  if (!ttsVoice) {
    throw new StepRefusal<NarrationRefusal>('voice-missing', 'Missing required field: ttsVoice');
  }

  // Reject browser-native TTS — must be handled client-side
  if (ttsProviderId === 'browser-native-tts') {
    throw new StepRefusal<NarrationRefusal>(
      'client-side-provider',
      'browser-native-tts must be handled client-side',
    );
  }

  const voxcpmVoicePrompt =
    typeof ttsProviderOptions?.voicePrompt === 'string' ? ttsProviderOptions.voicePrompt : '';
  const voxcpmRegisteredVoiceId =
    typeof ttsProviderOptions?.registeredVoiceId === 'string'
      ? ttsProviderOptions.registeredVoiceId
      : '';
  if (
    ttsProviderId === VOXCPM_TTS_PROVIDER_ID &&
    ttsVoice === VOXCPM_AUTO_VOICE_ID &&
    !voxcpmVoicePrompt.trim() &&
    !voxcpmRegisteredVoiceId.trim()
  ) {
    throw new StepRefusal<NarrationRefusal>(
      'voice-context-required',
      'VoxCPM Auto Voice requires agent context',
    );
  }

  const { managed, apiKey, baseUrl } = connection;
  // A user-supplied endpoint (a BYOK base URL, a workspace provider) runs
  // under the strict public policy; only operator configuration may inherit
  // the operator's ALLOW_LOCAL_NETWORKS opt-in.
  const publicOnly = connection.userEndpoint;

  // Pre-flight the same key requirement the library enforces: a keyed provider
  // with no key is a caller contract violation, not a server failure.
  const ttsProvider = TTS_PROVIDERS[ttsProviderId as keyof typeof TTS_PROVIDERS];
  if (ttsProvider?.requiresApiKey && !apiKey) {
    throw new StepRefusal<NarrationRefusal>(
      'missing-api-key',
      `No API key configured for TTS provider: ${ttsProviderId}`,
    );
  }

  // Build TTS config (managed providers may pin the model server-side)
  const qwenCloneVoice =
    ttsProviderId === 'qwen-tts' && isQwenCloneVoice(ttsVoice, connection.voices);
  const requestedSpeed = input.speed ?? 1.0;
  // A configured slot's own model; on the deprecated and default paths the
  // client's (or default) model under the legacy server pins. Qwen
  // voice-clone voices switch to the clone model either way.
  const resolvedModelId =
    connection.origin === 'configuration'
      ? slotTTSModel(ttsProviderId, connection.modelId, ttsVoice, connection.voices)
      : resolveTTSModel(
          ttsProviderId,
          connection.origin === 'request' ? input.requestedModelId : connection.modelId,
          ttsVoice,
          connection.voices,
        );
  const config = {
    providerId: ttsProviderId as TTSProviderId,
    modelId: resolvedModelId,
    voice: ttsVoice,
    ...(connection.voices ? { voices: connection.voices } : {}),
    speed: qwenCloneVoice ? 1 : requestedSpeed,
    apiKey: apiKey ?? '',
    baseUrl,
    publicOnly,
    // A server-configured provider's endpoint may be on a local network.
    managed,
    // The provider's own options (a VoxCPM backend, say) with the voice's.
    // A run cancels the request when it loses its lease or its course.
    signal: ctx.signal,
    pacing: input.pacing,
    providerOptions: {
      ...adapterOptions(connection, ttsProviderOptions),
      ...(qwenCloneVoice ? { qwenVoiceClone: true } : {}),
    },
  };

  ctx.log.info(
    `Generating TTS: provider=${ttsProviderId}, model=${config.modelId || 'default'}, voice=${ttsVoice}, ` +
      `registeredVoiceId=${voxcpmRegisteredVoiceId || 'none'}, audioId=${audioId}, textLen=${text.length}`,
  );

  // Generate audio
  authorizeMediaModel(connection, 'tts', config.modelId);
  if (input.onlyProvider && input.onlyProvider !== ttsProviderId) {
    const pinned = serverFailoverConfigs(ttsProviderId, requestedSpeed, ctx.signal).filter(
      (fallback) => fallback.providerId === input.onlyProvider,
    );
    if (!pinned.length) {
      throw Object.assign(new Error(`TTS provider ${input.onlyProvider} is not available`), {
        statusCode: 403,
      });
    }
    for (const [index, fallback] of pinned.entries()) {
      try {
        const { audio, format } = await generateTTS(fallback, text);
        void recordGenerationUsage({
          kind: 'tts',
          unit: 'character',
          providerId: fallback.providerId,
          modelId: fallback.modelId,
          quantity: text.length,
        });
        trace.providerId = fallback.providerId;
        trace.voice = fallback.voice;
        return { audio, format, providerId: fallback.providerId, modelId: fallback.modelId };
      } catch (error) {
        if (ctx.signal?.aborted || index === pinned.length - 1 || !isPermanentTtsFailure(error)) {
          throw error;
        }
      }
    }
  }
  try {
    const { audio, format } = await generateTTS(config, text);
    void recordGenerationUsage({
      kind: 'tts',
      unit: 'character',
      providerId: ttsProviderId,
      modelId: config.modelId,
      quantity: text.length,
    });
    return { audio, format, providerId: ttsProviderId, modelId: config.modelId };
  } catch (error) {
    if (ctx.signal?.aborted || input.onlyProvider || !isTtsFailoverError(error)) throw error;
    const fallbacks = serverFailoverConfigs(ttsProviderId, requestedSpeed, ctx.signal);
    if (!fallbacks.length) throw error;

    ctx.log.warn(
      `${providerName(ttsProviderId)} failed; falling back to ${providerName(fallbacks[0].providerId)}: ${
        error instanceof Error ? error.message : String(error)
      }`,
    );
    let lastError: unknown = error;
    for (const [index, fallback] of fallbacks.entries()) {
      try {
        const { audio, format } = await generateTTS(fallback, text);
        void recordGenerationUsage({
          kind: 'tts',
          unit: 'character',
          providerId: fallback.providerId,
          modelId: fallback.modelId,
          quantity: text.length,
        });
        return {
          audio,
          format,
          providerId: fallback.providerId,
          modelId: fallback.modelId,
        };
      } catch (fallbackError) {
        lastError = fallbackError;
        // Only a voice or model the account refuses moves on to the catalogue
        // default; anything else (a rate limit, an outage) would fail again.
        const next = fallbacks[index + 1];
        if (ctx.signal?.aborted || !next || !isPermanentTtsFailure(fallbackError)) break;
        ctx.log.warn(
          `${providerName(fallback.providerId)} refused voice ${fallback.voice}; retrying with ${next.voice}`,
        );
      }
    }
    // A fallback account that refuses (no credits, no key) must not make a line
    // the primary only rate-limited look unrecoverable: a later try may voice it.
    throw isPermanentTtsFailure(lastError) && !isPermanentTtsFailure(error) ? error : lastError;
  }
}

/** Failures that should try the provider's server failover (not cancels or step refusals). */
export function isTtsFailoverError(error: unknown): boolean {
  if (error instanceof StepRefusal) return false;
  if (error instanceof TTSRequestTimeoutError) return true;
  return error instanceof Error || typeof error === 'string';
}

function providerName(providerId: string): string {
  return TTS_PROVIDERS[providerId as keyof typeof TTS_PROVIDERS]?.name ?? providerId;
}

/** The deployment's declaration of a TTS provider, found by preset. */
function deploymentTtsProvider(presetId: string) {
  const providers = deploymentConfig().layer?.config.providers ?? {};
  return Object.values(providers).find((provider) => provider.preset === presetId);
}

/**
 * The configs for the primary provider's declared server failover
 * (`serverFailoverProviderId` in the TTS catalog): first with the voice and
 * model the deployment configures for that provider, then with the catalogue
 * default voice in case the account refuses the configured one. Empty when
 * the primary declares none or the failover is disabled or unkeyed.
 */
function serverFailoverConfigs(
  primaryProviderId: string,
  speed: number,
  signal?: AbortSignal,
): TTSModelConfig[] {
  const failoverId =
    TTS_PROVIDERS[primaryProviderId as keyof typeof TTS_PROVIDERS]?.serverFailoverProviderId;
  if (!failoverId) return [];
  if (isServerTTSProviderDisabled(failoverId)) return [];
  const declared = deploymentTtsProvider(failoverId);
  const stored = storedDeploymentActive();
  if (!stored && !isServerConfiguredProvider('tts', failoverId)) return [];
  const apiKey = stored ? declared?.apiKey : resolveTTSApiKey(failoverId);
  if (!apiKey) return [];

  const catalogueModel = DEFAULT_TTS_MODELS[failoverId as keyof typeof DEFAULT_TTS_MODELS];
  const catalogueVoice = DEFAULT_TTS_VOICES[failoverId as keyof typeof DEFAULT_TTS_VOICES];
  const declaredModels = declared?.models ?? [];
  const modelId =
    !declaredModels.length || declaredModels.includes(catalogueModel)
      ? catalogueModel
      : declaredModels[0];
  const voices = declared?.voices as ConfiguredTTSVoice[] | undefined;
  const configuredVoice = configuredDefaultVoice(declared?.options, voices);

  const base = {
    providerId: failoverId,
    modelId,
    speed: Math.min(1.2, Math.max(0.7, speed)),
    apiKey,
    baseUrl: stored
      ? (declared?.baseUrl ??
        getProviderPreset(failoverId)?.capabilities.tts?.baseUrl ??
        registryDefaultBaseUrl('tts', failoverId))
      : resolveTTSBaseUrl(failoverId),
    publicOnly: false,
    managed: true,
    signal,
  } satisfies Omit<TTSModelConfig, 'voice'>;
  const configs: TTSModelConfig[] = [];
  if (configuredVoice)
    configs.push({ ...base, voice: configuredVoice, ...(voices ? { voices } : {}) });
  if (catalogueVoice && catalogueVoice !== configuredVoice)
    configs.push({ ...base, voice: catalogueVoice });
  return configs;
}

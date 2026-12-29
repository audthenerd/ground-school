/**
 * Voicing narration clips: the narrator, its voice and the retries of one
 * clip. Generation and the candidate repairs share it, so a repaired line
 * sounds like the lines around it.
 */
import { isAbortError } from '@openmaic/generation';
import type { Queryable } from '@openmaic/storage/document/pg';

import { pickNarratorAgent, resolveServerAgentVoiceOptions } from '@/lib/audio/agent-voice-options';
import { isPermanentTtsFailure } from '@/lib/audio/tts-failure';
import { voiceBindingKey } from '@/lib/audio/unavailable-voice-bindings';
import type { ResolvedVoice } from '@/lib/audio/voice-resolver';
import { BUILT_IN_AGENTS } from '@/lib/orchestration/registry/built-in';
import type { AgentConfig } from '@/lib/orchestration/registry/types';
import type { StepContext } from '@/lib/server/generation/steps/context';
import type { GeneratedAgentConfig } from '@/lib/types/stage';

import { STEP_DEADLINES_MS, withDeadline } from './deadline';
import {
  clipProviderConfig,
  clipVoice,
  clipVoiceAfterMissingClone,
  slotVoice,
  type RunNarrationTarget,
} from './narration-voice';
import { withRouteRetry, type RouteRetryOptions } from './retry';
import type { NarratedClip, RunStepServices } from './services';
import type {
  GenerationRunAgentsResult,
  GenerationRunCustomAgent,
  GenerationRunInput,
} from './types';

/**
 * Lines in a row that failed every retry before the voice counts as down. From
 * then on a line gets one try, so an outage costs minutes and not hours; the
 * first line voiced again restores the retries.
 */
const VOICE_DOWN_AFTER_LINES = 2;

/** The longest a rate-limited clip waits for the provider. */
export const MAX_CLIP_RETRY_AFTER_MS = 30_000;

function rosterAgent(
  agent: GeneratedAgentConfig | GenerationRunCustomAgent,
  generated: boolean,
): AgentConfig {
  return {
    ...agent,
    allowedActions: [],
    createdAt: new Date(0),
    updatedAt: new Date(0),
    isDefault: false,
    ...(generated ? { isGenerated: true } : {}),
  } as AgentConfig;
}

/**
 * The narrator as the browser's registry finds it: the built-in agents first,
 * then the owner's custom agents, then the course's generated roster.
 */
export function runNarrator(
  agents: Pick<GenerationRunAgentsResult, 'customAgents' | 'generatedAgentConfigs'>,
) {
  return pickNarratorAgent([
    ...Object.values(BUILT_IN_AGENTS),
    ...(agents.customAgents ?? []).map((agent) => rosterAgent(agent, false)),
    ...(agents.generatedAgentConfigs ?? []).map((agent) => rosterAgent(agent, true)),
  ]);
}

/** How long a rate-limited provider asked to be left alone, capped. */
export function clipRetryAfterMs(error: unknown, depth = 0): number {
  if (!error || typeof error !== 'object' || depth > 3) return 0;
  const { retryAfterMs, cause } = error as { retryAfterMs?: unknown; cause?: unknown };
  if (typeof retryAfterMs === 'number' && Number.isFinite(retryAfterMs) && retryAfterMs > 0) {
    return Math.min(retryAfterMs, MAX_CLIP_RETRY_AFTER_MS);
  }
  return clipRetryAfterMs(cause, depth + 1);
}

/** What one run or repair has learned about its voice provider. */
export interface ClipSession {
  /** Voice bindings found unusable (a deleted clone). */
  unavailable: Set<string>;
  /** Why the provider refused for good; no clip is sent after that. */
  refusal: string | null;
  /** Lines in a row that failed every retry. */
  failuresInRow: number;
  /** The rate-limit wait the last failed clip asked for. */
  retryAfterMs: number;
}

export function newClipSession(): ClipSession {
  return { unavailable: new Set(), refusal: null, failuresInRow: 0, retryAfterMs: 0 };
}

export type ClipFailure = {
  /** Retrying this line later cannot help (storage full, voice off the slot, refusal). */
  refused: boolean;
  reason: string;
  /** The provider refused for good. */
  permanent?: boolean;
};

export interface ClipNarratorOptions {
  services: Pick<RunStepServices, 'narrateClip'>;
  ownerId: string;
  target: RunNarrationTarget;
  teacher: ReturnType<typeof runNarrator>;
  preference: GenerationRunInput['voice'];
  stageId: string;
  languageDirective: string | undefined;
  fence: (tx: Queryable) => Promise<void>;
  retry: RouteRetryOptions;
  label: string;
  signal: AbortSignal;
  log: StepContext['log'];
  session: ClipSession;
  /** Honour `retryAfterMs` and stop the whole session on a permanent refusal. */
  guarded?: boolean;
  /** Only accept clips voiced by this provider. */
  onlyProvider?: string;
}

export type ClipOutcome = { clip: NarratedClip } | { failure: ClipFailure };

function errorCode(error: unknown): unknown {
  return error && typeof error === 'object' ? (error as { code?: unknown }).code : undefined;
}

export function clipNarrator(options: ClipNarratorOptions) {
  const { services, target, teacher, preference, session, signal, log, guarded } = options;
  const bound = teacher?.voiceConfig;
  const { speed } = slotVoice(target, preference);

  const narrate = async (
    line: { text: string },
    audioId: string,
    override?: ResolvedVoice,
    hops = 0,
  ): Promise<ClipOutcome> => {
    if (guarded && session.refusal) {
      return { failure: { refused: true, permanent: true, reason: session.refusal } };
    }
    const chosen = clipVoice({
      target,
      preference,
      bound,
      unavailable: session.unavailable,
      override,
    });
    // A voice of a provider the slot does not name stays unvoiced.
    if (!chosen) {
      return {
        failure: { refused: true, reason: 'The narrator voice belongs to another provider' },
      };
    }
    const { voice, globalVoice } = chosen;
    const providerOptions = await resolveServerAgentVoiceOptions(teacher, {
      providerId: voice.providerId,
      providerConfig: clipProviderConfig(target, voice),
      voiceId: voice.voiceId,
      language: options.languageDirective,
    });
    let paceMs = 0;
    try {
      const clip = await withRouteRetry(
        async () => {
          try {
            return await withDeadline(
              options.label,
              STEP_DEADLINES_MS.narrationClip,
              signal,
              (callSignal) =>
                services.narrateClip(
                  options.ownerId,
                  {
                    target,
                    stageId: options.stageId,
                    text: line.text,
                    audioId,
                    voice: voice.voiceId,
                    speed,
                    ...(providerOptions ? { providerOptions } : {}),
                    ...(options.onlyProvider ? { onlyProvider: options.onlyProvider } : {}),
                    fence: options.fence,
                  },
                  { log, signal: callSignal },
                ),
            );
          } catch (error) {
            paceMs = guarded ? clipRetryAfterMs(error) : 0;
            throw error;
          }
        },
        {
          ...options.retry,
          ...(session.failuresInRow >= VOICE_DOWN_AFTER_LINES ? { maxRetries: 0 } : {}),
          ...(guarded
            ? {
                sleep: (ms: number, sleepSignal?: AbortSignal) =>
                  options.retry.sleep(Math.max(ms, paceMs), sleepSignal),
              }
            : {}),
          // Billing/auth refusals will not recover on retry — skip the sleep.
          // Neither will a clip whose siblings already found the provider refusing.
          rethrow: (error) => isPermanentTtsFailure(error) || (!!guarded && !!session.refusal),
        },
      );
      session.retryAfterMs = 0;
      if (!clip) return { failure: { refused: true, reason: 'Asset storage is full' } };
      session.failuresInRow = 0;
      return { clip };
    } catch (error) {
      if (isAbortError(error) || signal.aborted) throw error;
      // The bound voice's clone is gone: one retry with a different voice.
      if (
        errorCode(error) === 'QWEN_VC_VOICE_NOT_FOUND' &&
        bound &&
        hops < 1 &&
        voiceBindingKey(voice) === voiceBindingKey(bound)
      ) {
        session.unavailable.add(voiceBindingKey(bound));
        const retryVoice = clipVoiceAfterMissingClone({
          target,
          bound,
          globalVoice,
          failed: voice,
          usedFallbackVoice: !!override,
        });
        if (retryVoice) return narrate(line, audioId, retryVoice, hops + 1);
      }
      const reason = error instanceof Error ? error.message : String(error);
      const permanent = isPermanentTtsFailure(error);
      if (!permanent) session.failuresInRow += 1;
      if (guarded) {
        session.retryAfterMs = clipRetryAfterMs(error);
        if (permanent) session.refusal ??= reason;
      }
      return {
        failure: {
          refused: permanent || (!!guarded && !!session.refusal),
          reason,
          ...(permanent ? { permanent } : {}),
        },
      };
    }
  };
  return (line: { text: string }, audioId: string) => narrate(line, audioId);
}

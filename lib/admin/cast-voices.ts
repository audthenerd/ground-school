/**
 * The voice each character of a classroom really speaks with. A voice picked
 * for a service lessons no longer use does not apply, so it is not shown.
 */
import type { TTSProviderId } from '@/lib/audio/types';
import { resolveAgentVoice, type ProviderWithVoices } from '@/lib/audio/voice-resolver';
import type { AgentConfig } from '@/lib/orchestration/registry/types';

export interface CastVoice {
  providerId: string;
  voiceId: string;
  modelId?: string;
  /** Not picked for this character: the voice used until someone picks one. */
  automatic: boolean;
}

interface CastMember {
  id: string;
  role: string;
  voiceConfig?: { providerId: string; voiceId: string; modelId?: string };
}

/**
 * Mirrors the two places voices are chosen: lesson audio takes the teacher's
 * voice when it belongs to the active service and that service's default
 * otherwise (`scene-tts.ts`); chat resolves every other character's
 * (`resolveAgentVoice`).
 */
export function castVoices(
  cast: readonly CastMember[],
  providers: ProviderWithVoices[],
  active: { providerId: string; voiceId: string } | null,
): Map<string, CastVoice> {
  const voices = new Map<string, CastVoice>();
  if (!active) return voices;
  cast.forEach((agent, index) => {
    const picked = agent.voiceConfig;
    if (agent.role === 'teacher') {
      const applies = picked?.providerId === active.providerId && !!picked.voiceId;
      voices.set(
        agent.id,
        applies ? { ...picked, automatic: false } : { ...active, automatic: true },
      );
      return;
    }
    const resolved = resolveAgentVoice(agent as unknown as AgentConfig, index, providers);
    if (!resolved) return;
    voices.set(agent.id, {
      ...resolved,
      automatic:
        picked?.providerId !== (resolved.providerId as TTSProviderId) ||
        picked.voiceId !== resolved.voiceId,
    });
  });
  return voices;
}

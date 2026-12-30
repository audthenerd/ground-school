/**
 * First-time setup for admins: which steps are done, and what to test before
 * the server's current configuration is taken over. Used by the server and the
 * browser; holds no secrets.
 */
import type { SlotCapability, SlotId } from '@/lib/config/model-slots';
import type { SharedModelConfigView, SharedProviderView } from '@/lib/model-settings/managed';

export interface AdminSetupStatus {
  /** A language model is set up in the app for every part of a lesson. */
  model: boolean;
  voice: boolean;
  /** A lesson was generated and is ready for review, or already released. */
  lesson: boolean;
  approved: boolean;
}

type ConfigView = Pick<SharedModelConfigView, 'managed' | 'providers' | 'slots'>;

const LESSON_SLOTS: readonly SlotId[] = ['course.outline', 'course.content', 'classroom'];

/** Split `provider:model`; a model id may itself contain colons. */
function splitRef(ref: string): { provider: string; model?: string } {
  const at = ref.indexOf(':');
  return at < 0 ? { provider: ref } : { provider: ref.slice(0, at), model: ref.slice(at + 1) };
}

/** Whether the app-managed configuration gives lessons a language model and a voice. */
export function modelSetup(view: ConfigView): Pick<AdminSetupStatus, 'model' | 'voice'> {
  const usable = (slot: SlotId) => {
    const effective = view.slots.find((entry) => entry.slot === slot)?.effective;
    if (!effective) return false;
    const { provider } = splitRef(effective);
    return view.providers.some((entry) => entry.id === provider && !entry.key.unreadable);
  };
  return {
    model: view.managed && LESSON_SLOTS.every(usable),
    voice: view.managed && usable('tts'),
  };
}

export interface SetupCheck {
  capability: SlotCapability;
  provider: string;
  model?: string;
}

/** A provider's main use: a language model if it has one. */
export function primaryCapability(entry: {
  capabilities: SharedProviderView['capabilities'];
}): SlotCapability | undefined {
  const all = Object.keys(entry.capabilities) as SlotCapability[];
  return all.includes('chat') ? 'chat' : all[0];
}

/**
 * What to test before using a configuration: every model a part of the app is
 * assigned, backups included, and one model of each provider nothing uses yet.
 */
export function setupChecks(view: Pick<ConfigView, 'providers' | 'slots'>): SetupCheck[] {
  const checks = new Map<string, SetupCheck>();
  const add = (check: SetupCheck) =>
    checks.set(`${check.capability} ${check.provider} ${check.model ?? ''}`, check);
  for (const { assignment, capability } of view.slots) {
    if (!assignment) continue;
    const refs =
      typeof assignment === 'string' ? [assignment] : [assignment.model, assignment.fallback];
    for (const ref of refs) {
      if (!ref) continue;
      const target = splitRef(ref);
      if (view.providers.some((entry) => entry.id === target.provider)) {
        add({ capability, ...target });
      }
    }
  }
  const used = new Set([...checks.values()].map((check) => check.provider));
  for (const provider of view.providers) {
    if (used.has(provider.id)) continue;
    const capability = primaryCapability(provider);
    if (!capability) continue;
    const model = provider.capabilities[capability]?.[0]?.id;
    add({ capability, provider: provider.id, ...(model ? { model } : {}) });
  }
  return [...checks.values()];
}

/** A name an admin recognises; generic connections go by the name they were given. */
export function serviceName(provider: SharedProviderView): string {
  if (provider.speechService) return 'Kokoro voice';
  if (provider.operatorManaged || provider.preset === 'openai-compatible') {
    return provider.id.charAt(0).toUpperCase() + provider.id.slice(1);
  }
  return provider.presetName;
}

/** The voice service lessons are narrated by, if one is chosen and readable. */
export function voiceInUse(
  view: Pick<ConfigView, 'providers' | 'slots'>,
): SharedProviderView | undefined {
  const effective = view.slots.find((entry) => entry.slot === 'tts')?.effective;
  if (!effective) return undefined;
  const { provider } = splitRef(effective);
  return view.providers.find((entry) => entry.id === provider && !entry.key.unreadable);
}

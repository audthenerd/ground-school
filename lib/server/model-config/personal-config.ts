/**
 * A user's personal LLMs in app-managed mode: providers an admin approved, at
 * their official endpoints, used for that user's own chat.
 */
import { getProviderPreset } from '@/lib/config/provider-presets';
import {
  MODEL_CONFIG_LIMITS,
  PERSONAL_PROVIDER_PREFIX,
  type PersonalLlmView,
} from '@/lib/model-settings/managed';
import { instanceSecretReadiness } from '@/lib/server/secret-box';

import { isPersonalPreset, personalProviderAllowed } from './managed-mode';
import { parseModelRef, type ModelConfigFile, type SlotAssignment } from './openmaic-yml';
import {
  lockingNode,
  resolveSlot,
  withoutAssignmentsNaming,
  type ModelConfigLayer,
} from './resolve-slot';
import { PERSONAL_SLOT, usableWorkspace } from './runtime';
import { catalogueFor, keyStatus, managedKeySchema, managedModelsSchema } from './shared-config';

type Provider = NonNullable<ModelConfigFile['providers']>[string];

export class PersonalConfigError extends Error {
  constructor(
    readonly code:
      | 'PROVIDERS_NOT_ALLOWED'
      | 'INVALID_PROVIDER'
      | 'INVALID_ASSIGNMENT'
      | 'UNKNOWN_PROVIDER'
      | 'SLOT_LOCKED',
    message: string,
  ) {
    super(message);
    this.name = 'PersonalConfigError';
  }
}

function personalEnabled(deployment: ModelConfigLayer): boolean {
  return (
    deployment.managed?.policy.enabled === true &&
    lockingNode(deployment.config, PERSONAL_SLOT) === undefined
  );
}

export function personalLlmView(
  stored: { config: ModelConfigFile; unreadableSecrets: string[] } | null,
  deployment: ModelConfigLayer,
): PersonalLlmView {
  const policy = deployment.managed!.policy;
  const enabled = personalEnabled(deployment);
  const unreadable = new Set(stored?.unreadableSecrets ?? []);
  const usable = stored
    ? usableWorkspace({ source: 'workspace', config: stored.config }, deployment)
    : null;
  const chosen = enabled ? usable?.config.slots?.[PERSONAL_SLOT] : undefined;
  const spec = chosen ? (typeof chosen === 'string' ? { model: chosen } : chosen) : undefined;
  let sharedModel: string | undefined;
  try {
    const shared = resolveSlot(PERSONAL_SLOT, [deployment]);
    if (shared.status === 'assigned') sharedModel = shared.modelId;
  } catch {
    sharedModel = undefined;
  }
  return {
    enabled,
    secretReady: instanceSecretReadiness().ready,
    presets: enabled
      ? policy.presets.flatMap((id) => {
          const preset = getProviderPreset(id);
          return isPersonalPreset(preset)
            ? [{ id, name: preset.name, models: catalogueFor(preset, 'chat') }]
            : [];
        })
      : [],
    providers: Object.entries(stored?.config.providers ?? {}).map(([id, provider]) => ({
      id,
      preset: provider.preset,
      presetName: getProviderPreset(provider.preset)?.name ?? provider.preset,
      models: [...(provider.models ?? [])],
      key: keyStatus(provider, unreadable.has(id)),
      usable: enabled && Object.hasOwn(usable?.config.providers ?? {}, id),
    })),
    ...(spec ? { selected: spec.model } : {}),
    ...(spec?.fallback ? { fallback: spec.fallback } : {}),
    ...(sharedModel ? { sharedModel } : {}),
  };
}

type Change =
  | { kind: 'slots'; set?: Partial<Record<string, SlotAssignment>>; clear?: string[] }
  | {
      kind: 'provider';
      id: string;
      preset: string;
      apiKey?: string;
      baseUrl?: string | null;
      models?: string[] | null;
    }
  | { kind: 'remove-provider'; id: string };

/** Apply one personal change; throws {@link PersonalConfigError}. */
export function applyPersonalChange(
  current: ModelConfigFile | null,
  deployment: ModelConfigLayer,
  change: Change,
): ModelConfigFile {
  const policy = deployment.managed!.policy;
  const providers: Record<string, Provider> = { ...current?.providers };
  const previous = current?.slots?.[PERSONAL_SLOT];
  let slots: Record<string, SlotAssignment> = previous ? { [PERSONAL_SLOT]: previous } : {};

  if (change.kind === 'remove-provider') {
    if (!Object.hasOwn(providers, change.id)) {
      throw new PersonalConfigError('UNKNOWN_PROVIDER', 'No such personal provider');
    }
    delete providers[change.id];
    slots = withoutAssignmentsNaming(slots, new Set([change.id]));
  } else if (change.kind === 'slots' && !Object.keys(change.set ?? {}).length) {
    if (change.clear?.includes(PERSONAL_SLOT)) slots = {};
  } else {
    if (!personalEnabled(deployment)) {
      throw new PersonalConfigError('PROVIDERS_NOT_ALLOWED', 'Personal LLMs are turned off');
    }
    if (change.kind === 'provider') {
      const { id } = change;
      const existing = Object.hasOwn(providers, id) ? providers[id] : undefined;
      if (
        !/^[a-z0-9][a-z0-9-]{0,62}$/.test(id) ||
        (!existing && !id.startsWith(PERSONAL_PROVIDER_PREFIX))
      ) {
        throw new PersonalConfigError(
          'INVALID_PROVIDER',
          `A personal provider id starts with ${PERSONAL_PROVIDER_PREFIX}`,
        );
      }
      if (Object.hasOwn(deployment.config.providers ?? {}, id)) {
        throw new PersonalConfigError('INVALID_PROVIDER', 'That provider id is taken');
      }
      if (!existing && Object.keys(providers).length >= MODEL_CONFIG_LIMITS.personalProviders) {
        throw new PersonalConfigError(
          'INVALID_PROVIDER',
          `You can save up to ${MODEL_CONFIG_LIMITS.personalProviders} personal providers`,
        );
      }
      if (
        !policy.presets.includes(change.preset) ||
        !isPersonalPreset(getProviderPreset(change.preset))
      ) {
        throw new PersonalConfigError('PROVIDERS_NOT_ALLOWED', 'That provider is not approved');
      }
      if (change.baseUrl) {
        throw new PersonalConfigError(
          'INVALID_PROVIDER',
          'Personal providers use their official endpoint',
        );
      }
      if (!instanceSecretReadiness().ready) {
        throw new PersonalConfigError(
          'PROVIDERS_NOT_ALLOWED',
          'The server is not ready to store keys yet',
        );
      }
      let apiKey =
        existing?.preset === change.preset && !existing.baseUrl ? existing.apiKey : undefined;
      if (change.apiKey !== undefined) {
        const parsed = managedKeySchema.safeParse(change.apiKey);
        if (!parsed.success) {
          throw new PersonalConfigError('INVALID_PROVIDER', 'Enter a valid API key');
        }
        apiKey = parsed.data;
      }
      if (!apiKey) throw new PersonalConfigError('INVALID_PROVIDER', 'Enter an API key');
      const models = managedModelsSchema.safeParse(change.models ?? existing?.models ?? []);
      if (!models.success || !models.data.length) {
        throw new PersonalConfigError('INVALID_PROVIDER', 'Add at least one valid model id');
      }
      providers[id] = { preset: change.preset, apiKey, models: models.data };
    } else {
      const entries = Object.entries(change.set ?? {});
      if (entries.length !== 1 || entries[0][0] !== PERSONAL_SLOT) {
        throw new PersonalConfigError(
          'SLOT_LOCKED',
          'You can only choose a personal model for your own chat',
        );
      }
      const assignment = entries[0][1];
      if (!assignment) {
        throw new PersonalConfigError('INVALID_ASSIGNMENT', 'Choose a personal model');
      }
      const spec = typeof assignment === 'string' ? { model: assignment } : assignment;
      const own = (reference: unknown): reference is string => {
        if (typeof reference !== 'string') return false;
        try {
          const { providerId, modelId } = parseModelRef(reference);
          const provider = Object.hasOwn(providers, providerId) ? providers[providerId] : undefined;
          return (
            provider !== undefined &&
            modelId !== undefined &&
            personalProviderAllowed(policy, provider) &&
            (provider.models?.includes(modelId) ?? false)
          );
        } catch {
          return false;
        }
      };
      if (!own(spec.model) || (spec.fallback !== undefined && !own(spec.fallback))) {
        throw new PersonalConfigError(
          'INVALID_ASSIGNMENT',
          'Choose one of your own personal models',
        );
      }
      slots = {
        [PERSONAL_SLOT]: spec.fallback
          ? { model: spec.model, fallback: spec.fallback }
          : spec.model,
      };
    }
  }

  return {
    ...(Object.keys(providers).length ? { providers } : {}),
    ...(Object.keys(slots).length ? { slots } : {}),
  };
}

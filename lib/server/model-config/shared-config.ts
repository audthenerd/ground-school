/**
 * The shared model configuration admins manage in the app: what they see of
 * it, and the checks every change passes before it is stored.
 */
import { z } from 'zod';

import { getSlot, isSlotId, MODEL_SLOTS, type SlotCapability } from '@/lib/config/model-slots';
import {
  presetOfficialRegionalEndpoint,
  presetRegionalEndpointTemplate,
} from '@/lib/config/official-endpoints';
import {
  getProviderPreset,
  presetModels,
  PROVIDER_PRESETS,
  registryDefaultBaseUrl,
  registryRequiresApiKey,
  type ProviderPreset,
} from '@/lib/config/provider-presets';
import {
  DEFAULT_PERSONAL_LLM_POLICY,
  MODEL_CONFIG_LIMITS,
  PERSONAL_PROVIDER_PREFIX,
  type KeyStatus,
  type ManagedModelOption,
  type ManagedPresetView,
  type ModelConfigAuditEntry,
  type PersonalLlmPolicy,
  type SharedModelConfigChange,
  type SharedModelConfigView,
  type SharedProviderView,
  type SharedSlotView,
} from '@/lib/model-settings/managed';
import type { DeploymentModelConfig } from '@/lib/persistence/deployment-model-config';
import { instanceSecretReadiness } from '@/lib/server/secret-box';
import { validateClientBaseUrl, validatePublicUrlForSSRF } from '@/lib/server/ssrf-guard';
import { DEFAULT_WEB_FETCH_PROVIDER } from '@/lib/web-fetch/registry';

import { isPersonalPreset, isPublicHttpsEndpoint, personalPresets } from './managed-mode';
import { acceptsWorkspaceToolBaseUrl, isForceDisabled } from './media';
import {
  deploymentAuthorizedModels,
  deploymentDefaultModel,
  selectsUpstreamModel,
  usesServerCredentials,
} from './model-authorization';
import {
  checkModelConfig,
  parseModelRef,
  providerOptionsSchema,
  providerVoicesSchema,
  type ModelConfigFile,
  type SlotAssignment,
} from './openmaic-yml';
import { resolveSlot, withoutAssignmentsNaming, type ModelConfigLayer } from './resolve-slot';

type Provider = NonNullable<ModelConfigFile['providers']>[string];

export class SharedConfigError extends Error {
  constructor(
    message: string,
    readonly status = 400,
  ) {
    super(message);
    this.name = 'SharedConfigError';
  }
}

const PROVIDER_ID = /^[a-z0-9][a-z0-9-]{0,62}$/;
const CREDENTIAL_FIELDS = ['accessKeyId', 'accessKeySecret'];
/** Presets whose key pair is stored as one `accessKeyId:accessKeySecret` key. */
const JOINED_KEY_PAIR_PRESETS = new Set(['polly-tts']);
const SPEECH_SERVICE_ID = 'kokoro';
const SPEECH_SERVICE_PRESET = 'lemonade-tts';
/** The voices `speech-service/` has; the first one narrates. */
const SPEECH_SERVICE_VOICES: NonNullable<Provider['voices']> = [
  { id: 'bf_emma', name: 'Emma', language: 'en-GB', gender: 'female' },
  { id: 'bm_george', name: 'George', language: 'en-GB', gender: 'male' },
];

export const managedKeySchema = z
  .string()
  .trim()
  .min(1)
  .max(MODEL_CONFIG_LIMITS.keyLength)
  .regex(/^[\x21-\x7e]+$/, 'The key contains spaces or unsupported characters');

export const managedModelsSchema = z
  .array(
    z
      .string()
      .trim()
      .min(1)
      .max(MODEL_CONFIG_LIMITS.modelIdLength)
      .regex(/^\S+$/, 'Model ids cannot contain spaces'),
  )
  .max(MODEL_CONFIG_LIMITS.models)
  .transform((models) => [...new Set(models)]);

const ref = z
  .string()
  .min(1)
  .max(MODEL_CONFIG_LIMITS.modelIdLength + 64);

export const sharedChangeSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('import') }).strict(),
  z
    .object({
      kind: z.literal('provider'),
      id: z.string().regex(PROVIDER_ID, 'Use lowercase letters, digits and dashes for the id'),
      preset: z.string().min(1).max(128),
      apiKey: managedKeySchema.optional(),
      credentials: z.record(z.string(), managedKeySchema).optional(),
      baseUrl: z.string().trim().min(1).max(512).nullable().optional(),
      models: managedModelsSchema.optional(),
      options: providerOptionsSchema.optional(),
      voices: z.union([z.array(z.never()).length(0), providerVoicesSchema]).optional(),
    })
    .strict(),
  z.object({ kind: z.literal('speech-service') }).strict(),
  z.object({ kind: z.literal('remove-provider'), id: z.string().regex(PROVIDER_ID) }).strict(),
  z
    .object({
      kind: z.literal('slot'),
      slot: z.string().refine(isSlotId, 'Unknown slot'),
      assignment: z
        .object({
          model: ref,
          fallback: ref.optional(),
          thinking: z.object({ enabled: z.boolean() }).strict().nullable().optional(),
        })
        .strict()
        .nullable()
        .optional(),
    })
    .strict(),
  z
    .object({
      kind: z.literal('policy'),
      policy: z
        .object({ enabled: z.boolean(), presets: z.array(z.string().max(128)).max(100) })
        .strict(),
    })
    .strict(),
]);

export function keyStatus(provider: Provider, unreadable = false): KeyStatus {
  const secret = provider.apiKey ?? Object.values(provider.credentials ?? {}).at(-1);
  if (unreadable) return { set: true, unreadable: true };
  if (!secret) return { set: false };
  return { set: true, mask: secret.length >= 12 ? `…${secret.slice(-4)}` : '…' };
}

export function catalogueFor(preset: ProviderPreset, capability: SlotCapability) {
  const target = preset.capabilities[capability];
  if (!target) return [];
  if (preset.trustsModelCatalogue === false && !target.models) return [];
  return presetModels(preset, capability).map(({ id, name }) => ({ id, name }));
}

function capabilitiesOf(preset: ProviderPreset) {
  return Object.entries(preset.capabilities) as [
    SlotCapability,
    NonNullable<ProviderPreset['capabilities'][SlotCapability]>,
  ][];
}

function endpointOf(preset: ProviderPreset, capability: SlotCapability): string | undefined {
  const target = preset.capabilities[capability]!;
  return target.baseUrl ?? registryDefaultBaseUrl(capability, target.registryId);
}

/** Whether an admin may add this preset from the app. */
export function isSharedPreset(preset: ProviderPreset | undefined): preset is ProviderPreset {
  if (!preset || preset.id === DEFAULT_WEB_FETCH_PROVIDER.id) return false;
  const entries = capabilitiesOf(preset);
  if (!entries.length) return false;
  if (entries.some(([capability, target]) => isForceDisabled(capability, target.registryId))) {
    return false;
  }
  if (preset.capabilities.chat?.registryId === 'bedrock') return false;
  if (preset.requiresBaseUrl) return Boolean(preset.capabilities.chat) && entries.length === 1;
  if (presetRegionalEndpointTemplate(preset)) return true;
  return entries.every(([capability, target]) => {
    const endpoint = endpointOf(preset, capability);
    if (endpoint) return isPublicHttpsEndpoint(endpoint);
    // A keyless service without an endpoint runs in process or in the browser.
    return registryRequiresApiKey(capability, target.registryId);
  });
}

function takesKeyPair(preset: ProviderPreset): boolean {
  return preset.requiresCredentials === true || JOINED_KEY_PAIR_PRESETS.has(preset.id);
}

function requiresKey(preset: ProviderPreset): boolean {
  if (preset.apiKeyOptional) return false;
  return capabilitiesOf(preset).some(([capability, target]) =>
    registryRequiresApiKey(capability, target.registryId),
  );
}

function allowsCustomEndpoint(preset: ProviderPreset): boolean {
  return preset.kind === 'single' && Boolean(preset.capabilities.chat);
}

function allowedOptions(preset: ProviderPreset | undefined): string[] {
  const tts = preset?.capabilities.tts;
  if (!tts) return [];
  return tts.registryId === 'voxcpm-tts'
    ? ['defaultVoice', 'requestsPerMinute', 'backend']
    : ['defaultVoice', 'requestsPerMinute'];
}

function presetView(preset: ProviderPreset): ManagedPresetView {
  const regionalEndpoint = presetRegionalEndpointTemplate(preset);
  const options = allowedOptions(preset);
  return {
    id: preset.id,
    name: preset.name,
    capabilities: Object.fromEntries(
      capabilitiesOf(preset).map(([capability]) => [capability, catalogueFor(preset, capability)]),
    ),
    requiresKey: requiresKey(preset),
    requiresBaseUrl: preset.requiresBaseUrl === true || regionalEndpoint !== undefined,
    customEndpoint: allowsCustomEndpoint(preset) || regionalEndpoint !== undefined,
    ...(takesKeyPair(preset) ? { credentialFields: CREDENTIAL_FIELDS } : {}),
    ...(regionalEndpoint ? { regionalEndpoint } : {}),
    ...(options.length ? { options } : {}),
  };
}

/** Whether a provider's connection is one only the operator may set. */
function operatorOnly(provider: Provider): boolean {
  const preset = getProviderPreset(provider.preset);
  if (!isSharedPreset(preset) || provider.proxy) return true;
  if (!provider.baseUrl) return false;
  if (presetOfficialRegionalEndpoint(preset, provider.baseUrl)) return false;
  return !allowsCustomEndpoint(preset) || !isPublicHttpsEndpoint(provider.baseUrl);
}

function speechServiceEndpoint(): string | undefined {
  const url = process.env.SPEECH_SERVICE_URL?.trim().replace(/\/+$/, '');
  return url ? `${url}/v1` : undefined;
}

function providerView(
  id: string,
  provider: Provider,
  config: ModelConfigFile,
  unreadable: boolean,
  operatorManaged: boolean,
): SharedProviderView {
  const preset = getProviderPreset(provider.preset);
  const capabilities: Partial<Record<SlotCapability, ManagedModelOption[]>> = {};
  const keyed = usesServerCredentials(provider);
  for (const [capability, target] of preset ? capabilitiesOf(preset) : []) {
    if (isForceDisabled(capability, target.registryId)) continue;
    if (
      !operatorManaged &&
      capability !== 'chat' &&
      provider.baseUrl &&
      !presetOfficialRegionalEndpoint(preset!, provider.baseUrl) &&
      !acceptsWorkspaceToolBaseUrl(capability, target.registryId, provider.baseUrl)
    ) {
      continue;
    }
    const catalogue = catalogueFor(preset!, capability);
    const listed = deploymentAuthorizedModels(config, id, capability);
    const ids =
      keyed && selectsUpstreamModel(provider.preset, capability)
        ? listed
        : [...new Set([...(provider.models ?? []), ...catalogue.map((model) => model.id)])];
    capabilities[capability] = ids.map(
      (model) => catalogue.find((entry) => entry.id === model) ?? { id: model, name: model },
    );
  }
  let baseUrl = provider.baseUrl;
  if (baseUrl) {
    try {
      const url = new URL(baseUrl);
      if (url.username || url.password) {
        url.username = '';
        url.password = '';
        baseUrl = url.toString();
      }
    } catch {
      baseUrl = undefined;
    }
  }
  const options = allowedOptions(preset);
  return {
    id,
    preset: provider.preset,
    presetName: preset?.name ?? provider.preset,
    ...(baseUrl ? { baseUrl } : {}),
    models: [...(provider.models ?? [])],
    ...(provider.options ? { options: { ...provider.options } } : {}),
    ...(provider.voices ? { voices: provider.voices.map((voice) => ({ ...voice })) } : {}),
    capabilities,
    key: keyStatus(provider, unreadable),
    ...(operatorManaged ? { operatorManaged: true } : {}),
    ...(baseUrl && baseUrl === speechServiceEndpoint() ? { speechService: true } : {}),
    ...(options.length ? { optionsAllowed: options } : {}),
  };
}

export function sharedConfigView(
  stored: DeploymentModelConfig | null,
  current: ModelConfigLayer | null,
  audit: ModelConfigAuditEntry[],
): SharedModelConfigView {
  const config = stored?.config ?? current?.config ?? {};
  const layer: ModelConfigLayer = { source: 'deployment', config };
  const unreadable = new Set(stored?.unreadableSecrets ?? []);
  const operators = new Set(stored?.operatorProviders ?? []);
  const providers = Object.entries(config.providers ?? {}).map(([id, provider]) =>
    providerView(
      id,
      provider,
      config,
      unreadable.has(id),
      stored ? operators.has(id) : operatorOnly(provider),
    ),
  );
  const slots: SharedSlotView[] = MODEL_SLOTS.map((definition) => {
    const assignment = config.slots?.[definition.id];
    let effective: string | undefined;
    try {
      const resolved = resolveSlot(definition.id, [layer]);
      if (resolved.status === 'assigned') {
        effective = resolved.modelId
          ? `${resolved.providerId}:${resolved.modelId}`
          : resolved.providerId;
      }
    } catch {
      effective = undefined;
    }
    return {
      slot: definition.id,
      capability: definition.capability,
      parent: definition.parent,
      ...(assignment !== undefined
        ? { assignment: assignment as SharedSlotView['assignment'] }
        : {}),
      ...(effective ? { effective } : {}),
    };
  });
  const speech = speechServiceEndpoint();
  return {
    managed: stored !== null,
    secret: instanceSecretReadiness(),
    revision: stored?.revision ?? null,
    providers,
    slots,
    presets: PROVIDER_PRESETS.filter(isSharedPreset).map(presetView),
    personalPresets: personalPresets().map(({ id, name }) => ({ id, name })),
    policy: stored?.policy ?? DEFAULT_PERSONAL_LLM_POLICY,
    speechServiceAvailable:
      speech !== undefined &&
      !Object.values(config.providers ?? {}).some((provider) => provider.baseUrl === speech),
    audit,
  };
}

export interface SharedConfigUpdate {
  config: ModelConfigFile;
  policy: PersonalLlmPolicy;
  operatorProviders: string[];
  action: string;
  target: string;
  clearKeys: string[];
}

function requireSecret() {
  if (!instanceSecretReadiness().ready) {
    throw new SharedConfigError('The server cannot encrypt keys yet, so nothing was saved.', 409);
  }
}

function importCurrent(current: ModelConfigLayer | null): SharedConfigUpdate {
  const source = current?.config ?? {};
  const providers: Record<string, Provider> = {};
  const operatorProviders: string[] = [];
  for (const [id, provider] of Object.entries(source.providers ?? {})) {
    const preset = getProviderPreset(provider.preset);
    if (!preset) continue;
    const next: Provider = { ...provider };
    if (preset.capabilities.chat) {
      const models = deploymentAuthorizedModels(source, id, 'chat');
      if (models.length) next.models = models;
    }
    providers[id] = next;
    if (operatorOnly(next)) operatorProviders.push(id);
  }
  const dropped = new Set(
    Object.keys(source.providers ?? {}).filter((id) => !Object.hasOwn(providers, id)),
  );
  return {
    config: { providers, slots: withoutAssignmentsNaming(source.slots, dropped) },
    policy: DEFAULT_PERSONAL_LLM_POLICY,
    operatorProviders,
    action: 'import',
    target: `${Object.keys(providers).length} providers`,
    clearKeys: [],
  };
}

async function checkEndpoint(preset: ProviderPreset, baseUrl: string): Promise<string> {
  const regional = presetRegionalEndpointTemplate(preset);
  if (regional) {
    const official = presetOfficialRegionalEndpoint(preset, baseUrl);
    if (!official) throw new SharedConfigError(`${preset.name} only takes ${regional}`);
    return official;
  }
  if (!allowsCustomEndpoint(preset)) {
    throw new SharedConfigError(`${preset.name} only uses its official endpoint`);
  }
  if (!isPublicHttpsEndpoint(baseUrl)) {
    throw new SharedConfigError('The endpoint must be a public https:// address');
  }
  const problem =
    (await validateClientBaseUrl(baseUrl)) ?? (await validatePublicUrlForSSRF(baseUrl));
  if (problem) throw new SharedConfigError(problem);
  return baseUrl;
}

function checkOptions(
  preset: ProviderPreset,
  options: Record<string, string | number | boolean>,
  existing: Provider['options'],
) {
  const entries = Object.entries(options);
  if (entries.length > MODEL_CONFIG_LIMITS.options) {
    throw new SharedConfigError('Too many options');
  }
  const allowed = allowedOptions(preset);
  for (const [name, value] of entries) {
    if (existing?.[name] === value) continue;
    if (!allowed.includes(name)) throw new SharedConfigError(`Unsupported option ${name}`);
    if (name === 'requestsPerMinute' && !(typeof value === 'number' && value > 0)) {
      throw new SharedConfigError('requestsPerMinute must be a positive number');
    }
    if (name !== 'requestsPerMinute' && typeof value !== 'string') {
      throw new SharedConfigError(`${name} must be text`);
    }
  }
}

function checkReference(config: ModelConfigFile, reference: string, capability: SlotCapability) {
  let parsed: ReturnType<typeof parseModelRef>;
  try {
    parsed = parseModelRef(reference);
  } catch {
    throw new SharedConfigError('Choose a provider and model');
  }
  const { providerId, modelId } = parsed;
  const providers = config.providers ?? {};
  if (!Object.hasOwn(providers, providerId)) {
    if (capability === 'webFetch' && providerId === DEFAULT_WEB_FETCH_PROVIDER.id) return;
    throw new SharedConfigError('That provider is not configured');
  }
  const provider = providers[providerId];
  const target = getProviderPreset(provider.preset)?.capabilities[capability];
  if (!target) throw new SharedConfigError(`${providerId} does not offer ${capability}`);
  if (isForceDisabled(capability, target.registryId)) {
    throw new SharedConfigError(`${providerId} is switched off on the server`);
  }
  if (capability === 'chat') {
    if (!modelId || !provider.models?.includes(modelId)) {
      throw new SharedConfigError(`Add that model to ${providerId}'s allowed models first`);
    }
    return;
  }
  if (
    modelId &&
    usesServerCredentials(provider) &&
    selectsUpstreamModel(provider.preset, capability)
  ) {
    const allowed = provider.models ?? [deploymentDefaultModel(provider.preset, capability)];
    if (!allowed.includes(modelId)) {
      throw new SharedConfigError(`Add that model to ${providerId}'s allowed models first`);
    }
  }
}

/** Where a deployment with no AI service at all starts from. */
const EMPTY_CONFIG: DeploymentModelConfig = {
  config: {},
  policy: DEFAULT_PERSONAL_LLM_POLICY,
  operatorProviders: [],
  revision: 0,
  unreadableSecrets: [],
};

/** Apply one admin change and return what to store. */
export async function applySharedConfigChange(
  saved: DeploymentModelConfig | null,
  current: ModelConfigLayer | null,
  change: SharedModelConfigChange,
): Promise<SharedConfigUpdate> {
  if (change.kind === 'import') {
    if (saved) throw new SharedConfigError('The configuration was already imported', 409);
    requireSecret();
    return validated(importCurrent(current));
  }
  const nothingToImport = !Object.keys(current?.config.providers ?? {}).length;
  const stored = saved ?? (change.kind === 'provider' && nothingToImport ? EMPTY_CONFIG : null);
  if (!stored) throw new SharedConfigError('Import the current configuration first', 409);
  requireSecret();

  const providers: Record<string, Provider> = { ...stored.config.providers };
  let slots: Record<string, SlotAssignment> = { ...stored.config.slots };
  let operatorProviders = [...stored.operatorProviders];
  let policy = stored.policy;
  const clearKeys: string[] = [];
  let action: string = change.kind;
  let target = '';

  switch (change.kind) {
    case 'provider': {
      const { id } = change;
      target = id;
      const existing = Object.hasOwn(providers, id) ? providers[id] : undefined;
      action = existing ? 'update-provider' : 'add-provider';
      if (!existing) {
        if (id.startsWith(PERSONAL_PROVIDER_PREFIX) || id === DEFAULT_WEB_FETCH_PROVIDER.id) {
          throw new SharedConfigError('That provider id is reserved');
        }
        if (Object.keys(providers).length >= MODEL_CONFIG_LIMITS.sharedProviders) {
          throw new SharedConfigError(
            `At most ${MODEL_CONFIG_LIMITS.sharedProviders} providers can be saved`,
          );
        }
      }
      const preset = getProviderPreset(change.preset);
      if (!preset) throw new SharedConfigError('Unknown provider type');
      const operator = operatorProviders.includes(id);
      let baseUrl: string | undefined;
      if (operator) {
        if (
          change.preset !== existing!.preset ||
          (change.baseUrl !== undefined && (change.baseUrl ?? undefined) !== existing!.baseUrl)
        ) {
          throw new SharedConfigError("This provider's connection is fixed by the operator");
        }
        baseUrl = existing!.baseUrl;
      } else {
        if (!isSharedPreset(preset)) {
          throw new SharedConfigError('That provider can only be configured by the operator');
        }
        const typed =
          change.baseUrl === undefined ? existing?.baseUrl : (change.baseUrl ?? undefined);
        baseUrl = typed ? await checkEndpoint(preset, typed) : undefined;
        if (!baseUrl && (preset.requiresBaseUrl || presetRegionalEndpointTemplate(preset))) {
          throw new SharedConfigError(`${preset.name} needs an endpoint`);
        }
      }

      const moved =
        existing !== undefined &&
        (existing.preset !== change.preset || existing.baseUrl !== baseUrl);
      const hadSecret =
        existing !== undefined &&
        (Boolean(existing.apiKey || existing.credentials) || stored.unreadableSecrets.includes(id));
      const newSecret = Boolean(change.apiKey || change.credentials);
      if (moved && hadSecret && !newSecret) {
        throw new SharedConfigError('Enter the key again when changing the provider or endpoint');
      }
      if (moved) clearKeys.push(id);

      let apiKey = moved ? undefined : existing?.apiKey;
      let credentials = moved ? undefined : existing?.credentials;
      if (change.credentials) {
        const names = Object.keys(change.credentials);
        if (
          !takesKeyPair(preset) ||
          names.length !== CREDENTIAL_FIELDS.length ||
          !CREDENTIAL_FIELDS.every((field) => Object.hasOwn(change.credentials!, field))
        ) {
          throw new SharedConfigError('Enter both parts of the key pair');
        }
        if (JOINED_KEY_PAIR_PRESETS.has(preset.id)) {
          const { accessKeyId, accessKeySecret } = change.credentials;
          if (accessKeyId.includes(':')) {
            throw new SharedConfigError('The accessKeyId cannot contain a colon');
          }
          apiKey = `${accessKeyId}:${accessKeySecret}`;
          credentials = undefined;
        } else {
          credentials = change.credentials;
          apiKey = undefined;
        }
      } else if (change.apiKey) {
        if (takesKeyPair(preset)) throw new SharedConfigError('Enter both parts of the key pair');
        apiKey = change.apiKey;
        credentials = undefined;
      }
      if (newSecret && existing) action = 'replace-key';
      const keptUnreadable = !moved && stored.unreadableSecrets.includes(id);
      if (requiresKey(preset) && !apiKey && !credentials && !keptUnreadable) {
        throw new SharedConfigError(`${preset.name} needs an API key`);
      }

      const models = change.models ?? existing?.models ?? [];
      if (preset.capabilities.chat && !models.length) {
        throw new SharedConfigError('Add at least one allowed model');
      }
      const options = change.options ?? existing?.options ?? {};
      checkOptions(preset, options, existing?.options);
      const voices = change.voices ?? existing?.voices ?? [];
      if (voices.length && !preset.capabilities.tts) {
        throw new SharedConfigError('Only speech providers have voices');
      }

      providers[id] = {
        preset: change.preset,
        ...(apiKey ? { apiKey } : {}),
        ...(credentials ? { credentials } : {}),
        ...(baseUrl ? { baseUrl } : {}),
        ...(existing?.proxy && operator ? { proxy: existing.proxy } : {}),
        ...(models.length ? { models } : {}),
        ...(Object.keys(options).length ? { options } : {}),
        ...(voices.length ? { voices } : {}),
      };
      // The first language model or voice is used right away. A slot an admin
      // switched off (null) stays off.
      if (!existing) {
        if (preset.capabilities.chat) {
          if (slots.llm === undefined) slots.llm = `${id}:${models[0]}`;
        } else if (preset.capabilities.tts && slots.tts === undefined) {
          slots.tts = id;
        }
      }
      break;
    }
    case 'speech-service': {
      const baseUrl = speechServiceEndpoint();
      if (!baseUrl) throw new SharedConfigError('The operator has not configured a speech service');
      if (Object.hasOwn(providers, SPEECH_SERVICE_ID)) {
        throw new SharedConfigError(`A provider named ${SPEECH_SERVICE_ID} already exists`, 409);
      }
      target = SPEECH_SERVICE_ID;
      providers[SPEECH_SERVICE_ID] = {
        preset: SPEECH_SERVICE_PRESET,
        baseUrl,
        voices: SPEECH_SERVICE_VOICES.map((voice) => ({ ...voice })),
      };
      operatorProviders.push(SPEECH_SERVICE_ID);
      // A slot an admin switched off (null) stays off.
      if (slots.tts === undefined) slots.tts = SPEECH_SERVICE_ID;
      break;
    }
    case 'remove-provider': {
      target = change.id;
      if (!Object.hasOwn(providers, change.id)) {
        throw new SharedConfigError('No such provider', 404);
      }
      delete providers[change.id];
      slots = withoutAssignmentsNaming(slots, new Set([change.id]));
      operatorProviders = operatorProviders.filter((id) => id !== change.id);
      break;
    }
    case 'slot': {
      target = change.slot;
      const { capability } = getSlot(change.slot);
      const assignment = change.assignment;
      if (assignment === undefined) {
        delete slots[change.slot];
        action = 'clear-slot';
      } else if (assignment === null) {
        slots[change.slot] = null;
        action = 'disable-slot';
      } else {
        const config = { providers, slots };
        checkReference(config, assignment.model, capability);
        if (assignment.fallback) {
          if (capability !== 'chat') throw new SharedConfigError('Only chat slots have a fallback');
          checkReference(config, assignment.fallback, capability);
        }
        if (assignment.thinking && capability !== 'chat') {
          throw new SharedConfigError('Only chat slots have thinking settings');
        }
        const previous = slots[change.slot];
        const kept = previous && typeof previous === 'object' ? previous : undefined;
        const thinking =
          assignment.thinking === undefined ? kept?.thinking : (assignment.thinking ?? undefined);
        const next = {
          model: assignment.model,
          ...(assignment.fallback ? { fallback: assignment.fallback } : {}),
          ...(thinking ? { thinking } : {}),
          ...(kept?.api ? { api: kept.api } : {}),
          ...(kept?.contextWindow ? { contextWindow: kept.contextWindow } : {}),
        };
        slots[change.slot] = Object.keys(next).length === 1 ? next.model : next;
        action = 'set-slot';
        target = `${change.slot} → ${assignment.model}`;
      }
      break;
    }
    case 'policy': {
      const presets = [...new Set(change.policy.presets)];
      if (presets.some((id) => !isPersonalPreset(getProviderPreset(id)))) {
        throw new SharedConfigError('That provider cannot be offered for personal keys');
      }
      policy = { enabled: change.policy.enabled, presets };
      action = policy.enabled ? 'enable-personal-llms' : 'disable-personal-llms';
      target = presets.join(', ') || 'no providers';
      break;
    }
  }

  // Removing a model from a provider's list must not leave a slot using it.
  if (change.kind === 'provider') {
    for (const [slot, assignment] of Object.entries(slots)) {
      if (!assignment || !isSlotId(slot)) continue;
      const capability = getSlot(slot).capability;
      const refs =
        typeof assignment === 'string' ? [assignment] : [assignment.model, assignment.fallback];
      for (const reference of refs) {
        if (!reference) continue;
        const { providerId, modelId } = parseModelRef(reference);
        if (providerId !== change.id) continue;
        const provider = providers[providerId];
        if (!getProviderPreset(provider.preset)?.capabilities[capability]) {
          throw new SharedConfigError(`${slot} still uses this provider; change that slot first`);
        }
        if (
          modelId &&
          (capability === 'chat' || provider.models) &&
          !provider.models?.includes(modelId)
        ) {
          throw new SharedConfigError(`${slot} still uses ${modelId}; change that slot first`);
        }
      }
    }
  }

  return validated({
    config: { providers, slots },
    policy,
    operatorProviders,
    action,
    target,
    clearKeys,
  });
}

function validated(update: SharedConfigUpdate): SharedConfigUpdate {
  const checked = checkModelConfig(update.config);
  if (!checked.config) throw new SharedConfigError(checked.issues.join('; '));
  return { ...update, config: checked.config };
}

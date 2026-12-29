/**
 * Ground School's app-managed model mode. It is on whenever Google sign-in is
 * configured: admins manage the shared providers in the app, and users may add
 * personal LLMs only from the providers an admin approves.
 */
import { isIP } from 'node:net';

import {
  getProviderPreset,
  PROVIDER_PRESETS,
  registryDefaultBaseUrl,
  registryRequiresApiKey,
  type ProviderPreset,
} from '@/lib/config/provider-presets';
import type { PersonalLlmPolicy } from '@/lib/model-settings/managed';
import { isGoogleAuthConfigured } from '@/lib/server/identity/host/google-auth-config';

import type { ModelConfigFile } from './openmaic-yml';

type Provider = NonNullable<ModelConfigFile['providers']>[string];

export interface ManagedMode {
  policy: PersonalLlmPolicy;
  /** The shared configuration is the one stored in the database. */
  stored: boolean;
  /** Providers whose connection the operator configured. */
  operatorProviders: readonly string[];
}

export function isManagedModelMode(): boolean {
  return isGoogleAuthConfigured();
}

/** Whether an endpoint is a fixed public HTTPS address. */
export function isPublicHttpsEndpoint(endpoint: string | undefined): endpoint is string {
  if (!endpoint) return false;
  try {
    const url = new URL(endpoint);
    const host = url.hostname.toLowerCase();
    return (
      url.protocol === 'https:' &&
      !url.username &&
      !url.password &&
      host.includes('.') &&
      !isIP(host.replace(/^\[|\]$/g, '')) &&
      !/\.(local|internal|localhost)$/.test(host)
    );
  } catch {
    return false;
  }
}

/** A chat preset with one fixed official endpoint that a personal key may use. */
export function isPersonalPreset(preset: ProviderPreset | undefined): preset is ProviderPreset {
  const chat = preset?.capabilities.chat;
  if (!preset || !chat || preset.kind !== 'single') return false;
  if (preset.requiresBaseUrl || preset.requiresCredentials || preset.apiKeyOptional) return false;
  if (chat.registryId === 'bedrock' || !registryRequiresApiKey('chat', chat.registryId)) {
    return false;
  }
  return isPublicHttpsEndpoint(chat.baseUrl ?? registryDefaultBaseUrl('chat', chat.registryId));
}

export function personalPresets(): ProviderPreset[] {
  return PROVIDER_PRESETS.filter(isPersonalPreset);
}

/** Whether the policy lets this stored personal provider be used. */
export function personalProviderAllowed(policy: PersonalLlmPolicy, provider: Provider): boolean {
  return (
    policy.enabled &&
    policy.presets.includes(provider.preset) &&
    isPersonalPreset(getProviderPreset(provider.preset)) &&
    provider.baseUrl === undefined &&
    provider.proxy === undefined &&
    provider.options === undefined &&
    provider.credentials === undefined &&
    provider.voices === undefined &&
    Boolean(provider.apiKey)
  );
}

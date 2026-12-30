/**
 * Shapes shared by the server and the browser for Ground School's app-managed
 * model configuration.
 */
import type { ConfiguredTTSVoice } from '@/lib/audio/types';
import type { SlotCapability, SlotId } from '@/lib/config/model-slots';

export interface PersonalLlmPolicy {
  enabled: boolean;
  /** Chat preset ids users may add a personal key for. */
  presets: string[];
}

export const DEFAULT_PERSONAL_LLM_POLICY: PersonalLlmPolicy = { enabled: false, presets: [] };

export const PERSONAL_PROVIDER_PREFIX = 'my-';

export const MODEL_CONFIG_LIMITS = {
  sharedProviders: 40,
  personalProviders: 5,
  models: 100,
  modelIdLength: 200,
  keyLength: 4096,
  options: 20,
} as const;

export interface ManagedModelOption {
  id: string;
  name: string;
}

export interface ManagedPresetView {
  id: string;
  name: string;
  capabilities: Partial<Record<SlotCapability, ManagedModelOption[]>>;
  requiresKey: boolean;
  requiresBaseUrl: boolean;
  customEndpoint: boolean;
  credentialFields?: string[];
  regionalEndpoint?: string;
  /** Non-secret options an admin may set. */
  options?: string[];
}

export interface KeyStatus {
  set: boolean;
  mask?: string;
  unreadable?: boolean;
}

export interface SharedProviderView {
  id: string;
  preset: string;
  presetName: string;
  baseUrl?: string;
  models: string[];
  options?: Record<string, string | number | boolean>;
  voices?: ConfiguredTTSVoice[];
  capabilities: Partial<Record<SlotCapability, ManagedModelOption[]>>;
  key: KeyStatus;
  /** Configured by the operator (a local service, a proxy): its connection is fixed. */
  operatorManaged?: boolean;
  /** The self-hosted voice admins start and stop from the app. */
  speechService?: boolean;
  optionsAllowed?: string[];
}

export interface SharedSlotView {
  slot: SlotId;
  capability: SlotCapability;
  parent: SlotId | null;
  assignment?:
    | null
    | string
    | {
        model: string;
        fallback?: string;
        thinking?: { enabled?: boolean; mode?: string; effort?: string };
        api?: string;
        contextWindow?: number;
      };
  effective?: string;
}

export interface ModelConfigAuditEntry {
  at: string;
  actor: string;
  action: string;
  target: string;
}

/** The secret stored keys are encrypted with: usable, or what stops it. */
export type InstanceSecretReadiness =
  | { ready: true; source: 'env' }
  /** `kid` identifies the secret; absent until the first saved key creates the file. */
  | { ready: true; source: 'file'; file: string; kid?: string }
  | { ready: false; problem: 'weak' | 'damaged' | 'not-writable'; file?: string };

export interface SharedModelConfigView {
  /** False until an admin imports the current configuration or adds a first provider. */
  managed: boolean;
  secret: InstanceSecretReadiness;
  revision: number | null;
  providers: SharedProviderView[];
  slots: SharedSlotView[];
  presets: ManagedPresetView[];
  personalPresets: { id: string; name: string }[];
  policy: PersonalLlmPolicy;
  speechServiceAvailable: boolean;
  audit: ModelConfigAuditEntry[];
}

export type SharedModelConfigChange =
  | { kind: 'import' }
  | {
      kind: 'provider';
      id: string;
      preset: string;
      apiKey?: string;
      credentials?: Record<string, string>;
      baseUrl?: string | null;
      models?: string[];
      options?: Record<string, string | number | boolean>;
      voices?: ConfiguredTTSVoice[];
    }
  | { kind: 'speech-service' }
  | { kind: 'remove-provider'; id: string }
  | {
      kind: 'slot';
      slot: SlotId;
      /** undefined clears the slot so it follows its parent. */
      assignment?: null | {
        model: string;
        fallback?: string;
        /** undefined keeps the slot's current thinking settings; null clears them. */
        thinking?: { enabled: boolean } | null;
      };
    }
  | { kind: 'policy'; policy: PersonalLlmPolicy };

export interface PersonalLlmView {
  enabled: boolean;
  secretReady: boolean;
  presets: { id: string; name: string; models: ManagedModelOption[] }[];
  providers: {
    id: string;
    preset: string;
    presetName: string;
    models: string[];
    key: KeyStatus;
    /** False when the admin no longer allows this provider. */
    usable: boolean;
  }[];
  /** The personal model used for chat, as `providerId:modelId`. */
  selected?: string;
  fallback?: string;
  /** The shared model chat uses when no personal one is chosen. */
  sharedModel?: string;
}

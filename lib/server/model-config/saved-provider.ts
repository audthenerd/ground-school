/**
 * Testing a saved provider from the settings (RFC #1701): the browser names a
 * provider the workspace can use (the deployment's or its own) and, where it
 * matters, a model; the server tests it with the stored configuration. No key
 * or endpoint comes from the browser.
 */
import { getProvider } from '@/lib/ai/providers';
import { ModelAuthorizationError } from './model-authorization';
import { getSlot } from '@/lib/config/model-slots';
import { apiError } from '@/lib/server/api-response';
import { SlidingWindowFailureLimiter } from '@/lib/server/attempt-limiter';
import { isAdminPrincipal } from '@/lib/server/identity/require-admin';
import { InvalidOwnerCredentialError, resolveRequestOwner } from '@/lib/server/identity/resolve';
import { isManagedModelMode } from './managed-mode';
import { invalidOwnerCredentialResponse } from '@/lib/server/identity/with-owner';
import type { OwnerAuthRequest } from '@/lib/server/identity/types';
import type { ResolvedModel } from '@/lib/server/resolve-model';
import type { ProviderId } from '@/lib/types/provider';

import { languageModelFor } from './llm';
import {
  mediaConnectionFor,
  mediaResolutionResponse,
  type MediaConnection,
  type MediaSlot,
} from './media';
import { SlotResolutionError } from './resolve-slot';
import { requestWorkspaceId, savedProviderTarget } from './runtime';

const PROVIDER_ID = /^[a-z0-9][a-z0-9-]{0,62}$/;

/**
 * The saved provider a request names (`provider`, with an optional `model`),
 * as a model reference; undefined when it names none (the request then uses
 * the older fields). Throws SavedProviderError for a malformed id.
 */
export function savedProviderRef(provider: unknown, model?: unknown): string | undefined {
  if (provider === undefined || provider === null || provider === '') return undefined;
  if (typeof provider !== 'string' || !PROVIDER_ID.test(provider)) {
    throw new SavedProviderError('Invalid provider id');
  }
  const modelId = typeof model === 'string' ? model.trim() : '';
  return modelId ? `${provider}:${modelId}` : provider;
}

export class SavedProviderError extends Error {
  constructor(
    message: string,
    readonly status: 400 | 403 | 429 = 400,
  ) {
    super(message);
    this.name = 'SavedProviderError';
  }
}

const LIMITER = Symbol.for('ground-school.model-config.test-limiter');
const host = globalThis as typeof globalThis & { [LIMITER]?: SlidingWindowFailureLimiter };

/**
 * In app-managed mode: who may test a saved provider, and how often. Only
 * admins reach the shared providers.
 */
async function managedTestScope(req: OwnerAuthRequest): Promise<{ workspaceOnly?: true }> {
  if (!isManagedModelMode()) return {};
  const outcome = await resolveRequestOwner(req);
  if (!outcome.ok) throw new InvalidOwnerCredentialError();
  const { principal } = outcome;
  if (principal.assurance !== 'verified') {
    throw new SavedProviderError('Sign in to test a provider', 403);
  }
  const limiter = (host[LIMITER] ??= new SlidingWindowFailureLimiter({
    maxFailures: 20,
    windowMs: 60_000,
  }));
  const status = limiter.consume(principal.ownerId);
  if (status.limited) {
    throw new SavedProviderError(
      `Too many provider tests. Try again in ${status.retryAfterSeconds}s.`,
      429,
    );
  }
  return isAdminPrincipal(principal) ? {} : { workspaceOnly: true };
}

/** A language model for a saved chat provider, as the calls would build it. */
export async function savedLanguageModel(
  req: OwnerAuthRequest,
  ref: string,
): Promise<ResolvedModel> {
  const scope = await managedTestScope(req);
  const target = await savedProviderTarget(ref, 'chat', await requestWorkspaceId(req), scope);
  return languageModelFor(target);
}

/** The connection for a saved media, search or document provider. */
export async function savedMediaConnection(
  req: OwnerAuthRequest,
  slot: MediaSlot,
  ref: string,
): Promise<MediaConnection> {
  const scope = await managedTestScope(req);
  const target = await savedProviderTarget(
    ref,
    getSlot(slot).capability,
    await requestWorkspaceId(req),
    scope,
  );
  return mediaConnectionFor(slot, target);
}

/** The response for a saved provider that cannot be tested, or undefined for any other error. */
export function savedProviderResponse(error: unknown, what: string): Response | undefined {
  if (error instanceof ModelAuthorizationError) {
    return apiError('PROVIDER_DISABLED', 403, error.message);
  }
  if (error instanceof SavedProviderError) {
    if (error.status === 403) return apiError('PROVIDER_DISABLED', 403, error.message);
    if (error.status === 429) return apiError('RATE_LIMITED', 429, error.message);
    return apiError('INVALID_REQUEST', 400, error.message);
  }
  // The message names a path, never a value from the request.
  if (error instanceof SlotResolutionError) {
    return apiError('MISSING_PROVIDER', 400, `No such ${what} provider is configured`);
  }
  if (error instanceof InvalidOwnerCredentialError) return invalidOwnerCredentialResponse();
  return mediaResolutionResponse(error, what);
}

/**
 * The endpoint and key of one of the workspace's own chat providers, for
 * listing the models it serves (a deployment's providers are not the
 * workspace's to edit).
 */
export async function savedChatEndpoint(
  req: OwnerAuthRequest,
  providerId: string,
): Promise<{ baseUrl?: string; apiKey: string }> {
  const scope = await managedTestScope(req);
  const target = await savedProviderTarget(providerId, 'chat', await requestWorkspaceId(req), {
    workspaceOnly: !isManagedModelMode() || scope.workspaceOnly === true,
    providerOnly: true,
  });
  const registered = getProvider(target.registryId as ProviderId);
  return {
    baseUrl: target.baseUrl ?? registered?.defaultBaseUrl,
    apiKey: target.apiKey ?? '',
  };
}

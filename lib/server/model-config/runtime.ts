/**
 * Slot resolution at request time (RFC #1701, tracked in #1725).
 *
 * The answer comes from the deployment layer (openmaic.yml, or the legacy
 * variables translated, loaded once per process) and the workspace layer (the
 * request owner's web settings), walked together over the whole slot tree: a
 * workspace model on `llm` covers every chat slot below it that has nothing
 * nearer. What a request still names the old way (model and key headers,
 * deprecated) counts only where that walk finds nothing, or a default
 * translated from the legacy variables (see {@link requestMayChoose}).
 */
import { ModelAuthorizationError } from './model-authorization';
import { DEFAULT_PERSONAL_LLM_POLICY } from '@/lib/model-settings/managed';
import { isManagedModelMode, personalProviderAllowed, type ManagedMode } from './managed-mode';
import { setStoredDeploymentActive } from './stored-state';
import { slotForStage, type SlotCapability, type SlotId } from '@/lib/config/model-slots';
import { createLogger } from '@/lib/logger';
import type { LlmStage } from '@/lib/server/model-routes';
import type { OwnerAuthRequest } from '@/lib/server/identity/types';

import { loadDeploymentLayer, type DeploymentLayer } from './deployment-layer';
import { parseModelRef, type ModelConfigFile, type SlotAssignment } from './openmaic-yml';
import {
  resolveModelReference,
  resolveSlot,
  retiredProviderIds,
  SlotResolutionError,
  withoutAssignmentsNaming,
  type ModelConfigLayer,
  type ResolvedModelTarget,
  type SlotResolution,
} from './resolve-slot';

const log = createLogger('ModelConfig');

const STATE_KEY = Symbol.for('openmaic.model-config.deployment');
const globalState = globalThis as typeof globalThis & { [STATE_KEY]?: DeploymentLayer };

/**
 * The deployment layer, loaded on first use and kept for
 * the life of the process (openmaic.yml applies on restart). Startup calls
 * this so that a broken file or a leftover MODEL_ROUTES stops the server
 * before it serves anything, and prints the notices once.
 */
export function deploymentConfig(): DeploymentLayer {
  const cached = globalState[STATE_KEY];
  if (cached) return cached;
  const loaded = loadDeploymentLayer();
  for (const notice of loaded.notices) log.warn(notice);
  const current = isManagedModelMode()
    ? {
        ...loaded,
        layer: managedLayer(loaded.layer?.config ?? {}, {
          policy: DEFAULT_PERSONAL_LLM_POLICY,
          stored: false,
          operatorProviders: [],
        }),
      }
    : loaded;
  globalState[STATE_KEY] = current;
  return current;
}

function managedLayer(config: ModelConfigFile, managed: ManagedMode): ModelConfigLayer {
  return {
    source: 'deployment',
    config,
    managed,
  };
}

/** Replace (or, with undefined, forget) the loaded deployment configuration. */
export function setDeploymentConfigForTests(config?: DeploymentLayer): void {
  if (config) globalState[STATE_KEY] = config;
  else delete globalState[STATE_KEY];
}

/** The shared configuration could not be read from the database. */
export class DeploymentConfigUnavailableError extends Error {
  constructor(cause: unknown) {
    super('The shared model configuration could not be read. Try again shortly.', { cause });
    this.name = 'DeploymentConfigUnavailableError';
  }
}

export interface StoredDeploymentSource {
  revision(): Promise<number | null>;
  read(): Promise<{
    config: ModelConfigFile;
    policy: ManagedMode['policy'];
    operatorProviders: string[];
    revision: number;
    unreadableSecrets: string[];
  } | null>;
}

interface RefreshState {
  checkedAt: number;
  revision: number | null;
  pending?: Promise<void>;
  source?: StoredDeploymentSource;
}

const REFRESH_KEY = Symbol.for('ground-school.model-config.refresh');
const refreshHost = globalThis as typeof globalThis & { [REFRESH_KEY]?: RefreshState };
const REFRESH_INTERVAL_MS = 2_000;

function refreshState(): RefreshState {
  return (refreshHost[REFRESH_KEY] ??= { checkedAt: 0, revision: null });
}

async function databaseSource(): Promise<StoredDeploymentSource | undefined> {
  const databaseUrl = process.env.DATABASE_URL?.trim();
  if (!databaseUrl) return undefined;
  const [{ getServerPersistenceProvider }, store] = await Promise.all([
    import('@/lib/persistence/server-provider'),
    import('@/lib/persistence/deployment-model-config'),
  ]);
  const { pool } = await getServerPersistenceProvider(databaseUrl);
  return {
    revision: () => store.readDeploymentModelConfigRevision(pool),
    read: () => store.readDeploymentModelConfig(pool),
  };
}

export function setStoredDeploymentSourceForTests(source?: StoredDeploymentSource): void {
  refreshHost[REFRESH_KEY] = { checkedAt: 0, revision: null, source };
  setStoredDeploymentActive(false);
}

async function loadStoredDeployment(state: RefreshState): Promise<void> {
  try {
    const source = state.source ?? (await databaseSource());
    if (!source) return;
    const revision = await source.revision();
    if (revision === null) {
      if (state.revision !== null) throw new Error('the stored configuration disappeared');
      state.checkedAt = Date.now();
      return;
    }
    if (revision !== state.revision || !globalState[STATE_KEY]?.layer?.managed?.stored) {
      const stored = await source.read();
      if (!stored) throw new Error('the stored configuration disappeared');
      if (stored.unreadableSecrets.length) {
        log.warn(
          `Shared keys for ${stored.unreadableSecrets.join(', ')} cannot be read with the current instance secret`,
        );
      }
      const retired = retiredProviderIds([{ source: 'deployment', config: stored.config }]);
      const config = retired.size
        ? ({
            ...stored.config,
            slots: withoutAssignmentsNaming(stored.config.slots, retired),
          } as ModelConfigFile)
        : stored.config;
      globalState[STATE_KEY] = {
        layer: managedLayer(config, {
          policy: stored.policy,
          stored: true,
          operatorProviders: stored.operatorProviders,
        }),
        legacy: false,
        notices: [],
      };
      state.revision = stored.revision;
      setStoredDeploymentActive(true);
    }
    state.checkedAt = Date.now();
  } catch (error) {
    state.checkedAt = 0;
    log.error('Could not read the shared model configuration:', error);
    throw new DeploymentConfigUnavailableError(error);
  }
}

/**
 * The deployment configuration, refreshed from the database in app-managed
 * mode. Throws {@link DeploymentConfigUnavailableError} when it cannot be read.
 */
export async function refreshDeploymentConfig({
  force = false,
}: { force?: boolean } = {}): Promise<DeploymentLayer> {
  if (!isManagedModelMode()) return deploymentConfig();
  const state = refreshState();
  if (force && state.pending) await state.pending.catch(() => undefined);
  if (force || Date.now() - state.checkedAt >= REFRESH_INTERVAL_MS) {
    state.pending ??= loadStoredDeployment(state).finally(() => {
      state.pending = undefined;
    });
    await state.pending;
  }
  return deploymentConfig();
}

/** Whether users may add providers, keys and token plans of their own (`allowUserKeys`, default true). */
export function userKeysAllowed(deployment: ModelConfigLayer | null): boolean {
  if (deployment?.managed) return deployment.managed.policy.enabled;
  return deployment?.config.allowUserKeys !== false;
}

/**
 * Whether a request may still name its own provider the deprecated way
 * (`x-model`, `x-api-key`, `x-base-url`, the media routes' provider headers and
 * body fields). Not under `allowUserKeys: false`: users then choose only among
 * the providers the deployment declares, so a request's own model, key or
 * endpoint is ignored and only the configuration decides.
 */
export function requestProvidersAllowed(): boolean {
  if (isManagedModelMode()) return false;
  return userKeysAllowed(deploymentConfig().layer);
}

/**
 * Whether what a request names the old way may answer for a slot that
 * resolved like this: when nothing is assigned and nothing locks it, and on a
 * deployment still configured through the legacy variables, over a default
 * they translate to (DEFAULT_MODEL always ranked below the model a request
 * named). openmaic.yml's defaults, the workspace's own choice and a lock all
 * stand.
 */
export function requestMayChoose(
  resolution: SlotResolution,
  { legacyDefaults = deploymentConfig().legacy }: { legacyDefaults?: boolean } = {},
): boolean {
  if (resolution.status === 'unassigned') return !resolution.locked;
  return legacyDefaults && resolution.source === 'default';
}

type WorkspaceLayerLoader = (ownerId: string) => Promise<ModelConfigLayer | null>;
let loadWorkspace: WorkspaceLayerLoader | undefined;

/** Replace how workspace settings are read; undefined restores the database. */
export function setWorkspaceLayerLoaderForTests(loader?: WorkspaceLayerLoader): void {
  loadWorkspace = loader;
}

/**
 * The web settings of exactly `ownerId` as a layer, or null when there are
 * none. Never forwarded through a claim: a request's owner claimed between its
 * check and this read finds nothing rather than the account's settings.
 * Background work that may outlive a claim passes the owner it works for now
 * (canonicalizeStoredOwner) instead.
 */
export async function workspaceLayer(ownerId: string): Promise<ModelConfigLayer | null> {
  const databaseUrl = process.env.DATABASE_URL?.trim();
  if (!databaseUrl) return null;
  const [{ getServerPersistenceProvider }, { readWorkspaceModelConfig }] = await Promise.all([
    import('@/lib/persistence/server-provider'),
    import('@/lib/persistence/workspace-model-config'),
  ]);
  const { pool } = await getServerPersistenceProvider(databaseUrl);
  const stored = await readWorkspaceModelConfig(pool, ownerId);
  if (!stored) return null;
  if (stored.unreadableSecrets.length) {
    log.warn(
      `Workspace keys for ${stored.unreadableSecrets.length} provider(s) cannot be read with the current instance secret; they have to be entered again`,
    );
  }
  return { source: 'workspace', config: stored.config };
}

/**
 * The workspace a request belongs to: its owner. A refused credential throws
 * (InvalidOwnerCredentialError, 401) rather than falling through to the
 * deployment's models. An owner minted for this request has no settings yet,
 * and a retired owner's settings moved to the account that claimed it: the
 * request gets no workspace, never the account's.
 */
export async function requestWorkspaceId(req: OwnerAuthRequest): Promise<string | null> {
  const { resolveRequestOwner, InvalidOwnerCredentialError } =
    await import('@/lib/server/identity/resolve');
  const outcome = await resolveRequestOwner(req);
  if (!outcome.ok) throw new InvalidOwnerCredentialError();
  if (outcome.principal.assurance === 'minted') return null;
  const ownerId = outcome.principal.ownerId;
  const databaseUrl = process.env.DATABASE_URL?.trim();
  if (!databaseUrl) return null;
  const [{ getServerPersistenceProvider }, { isOwnerRetired }] = await Promise.all([
    import('@/lib/persistence/server-provider'),
    import('@/lib/persistence/owner-merges'),
  ]);
  const { pool } = await getServerPersistenceProvider(databaseUrl);
  return (await isOwnerRetired(pool, ownerId)) ? null : ownerId;
}

/**
 * The workspace for background work on behalf of a stored owner (an agent
 * run, a generation job): the owner it belongs to now, forwarded through a
 * claim that happened since the work started. Only for owners taken from
 * durable records; a request's owner goes through {@link requestWorkspaceId}.
 */
export async function backgroundWorkspaceId(storedOwnerId: string): Promise<string> {
  if (!process.env.DATABASE_URL?.trim()) return storedOwnerId;
  const { canonicalizeStoredOwner } = await import('@/lib/persistence/owner-merges');
  return canonicalizeStoredOwner(storedOwnerId);
}

export interface ResolutionLayers {
  deployment: ModelConfigLayer | null;
  workspace: ModelConfigLayer | null;
}

/**
 * The providers only the workspace declares: a reference to an id the
 * deployment also declares resolves to the deployment's provider.
 */
export function workspaceOnlyProviders(
  workspace: ModelConfigLayer,
  deployment: ModelConfigLayer | null,
): Set<string> {
  const declared = deployment?.config.providers ?? {};
  return new Set(
    Object.keys(workspace.config.providers ?? {}).filter((id) => !Object.hasOwn(declared, id)),
  );
}

/**
 * The workspace layer as the deployment lets it count. Assignments that name
 * a provider whose preset this build retired (the workspace's own or the
 * deployment's) are left out, so those slots follow their parents again. With
 * `allowUserKeys: false`, providers a workspace added earlier are not used:
 * they are left out, with the assignments that name them (an assignment whose
 * fallback alone names one keeps its model).
 */
export function usableWorkspace(
  stored: ModelConfigLayer | null,
  deployment: ModelConfigLayer | null,
): ModelConfigLayer | null {
  if (!stored) return stored;
  const retired = retiredProviderIds([deployment, stored]);
  const workspace: ModelConfigLayer = retired.size
    ? {
        ...stored,
        config: {
          ...stored.config,
          slots: withoutAssignmentsNaming(stored.config.slots, retired),
        } as ModelConfigFile,
      }
    : stored;
  if (deployment?.managed) return personalWorkspace(workspace, deployment);
  if (userKeysAllowed(deployment)) return workspace;
  const own = workspaceOnlyProviders(workspace, deployment);
  if (!own.size && !workspace.config.providers) return workspace;
  const slots = withoutAssignmentsNaming(workspace.config.slots, own);
  const { providers: _providers, ...rest } = workspace.config;
  return { ...workspace, config: { ...rest, slots } as ModelConfigFile };
}

/** The one slot a user chooses in app-managed mode. */
export const PERSONAL_SLOT: SlotId = 'classroom';

/**
 * A user's settings in app-managed mode: only approved personal providers and
 * only the chat slot. Anything stale falls back to the shared default.
 */
function personalWorkspace(
  workspace: ModelConfigLayer,
  deployment: ModelConfigLayer,
): ModelConfigLayer {
  const { policy } = deployment.managed!;
  const shared = deployment.config.providers ?? {};
  const providers = Object.fromEntries(
    Object.entries(workspace.config.providers ?? {}).filter(
      ([id, provider]) => !Object.hasOwn(shared, id) && personalProviderAllowed(policy, provider),
    ),
  );
  const usable = (ref: string | undefined): ref is string => {
    if (!ref) return false;
    try {
      const { providerId, modelId } = parseModelRef(ref);
      if (!modelId || !Object.hasOwn(providers, providerId)) return false;
      return providers[providerId].models?.includes(modelId) ?? false;
    } catch {
      return false;
    }
  };
  const slots: Record<string, SlotAssignment> = {};
  const chosen = workspace.config.slots?.[PERSONAL_SLOT];
  if (chosen) {
    const spec = typeof chosen === 'string' ? { model: chosen } : chosen;
    if (usable(spec.model)) {
      slots[PERSONAL_SLOT] = usable(spec.fallback)
        ? { model: spec.model, fallback: spec.fallback }
        : spec.model;
    }
  }
  return { ...workspace, config: { providers, slots } as ModelConfigFile };
}

/** The resolution over given layers; {@link lookupSlot} gathers them for a workspace. */
export function lookupFromLayers(
  slot: SlotId,
  { deployment, workspace: stored }: ResolutionLayers,
): SlotResolution {
  const workspace = usableWorkspace(stored, deployment);
  return resolveSlot(
    slot,
    [deployment, workspace].filter((entry): entry is ModelConfigLayer => !!entry),
  );
}

export async function lookupSlot(
  slot: SlotId,
  workspaceId: string | null,
): Promise<SlotResolution> {
  const { layer } = await refreshDeploymentConfig();
  const personal = !layer?.managed || (slot === PERSONAL_SLOT && layer.managed.policy.enabled);
  const workspace =
    workspaceId && personal ? await (loadWorkspace ?? workspaceLayer)(workspaceId) : null;
  return lookupFromLayers(slot, { deployment: layer, workspace });
}

/**
 * {@link lookupSlot} for a call site that knows its stage key. In app-managed
 * mode only chat uses a user's own choice; grading always uses the shared model.
 */
export function lookupStage(stage: LlmStage, workspaceId: string | null): Promise<SlotResolution> {
  const sharedOnly = isManagedModelMode() && stage !== 'chat-adapter';
  return lookupSlot(slotForStage(stage), sharedOnly ? null : workspaceId);
}

export class SlotDisabledError extends Error {
  constructor(readonly slot: SlotId) {
    super(`The ${slot} capability is turned off in the model configuration`);
    this.name = 'SlotDisabledError';
  }
}

export class SlotUnassignedError extends Error {
  constructor(
    readonly slot: SlotId,
    /** In a locked subtree (`lock: all` over a root the deployment leaves unset). */
    readonly locked = false,
  ) {
    super(
      `No model is configured for ${slot}. Set one in the model settings, or assign the slot (or an ancestor) in openmaic.yml.`,
    );
    this.name = 'SlotUnassignedError';
  }
}

/**
 * A provider the workspace has configured (the deployment's, or its own as
 * the deployment lets it count), resolved by reference for a capability: what the
 * settings' test buttons check, so that the browser names a saved provider
 * and never sends its key. With `workspaceOnly`, only the workspace's own
 * providers (what the settings may edit, such as fetching a model list).
 * Throws SlotResolutionError when there is no such provider.
 */
export async function savedProviderTarget(
  ref: string,
  capability: SlotCapability,
  workspaceId: string | null,
  {
    workspaceOnly = false,
    providerOnly = false,
  }: {
    workspaceOnly?: boolean;
    /** The provider's connection without a model (listing the models it serves). */
    providerOnly?: boolean;
  } = {},
): Promise<ResolvedModelTarget> {
  const { layer: deployment } = await refreshDeploymentConfig();
  const stored = workspaceId ? await (loadWorkspace ?? workspaceLayer)(workspaceId) : null;
  const workspace = usableWorkspace(stored, deployment);
  const layers = workspaceOnly
    ? [workspace].filter((entry): entry is ModelConfigLayer => !!entry)
    : [deployment, workspace].filter((entry): entry is ModelConfigLayer => !!entry);
  const target = resolveModelReference(ref, capability, layers, { providerOnly });
  // A deployment's provider of the same id outranks the workspace's.
  if (
    workspaceOnly &&
    deployment?.config.providers &&
    Object.hasOwn(deployment.config.providers, target.providerId)
  ) {
    throw new SlotResolutionError("reference: the provider is the deployment's");
  }
  return target;
}

/** Admission checks use the same resolver as the worker, before creating asynchronous work. */
export async function assertWorkspaceModelsAuthorized(
  workspaceId: string | null,
  slots: readonly SlotId[],
): Promise<void> {
  const { layer: deployment } = await refreshDeploymentConfig();
  const workspace = workspaceId ? await (loadWorkspace ?? workspaceLayer)(workspaceId) : null;
  for (const slot of slots) {
    try {
      lookupFromLayers(slot, { deployment, workspace });
    } catch (error) {
      if (error instanceof ModelAuthorizationError) throw error;
      if (!(error instanceof SlotResolutionError)) throw error;
    }
  }
}

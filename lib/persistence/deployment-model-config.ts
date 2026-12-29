/**
 * The app-managed deployment model configuration: one row for the whole
 * deployment, holding what `openmaic.yml` holds. Provider secrets are sealed
 * in `secrets`, bound to the deployment scope and the provider id. Every write
 * appends an audit entry in the same transaction; entries never hold secrets.
 */
import type { Queryable } from '@openmaic/storage/document/pg';
import { encodeJson } from '@openmaic/storage/pg-json';
import { applySchemaMigrations, type SchemaMigrationSet } from '@openmaic/storage/pg-migrations';
import {
  nodePostgresTransaction,
  type ConnectableQueryable,
} from '@openmaic/storage/server/reference';

import {
  DEFAULT_PERSONAL_LLM_POLICY,
  type ModelConfigAuditEntry,
  type PersonalLlmPolicy,
} from '@/lib/model-settings/managed';
import type { ModelConfigFile } from '@/lib/server/model-config/openmaic-yml';
import {
  isSealedSecret,
  openSecret,
  redactProviderSecrets,
  sealSecret,
  type SealedSecret,
} from '@/lib/server/secret-box';

export const DEPLOYMENT_MODEL_CONFIG_SCHEMA = `
CREATE TABLE IF NOT EXISTS deployment_model_config (
  id SMALLINT PRIMARY KEY CHECK (id = 1),
  config JSONB NOT NULL,
  secrets JSONB NOT NULL DEFAULT '{}'::jsonb,
  policy JSONB NOT NULL DEFAULT '{}'::jsonb,
  operator_providers JSONB NOT NULL DEFAULT '[]'::jsonb,
  revision INTEGER NOT NULL,
  updated_by TEXT,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS model_config_audit (
  id BIGSERIAL PRIMARY KEY,
  actor TEXT NOT NULL,
  action TEXT NOT NULL,
  target TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
`;

export const DEPLOYMENT_MODEL_CONFIG_MIGRATIONS: SchemaMigrationSet = {
  store: 'deployment-model-config',
  migrations: [
    { version: 1, name: 'baseline', up: DEPLOYMENT_MODEL_CONFIG_SCHEMA, transaction: false },
  ],
};

export async function ensureDeploymentModelConfigSchema(queryable: Queryable): Promise<void> {
  await applySchemaMigrations(queryable, DEPLOYMENT_MODEL_CONFIG_MIGRATIONS);
}

type Provider = NonNullable<ModelConfigFile['providers']>[string];
type ProviderSecret = Pick<Provider, 'apiKey' | 'credentials'>;

export interface DeploymentModelConfig {
  config: ModelConfigFile;
  policy: PersonalLlmPolicy;
  /** Providers whose connection came from the operator and stays as imported. */
  operatorProviders: string[];
  revision: number;
  unreadableSecrets: string[];
}

export class DeploymentConfigConflictError extends Error {
  constructor() {
    super('the shared model configuration changed since it was read');
    this.name = 'DeploymentConfigConflictError';
  }
}

interface Row {
  config: ModelConfigFile;
  secrets: Record<string, unknown>;
  policy: Partial<PersonalLlmPolicy> | null;
  operator_providers: string[];
  revision: number;
}

const context = (providerId: string) => JSON.stringify(['deployment', providerId]);

function openRow(row: Row): DeploymentModelConfig {
  const unreadableSecrets: string[] = [];
  const providers: Record<string, Provider> = {};
  for (const [id, provider] of Object.entries(row.config.providers ?? {})) {
    const sealed = Object.hasOwn(row.secrets, id) ? row.secrets[id] : undefined;
    providers[id] = provider;
    if (!isSealedSecret(sealed)) continue;
    try {
      const secret = JSON.parse(openSecret(sealed, context(id))) as ProviderSecret;
      redactProviderSecrets(secret);
      providers[id] = { ...provider, ...secret };
    } catch {
      unreadableSecrets.push(id);
    }
  }
  return {
    config: { ...row.config, providers },
    policy: {
      enabled: row.policy?.enabled === true,
      presets: Array.isArray(row.policy?.presets)
        ? row.policy.presets.filter((id) => typeof id === 'string')
        : DEFAULT_PERSONAL_LLM_POLICY.presets,
    },
    operatorProviders: Array.isArray(row.operator_providers) ? row.operator_providers : [],
    revision: row.revision,
    unreadableSecrets,
  };
}

const SELECT =
  'SELECT config, secrets, policy, operator_providers, revision FROM deployment_model_config WHERE id = 1';

export async function readDeploymentModelConfigRevision(
  queryable: Queryable,
): Promise<number | null> {
  const { rows } = await queryable.query<{ revision: number } & Record<string, unknown>>(
    'SELECT revision FROM deployment_model_config WHERE id = 1',
  );
  return rows[0]?.revision ?? null;
}

export async function readDeploymentModelConfig(
  queryable: Queryable,
): Promise<DeploymentModelConfig | null> {
  const { rows } = await queryable.query<Row & Record<string, unknown>>(SELECT);
  return rows[0] ? openRow(rows[0]) : null;
}

export async function appendModelConfigAudit(
  queryable: Queryable,
  entry: Omit<ModelConfigAuditEntry, 'at'>,
): Promise<void> {
  await queryable.query(
    'INSERT INTO model_config_audit (actor, action, target) VALUES ($1, $2, $3)',
    [entry.actor, entry.action, entry.target],
  );
}

export async function listModelConfigAudit(
  queryable: Queryable,
  limit = 30,
): Promise<ModelConfigAuditEntry[]> {
  const { rows } = await queryable.query<
    { actor: string; action: string; target: string; created_at: Date | string } & Record<
      string,
      unknown
    >
  >('SELECT actor, action, target, created_at FROM model_config_audit ORDER BY id DESC LIMIT $1', [
    limit,
  ]);
  return rows.map((row) => ({
    at: new Date(row.created_at).toISOString(),
    actor: row.actor,
    action: row.action,
    target: row.target,
  }));
}

export async function saveDeploymentModelConfig(
  queryable: ConnectableQueryable,
  next: Pick<DeploymentModelConfig, 'config' | 'policy' | 'operatorProviders'>,
  expectedRevision: number | null,
  audit: Omit<ModelConfigAuditEntry, 'at'>,
  { clearKeys = [] }: { clearKeys?: readonly string[] } = {},
): Promise<number> {
  return nodePostgresTransaction(queryable)(async (tx) => {
    const { rows } = await tx.query<Row & Record<string, unknown>>(`${SELECT} FOR UPDATE`);
    const row = rows[0];
    if ((row?.revision ?? null) !== expectedRevision) throw new DeploymentConfigConflictError();
    const unreadable = new Set(row ? openRow(row).unreadableSecrets : []);
    const providers: Record<string, Provider> = {};
    const secrets: Record<string, SealedSecret> = {};
    for (const [id, { apiKey, credentials, ...rest }] of Object.entries(
      next.config.providers ?? {},
    )) {
      providers[id] = rest as Provider;
      if (apiKey !== undefined || credentials !== undefined) {
        const secret: ProviderSecret = {
          ...(apiKey !== undefined ? { apiKey } : {}),
          ...(credentials !== undefined ? { credentials } : {}),
        };
        redactProviderSecrets(secret);
        secrets[id] = sealSecret(JSON.stringify(secret), context(id), undefined, 2);
      } else if (
        unreadable.has(id) &&
        !clearKeys.includes(id) &&
        isSealedSecret(row!.secrets[id])
      ) {
        secrets[id] = row!.secrets[id] as SealedSecret;
      }
    }
    const revision = (row?.revision ?? 0) + 1;
    const values = [
      encodeJson({ ...next.config, providers }, 'shared model configuration'),
      encodeJson(secrets, 'shared provider secrets'),
      encodeJson(next.policy, 'personal LLM policy'),
      encodeJson(next.operatorProviders, 'operator providers'),
      revision,
      audit.actor,
    ];
    const written = row
      ? await tx.query(
          `UPDATE deployment_model_config
              SET config = $1::jsonb, secrets = $2::jsonb, policy = $3::jsonb,
                  operator_providers = $4::jsonb, revision = $5, updated_by = $6, updated_at = now()
            WHERE id = 1 AND revision = $7 RETURNING id`,
          [...values, row.revision],
        )
      : await tx.query(
          `INSERT INTO deployment_model_config
             (id, config, secrets, policy, operator_providers, revision, updated_by)
           VALUES (1, $1::jsonb, $2::jsonb, $3::jsonb, $4::jsonb, $5, $6)
           ON CONFLICT (id) DO NOTHING RETURNING id`,
          values,
        );
    if (written.rows.length !== 1) throw new DeploymentConfigConflictError();
    await appendModelConfigAudit(tx, audit);
    return revision;
  });
}

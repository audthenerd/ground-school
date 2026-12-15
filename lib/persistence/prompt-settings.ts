/**
 * Admin-saved Ground School prompt defaults. One row per prompt id for the
 * whole deployment.
 *
 * Until an admin saves a value the runtime falls back to the built-in brief
 * and sortie requirement. Only admin-gated routes write this table.
 */
import type { Queryable } from '@openmaic/storage/document/pg';
import { applySchemaMigrations, type SchemaMigrationSet } from '@openmaic/storage/pg-migrations';

import { getServerPersistenceProvider } from '@/lib/persistence/server-provider';

export const PROMPT_SETTINGS_SCHEMA = `
CREATE TABLE IF NOT EXISTS prompt_settings (
  id TEXT PRIMARY KEY,
  prompt_text TEXT NOT NULL,
  updated_by TEXT,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
`;

export const PROMPT_SETTINGS_MIGRATIONS: SchemaMigrationSet = {
  store: 'prompt-settings',
  migrations: [{ version: 1, name: 'baseline', up: PROMPT_SETTINGS_SCHEMA, transaction: false }],
};

export async function ensurePromptSettingsSchema(queryable: Queryable): Promise<void> {
  await applySchemaMigrations(queryable, PROMPT_SETTINGS_MIGRATIONS);
}

async function settingsDb(): Promise<Queryable> {
  const { pool } = await getServerPersistenceProvider(process.env.DATABASE_URL ?? '');
  await ensurePromptSettingsSchema(pool as unknown as Queryable);
  return pool as unknown as Queryable;
}

/** Stored prompt text, or null when an admin has not saved this id yet. */
export async function readStoredPromptText(id: string): Promise<string | null> {
  const db = await settingsDb();
  const result = await db.query<{ prompt_text: string } & Record<string, unknown>>(
    `SELECT prompt_text FROM prompt_settings WHERE id = $1`,
    [id],
  );
  const text = result.rows[0]?.prompt_text;
  return typeof text === 'string' ? text : null;
}

/** Save prompt text for `id`. Caller must already have validated the text. */
export async function saveStoredPromptText(
  id: string,
  promptText: string,
  updatedBy: string,
): Promise<void> {
  const db = await settingsDb();
  await db.query(
    `INSERT INTO prompt_settings (id, prompt_text, updated_by, updated_at)
     VALUES ($1, $2, $3, now())
     ON CONFLICT (id) DO UPDATE
       SET prompt_text = EXCLUDED.prompt_text,
           updated_by = EXCLUDED.updated_by,
           updated_at = now()`,
    [id, promptText, updatedBy],
  );
}

/** Drop a stored override so the next read uses the built-in text. */
export async function deleteStoredPromptText(id: string): Promise<void> {
  const db = await settingsDb();
  await db.query(`DELETE FROM prompt_settings WHERE id = $1`, [id]);
}

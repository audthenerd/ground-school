/**
 * Admin-set quiz pass mark. One row for the whole deployment.
 *
 * Until an admin saves a value the email path falls back to `QUIZ_PASS_PERCENT`
 * and then to 80. Only admin-gated routes write this table.
 */
import type { Queryable } from '@openmaic/storage/document/pg';
import { applySchemaMigrations, type SchemaMigrationSet } from '@openmaic/storage/pg-migrations';

import { getServerPersistenceProvider } from '@/lib/persistence/server-provider';

const SETTINGS_ID = 'default';

export const QUIZ_PASS_SETTINGS_SCHEMA = `
CREATE TABLE IF NOT EXISTS quiz_pass_settings (
  id TEXT PRIMARY KEY,
  pass_percent DOUBLE PRECISION NOT NULL,
  updated_by TEXT,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT quiz_pass_settings_percent_range CHECK (pass_percent >= 0 AND pass_percent <= 100)
);
`;

export const QUIZ_PASS_SETTINGS_MIGRATIONS: SchemaMigrationSet = {
  store: 'quiz-pass-settings',
  migrations: [{ version: 1, name: 'baseline', up: QUIZ_PASS_SETTINGS_SCHEMA, transaction: false }],
};

export async function ensureQuizPassSettingsSchema(queryable: Queryable): Promise<void> {
  await applySchemaMigrations(queryable, QUIZ_PASS_SETTINGS_MIGRATIONS);
}

async function settingsDb(): Promise<Queryable> {
  const { pool } = await getServerPersistenceProvider(process.env.DATABASE_URL ?? '');
  await ensureQuizPassSettingsSchema(pool as unknown as Queryable);
  return pool as unknown as Queryable;
}

/** Stored pass mark, or null when an admin has not saved one yet. */
export async function readStoredPassPercent(): Promise<number | null> {
  const db = await settingsDb();
  const result = await db.query<{ pass_percent: number | string } & Record<string, unknown>>(
    `SELECT pass_percent FROM quiz_pass_settings WHERE id = $1`,
    [SETTINGS_ID],
  );
  const raw = result.rows[0]?.pass_percent;
  if (raw === undefined) return null;
  const value = Number(raw);
  return Number.isFinite(value) ? value : null;
}

/** Save the pass mark. Caller must already have checked the 0-100 range. */
export async function saveStoredPassPercent(passPercent: number, updatedBy: string): Promise<void> {
  const db = await settingsDb();
  await db.query(
    `INSERT INTO quiz_pass_settings (id, pass_percent, updated_by, updated_at)
     VALUES ($1, $2, $3, now())
     ON CONFLICT (id) DO UPDATE
       SET pass_percent = EXCLUDED.pass_percent,
           updated_by = EXCLUDED.updated_by,
           updated_at = now()`,
    [SETTINGS_ID, passPercent, updatedBy],
  );
}

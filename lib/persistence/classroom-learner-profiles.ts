/**
 * Learner display profiles (name + email) for the admin learners view.
 *
 * Owner ids are opaque (`google:<sub>`), so admins could not tell who a learner
 * was. The analytics routes upsert the signed-in learner's name/email here,
 * best-effort. Personal data: only ever read through admin-gated routes.
 */
import type { Queryable } from '@openmaic/storage/document/pg';
import { applySchemaMigrations, type SchemaMigrationSet } from '@openmaic/storage/pg-migrations';

import { getServerPersistenceProvider } from '@/lib/persistence/server-provider';

export interface ClassroomLearnerProfileRow {
  ownerId: string;
  email: string | null;
  name: string | null;
  updatedAt: Date;
}

export const CLASSROOM_LEARNER_PROFILES_SCHEMA = `
CREATE TABLE IF NOT EXISTS classroom_learner_profiles (
  owner_id TEXT PRIMARY KEY,
  email TEXT,
  name TEXT,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
`;

export const CLASSROOM_LEARNER_PROFILES_MIGRATIONS: SchemaMigrationSet = {
  store: 'classroom-learner-profiles',
  migrations: [
    { version: 1, name: 'baseline', up: CLASSROOM_LEARNER_PROFILES_SCHEMA, transaction: false },
  ],
};

export async function ensureClassroomLearnerProfilesSchema(queryable: Queryable): Promise<void> {
  await applySchemaMigrations(queryable, CLASSROOM_LEARNER_PROFILES_MIGRATIONS);
}

async function profilesDb(): Promise<Queryable> {
  const { pool } = await getServerPersistenceProvider(process.env.DATABASE_URL ?? '');
  await ensureClassroomLearnerProfilesSchema(pool as unknown as Queryable);
  return pool as unknown as Queryable;
}

interface RawProfile extends Record<string, unknown> {
  owner_id: string;
  email: string | null;
  name: string | null;
  updated_at: Date | string;
}

function clean(value: string | null | undefined): string | null {
  const trimmed = value?.trim();
  return trimmed ? trimmed : null;
}

/** Insert or refresh a learner's display profile. No-op without email and name. */
export async function upsertClassroomLearnerProfile(input: {
  ownerId: string;
  email?: string | null;
  name?: string | null;
}): Promise<void> {
  const email = clean(input.email);
  const name = clean(input.name);
  if (!email && !name) return;
  const db = await profilesDb();
  await db.query(
    `INSERT INTO classroom_learner_profiles (owner_id, email, name, updated_at)
     VALUES ($1, $2, $3, now())
     ON CONFLICT (owner_id) DO UPDATE
       SET email = COALESCE(EXCLUDED.email, classroom_learner_profiles.email),
           name = COALESCE(EXCLUDED.name, classroom_learner_profiles.name),
           updated_at = now()`,
    [input.ownerId, email, name],
  );
}

/** Fire-and-forget upsert: never breaks the learner request. */
export function upsertClassroomLearnerProfileSafe(input: {
  ownerId: string;
  email?: string | null;
  name?: string | null;
}): void {
  void upsertClassroomLearnerProfile(input).catch((error) => {
    console.warn('[classroom-learner-profiles] failed to upsert profile', error);
  });
}

/** Profiles for the given owners (missing owners are simply absent). */
export async function listClassroomLearnerProfiles(
  ownerIds: readonly string[],
): Promise<ClassroomLearnerProfileRow[]> {
  if (ownerIds.length === 0) return [];
  const db = await profilesDb();
  const result = await db.query<RawProfile>(
    `SELECT owner_id, email, name, updated_at
       FROM classroom_learner_profiles
      WHERE owner_id = ANY($1::text[])`,
    [ownerIds],
  );
  return result.rows.map((row) => ({
    ownerId: row.owner_id,
    email: row.email,
    name: row.name,
    updatedAt: row.updated_at instanceof Date ? row.updated_at : new Date(row.updated_at),
  }));
}

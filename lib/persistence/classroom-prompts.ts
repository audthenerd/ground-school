/**
 * Durable log of student chat prompts on shared classrooms.
 *
 * Separate from RuntimeStore chat history: this is an admin-readable audit of
 * user turns (and matching answers when available). Writes are best-effort and
 * must never fail the chat stream.
 */
import { randomUUID } from 'node:crypto';

import type { Queryable } from '@openmaic/storage/document/pg';
import { applySchemaMigrations, type SchemaMigrationSet } from '@openmaic/storage/pg-migrations';

import { getServerPersistenceProvider } from '@/lib/persistence/server-provider';

/** Truncate stored prompt/answer text to keep rows bounded. */
export const CLASSROOM_PROMPT_MAX_CHARS = 16_384;

export type ClassroomPromptSessionType = 'qa' | 'discussion' | 'wingman_qa';

export interface ClassroomPromptRow {
  id: string;
  stageId: string;
  ownerId: string;
  sceneId: string | null;
  chatSessionId: string | null;
  promptText: string;
  answerText: string | null;
  answeredAt: Date | null;
  sessionType: ClassroomPromptSessionType | null;
  respondingAgentId: string | null;
  createdAt: Date;
}

export const CLASSROOM_PROMPTS_SCHEMA = `
CREATE TABLE IF NOT EXISTS classroom_prompts (
  id TEXT PRIMARY KEY,
  stage_id TEXT NOT NULL,
  owner_id TEXT NOT NULL,
  scene_id TEXT,
  chat_session_id TEXT,
  prompt_text TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS classroom_prompts_stage_created_idx
  ON classroom_prompts (stage_id, created_at DESC);

CREATE INDEX IF NOT EXISTS classroom_prompts_owner_idx
  ON classroom_prompts (owner_id, created_at DESC);
`;

export const CLASSROOM_PROMPTS_ANSWER_MIGRATION = `
ALTER TABLE classroom_prompts ADD COLUMN IF NOT EXISTS answer_text TEXT;
ALTER TABLE classroom_prompts ADD COLUMN IF NOT EXISTS answered_at TIMESTAMPTZ;
ALTER TABLE classroom_prompts ADD COLUMN IF NOT EXISTS session_type TEXT;
ALTER TABLE classroom_prompts ADD COLUMN IF NOT EXISTS responding_agent_id TEXT;
`;

export const CLASSROOM_PROMPTS_MIGRATIONS: SchemaMigrationSet = {
  store: 'classroom-prompts',
  migrations: [
    { version: 1, name: 'baseline', up: CLASSROOM_PROMPTS_SCHEMA, transaction: false },
    {
      version: 2,
      name: 'answer_audit',
      up: CLASSROOM_PROMPTS_ANSWER_MIGRATION,
      transaction: false,
    },
  ],
};

export async function ensureClassroomPromptsSchema(queryable: Queryable): Promise<void> {
  await applySchemaMigrations(queryable, CLASSROOM_PROMPTS_MIGRATIONS);
}

async function promptsDb(): Promise<Queryable> {
  const { pool } = await getServerPersistenceProvider(process.env.DATABASE_URL ?? '');
  await ensureClassroomPromptsSchema(pool as unknown as Queryable);
  return pool as unknown as Queryable;
}

interface RawPrompt extends Record<string, unknown> {
  id: string;
  stage_id: string;
  owner_id: string;
  scene_id: string | null;
  chat_session_id: string | null;
  prompt_text: string;
  answer_text?: string | null;
  answered_at?: Date | string | null;
  session_type?: string | null;
  responding_agent_id?: string | null;
  created_at: Date | string;
}

const PROMPT_SELECT_COLUMNS = `id, stage_id, owner_id, scene_id, chat_session_id, prompt_text,
       answer_text, answered_at, session_type, responding_agent_id, created_at`;

function mapSessionType(value: string | null | undefined): ClassroomPromptSessionType | null {
  if (value === 'qa' || value === 'discussion' || value === 'wingman_qa') return value;
  return null;
}

function mapPrompt(row: RawPrompt): ClassroomPromptRow {
  return {
    id: row.id,
    stageId: row.stage_id,
    ownerId: row.owner_id,
    sceneId: row.scene_id,
    chatSessionId: row.chat_session_id,
    promptText: row.prompt_text,
    answerText: row.answer_text ?? null,
    answeredAt:
      row.answered_at == null
        ? null
        : row.answered_at instanceof Date
          ? row.answered_at
          : new Date(row.answered_at),
    sessionType: mapSessionType(row.session_type),
    respondingAgentId: row.responding_agent_id ?? null,
    createdAt: row.created_at instanceof Date ? row.created_at : new Date(row.created_at),
  };
}

export function truncatePromptText(text: string): string {
  if (text.length <= CLASSROOM_PROMPT_MAX_CHARS) return text;
  return text.slice(0, CLASSROOM_PROMPT_MAX_CHARS);
}

/** Insert one user prompt. Throws on persistence errors (callers should catch). */
export async function appendClassroomPrompt(input: {
  stageId: string;
  ownerId: string;
  sceneId?: string | null;
  chatSessionId?: string | null;
  promptText: string;
  sessionType?: ClassroomPromptSessionType | null;
}): Promise<ClassroomPromptRow> {
  const text = truncatePromptText(input.promptText.trim());
  if (!text) {
    throw new Error('empty prompt');
  }
  const db = await promptsDb();
  const id = randomUUID();
  const result = await db.query<RawPrompt>(
    `INSERT INTO classroom_prompts
       (id, stage_id, owner_id, scene_id, chat_session_id, prompt_text, session_type)
     VALUES ($1, $2, $3, $4, $5, $6, $7)
     RETURNING ${PROMPT_SELECT_COLUMNS}`,
    [
      id,
      input.stageId,
      input.ownerId,
      input.sceneId ?? null,
      input.chatSessionId ?? null,
      text,
      input.sessionType ?? null,
    ],
  );
  return mapPrompt(result.rows[0]!);
}

/**
 * Best-effort append: swallows errors so chat SSE is never broken by logging.
 * Resolves with the inserted row id when successful, otherwise null.
 */
export function appendClassroomPromptSafe(input: {
  stageId: string;
  ownerId: string;
  sceneId?: string | null;
  chatSessionId?: string | null;
  promptText: string;
  sessionType?: ClassroomPromptSessionType | null;
}): Promise<string | null> {
  return appendClassroomPrompt(input)
    .then((row) => row.id)
    .catch((error) => {
      console.warn('[classroom-prompts] failed to store prompt', error);
      return null;
    });
}

/** Attach the visible assistant answer once the classroom turn finishes. */
export async function updateClassroomPromptAnswer(input: {
  id: string;
  answerText: string;
  respondingAgentId?: string | null;
}): Promise<ClassroomPromptRow | null> {
  const text = truncatePromptText(input.answerText.trim());
  if (!text) {
    throw new Error('empty answer');
  }
  const db = await promptsDb();
  const result = await db.query<RawPrompt>(
    `UPDATE classroom_prompts
        SET answer_text = $2,
            answered_at = now(),
            responding_agent_id = COALESCE($3, responding_agent_id)
      WHERE id = $1
      RETURNING ${PROMPT_SELECT_COLUMNS}`,
    [input.id, text, input.respondingAgentId ?? null],
  );
  const row = result.rows[0];
  return row ? mapPrompt(row) : null;
}

export async function updateClassroomPromptAnswerSafe(input: {
  id: string;
  answerText: string;
  respondingAgentId?: string | null;
}): Promise<void> {
  try {
    await updateClassroomPromptAnswer(input);
  } catch (error) {
    console.warn('[classroom-prompts] failed to store answer', error);
  }
}

function promptStageIds(input: { stageId?: string; stageIds?: readonly string[] }): string[] {
  const ids = [...(input.stageIds ?? []), ...(input.stageId ? [input.stageId] : [])]
    .map((id) => id.trim())
    .filter(Boolean);
  return [...new Set(ids)];
}

export async function listClassroomPrompts(input: {
  stageId?: string;
  stageIds?: readonly string[];
  limit?: number;
  offset?: number;
  ownerId?: string;
}): Promise<{ prompts: ClassroomPromptRow[]; total: number }> {
  const stageIds = promptStageIds(input);
  if (stageIds.length === 0) return { prompts: [], total: 0 };

  const db = await promptsDb();
  const limit = Math.min(Math.max(input.limit ?? 50, 1), 200);
  const offset = Math.max(input.offset ?? 0, 0);

  const params: unknown[] = [stageIds];
  let ownerClause = '';
  if (input.ownerId) {
    params.push(input.ownerId);
    ownerClause = ` AND owner_id = $${params.length}`;
  }

  const countResult = await db.query<{ count: string } & Record<string, unknown>>(
    `SELECT COUNT(*)::text AS count FROM classroom_prompts WHERE stage_id = ANY($1::text[])${ownerClause}`,
    params,
  );
  const total = Number(countResult.rows[0]?.count ?? 0);

  params.push(limit, offset);
  const result = await db.query<RawPrompt>(
    `SELECT ${PROMPT_SELECT_COLUMNS}
       FROM classroom_prompts
      WHERE stage_id = ANY($1::text[])${ownerClause}
      ORDER BY created_at DESC
      LIMIT $${params.length - 1} OFFSET $${params.length}`,
    params,
  );

  return { prompts: result.rows.map(mapPrompt), total };
}

/** Aggregate prompt counts per owner for one or more stages. */
export async function summarizeClassroomPrompts(input: {
  stageId?: string;
  stageIds?: readonly string[];
}): Promise<
  Array<{
    ownerId: string;
    promptCount: number;
    lastPromptAt: Date;
  }>
> {
  const stageIds = promptStageIds(input);
  if (stageIds.length === 0) return [];

  const db = await promptsDb();
  const result = await db.query<
    {
      owner_id: string;
      prompt_count: string;
      last_prompt_at: Date | string;
    } & Record<string, unknown>
  >(
    `SELECT owner_id,
            COUNT(*)::text AS prompt_count,
            MAX(created_at) AS last_prompt_at
       FROM classroom_prompts
      WHERE stage_id = ANY($1::text[])
      GROUP BY owner_id`,
    [stageIds],
  );

  return result.rows.map((row) => ({
    ownerId: row.owner_id,
    promptCount: Number(row.prompt_count),
    lastPromptAt:
      row.last_prompt_at instanceof Date ? row.last_prompt_at : new Date(row.last_prompt_at),
  }));
}

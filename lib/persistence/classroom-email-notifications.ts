/**
 * Outbound classroom email log for admin tracking.
 *
 * One row per send attempt (automatic quiz results and admin-triggered
 * reminders or result resends). Result-email exactly-once still lives on
 * `classroom_quiz_scores.email_sent_at`; this table records what happened.
 */
import { randomUUID } from 'node:crypto';

import type { Queryable } from '@openmaic/storage/document/pg';
import { applySchemaMigrations, type SchemaMigrationSet } from '@openmaic/storage/pg-migrations';

import { getServerPersistenceProvider } from '@/lib/persistence/server-provider';

export type EmailNotificationKind =
  | 'quiz_result'
  | 'quiz_reminder'
  | 'quiz_reminder_incomplete'
  | 'quiz_reminder_individual';
export type EmailNotificationStatus = 'sent' | 'failed' | 'skipped';

export interface ClassroomEmailNotificationRow {
  id: string;
  kind: EmailNotificationKind;
  status: EmailNotificationStatus;
  ownerId: string;
  recipientEmail: string | null;
  stageId: string | null;
  sceneId: string | null;
  scoreId: string | null;
  triggeredBy: string;
  error: string | null;
  createdAt: Date;
  sentAt: Date | null;
}

export const CLASSROOM_EMAIL_NOTIFICATIONS_SCHEMA = `
CREATE TABLE IF NOT EXISTS classroom_email_notifications (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL,
  status TEXT NOT NULL,
  owner_id TEXT NOT NULL,
  recipient_email TEXT,
  stage_id TEXT,
  scene_id TEXT,
  score_id TEXT,
  triggered_by TEXT NOT NULL,
  error TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  sent_at TIMESTAMPTZ,
  CONSTRAINT classroom_email_notifications_kind_check
    CHECK (kind IN ('quiz_result', 'quiz_reminder')),
  CONSTRAINT classroom_email_notifications_status_check
    CHECK (status IN ('sent', 'failed', 'skipped'))
);

CREATE INDEX IF NOT EXISTS classroom_email_notifications_stage_created_idx
  ON classroom_email_notifications (stage_id, created_at DESC);

CREATE INDEX IF NOT EXISTS classroom_email_notifications_owner_created_idx
  ON classroom_email_notifications (owner_id, created_at DESC);

CREATE INDEX IF NOT EXISTS classroom_email_notifications_score_created_idx
  ON classroom_email_notifications (score_id, created_at DESC);
`;

export const CLASSROOM_EMAIL_NOTIFICATIONS_KIND_CHECK = `
ALTER TABLE classroom_email_notifications
  DROP CONSTRAINT IF EXISTS classroom_email_notifications_kind_check;
ALTER TABLE classroom_email_notifications
  ADD CONSTRAINT classroom_email_notifications_kind_check
  CHECK (kind IN (
    'quiz_result',
    'quiz_reminder',
    'quiz_reminder_incomplete',
    'quiz_reminder_individual'
  ));
`;

export const CLASSROOM_EMAIL_NOTIFICATIONS_MIGRATIONS: SchemaMigrationSet = {
  store: 'classroom-email-notifications',
  migrations: [
    {
      version: 1,
      name: 'baseline',
      up: CLASSROOM_EMAIL_NOTIFICATIONS_SCHEMA,
      transaction: false,
    },
    {
      version: 2,
      name: 'reminder_kinds',
      up: CLASSROOM_EMAIL_NOTIFICATIONS_KIND_CHECK,
      transaction: false,
    },
  ],
};

export async function ensureClassroomEmailNotificationsSchema(queryable: Queryable): Promise<void> {
  await applySchemaMigrations(queryable, CLASSROOM_EMAIL_NOTIFICATIONS_MIGRATIONS);
}

async function notificationsDb(): Promise<Queryable> {
  const { pool } = await getServerPersistenceProvider(process.env.DATABASE_URL ?? '');
  await ensureClassroomEmailNotificationsSchema(pool as unknown as Queryable);
  return pool as unknown as Queryable;
}

interface RawNotification extends Record<string, unknown> {
  id: string;
  kind: string;
  status: string;
  owner_id: string;
  recipient_email: string | null;
  stage_id: string | null;
  scene_id: string | null;
  score_id: string | null;
  triggered_by: string;
  error: string | null;
  created_at: Date | string;
  sent_at: Date | string | null;
}

function asDate(value: Date | string): Date {
  return value instanceof Date ? value : new Date(value);
}

function mapNotification(row: RawNotification): ClassroomEmailNotificationRow {
  return {
    id: row.id,
    kind: row.kind as EmailNotificationKind,
    status: row.status as EmailNotificationStatus,
    ownerId: row.owner_id,
    recipientEmail: row.recipient_email,
    stageId: row.stage_id,
    sceneId: row.scene_id,
    scoreId: row.score_id,
    triggeredBy: row.triggered_by,
    error: row.error,
    createdAt: asDate(row.created_at),
    sentAt: row.sent_at == null ? null : asDate(row.sent_at),
  };
}

const SELECT_COLUMNS = `id, kind, status, owner_id, recipient_email, stage_id, scene_id,
            score_id, triggered_by, error, created_at, sent_at`;

export async function insertClassroomEmailNotification(input: {
  kind: EmailNotificationKind;
  status: EmailNotificationStatus;
  ownerId: string;
  recipientEmail?: string | null;
  stageId?: string | null;
  sceneId?: string | null;
  scoreId?: string | null;
  triggeredBy: string;
  error?: string | null;
}): Promise<ClassroomEmailNotificationRow> {
  const db = await notificationsDb();
  const id = randomUUID();
  const sentAt = input.status === 'sent' ? new Date() : null;
  const result = await db.query<RawNotification>(
    `INSERT INTO classroom_email_notifications
       (id, kind, status, owner_id, recipient_email, stage_id, scene_id, score_id,
        triggered_by, error, sent_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
     RETURNING ${SELECT_COLUMNS}`,
    [
      id,
      input.kind,
      input.status,
      input.ownerId,
      input.recipientEmail ?? null,
      input.stageId ?? null,
      input.sceneId ?? null,
      input.scoreId ?? null,
      input.triggeredBy,
      input.error ?? null,
      sentAt,
    ],
  );
  return mapNotification(result.rows[0]!);
}

/** Fire-and-forget insert: never breaks a send path. */
export function insertClassroomEmailNotificationSafe(
  input: Parameters<typeof insertClassroomEmailNotification>[0],
): void {
  void insertClassroomEmailNotification(input).catch((error) => {
    console.warn('[classroom-email-notifications] failed to record send', error);
  });
}

export async function listClassroomEmailNotifications(input: {
  stageId: string;
  ownerId?: string;
  limit?: number;
}): Promise<ClassroomEmailNotificationRow[]> {
  const db = await notificationsDb();
  const limit = Math.min(Math.max(input.limit ?? 50, 1), 200);
  const params: unknown[] = [input.stageId];
  let ownerClause = '';
  if (input.ownerId) {
    params.push(input.ownerId);
    ownerClause = ` AND owner_id = $${params.length}`;
  }
  params.push(limit);
  const result = await db.query<RawNotification>(
    `SELECT ${SELECT_COLUMNS}
       FROM classroom_email_notifications
      WHERE stage_id = $1${ownerClause}
      ORDER BY created_at DESC
      LIMIT $${params.length}`,
    params,
  );
  return result.rows.map(mapNotification);
}

export interface LatestQuizResultNotification {
  scoreId: string;
  status: EmailNotificationStatus;
  sentAt: Date | null;
  error: string | null;
}

export async function listLatestQuizResultNotifications(input: {
  stageId: string;
  ownerId?: string;
}): Promise<LatestQuizResultNotification[]> {
  const db = await notificationsDb();
  const params: unknown[] = [input.stageId];
  let ownerClause = '';
  if (input.ownerId) {
    params.push(input.ownerId);
    ownerClause = ` AND owner_id = $${params.length}`;
  }
  const result = await db.query<
    {
      score_id: string;
      status: string;
      sent_at: Date | string | null;
      error: string | null;
    } & Record<string, unknown>
  >(
    `SELECT DISTINCT ON (score_id)
            score_id, status, sent_at, error
       FROM classroom_email_notifications
      WHERE stage_id = $1
        AND kind = 'quiz_result'
        AND score_id IS NOT NULL${ownerClause}
      ORDER BY score_id, created_at DESC`,
    params,
  );
  return result.rows.map((row) => ({
    scoreId: row.score_id,
    status: row.status as EmailNotificationStatus,
    sentAt: row.sent_at == null ? null : asDate(row.sent_at),
    error: row.error,
  }));
}

export interface LearnerEmailSummary {
  reminderLastSentAt: string | null;
  reminderLastStatus: EmailNotificationStatus | null;
  reminderLastKind: EmailNotificationKind | null;
  incompleteReminderStatus: EmailNotificationStatus | null;
  incompleteReminderSentAt: string | null;
  individualReminderStatus: EmailNotificationStatus | null;
  individualReminderSentAt: string | null;
  resultEmailsSent: number;
  resultEmailsPending: number;
}

const EMPTY_EMAIL_SUMMARY: LearnerEmailSummary = {
  reminderLastSentAt: null,
  reminderLastStatus: null,
  reminderLastKind: null,
  incompleteReminderStatus: null,
  incompleteReminderSentAt: null,
  individualReminderStatus: null,
  individualReminderSentAt: null,
  resultEmailsSent: 0,
  resultEmailsPending: 0,
};

function reminderSentAt(status: string, sentAt: Date | string | null, createdAt: Date | string) {
  if (status !== 'sent') return null;
  return (sentAt == null ? asDate(createdAt) : asDate(sentAt)).toISOString();
}

const REMINDER_KIND_SQL = `kind IN ('quiz_reminder', 'quiz_reminder_incomplete', 'quiz_reminder_individual')`;

/**
 * Per-learner reminder recency plus quiz-result send counts for one stage.
 * A result is "sent" when the latest log row is sent, or — for scores written
 * before this log existed — when `email_sent_at` is set.
 */
export async function summarizeClassroomLearnerEmails(input: {
  stageId: string;
}): Promise<Map<string, LearnerEmailSummary>> {
  const db = await notificationsDb();
  const out = new Map<string, LearnerEmailSummary>();

  const ensure = (ownerId: string): LearnerEmailSummary => {
    let row = out.get(ownerId);
    if (!row) {
      row = { ...EMPTY_EMAIL_SUMMARY };
      out.set(ownerId, row);
    }
    return row;
  };

  const reminders = await db.query<
    {
      owner_id: string;
      kind: string;
      status: string;
      sent_at: Date | string | null;
      created_at: Date | string;
    } & Record<string, unknown>
  >(
    `SELECT DISTINCT ON (owner_id, kind)
            owner_id, kind, status, sent_at, created_at
       FROM classroom_email_notifications
      WHERE stage_id = $1 AND ${REMINDER_KIND_SQL}
      ORDER BY owner_id, kind, created_at DESC`,
    [input.stageId],
  );
  const lastReminderAt = new Map<string, string>();
  const lastIncompleteAt = new Map<string, string>();
  for (const row of reminders.rows) {
    const summary = ensure(row.owner_id);
    const status = row.status as EmailNotificationStatus;
    const sentAt = reminderSentAt(row.status, row.sent_at, row.created_at);
    const createdAt = asDate(row.created_at).toISOString();
    if (row.kind === 'quiz_reminder_individual') {
      summary.individualReminderStatus = status;
      summary.individualReminderSentAt = sentAt;
    } else {
      const previousIncomplete = lastIncompleteAt.get(row.owner_id);
      if (!previousIncomplete || createdAt > previousIncomplete) {
        lastIncompleteAt.set(row.owner_id, createdAt);
        summary.incompleteReminderStatus = status;
        summary.incompleteReminderSentAt = sentAt;
      }
    }
    const previous = lastReminderAt.get(row.owner_id);
    if (!previous || createdAt > previous) {
      lastReminderAt.set(row.owner_id, createdAt);
      summary.reminderLastStatus = status;
      summary.reminderLastKind = row.kind as EmailNotificationKind;
      summary.reminderLastSentAt = sentAt;
    }
  }

  const scores = await db.query<
    {
      owner_id: string;
      email_sent_at: Date | string | null;
      latest_status: string | null;
    } & Record<string, unknown>
  >(
    `SELECT s.owner_id,
            s.email_sent_at,
            n.status AS latest_status
       FROM classroom_quiz_scores s
       LEFT JOIN LATERAL (
         SELECT status
           FROM classroom_email_notifications
          WHERE score_id = s.id AND kind = 'quiz_result'
          ORDER BY created_at DESC
          LIMIT 1
       ) n ON true
      WHERE s.stage_id = $1`,
    [input.stageId],
  );

  for (const row of scores.rows) {
    const summary = ensure(row.owner_id);
    const sent =
      row.latest_status === 'sent' || (row.latest_status == null && row.email_sent_at != null);
    if (sent) summary.resultEmailsSent += 1;
    else summary.resultEmailsPending += 1;
  }

  return out;
}

export { EMPTY_EMAIL_SUMMARY };

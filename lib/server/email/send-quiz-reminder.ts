/**
 * Email a learner a quiz reminder from the admin console.
 *
 * Recipients come from the stored learner profile: the admin request is not
 * the learner's session. Each attempt is logged for the Learners page.
 */
import {
  insertClassroomEmailNotification,
  type EmailNotificationKind,
  type EmailNotificationStatus,
} from '@/lib/persistence/classroom-email-notifications';
import { listClassroomLearnerProfiles } from '@/lib/persistence/classroom-learner-profiles';
import { classroomPublicUrl } from '@/lib/server/email/classroom-url';
import { isEmailConfigured, sendMail } from '@/lib/server/email/mailer';
import {
  buildQuizReminderEmail,
  type QuizReminderType,
} from '@/lib/server/email/quiz-reminder-email';

export interface SendQuizReminderInput {
  ownerId: string;
  stageId: string;
  triggeredBy: string;
  reminderType: QuizReminderType;
  remainingQuizTitles?: readonly string[];
}

function reminderKind(reminderType: QuizReminderType): EmailNotificationKind {
  return reminderType === 'individual' ? 'quiz_reminder_individual' : 'quiz_reminder_incomplete';
}

export interface SendQuizReminderResult {
  ownerId: string;
  status: EmailNotificationStatus;
  reason?: string;
}

async function record(input: {
  ownerId: string;
  stageId: string;
  triggeredBy: string;
  reminderType: QuizReminderType;
  recipientEmail?: string | null;
  status: EmailNotificationStatus;
  error?: string | null;
}): Promise<void> {
  await insertClassroomEmailNotification({
    kind: reminderKind(input.reminderType),
    status: input.status,
    ownerId: input.ownerId,
    recipientEmail: input.recipientEmail,
    stageId: input.stageId,
    triggeredBy: input.triggeredBy,
    error: input.error,
  });
}

/** Send one reminder. Logs sent, failed, or skipped. */
export async function sendQuizReminder(
  input: SendQuizReminderInput,
): Promise<SendQuizReminderResult> {
  const [profile] = await listClassroomLearnerProfiles([input.ownerId]);
  const to = profile?.email?.trim() || null;
  const name = profile?.name ?? null;

  if (!isEmailConfigured()) {
    await record({
      ...input,
      recipientEmail: to,
      status: 'skipped',
      error: 'smtp_unconfigured',
    });
    return { ownerId: input.ownerId, status: 'skipped', reason: 'smtp_unconfigured' };
  }

  if (!to) {
    await record({
      ...input,
      recipientEmail: null,
      status: 'skipped',
      error: 'no_email',
    });
    return { ownerId: input.ownerId, status: 'skipped', reason: 'no_email' };
  }

  try {
    const email = buildQuizReminderEmail({
      reminderType: input.reminderType,
      learnerName: name,
      remainingQuizTitles: input.remainingQuizTitles,
      classroomUrl: classroomPublicUrl(input.stageId),
    });
    const sent = await sendMail({ to, ...email });
    if (!sent) {
      await record({
        ...input,
        recipientEmail: to,
        status: 'skipped',
        error: 'smtp_unconfigured',
      });
      return { ownerId: input.ownerId, status: 'skipped', reason: 'smtp_unconfigured' };
    }
    await record({ ...input, recipientEmail: to, status: 'sent' });
    return { ownerId: input.ownerId, status: 'sent' };
  } catch (error) {
    const message = error instanceof Error ? error.message : 'send_failed';
    console.warn('[quiz-reminder-email] failed to send reminder', error);
    await record({
      ...input,
      recipientEmail: to,
      status: 'failed',
      error: message,
    });
    return { ownerId: input.ownerId, status: 'failed', reason: message };
  }
}

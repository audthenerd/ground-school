/**
 * Email a learner the result of a graded quiz attempt, exactly once per score.
 *
 * Best-effort: callers fire this without awaiting; it never throws.
 */
import { computeQuizResult } from '@/lib/classroom/quiz-result';
import { insertClassroomEmailNotification } from '@/lib/persistence/classroom-email-notifications';
import {
  claimQuizScoreEmail,
  getClassroomQuizScore,
  releaseQuizScoreEmailClaim,
  type ClassroomQuizScoreRow,
} from '@/lib/persistence/classroom-quiz-scores';
import { listClassroomLearnerProfiles } from '@/lib/persistence/classroom-learner-profiles';
import { getQuizPassPercent } from '@/lib/server/quiz-pass-settings';
import { loadReleaseScenes } from '@/lib/server/admin/release-scenes';
import { classroomPublicUrl } from '@/lib/server/email/classroom-url';
import { isEmailConfigured, sendMail } from '@/lib/server/email/mailer';
import { buildQuizResultEmail } from '@/lib/server/email/quiz-result-email';
import { readGoogleSession } from '@/lib/server/identity/host/google-session';
import type { OwnerPrincipal } from '@/lib/server/identity/types';

export interface SendQuizResultEmailInput {
  headers: Headers;
  principal: OwnerPrincipal;
  scoreId: string;
  stageId: string;
  sceneId: string;
  earned: number;
  total: number;
}

async function logResult(input: {
  ownerId: string;
  stageId: string;
  sceneId: string;
  scoreId: string;
  triggeredBy: string;
  recipientEmail?: string | null;
  status: 'sent' | 'failed' | 'skipped';
  error?: string | null;
}): Promise<void> {
  try {
    await insertClassroomEmailNotification({
      kind: 'quiz_result',
      status: input.status,
      ownerId: input.ownerId,
      recipientEmail: input.recipientEmail,
      stageId: input.stageId,
      sceneId: input.sceneId,
      scoreId: input.scoreId,
      triggeredBy: input.triggeredBy,
      error: input.error,
    });
  } catch (error) {
    console.warn('[quiz-result-email] failed to record send', error);
  }
}

async function deliverQuizResultEmail(input: {
  to: string;
  learnerName?: string | null;
  ownerId: string;
  principal: OwnerPrincipal;
  scoreId: string;
  stageId: string;
  sceneId: string;
  earned: number;
  total: number;
  triggeredBy: string;
}): Promise<{ sent: boolean; reason?: string }> {
  let claimed = false;
  try {
    claimed = await claimQuizScoreEmail(input.scoreId);
    if (!claimed) return { sent: false, reason: 'already_sent' };

    const scenes = await loadReleaseScenes(input.principal, input.stageId);
    const quizTitle = scenes.find((scene) => scene.id === input.sceneId)?.title ?? null;

    const email = buildQuizResultEmail({
      learnerName: input.learnerName,
      quizTitle,
      earned: input.earned,
      total: input.total,
      result: computeQuizResult({
        earned: input.earned,
        total: input.total,
        passPercent: await getQuizPassPercent(),
      }),
      classroomUrl: classroomPublicUrl(input.stageId),
    });
    const sent = await sendMail({ to: input.to, ...email });
    if (!sent) {
      await releaseQuizScoreEmailClaim(input.scoreId);
      claimed = false;
      await logResult({
        ownerId: input.ownerId,
        stageId: input.stageId,
        sceneId: input.sceneId,
        scoreId: input.scoreId,
        triggeredBy: input.triggeredBy,
        recipientEmail: input.to,
        status: 'skipped',
        error: 'smtp_unconfigured',
      });
    } else {
      await logResult({
        ownerId: input.ownerId,
        stageId: input.stageId,
        sceneId: input.sceneId,
        scoreId: input.scoreId,
        triggeredBy: input.triggeredBy,
        recipientEmail: input.to,
        status: 'sent',
      });
    }
    return sent ? { sent: true } : { sent: false, reason: 'smtp_unconfigured' };
  } catch (error) {
    console.warn('[quiz-result-email] failed to send result email', error);
    if (claimed) {
      await releaseQuizScoreEmailClaim(input.scoreId).catch(() => undefined);
    }
    await logResult({
      ownerId: input.ownerId,
      stageId: input.stageId,
      sceneId: input.sceneId,
      scoreId: input.scoreId,
      triggeredBy: input.triggeredBy,
      recipientEmail: input.to,
      status: 'failed',
      error: error instanceof Error ? error.message : 'send_failed',
    });
    return { sent: false, reason: 'send_failed' };
  }
}

/** Returns true when an email was sent. */
export async function sendQuizResultEmail(input: SendQuizResultEmailInput): Promise<boolean> {
  const session = readGoogleSession(input.headers);
  const to = session?.email?.trim();

  if (!isEmailConfigured()) {
    await logResult({
      ownerId: input.principal.ownerId,
      stageId: input.stageId,
      sceneId: input.sceneId,
      scoreId: input.scoreId,
      triggeredBy: 'automatic',
      recipientEmail: to ?? null,
      status: 'skipped',
      error: 'smtp_unconfigured',
    });
    return false;
  }

  if (!to) {
    await logResult({
      ownerId: input.principal.ownerId,
      stageId: input.stageId,
      sceneId: input.sceneId,
      scoreId: input.scoreId,
      triggeredBy: 'automatic',
      recipientEmail: null,
      status: 'skipped',
      error: 'no_email',
    });
    return false;
  }

  const result = await deliverQuizResultEmail({
    to,
    learnerName: session?.givenName || session?.name,
    ownerId: input.principal.ownerId,
    principal: input.principal,
    scoreId: input.scoreId,
    stageId: input.stageId,
    sceneId: input.sceneId,
    earned: input.earned,
    total: input.total,
    triggeredBy: 'automatic',
  });
  return result.sent;
}

export type ResendQuizResultOutcome =
  | { status: 'sent' }
  | { status: 'skipped'; reason: string }
  | { status: 'failed'; reason: string };

function latestResultSent(score: ClassroomQuizScoreRow, latestStatus: string | null): boolean {
  if (latestStatus === 'sent') return true;
  return latestStatus == null && score.emailSentAt != null;
}

/**
 * Admin resend of a quiz result that has not been successfully emailed.
 * Uses the stored profile email rather than the admin session.
 */
export async function resendQuizResultEmail(input: {
  scoreId: string;
  principal: OwnerPrincipal;
  triggeredBy: string;
  latestStatus: string | null;
}): Promise<ResendQuizResultOutcome> {
  const score = await getClassroomQuizScore(input.scoreId);
  if (!score) return { status: 'skipped', reason: 'unknown_score' };

  if (latestResultSent(score, input.latestStatus)) {
    return { status: 'skipped', reason: 'already_sent' };
  }

  const [profile] = await listClassroomLearnerProfiles([score.ownerId]);
  const to = profile?.email?.trim() || null;

  if (!isEmailConfigured()) {
    await logResult({
      ownerId: score.ownerId,
      stageId: score.stageId,
      sceneId: score.sceneId,
      scoreId: score.id,
      triggeredBy: input.triggeredBy,
      recipientEmail: to,
      status: 'skipped',
      error: 'smtp_unconfigured',
    });
    return { status: 'skipped', reason: 'smtp_unconfigured' };
  }

  if (!to) {
    await logResult({
      ownerId: score.ownerId,
      stageId: score.stageId,
      sceneId: score.sceneId,
      scoreId: score.id,
      triggeredBy: input.triggeredBy,
      recipientEmail: null,
      status: 'skipped',
      error: 'no_email',
    });
    return { status: 'skipped', reason: 'no_email' };
  }

  const result = await deliverQuizResultEmail({
    to,
    learnerName: profile?.name,
    ownerId: score.ownerId,
    principal: input.principal,
    scoreId: score.id,
    stageId: score.stageId,
    sceneId: score.sceneId,
    earned: score.earned,
    total: score.total,
    triggeredBy: input.triggeredBy,
  });
  if (result.sent) return { status: 'sent' };
  if (result.reason === 'already_sent' || result.reason === 'smtp_unconfigured') {
    return { status: 'skipped', reason: result.reason };
  }
  return { status: 'failed', reason: result.reason ?? 'send_failed' };
}

/** Fire-and-forget wrapper for request handlers. */
export function sendQuizResultEmailSafe(input: SendQuizResultEmailInput): void {
  void sendQuizResultEmail(input).catch((error) => {
    console.warn('[quiz-result-email] unexpected failure', error);
  });
}

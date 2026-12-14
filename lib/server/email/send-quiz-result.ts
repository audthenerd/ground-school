/**
 * Email a learner the result of a graded quiz attempt, exactly once per score.
 *
 * Best-effort: callers fire this without awaiting; it never throws.
 */
import { computeQuizResult } from '@/lib/classroom/quiz-result';
import { getQuizPassPercent } from '@/lib/server/quiz-pass-settings';
import {
  claimQuizScoreEmail,
  releaseQuizScoreEmailClaim,
} from '@/lib/persistence/classroom-quiz-scores';
import { loadReleaseScenes } from '@/lib/server/admin/release-scenes';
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

function classroomUrl(stageId: string): string | null {
  const origin = process.env.AUTH_PUBLIC_ORIGIN?.trim().replace(/\/+$/, '');
  return origin ? `${origin}/classroom/${encodeURIComponent(stageId)}` : null;
}

/** Returns true when an email was sent. */
export async function sendQuizResultEmail(input: SendQuizResultEmailInput): Promise<boolean> {
  if (!isEmailConfigured()) return false;

  let claimed = false;
  try {
    const session = readGoogleSession(input.headers);
    const to = session?.email?.trim();
    if (!to) return false;

    claimed = await claimQuizScoreEmail(input.scoreId);
    if (!claimed) return false;

    const scenes = await loadReleaseScenes(input.principal, input.stageId);
    const quizTitle = scenes.find((scene) => scene.id === input.sceneId)?.title ?? null;

    const email = buildQuizResultEmail({
      learnerName: session?.givenName || session?.name,
      quizTitle,
      earned: input.earned,
      total: input.total,
      result: computeQuizResult({
        earned: input.earned,
        total: input.total,
        passPercent: await getQuizPassPercent(),
      }),
      classroomUrl: classroomUrl(input.stageId),
    });
    const sent = await sendMail({ to, ...email });
    if (!sent) {
      await releaseQuizScoreEmailClaim(input.scoreId);
      claimed = false;
    }
    return sent;
  } catch (error) {
    console.warn('[quiz-result-email] failed to send result email', error);
    if (claimed) {
      await releaseQuizScoreEmailClaim(input.scoreId).catch(() => undefined);
    }
    return false;
  }
}

/** Fire-and-forget wrapper for request handlers. */
export function sendQuizResultEmailSafe(input: SendQuizResultEmailInput): void {
  void sendQuizResultEmail(input).catch((error) => {
    console.warn('[quiz-result-email] unexpected failure', error);
  });
}

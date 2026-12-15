/**
 * POST /api/admin/emails/quiz-results — resend quiz result emails that were
 * not successfully sent.
 */
import type { NextRequest } from 'next/server';
import { NextResponse } from 'next/server';

import { isServerPersistenceConfigured } from '@/lib/config/feature-flags';
import { listLatestQuizResultNotifications } from '@/lib/persistence/classroom-email-notifications';
import { getClassroomQuizScore } from '@/lib/persistence/classroom-quiz-scores';
import { isEmailConfigured } from '@/lib/server/email/mailer';
import { resendQuizResultEmail } from '@/lib/server/email/send-quiz-result';
import { adminForbiddenResponse, isAdminPrincipal } from '@/lib/server/identity/require-admin';
import { withRequestOwner } from '@/lib/server/identity/with-owner';

export const runtime = 'nodejs';

function readScoreIds(body: Record<string, unknown>): string[] | null {
  if (typeof body.scoreId === 'string' && body.scoreId.trim()) return [body.scoreId.trim()];
  if (!Array.isArray(body.scoreIds)) return null;
  const ids = body.scoreIds
    .filter((item): item is string => typeof item === 'string')
    .map((item) => item.trim())
    .filter((item) => item.length > 0);
  return ids.length > 0 ? [...new Set(ids)].slice(0, 50) : null;
}

export async function POST(req: NextRequest) {
  if (!isServerPersistenceConfigured()) return new Response('Not found', { status: 404 });

  return withRequestOwner(req, async (principal, responseHeaders) => {
    if (!isAdminPrincipal(principal)) return adminForbiddenResponse(responseHeaders);

    let body: unknown;
    try {
      body = await req.json();
    } catch {
      return NextResponse.json(
        { error: 'invalid_json' },
        { status: 400, headers: responseHeaders },
      );
    }

    const payload = body && typeof body === 'object' ? (body as Record<string, unknown>) : {};
    const scoreIds = readScoreIds(payload);
    if (!scoreIds) {
      return NextResponse.json(
        { error: 'invalid_request' },
        { status: 400, headers: responseHeaders },
      );
    }

    const results: Array<{ scoreId: string; status: string; reason?: string }> = [];
    for (const scoreId of scoreIds) {
      const score = await getClassroomQuizScore(scoreId);
      const latest = score
        ? (
            await listLatestQuizResultNotifications({
              stageId: score.stageId,
              ownerId: score.ownerId,
            })
          ).find((row) => row.scoreId === scoreId)
        : undefined;
      const outcome = await resendQuizResultEmail({
        scoreId,
        principal,
        triggeredBy: principal.ownerId,
        latestStatus: latest?.status ?? null,
      });
      results.push({ scoreId, ...outcome });
    }

    return NextResponse.json(
      {
        sent: results.filter((row) => row.status === 'sent').length,
        skipped: results.filter((row) => row.status === 'skipped').length,
        failed: results.filter((row) => row.status === 'failed').length,
        results,
        emailConfigured: isEmailConfigured(),
      },
      { status: 200, headers: responseHeaders },
    );
  });
}

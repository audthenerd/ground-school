/**
 * POST /api/admin/emails/reminders — send quiz reminder emails.
 *
 * `{ audience: 'incomplete' }` sends the unfinished-quiz reminder to every
 * non-admin learner who still has unfinished quizzes.
 * `{ ownerIds: string[] }` sends an individual quiz reminder to the listed
 * learners, including those who already finished.
 * `level` (default `L1`) picks the live classroom both forms are about.
 */
import type { NextRequest } from 'next/server';
import { NextResponse } from 'next/server';

import { isServerPersistenceConfigured } from '@/lib/config/feature-flags';
import { isAssessmentLevel } from '@/lib/ground-school/assessment-level';
import { isEmailConfigured } from '@/lib/server/email/mailer';
import { sendQuizReminder } from '@/lib/server/email/send-quiz-reminder';
import { loadAdminLearnerRoster } from '@/lib/server/admin/learner-roster';
import { adminForbiddenResponse, isAdminPrincipal } from '@/lib/server/identity/require-admin';
import { withRequestOwner } from '@/lib/server/identity/with-owner';

export const runtime = 'nodejs';

function readOwnerIds(value: unknown): string[] | null {
  if (!Array.isArray(value)) return null;
  const ids = value
    .filter((item): item is string => typeof item === 'string')
    .map((item) => item.trim())
    .filter((item) => item.length > 0);
  return ids.length > 0 ? [...new Set(ids)] : null;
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
    const audience = payload.audience === 'incomplete' ? 'incomplete' : null;
    const ownerIds = readOwnerIds(payload.ownerIds);
    // An unknown level is refused, not defaulted: a mistake here emails people.
    const level = payload.level ?? 'L1';
    if ((!audience && !ownerIds) || !isAssessmentLevel(level)) {
      return NextResponse.json(
        { error: 'invalid_request' },
        { status: 400, headers: responseHeaders },
      );
    }

    const roster = await loadAdminLearnerRoster(principal, level);
    if (!roster.stageId) {
      return NextResponse.json(
        { sent: 0, skipped: 0, failed: 0, results: [], emailConfigured: isEmailConfigured() },
        { status: 200, headers: responseHeaders },
      );
    }

    const byOwner = new Map(roster.learners.map((learner) => [learner.ownerId, learner]));
    const targets =
      audience === 'incomplete'
        ? roster.learners.filter(
            (learner) =>
              !learner.isAdmin &&
              learner.quizzesTotal > 0 &&
              learner.quizzesCompleted < learner.quizzesTotal,
          )
        : (ownerIds ?? []).map((ownerId) => byOwner.get(ownerId) ?? { ownerId, missing: true });

    const results: Array<{ ownerId: string; status: string; reason?: string }> = [];
    for (const target of targets) {
      if ('missing' in target) {
        results.push({ ownerId: target.ownerId, status: 'skipped', reason: 'unknown_owner' });
        continue;
      }
      const result = await sendQuizReminder({
        ownerId: target.ownerId,
        stageId: roster.stageId,
        triggeredBy: principal.ownerId,
        reminderType: audience === 'incomplete' ? 'incomplete' : 'individual',
        remainingQuizTitles: target.remainingQuizTitles,
      });
      results.push(result);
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

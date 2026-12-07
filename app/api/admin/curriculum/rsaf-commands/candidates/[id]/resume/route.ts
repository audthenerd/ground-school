/**
 * POST /api/admin/curriculum/rsaf-commands/candidates/[id]/resume
 * Resume a paused/failed candidate generation run at the step it stopped on.
 */
import type { NextRequest } from 'next/server';
import { NextResponse } from 'next/server';

import { isServerPersistenceConfigured } from '@/lib/config/feature-flags';
import {
  CurriculumResumeError,
  resumeCurriculumCandidate,
} from '@/lib/ground-school/curriculum-service';
import { adminForbiddenResponse, isAdminPrincipal } from '@/lib/server/identity/require-admin';
import { withRequestOwner } from '@/lib/server/identity/with-owner';
import { createLogger } from '@/lib/logger';

const log = createLogger('AdminCurriculumResumeCandidate');

export const runtime = 'nodejs';

type Params = { params: Promise<{ id: string }> };

export async function POST(req: NextRequest, { params }: Params) {
  if (!isServerPersistenceConfigured()) return new Response('Not found', { status: 404 });

  return withRequestOwner(req, async (principal, responseHeaders) => {
    if (!isAdminPrincipal(principal)) {
      return adminForbiddenResponse(responseHeaders);
    }

    const { id } = await params;
    const candidateId = id?.trim();
    if (!candidateId) {
      return NextResponse.json(
        { error: 'missing_candidate_id' },
        { status: 400, headers: responseHeaders },
      );
    }

    try {
      const candidate = await resumeCurriculumCandidate({ candidateId });
      return NextResponse.json({ ok: true, candidate }, { status: 200, headers: responseHeaders });
    } catch (error) {
      if (error instanceof CurriculumResumeError) {
        const status =
          error.code === 'not_found'
            ? 404
            : error.code === 'active_run_limit'
              ? 429
              : error.code === 'not_paused' || error.code === 'conflict'
                ? 409
                : 400;
        return NextResponse.json(
          { error: error.code, message: error.message },
          { status, headers: responseHeaders },
        );
      }
      log.error('Failed to resume curriculum candidate', error);
      return NextResponse.json(
        { error: 'internal_error' },
        { status: 500, headers: responseHeaders },
      );
    }
  });
}

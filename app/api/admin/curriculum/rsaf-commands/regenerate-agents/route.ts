/**
 * POST /api/admin/curriculum/rsaf-commands/regenerate-agents —
 * regenerate Instructor + Wingman (with AI avatars) for a curriculum candidate.
 */
import type { NextRequest } from 'next/server';
import { NextResponse } from 'next/server';

import { isServerPersistenceConfigured } from '@/lib/config/feature-flags';
import {
  CurriculumRegenerateAgentsError,
  regenerateStageAgents,
} from '@/lib/ground-school/regenerate-stage-agents';
import { createLogger } from '@/lib/logger';
import { adminForbiddenResponse, isAdminPrincipal } from '@/lib/server/identity/require-admin';
import { withRequestOwner } from '@/lib/server/identity/with-owner';

const log = createLogger('AdminCurriculumRegenerateAgents');

export const runtime = 'nodejs';

export async function POST(req: NextRequest) {
  if (!isServerPersistenceConfigured()) return new Response('Not found', { status: 404 });

  return withRequestOwner(req, async (principal, responseHeaders) => {
    if (!isAdminPrincipal(principal)) {
      return adminForbiddenResponse(responseHeaders);
    }

    let candidateId: string | undefined;
    let generateAvatars = true;
    try {
      const body = (await req.json()) as {
        candidateId?: unknown;
        generateAvatars?: unknown;
      };
      if (typeof body.candidateId === 'string' && body.candidateId.trim()) {
        candidateId = body.candidateId.trim();
      }
      if (typeof body.generateAvatars === 'boolean') {
        generateAvatars = body.generateAvatars;
      }
    } catch {
      /* invalid json */
    }
    if (!candidateId) {
      return NextResponse.json(
        { error: 'missing_candidate_id' },
        { status: 400, headers: responseHeaders },
      );
    }

    try {
      const result = await regenerateStageAgents({
        candidateId,
        generateAvatars,
        signal: req.signal,
      });
      return NextResponse.json(result, { status: 200, headers: responseHeaders });
    } catch (error) {
      if (error instanceof CurriculumRegenerateAgentsError) {
        const status =
          error.code === 'not_found' || error.code === 'no_stage'
            ? 404
            : error.code === 'not_ready'
              ? 409
              : 502;
        return NextResponse.json(
          { error: error.code, message: error.message },
          { status, headers: responseHeaders },
        );
      }
      log.error('Failed to regenerate curriculum agents', error);
      return NextResponse.json(
        { error: 'internal_error' },
        { status: 500, headers: responseHeaders },
      );
    }
  });
}

/**
 * GET /api/admin/curriculum/rsaf-commands/candidates/[id]/narration
 * The narration audit of a candidate's classroom: per slide, how many
 * narration lines have stored audio (see `lib/ground-school/narration-audit.ts`).
 */
import type { NextRequest } from 'next/server';
import { NextResponse } from 'next/server';

import { isServerPersistenceConfigured } from '@/lib/config/feature-flags';
import {
  describeNarrationGaps,
  describeNarrationVoices,
  summarizeNarrationGaps,
  summarizeNarrationVoices,
} from '@/lib/ground-school/narration-audit';
import { createLogger } from '@/lib/logger';
import { getCurriculumCandidate } from '@/lib/persistence/curriculum';
import { auditStoredClassroomNarration } from '@/lib/server/admin/narration-audit';
import { adminForbiddenResponse, isAdminPrincipal } from '@/lib/server/identity/require-admin';
import { withRequestOwner } from '@/lib/server/identity/with-owner';

const log = createLogger('AdminCurriculumNarrationAudit');

export const runtime = 'nodejs';

type Params = { params: Promise<{ id: string }> };

export async function GET(req: NextRequest, { params }: Params) {
  if (!isServerPersistenceConfigured()) return new Response('Not found', { status: 404 });

  return withRequestOwner(req, async (principal, responseHeaders) => {
    if (!isAdminPrincipal(principal)) return adminForbiddenResponse(responseHeaders);
    responseHeaders.set('Cache-Control', 'private, no-store');

    const { id } = await params;
    const candidate = id?.trim() ? await getCurriculumCandidate(id.trim()) : null;
    if (!candidate?.stageId) {
      return NextResponse.json(
        { error: 'candidate_not_found' },
        { status: 404, headers: responseHeaders },
      );
    }
    try {
      const audit = await auditStoredClassroomNarration(principal, candidate.stageId);
      if (!audit) {
        return NextResponse.json(
          { error: 'classroom_not_found' },
          { status: 404, headers: responseHeaders },
        );
      }
      return NextResponse.json(
        {
          audit,
          warning: describeNarrationGaps(audit),
          summary: summarizeNarrationGaps(audit),
          voicesWarning: describeNarrationVoices(audit),
          voicesSummary: summarizeNarrationVoices(audit),
        },
        { status: 200, headers: responseHeaders },
      );
    } catch (error) {
      log.error('Narration audit failed', error);
      return NextResponse.json(
        { error: 'internal_error' },
        { status: 500, headers: responseHeaders },
      );
    }
  });
}

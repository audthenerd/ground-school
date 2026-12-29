/**
 * GET /api/admin/curriculum/rsaf-commands/candidates/[id]/issues
 * The open issues of a finished candidate and its latest repair job.
 */
import type { NextRequest } from 'next/server';
import { NextResponse } from 'next/server';

import { isServerPersistenceConfigured } from '@/lib/config/feature-flags';
import { candidateIssues } from '@/lib/ground-school/candidate-issues';
import { getCandidateRepair } from '@/lib/ground-school/candidate-repairs';
import { createLogger } from '@/lib/logger';
import { getCurriculumCandidate } from '@/lib/persistence/curriculum';
import { auditStoredCandidate } from '@/lib/server/admin/narration-audit';
import { adminForbiddenResponse, isAdminPrincipal } from '@/lib/server/identity/require-admin';
import { withRequestOwner } from '@/lib/server/identity/with-owner';

const log = createLogger('AdminCurriculumIssues');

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
      const audit = await auditStoredCandidate(principal, {
        stageId: candidate.stageId,
        runId: candidate.runId,
        createdBy: candidate.createdBy,
      });
      if (!audit) {
        return NextResponse.json(
          { error: 'classroom_not_found' },
          { status: 404, headers: responseHeaders },
        );
      }
      return NextResponse.json(
        {
          issues: candidateIssues(audit),
          narrationLines: audit.narrationLines,
          voicedLines: audit.voicedLines,
          repair: getCandidateRepair(candidate.id),
        },
        { status: 200, headers: responseHeaders },
      );
    } catch (error) {
      log.error('Candidate issues audit failed', error);
      return NextResponse.json(
        { error: 'internal_error' },
        { status: 500, headers: responseHeaders },
      );
    }
  });
}

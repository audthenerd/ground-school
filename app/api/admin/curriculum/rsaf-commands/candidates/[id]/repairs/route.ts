/**
 * POST /api/admin/curriculum/rsaf-commands/candidates/[id]/repairs
 * Start a repair: `{ kind, model?, confirmLive? }`.
 * GET reads the latest repair job of the candidate.
 */
import type { NextRequest } from 'next/server';
import { NextResponse } from 'next/server';

import { isServerPersistenceConfigured } from '@/lib/config/feature-flags';
import {
  CANDIDATE_REPAIR_KINDS,
  isCandidateRepairKind,
} from '@/lib/ground-school/candidate-issues';
import {
  CandidateRepairError,
  getCandidateRepair,
  startCandidateRepair,
  type CandidateRepairErrorCode,
} from '@/lib/ground-school/candidate-repairs';
import { createLogger } from '@/lib/logger';
import { adminForbiddenResponse, isAdminPrincipal } from '@/lib/server/identity/require-admin';
import { withRequestOwner } from '@/lib/server/identity/with-owner';
import { ensureSpeechServiceForNarration } from '@/lib/server/speech-service';

import { readOptionalBody } from '../body';

const log = createLogger('AdminCurriculumRepairs');

export const runtime = 'nodejs';

type Params = { params: Promise<{ id: string }> };

const STATUS: Record<CandidateRepairErrorCode, number> = {
  not_found: 404,
  invalid_model: 400,
  not_ready: 409,
  busy: 409,
  confirmation_required: 409,
};

export async function GET(req: NextRequest, { params }: Params) {
  if (!isServerPersistenceConfigured()) return new Response('Not found', { status: 404 });
  return withRequestOwner(req, async (principal, responseHeaders) => {
    if (!isAdminPrincipal(principal)) return adminForbiddenResponse(responseHeaders);
    responseHeaders.set('Cache-Control', 'private, no-store');
    const { id } = await params;
    return NextResponse.json(
      { repair: id?.trim() ? getCandidateRepair(id.trim()) : null },
      { status: 200, headers: responseHeaders },
    );
  });
}

export async function POST(req: NextRequest, { params }: Params) {
  if (!isServerPersistenceConfigured()) return new Response('Not found', { status: 404 });
  return withRequestOwner(req, async (principal, responseHeaders) => {
    if (!isAdminPrincipal(principal)) return adminForbiddenResponse(responseHeaders);
    responseHeaders.set('Cache-Control', 'private, no-store');
    const { id } = await params;
    const candidateId = id?.trim();
    const body = await readOptionalBody(req);
    const { kind, model, confirmLive } = body.ok ? body.value : {};
    const invalid = !candidateId
      ? 'Missing candidate id'
      : !body.ok
        ? body.message
        : !isCandidateRepairKind(kind)
          ? `kind must be one of ${CANDIDATE_REPAIR_KINDS.join(', ')}`
          : model !== undefined && (typeof model !== 'string' || !model.trim())
            ? 'model must be a "provider:model" string'
            : null;
    if (invalid || !candidateId || !isCandidateRepairKind(kind)) {
      return NextResponse.json(
        { error: 'invalid_request', message: invalid },
        { status: 400, headers: responseHeaders },
      );
    }
    try {
      await ensureSpeechServiceForNarration(principal.ownerId, req.signal);
      const repair = await startCandidateRepair({
        candidateId,
        kind,
        ...(typeof model === 'string' ? { model } : {}),
        confirmLive: confirmLive === true,
      });
      return NextResponse.json({ repair }, { status: 202, headers: responseHeaders });
    } catch (error) {
      if (error instanceof CandidateRepairError) {
        return NextResponse.json(
          { error: error.code, message: error.message },
          { status: STATUS[error.code], headers: responseHeaders },
        );
      }
      log.error('Failed to start candidate repair', error);
      return NextResponse.json(
        { error: 'internal_error' },
        { status: 500, headers: responseHeaders },
      );
    }
  });
}

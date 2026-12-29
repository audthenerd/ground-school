/**
 * POST /api/admin/curriculum/rsaf-commands/regenerate-speech —
 * force-regenerate all lesson speech clips for a curriculum candidate stage.
 */
import type { NextRequest } from 'next/server';
import { NextResponse } from 'next/server';

import { isServerPersistenceConfigured } from '@/lib/config/feature-flags';
import {
  CurriculumRegenerateSpeechError,
  regenerateStageSpeech,
} from '@/lib/ground-school/regenerate-stage-speech';
import { createLogger } from '@/lib/logger';
import { adminForbiddenResponse, isAdminPrincipal } from '@/lib/server/identity/require-admin';
import { withRequestOwner } from '@/lib/server/identity/with-owner';
import { ensureSpeechServiceForNarration } from '@/lib/server/speech-service';

const log = createLogger('AdminCurriculumRegenerateSpeech');

export const runtime = 'nodejs';

export async function POST(req: NextRequest) {
  if (!isServerPersistenceConfigured()) return new Response('Not found', { status: 404 });

  return withRequestOwner(req, async (principal, responseHeaders) => {
    if (!isAdminPrincipal(principal)) {
      return adminForbiddenResponse(responseHeaders);
    }

    let candidateId: string | undefined;
    try {
      const body = (await req.json()) as { candidateId?: unknown };
      if (typeof body.candidateId === 'string' && body.candidateId.trim()) {
        candidateId = body.candidateId.trim();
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
      await ensureSpeechServiceForNarration(principal.ownerId, req.signal);
      const result = await regenerateStageSpeech({
        candidateId,
        signal: req.signal,
      });
      return NextResponse.json(result, { status: 200, headers: responseHeaders });
    } catch (error) {
      if (error instanceof CurriculumRegenerateSpeechError) {
        const status =
          error.code === 'not_found' || error.code === 'no_stage'
            ? 404
            : error.code === 'not_ready'
              ? 409
              : error.code === 'tts_unavailable'
                ? 503
                : 502;
        return NextResponse.json(
          { error: error.code, message: error.message },
          { status, headers: responseHeaders },
        );
      }
      log.error('Failed to regenerate curriculum speech', error);
      return NextResponse.json(
        { error: 'internal_error' },
        { status: 500, headers: responseHeaders },
      );
    }
  });
}

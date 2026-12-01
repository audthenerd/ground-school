/**
 * GET  /api/admin/curriculum/rsaf-commands/agent-voices?candidateId=
 * PATCH /api/admin/curriculum/rsaf-commands/agent-voices
 *   body: { candidateId, agentId, voiceConfig: { providerId, voiceId, modelId? } }
 */
import type { NextRequest } from 'next/server';
import { NextResponse } from 'next/server';

import { isServerPersistenceConfigured } from '@/lib/config/feature-flags';
import {
  StageAgentVoicesError,
  getStageCast,
  updateStageAgentVoice,
} from '@/lib/ground-school/stage-agent-voices';
import { createLogger } from '@/lib/logger';
import { adminForbiddenResponse, isAdminPrincipal } from '@/lib/server/identity/require-admin';
import { withRequestOwner } from '@/lib/server/identity/with-owner';

const log = createLogger('AdminCurriculumAgentVoices');

export const runtime = 'nodejs';

function statusFor(code: StageAgentVoicesError['code']): number {
  if (code === 'not_found' || code === 'no_stage' || code === 'unknown_agent') return 404;
  if (code === 'not_ready') return 409;
  return 500;
}

export async function GET(req: NextRequest) {
  if (!isServerPersistenceConfigured()) return new Response('Not found', { status: 404 });

  return withRequestOwner(req, async (principal, responseHeaders) => {
    if (!isAdminPrincipal(principal)) {
      return adminForbiddenResponse(responseHeaders);
    }

    const candidateId = req.nextUrl.searchParams.get('candidateId')?.trim();
    if (!candidateId) {
      return NextResponse.json(
        { error: 'missing_candidate_id' },
        { status: 400, headers: responseHeaders },
      );
    }

    try {
      const result = await getStageCast(candidateId);
      return NextResponse.json(result, { status: 200, headers: responseHeaders });
    } catch (error) {
      if (error instanceof StageAgentVoicesError) {
        return NextResponse.json(
          { error: error.code, message: error.message },
          { status: statusFor(error.code), headers: responseHeaders },
        );
      }
      log.error('Failed to load stage cast', error);
      return NextResponse.json(
        { error: 'internal_error' },
        { status: 500, headers: responseHeaders },
      );
    }
  });
}

export async function PATCH(req: NextRequest) {
  if (!isServerPersistenceConfigured()) return new Response('Not found', { status: 404 });

  return withRequestOwner(req, async (principal, responseHeaders) => {
    if (!isAdminPrincipal(principal)) {
      return adminForbiddenResponse(responseHeaders);
    }

    let candidateId: string | undefined;
    let agentId: string | undefined;
    let providerId: string | undefined;
    let voiceId: string | undefined;
    let modelId: string | undefined;

    try {
      const body = (await req.json()) as {
        candidateId?: unknown;
        agentId?: unknown;
        voiceConfig?: {
          providerId?: unknown;
          voiceId?: unknown;
          modelId?: unknown;
        };
      };
      if (typeof body.candidateId === 'string' && body.candidateId.trim()) {
        candidateId = body.candidateId.trim();
      }
      if (typeof body.agentId === 'string' && body.agentId.trim()) {
        agentId = body.agentId.trim();
      }
      if (typeof body.voiceConfig?.providerId === 'string' && body.voiceConfig.providerId.trim()) {
        providerId = body.voiceConfig.providerId.trim();
      }
      if (typeof body.voiceConfig?.voiceId === 'string' && body.voiceConfig.voiceId.trim()) {
        voiceId = body.voiceConfig.voiceId.trim();
      }
      if (typeof body.voiceConfig?.modelId === 'string' && body.voiceConfig.modelId.trim()) {
        modelId = body.voiceConfig.modelId.trim();
      }
    } catch {
      /* invalid json */
    }

    if (!candidateId || !agentId || !providerId || !voiceId) {
      return NextResponse.json(
        { error: 'invalid_request' },
        { status: 400, headers: responseHeaders },
      );
    }

    try {
      const result = await updateStageAgentVoice({
        candidateId,
        agentId,
        voiceConfig: {
          providerId,
          voiceId,
          ...(modelId ? { modelId } : {}),
        },
      });
      return NextResponse.json(result, { status: 200, headers: responseHeaders });
    } catch (error) {
      if (error instanceof StageAgentVoicesError) {
        return NextResponse.json(
          { error: error.code, message: error.message },
          { status: statusFor(error.code), headers: responseHeaders },
        );
      }
      log.error('Failed to update stage agent voice', error);
      return NextResponse.json(
        { error: 'internal_error' },
        { status: 500, headers: responseHeaders },
      );
    }
  });
}

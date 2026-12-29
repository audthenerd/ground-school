/**
 * GET /api/admin/speech-service — whether the self-hosted narration service runs.
 * POST /api/admin/speech-service — start it. Takes no input.
 * DELETE /api/admin/speech-service — unload its voice. Takes no input.
 */
import type { NextRequest } from 'next/server';
import { NextResponse } from 'next/server';

import { isServerPersistenceConfigured } from '@/lib/config/feature-flags';
import { adminForbiddenResponse, isAdminPrincipal } from '@/lib/server/identity/require-admin';
import { withRequestOwner } from '@/lib/server/identity/with-owner';
import {
  getSpeechServiceStatus,
  startSpeechService,
  stopSpeechService,
  type SpeechServiceStatus,
} from '@/lib/server/speech-service';

export const runtime = 'nodejs';

function adminOnly(req: NextRequest, run: () => Promise<SpeechServiceStatus>) {
  if (!isServerPersistenceConfigured()) return new Response('Not found', { status: 404 });
  return withRequestOwner(req, async (principal, responseHeaders) => {
    if (!isAdminPrincipal(principal)) return adminForbiddenResponse(responseHeaders);
    return NextResponse.json(await run(), { headers: responseHeaders });
  });
}

export async function GET(req: NextRequest) {
  return adminOnly(req, getSpeechServiceStatus);
}

export async function POST(req: NextRequest) {
  return adminOnly(req, startSpeechService);
}

export async function DELETE(req: NextRequest) {
  return adminOnly(req, stopSpeechService);
}

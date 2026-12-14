/**
 * GET /api/admin/quiz-settings — current quiz pass mark.
 * PUT /api/admin/quiz-settings — save the pass mark used for quiz result emails.
 */
import type { NextRequest } from 'next/server';
import { NextResponse } from 'next/server';

import { parsePassPercent } from '@/lib/classroom/quiz-result';
import { isServerPersistenceConfigured } from '@/lib/config/feature-flags';
import { getQuizPassSettings, setQuizPassPercent } from '@/lib/server/quiz-pass-settings';
import { adminForbiddenResponse, isAdminPrincipal } from '@/lib/server/identity/require-admin';
import { withRequestOwner } from '@/lib/server/identity/with-owner';

export const runtime = 'nodejs';

export async function GET(req: NextRequest) {
  if (!isServerPersistenceConfigured()) return new Response('Not found', { status: 404 });

  return withRequestOwner(req, async (principal, responseHeaders) => {
    if (!isAdminPrincipal(principal)) return adminForbiddenResponse(responseHeaders);
    const settings = await getQuizPassSettings();
    return NextResponse.json(settings, { headers: responseHeaders });
  });
}

export async function PUT(req: NextRequest) {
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
    const passPercent =
      typeof body === 'object' && body !== null
        ? parsePassPercent((body as { passPercent?: unknown }).passPercent)
        : null;
    if (passPercent == null) {
      return NextResponse.json(
        { error: 'invalid_pass_percent' },
        { status: 400, headers: responseHeaders },
      );
    }

    try {
      await setQuizPassPercent(passPercent, principal.ownerId);
    } catch (error) {
      console.warn('[quiz-pass-settings] failed to save pass mark', error);
      return NextResponse.json({ error: 'save_failed' }, { status: 500, headers: responseHeaders });
    }
    return NextResponse.json({ passPercent, source: 'admin' }, { headers: responseHeaders });
  });
}

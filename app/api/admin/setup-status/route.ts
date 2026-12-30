/** GET /api/admin/setup-status — which first-time setup steps are done. Admin only. */
import type { NextRequest } from 'next/server';
import { NextResponse } from 'next/server';

import { modelSetup, type AdminSetupStatus } from '@/lib/admin/setup';
import { isServerPersistenceConfigured } from '@/lib/config/feature-flags';
import { CURRICULUM_SLOT_RSAF_COMMANDS } from '@/lib/ground-school/curriculum-service';
import { listCurriculumCandidates, listCurriculumReleases } from '@/lib/persistence/curriculum';
import { readDeploymentModelConfig } from '@/lib/persistence/deployment-model-config';
import { getServerPersistenceProvider } from '@/lib/persistence/server-provider';
import { adminForbiddenResponse, isAdminPrincipal } from '@/lib/server/identity/require-admin';
import { withRequestOwner } from '@/lib/server/identity/with-owner';
import { isManagedModelMode } from '@/lib/server/model-config/managed-mode';
import { sharedConfigView } from '@/lib/server/model-config/shared-config';

export const runtime = 'nodejs';

export async function GET(req: NextRequest) {
  if (!isServerPersistenceConfigured() || !isManagedModelMode()) {
    return new Response('Not found', { status: 404 });
  }
  return withRequestOwner(req, async (principal, headers) => {
    headers.set('Cache-Control', 'no-store');
    if (!isAdminPrincipal(principal)) return adminForbiddenResponse(headers);
    const { pool } = await getServerPersistenceProvider(process.env.DATABASE_URL ?? '');
    const [stored, releases, candidates] = await Promise.all([
      readDeploymentModelConfig(pool),
      listCurriculumReleases(CURRICULUM_SLOT_RSAF_COMMANDS),
      listCurriculumCandidates(CURRICULUM_SLOT_RSAF_COMMANDS),
    ]);
    const status: AdminSetupStatus = {
      ...modelSetup(sharedConfigView(stored, null, [])),
      lesson: releases.length > 0 || candidates.some((candidate) => candidate.status === 'ready'),
      approved: releases.length > 0,
    };
    return NextResponse.json(status, { headers });
  });
}

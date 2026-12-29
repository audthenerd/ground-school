/**
 * GET/PUT /api/admin/model-config — the shared model configuration. Admin
 * only; keys are accepted and never returned.
 */
import type { NextRequest } from 'next/server';
import { NextResponse } from 'next/server';
import { z } from 'zod';

import { isServerPersistenceConfigured } from '@/lib/config/feature-flags';
import { createLogger } from '@/lib/logger';
import type { SharedModelConfigChange } from '@/lib/model-settings/managed';
import {
  DeploymentConfigConflictError,
  listModelConfigAudit,
  readDeploymentModelConfig,
  saveDeploymentModelConfig,
} from '@/lib/persistence/deployment-model-config';
import { isSameOriginJsonRequest } from '@/lib/persistence/owner-claim-http';
import { getServerPersistenceProvider } from '@/lib/persistence/server-provider';
import { readGoogleSession } from '@/lib/server/identity/host/google-session';
import { adminForbiddenResponse, isAdminPrincipal } from '@/lib/server/identity/require-admin';
import { withRequestOwner } from '@/lib/server/identity/with-owner';
import { isManagedModelMode } from '@/lib/server/model-config/managed-mode';
import { refreshDeploymentConfig } from '@/lib/server/model-config/runtime';
import {
  applySharedConfigChange,
  sharedChangeSchema,
  SharedConfigError,
  sharedConfigView,
} from '@/lib/server/model-config/shared-config';

export const runtime = 'nodejs';

const log = createLogger('AdminModelConfig');

const bodySchema = z
  .object({ revision: z.number().int().nonnegative().nullable(), change: sharedChangeSchema })
  .strict();

function fail(status: number, message: string, headers: Headers) {
  return NextResponse.json({ error: { message } }, { status, headers });
}

async function handle(req: NextRequest, write: boolean) {
  if (!isServerPersistenceConfigured() || !isManagedModelMode()) {
    return new Response('Not found', { status: 404 });
  }
  return withRequestOwner(req, async (principal, headers) => {
    headers.set('Cache-Control', 'no-store');
    if (!isAdminPrincipal(principal)) return adminForbiddenResponse(headers);
    try {
      const { pool } = await getServerPersistenceProvider(process.env.DATABASE_URL ?? '');
      const deployment = await refreshDeploymentConfig({ force: true });
      let stored = await readDeploymentModelConfig(pool);
      if (write) {
        if (!isSameOriginJsonRequest(req)) return fail(403, 'Cross-site request refused', headers);
        const parsed = bodySchema.safeParse(await req.json().catch(() => null));
        if (!parsed.success) {
          const issue = parsed.error.issues[0];
          return fail(
            400,
            issue
              ? `${String(issue.path.at(-1) ?? 'request')}: ${issue.message}`
              : 'Invalid request',
            headers,
          );
        }
        if ((stored?.revision ?? null) !== parsed.data.revision) {
          throw new DeploymentConfigConflictError();
        }
        const update = await applySharedConfigChange(
          stored,
          deployment.layer,
          parsed.data.change as SharedModelConfigChange,
        );
        const actor = readGoogleSession(req.headers)?.email ?? principal.ownerId;
        await saveDeploymentModelConfig(
          pool,
          update,
          parsed.data.revision,
          { actor, action: update.action, target: update.target },
          { clearKeys: update.clearKeys },
        );
        await refreshDeploymentConfig({ force: true });
        stored = await readDeploymentModelConfig(pool);
      }
      const view = sharedConfigView(stored, deployment.layer, await listModelConfigAudit(pool));
      return NextResponse.json(view, { headers });
    } catch (error) {
      if (error instanceof SharedConfigError) return fail(error.status, error.message, headers);
      if (error instanceof DeploymentConfigConflictError) {
        return fail(409, 'Another admin changed these settings. Reload and try again.', headers);
      }
      log.error('Shared model configuration request failed:', error);
      return fail(500, 'Could not load or save the model configuration', headers);
    }
  });
}

export async function GET(req: NextRequest) {
  return handle(req, false);
}

export async function PUT(req: NextRequest) {
  return handle(req, true);
}

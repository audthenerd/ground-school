/**
 * GET /api/admin/curriculum/rsaf-commands/prompts — student prompts on live releases.
 */
import type { NextRequest } from 'next/server';
import { NextResponse } from 'next/server';

import { isServerPersistenceConfigured } from '@/lib/config/feature-flags';
import { listClassroomLearnerProfiles } from '@/lib/persistence/classroom-learner-profiles';
import { listClassroomPrompts } from '@/lib/persistence/classroom-prompts';
import { listLiveCurriculumStageIds } from '@/lib/server/admin/live-curriculum-stages';
import { adminForbiddenResponse, isAdminPrincipal } from '@/lib/server/identity/require-admin';
import { withRequestOwner } from '@/lib/server/identity/with-owner';

export const runtime = 'nodejs';

export async function GET(req: NextRequest) {
  if (!isServerPersistenceConfigured()) return new Response('Not found', { status: 404 });

  return withRequestOwner(req, async (principal, responseHeaders) => {
    if (!isAdminPrincipal(principal)) {
      return adminForbiddenResponse(responseHeaders);
    }

    const stageIds = await listLiveCurriculumStageIds();
    if (stageIds.length === 0) {
      return NextResponse.json(
        { prompts: [], total: 0, stageId: null, stageIds: [] },
        { status: 200, headers: responseHeaders },
      );
    }

    const url = new URL(req.url);
    const limit = Number(url.searchParams.get('limit') ?? '50');
    const offset = Number(url.searchParams.get('offset') ?? '0');
    const ownerId = url.searchParams.get('ownerId') ?? undefined;

    const { prompts, total } = await listClassroomPrompts({
      stageIds,
      limit: Number.isFinite(limit) ? limit : 50,
      offset: Number.isFinite(offset) ? offset : 0,
      ownerId,
    });
    const profiles = await listClassroomLearnerProfiles([
      ...new Set(prompts.map((prompt) => prompt.ownerId)),
    ]);
    const profileByOwner = new Map(profiles.map((profile) => [profile.ownerId, profile]));

    return NextResponse.json(
      {
        stageId: stageIds[0] ?? null,
        stageIds,
        total,
        prompts: prompts.map((p) => {
          const profile = profileByOwner.get(p.ownerId);
          return {
            id: p.id,
            stageId: p.stageId,
            ownerId: p.ownerId,
            learnerName: profile?.name ?? null,
            learnerEmail: profile?.email ?? null,
            sceneId: p.sceneId,
            chatSessionId: p.chatSessionId,
            promptText: p.promptText,
            answerText: p.answerText,
            answeredAt: p.answeredAt?.toISOString() ?? null,
            sessionType: p.sessionType,
            respondingAgentId: p.respondingAgentId,
            createdAt: p.createdAt.toISOString(),
          };
        }),
      },
      { status: 200, headers: responseHeaders },
    );
  });
}

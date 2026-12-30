/**
 * GET /api/admin/learners — learner activity on one level's live classroom.
 *
 * `level` (`L1`, `L2` or `L3`; default `L1`) picks the classroom.
 * Without `ownerId`: summary rows for every learner with visits, scores, or prompts,
 * including identity (name/email) and classroom progress.
 * With `ownerId`: that learner's merged chronological timeline plus a
 * scene-by-scene progress checklist.
 */
import type { NextRequest } from 'next/server';
import { NextResponse } from 'next/server';

import {
  buildSceneProgress,
  computeLearnerProgress,
  computeProgressByOwner,
  EMPTY_LEARNER_PROGRESS,
} from '@/lib/admin/learner-progress';
import { buildLearnerSummaries, mergeLearnerTimeline } from '@/lib/admin/learner-timeline';
import { isServerPersistenceConfigured } from '@/lib/config/feature-flags';
import { parseAssessmentLevel } from '@/lib/ground-school/assessment-level';
import {
  listClassroomEmailNotifications,
  listLatestQuizResultNotifications,
  summarizeClassroomLearnerEmails,
} from '@/lib/persistence/classroom-email-notifications';
import { listClassroomLearnerProfiles } from '@/lib/persistence/classroom-learner-profiles';
import {
  listClassroomPrompts,
  summarizeClassroomPrompts,
} from '@/lib/persistence/classroom-prompts';
import {
  listClassroomQuizSceneResults,
  listClassroomQuizScores,
  summarizeClassroomQuizScores,
} from '@/lib/persistence/classroom-quiz-scores';
import {
  listClassroomSceneVisits,
  summarizeClassroomSceneVisits,
  summarizeClassroomSceneVisitsByScene,
} from '@/lib/persistence/classroom-scene-visits';
import { listClassroomProbeResultsForLearner } from '@/lib/persistence/classroom-probe-results';
import { CURRICULUM_SLOT_RSAF_COMMANDS, getCurriculumRelease } from '@/lib/persistence/curriculum';
import { loadReleaseScenes } from '@/lib/server/admin/release-scenes';
import { isEmailConfigured } from '@/lib/server/email/mailer';
import { isAdminEmail } from '@/lib/server/identity/admin-emails';
import { adminForbiddenResponse, isAdminPrincipal } from '@/lib/server/identity/require-admin';
import { withRequestOwner } from '@/lib/server/identity/with-owner';

export const runtime = 'nodejs';

export async function GET(req: NextRequest) {
  if (!isServerPersistenceConfigured()) return new Response('Not found', { status: 404 });

  return withRequestOwner(req, async (principal, responseHeaders) => {
    if (!isAdminPrincipal(principal)) {
      return adminForbiddenResponse(responseHeaders);
    }

    const url = new URL(req.url);
    const level = parseAssessmentLevel(url.searchParams.get('level'));
    const release = await getCurriculumRelease(CURRICULUM_SLOT_RSAF_COMMANDS, level);
    if (!release) {
      return NextResponse.json(
        {
          stageId: null,
          level,
          learners: [],
          timeline: [],
          total: 0,
          emailConfigured: isEmailConfigured(),
        },
        { status: 200, headers: responseHeaders },
      );
    }

    const ownerId = url.searchParams.get('ownerId') ?? undefined;
    const limit = Number(url.searchParams.get('limit') ?? '100');
    const offset = Number(url.searchParams.get('offset') ?? '0');
    const safeLimit = Number.isFinite(limit) ? limit : 100;
    const safeOffset = Number.isFinite(offset) ? offset : 0;

    const scenes = await loadReleaseScenes(principal, release.stageId);

    if (ownerId) {
      const [
        visits,
        scores,
        prompts,
        probeResults,
        sceneVisits,
        quizResults,
        profiles,
        notifications,
        latestResults,
      ] = await Promise.all([
        listClassroomSceneVisits({
          stageId: release.stageId,
          ownerId,
          limit: safeLimit,
          offset: safeOffset,
        }),
        listClassroomQuizScores({
          stageId: release.stageId,
          ownerId,
          limit: safeLimit,
          offset: safeOffset,
        }),
        listClassroomPrompts({
          stageIds: [release.stageId],
          ownerId,
          limit: safeLimit,
          offset: safeOffset,
        }),
        listClassroomProbeResultsForLearner(ownerId),
        summarizeClassroomSceneVisitsByScene({ stageId: release.stageId, ownerId }),
        listClassroomQuizSceneResults({ stageId: release.stageId, ownerId }),
        listClassroomLearnerProfiles([ownerId]),
        listClassroomEmailNotifications({ stageId: release.stageId, ownerId, limit: 50 }),
        listLatestQuizResultNotifications({ stageId: release.stageId, ownerId }),
      ]);

      const latestResultByScore = new Map(
        latestResults.map((row) => [row.scoreId, row.status] as const),
      );

      const timeline = mergeLearnerTimeline({
        visits: visits.visits,
        scores: scores.scores,
        prompts: prompts.prompts,
        probeResults,
        notifications,
        latestResultByScore,
      });

      const progressInput = { scenes, visits: sceneVisits, quizResults };

      return NextResponse.json(
        {
          stageId: release.stageId,
          level,
          ownerId,
          name: profiles[0]?.name ?? null,
          email: profiles[0]?.email ?? null,
          timeline,
          progress: scenes.length > 0 ? computeLearnerProgress(progressInput) : null,
          sceneProgress: buildSceneProgress(progressInput),
          totals: {
            visits: visits.total,
            scores: scores.total,
            prompts: prompts.total,
            probeResults: probeResults.length,
            notifications: notifications.length,
          },
          emailConfigured: isEmailConfigured(),
        },
        { status: 200, headers: responseHeaders },
      );
    }

    const [visits, scores, prompts, sceneVisits, quizResults, emailByOwner] = await Promise.all([
      summarizeClassroomSceneVisits({ stageId: release.stageId }),
      summarizeClassroomQuizScores({ stageId: release.stageId }),
      summarizeClassroomPrompts({ stageIds: [release.stageId] }),
      summarizeClassroomSceneVisitsByScene({ stageId: release.stageId }),
      listClassroomQuizSceneResults({ stageId: release.stageId }),
      summarizeClassroomLearnerEmails({ stageId: release.stageId }),
    ]);

    const ownerIds = new Set<string>([
      ...visits.map((row) => row.ownerId),
      ...scores.map((row) => row.ownerId),
      ...prompts.map((row) => row.ownerId),
    ]);
    const profiles = await listClassroomLearnerProfiles([...ownerIds]);

    const progressByOwner =
      scenes.length > 0
        ? computeProgressByOwner({ scenes, visits: sceneVisits, quizResults })
        : undefined;
    // Learners that only have prompts have no visits/quiz results: not started.
    if (progressByOwner) {
      for (const id of ownerIds) {
        if (!progressByOwner.has(id)) progressByOwner.set(id, EMPTY_LEARNER_PROGRESS(scenes));
      }
    }

    const learners = buildLearnerSummaries({
      visits,
      scores,
      prompts,
      profiles,
      progressByOwner,
      // The signed-in admin's own activity counts even before a profile exists.
      isAdminLearner: ({ ownerId: id, email }) => id === principal.ownerId || isAdminEmail(email),
      emailByOwner,
    });

    return NextResponse.json(
      {
        stageId: release.stageId,
        level,
        learners,
        total: learners.length,
        classroom: {
          scenesTotal: scenes.length,
          quizzesTotal: scenes.filter((scene) => scene.type === 'quiz').length,
        },
        emailConfigured: isEmailConfigured(),
      },
      { status: 200, headers: responseHeaders },
    );
  });
}

/**
 * Live L1 learner roster used by admin email actions.
 *
 * Same owner union as GET /api/admin/learners: visits, scores, or prompts on
 * the released classroom.
 */
import { computeProgressByOwner, EMPTY_LEARNER_PROGRESS } from '@/lib/admin/learner-progress';
import { listClassroomLearnerProfiles } from '@/lib/persistence/classroom-learner-profiles';
import { summarizeClassroomPrompts } from '@/lib/persistence/classroom-prompts';
import {
  listClassroomQuizSceneResults,
  summarizeClassroomQuizScores,
} from '@/lib/persistence/classroom-quiz-scores';
import {
  summarizeClassroomSceneVisits,
  summarizeClassroomSceneVisitsByScene,
} from '@/lib/persistence/classroom-scene-visits';
import { CURRICULUM_SLOT_RSAF_COMMANDS, getCurriculumRelease } from '@/lib/persistence/curriculum';
import { listLiveCurriculumStageIds } from '@/lib/server/admin/live-curriculum-stages';
import { loadReleaseScenes } from '@/lib/server/admin/release-scenes';
import { isAdminEmail } from '@/lib/server/identity/admin-emails';
import type { OwnerPrincipal } from '@/lib/server/identity/types';

export interface AdminLearnerRosterEntry {
  ownerId: string;
  name: string | null;
  email: string | null;
  isAdmin: boolean;
  quizzesCompleted: number;
  quizzesTotal: number;
  remainingQuizTitles: string[];
}

export interface AdminLearnerRoster {
  stageId: string | null;
  learners: AdminLearnerRosterEntry[];
}

export async function loadAdminLearnerRoster(
  principal: OwnerPrincipal,
): Promise<AdminLearnerRoster> {
  const release = await getCurriculumRelease(CURRICULUM_SLOT_RSAF_COMMANDS);
  if (!release) return { stageId: null, learners: [] };

  const scenes = await loadReleaseScenes(principal, release.stageId);
  const quizScenes = scenes.filter((scene) => scene.type === 'quiz');
  const liveStageIds = await listLiveCurriculumStageIds();
  const promptStageIds = liveStageIds.length > 0 ? liveStageIds : [release.stageId];

  const [visits, scores, prompts, sceneVisits, quizResults] = await Promise.all([
    summarizeClassroomSceneVisits({ stageId: release.stageId }),
    summarizeClassroomQuizScores({ stageId: release.stageId }),
    summarizeClassroomPrompts({ stageIds: promptStageIds }),
    summarizeClassroomSceneVisitsByScene({ stageId: release.stageId }),
    listClassroomQuizSceneResults({ stageId: release.stageId }),
  ]);

  const ownerIds = new Set<string>([
    ...visits.map((row) => row.ownerId),
    ...scores.map((row) => row.ownerId),
    ...prompts.map((row) => row.ownerId),
  ]);
  const profiles = await listClassroomLearnerProfiles([...ownerIds]);
  const profileByOwner = new Map(profiles.map((row) => [row.ownerId, row]));

  const progressByOwner =
    scenes.length > 0
      ? computeProgressByOwner({ scenes, visits: sceneVisits, quizResults })
      : undefined;
  if (progressByOwner) {
    for (const id of ownerIds) {
      if (!progressByOwner.has(id)) progressByOwner.set(id, EMPTY_LEARNER_PROGRESS(scenes));
    }
  }

  const completedByOwner = new Map<string, Set<string>>();
  for (const result of quizResults) {
    let set = completedByOwner.get(result.ownerId);
    if (!set) {
      set = new Set();
      completedByOwner.set(result.ownerId, set);
    }
    set.add(result.sceneId);
  }

  const learners: AdminLearnerRosterEntry[] = [...ownerIds].map((ownerId) => {
    const profile = profileByOwner.get(ownerId);
    const progress = progressByOwner?.get(ownerId);
    const completed = completedByOwner.get(ownerId) ?? new Set<string>();
    return {
      ownerId,
      name: profile?.name ?? null,
      email: profile?.email ?? null,
      isAdmin: ownerId === principal.ownerId || isAdminEmail(profile?.email),
      quizzesCompleted: progress?.quizzesCompleted ?? 0,
      quizzesTotal: progress?.quizzesTotal ?? quizScenes.length,
      remainingQuizTitles: quizScenes
        .filter((scene) => !completed.has(scene.id))
        .map((scene) => scene.title),
    };
  });

  return { stageId: release.stageId, learners };
}

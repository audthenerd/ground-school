/**
 * Stage ids of every currently approved RSAF Commands classroom (one per level).
 * Admin prompt and learner views use this so L2/L3 Wingman chats are not hidden
 * behind the L1 default release lookup.
 */
import {
  CURRICULUM_SLOT_RSAF_COMMANDS,
  listCurriculumReleases,
} from '@/lib/persistence/curriculum';

export async function listLiveCurriculumStageIds(): Promise<string[]> {
  const releases = await listCurriculumReleases(CURRICULUM_SLOT_RSAF_COMMANDS);
  return [...new Set(releases.map((release) => release.stageId).filter(Boolean))];
}

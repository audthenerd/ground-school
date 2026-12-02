import type { Scene } from '@/lib/types/stage';
import type { AssessmentLevel } from '@/lib/ground-school/assessment-level';

const SECTION_ORDER = ['slides', 'activities', 'practice', 'assessment', 'assessorPack'] as const;
export type ClassroomSection = (typeof SECTION_ORDER)[number];

export function classroomSection(
  scene: Pick<Scene, 'type'>,
  level: AssessmentLevel,
): ClassroomSection {
  switch (scene.type) {
    case 'slide':
      return 'slides';
    case 'quiz':
      return level === 'L1' ? 'assessment' : 'practice';
    case 'probe_pack':
      return 'assessorPack';
    default:
      return 'activities';
  }
}

export function classroomSections(
  scenes: readonly Pick<Scene, 'type' | 'id'>[],
  level: AssessmentLevel,
) {
  return SECTION_ORDER.flatMap((section) => {
    const firstScene = scenes.find((scene) => classroomSection(scene, level) === section);
    return firstScene ? [{ section, firstSceneId: firstScene.id }] : [];
  });
}

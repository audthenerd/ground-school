import { describe, expect, it } from 'vitest';
import { classroomSections } from '@/lib/classroom/sections';

describe('classroomSections', () => {
  const scenes = [
    { id: 'slide-1', type: 'slide' },
    { id: 'slide-2', type: 'slide' },
    { id: 'activity', type: 'interactive' },
    { id: 'quiz', type: 'quiz' },
  ] as const;

  it('uses the first content item of each available section', () => {
    expect(classroomSections(scenes, 'L1')).toEqual([
      { section: 'slides', firstSceneId: 'slide-1' },
      { section: 'activities', firstSceneId: 'activity' },
      { section: 'assessment', firstSceneId: 'quiz' },
    ]);
  });

  it('offers practice and the assessor pack independently at L2 or L3', () => {
    expect(classroomSections([...scenes, { id: 'pack', type: 'probe_pack' }], 'L3')).toEqual([
      { section: 'slides', firstSceneId: 'slide-1' },
      { section: 'activities', firstSceneId: 'activity' },
      { section: 'practice', firstSceneId: 'quiz' },
      { section: 'assessorPack', firstSceneId: 'pack' },
    ]);
  });
});

const SCENE_STEP = /^scene:(\d+):(content|actions|narration)$/;

/** The outline index a scene step id names, or null for any other step. */
export function sceneIndexOfStep(step: string | null | undefined): number | null {
  const match = step ? SCENE_STEP.exec(step) : null;
  return match ? Number(match[1]) : null;
}

/**
 * Whether a failed scene may be left out of the course: a later slide or
 * interactive activity. The first scene creates the course, and quizzes and
 * probe packs carry the assessment.
 */
export function isSkippableScene(index: number, type: string | undefined): boolean {
  return Number.isInteger(index) && index > 0 && (type === 'slide' || type === 'interactive');
}

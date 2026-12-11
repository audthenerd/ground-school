/**
 * Per-learner classroom progress for the admin learners view.
 *
 * Pure functions: combine the released classroom's ordered scene list with each
 * learner's scene visits and reviewed quiz results.
 *
 * A quiz counts as completed once the learner has at least one reviewed attempt
 * (`classroom_quiz_scores` rows are only written on review). A later retry does
 * not undo that here, unlike the learner-side Course Complete gate.
 */

export interface ProgressScene {
  id: string;
  type: string;
  title: string;
}

export interface ProgressVisit {
  ownerId: string;
  sceneId: string;
  visitCount: number;
  totalDwellMs: number;
  lastEnteredAt: Date;
}

export interface ProgressQuizResult {
  ownerId: string;
  sceneId: string;
  attempts: number;
  latestEarned: number;
  latestTotal: number;
  latestAt: Date;
}

export type LearnerProgressStatus = 'not_started' | 'in_progress' | 'completed';

export interface SceneProgressRow {
  sceneId: string;
  /** 1-based position in the classroom. */
  index: number;
  type: string;
  title: string;
  visited: boolean;
  visitCount: number;
  dwellMs: number;
  lastVisitedAt: string | null;
  /** Quiz scenes only. */
  quizCompleted?: boolean;
  quizAttempts?: number;
  quizEarned?: number;
  quizTotal?: number;
}

export interface LearnerProgress {
  status: LearnerProgressStatus;
  scenesTotal: number;
  scenesVisited: number;
  quizzesTotal: number;
  quizzesCompleted: number;
  /** Most recently entered scene that still exists in the classroom. */
  currentSceneId: string | null;
  /** 1-based position of the current scene. */
  currentSceneIndex: number | null;
  currentSceneTitle: string | null;
  currentSceneType: string | null;
  courseComplete: boolean;
}

export const EMPTY_LEARNER_PROGRESS = (scenes: readonly ProgressScene[]): LearnerProgress => ({
  status: 'not_started',
  scenesTotal: scenes.length,
  scenesVisited: 0,
  quizzesTotal: scenes.filter((scene) => scene.type === 'quiz').length,
  quizzesCompleted: 0,
  currentSceneId: null,
  currentSceneIndex: null,
  currentSceneTitle: null,
  currentSceneType: null,
  courseComplete: false,
});

/** Scene-by-scene checklist for a single learner. */
export function buildSceneProgress(input: {
  scenes: readonly ProgressScene[];
  visits: readonly ProgressVisit[];
  quizResults: readonly ProgressQuizResult[];
}): SceneProgressRow[] {
  const visitByScene = new Map(input.visits.map((visit) => [visit.sceneId, visit]));
  const quizByScene = new Map(input.quizResults.map((result) => [result.sceneId, result]));

  return input.scenes.map((scene, i) => {
    const visit = visitByScene.get(scene.id);
    const row: SceneProgressRow = {
      sceneId: scene.id,
      index: i + 1,
      type: scene.type,
      title: scene.title,
      visited: visit != null,
      visitCount: visit?.visitCount ?? 0,
      dwellMs: visit?.totalDwellMs ?? 0,
      lastVisitedAt: visit?.lastEnteredAt.toISOString() ?? null,
    };
    if (scene.type === 'quiz') {
      const result = quizByScene.get(scene.id);
      row.quizCompleted = result != null;
      row.quizAttempts = result?.attempts ?? 0;
      if (result) {
        row.quizEarned = result.latestEarned;
        row.quizTotal = result.latestTotal;
      }
    }
    return row;
  });
}

/** Progress summary for a single learner (inputs already filtered to that learner). */
export function computeLearnerProgress(input: {
  scenes: readonly ProgressScene[];
  visits: readonly ProgressVisit[];
  quizResults: readonly ProgressQuizResult[];
}): LearnerProgress {
  const { scenes } = input;
  const sceneIndex = new Map(scenes.map((scene, i) => [scene.id, i]));
  const knownVisits = input.visits.filter((visit) => sceneIndex.has(visit.sceneId));
  const quizSceneIds = new Set(scenes.filter((scene) => scene.type === 'quiz').map((s) => s.id));
  const completedQuizIds = new Set(
    input.quizResults.filter((result) => quizSceneIds.has(result.sceneId)).map((r) => r.sceneId),
  );

  const scenesVisited = new Set(knownVisits.map((visit) => visit.sceneId)).size;
  const quizzesTotal = quizSceneIds.size;
  const quizzesCompleted = completedQuizIds.size;

  let latest: ProgressVisit | null = null;
  for (const visit of knownVisits) {
    if (!latest || visit.lastEnteredAt > latest.lastEnteredAt) latest = visit;
  }
  const currentIdx = latest ? sceneIndex.get(latest.sceneId)! : null;
  const currentScene = currentIdx != null ? scenes[currentIdx] : null;

  const courseComplete =
    scenes.length > 0 && scenesVisited === scenes.length && quizzesCompleted === quizzesTotal;
  const hasActivity = scenesVisited > 0 || quizzesCompleted > 0;

  return {
    status: courseComplete ? 'completed' : hasActivity ? 'in_progress' : 'not_started',
    scenesTotal: scenes.length,
    scenesVisited,
    quizzesTotal,
    quizzesCompleted,
    currentSceneId: currentScene?.id ?? null,
    currentSceneIndex: currentIdx != null ? currentIdx + 1 : null,
    currentSceneTitle: currentScene?.title ?? null,
    currentSceneType: currentScene?.type ?? null,
    courseComplete,
  };
}

/** Progress for every learner that has visits or quiz results, keyed by owner id. */
export function computeProgressByOwner(input: {
  scenes: readonly ProgressScene[];
  visits: readonly ProgressVisit[];
  quizResults: readonly ProgressQuizResult[];
}): Map<string, LearnerProgress> {
  const visitsByOwner = new Map<string, ProgressVisit[]>();
  const quizByOwner = new Map<string, ProgressQuizResult[]>();
  const push = <T extends { ownerId: string }>(map: Map<string, T[]>, row: T) => {
    const list = map.get(row.ownerId);
    if (list) list.push(row);
    else map.set(row.ownerId, [row]);
  };
  for (const visit of input.visits) push(visitsByOwner, visit);
  for (const result of input.quizResults) push(quizByOwner, result);

  const owners = new Set([...visitsByOwner.keys(), ...quizByOwner.keys()]);
  const out = new Map<string, LearnerProgress>();
  for (const ownerId of owners) {
    out.set(
      ownerId,
      computeLearnerProgress({
        scenes: input.scenes,
        visits: visitsByOwner.get(ownerId) ?? [],
        quizResults: quizByOwner.get(ownerId) ?? [],
      }),
    );
  }
  return out;
}

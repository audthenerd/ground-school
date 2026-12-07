import type { QuizAttemptPhase } from '@openmaic/dsl';
import type { Scene } from '@/lib/types/stage';

export type QuizAttemptPhaseLike = { phase?: QuizAttemptPhase } | undefined;

const listeners = new Set<() => void>();

/** Quiz scenes that must be reviewed before Course complete unlocks. */
export function quizScenes(scenes: readonly Scene[]): Scene[] {
  return scenes.filter((scene) => scene.type === 'quiz');
}

/** A quiz counts as complete once its attempt has been reviewed (graded). */
export function isQuizAttemptComplete(state: QuizAttemptPhaseLike): boolean {
  return state?.phase === 'reviewed';
}

/**
 * True when the deck has no quizzes, or every quiz scene has a reviewed attempt.
 * Missing entries in `statesBySceneId` count as incomplete.
 */
export function areAllQuizzesComplete(
  scenes: readonly Scene[],
  statesBySceneId: Readonly<Record<string, QuizAttemptPhaseLike>>,
): boolean {
  const quizzes = quizScenes(scenes);
  if (quizzes.length === 0) return true;
  return quizzes.every((scene) => isQuizAttemptComplete(statesBySceneId[scene.id]));
}

/** First quiz that is not yet reviewed, in scene order; null when all are done. */
export function firstIncompleteQuizScene(
  scenes: readonly Scene[],
  statesBySceneId: Readonly<Record<string, QuizAttemptPhaseLike>>,
): Scene | null {
  for (const scene of quizScenes(scenes)) {
    if (!isQuizAttemptComplete(statesBySceneId[scene.id])) return scene;
  }
  return null;
}

/** Notify classroom chrome that a quiz attempt phase may have changed. */
export function notifyQuizProgressChanged(): void {
  listeners.forEach((listener) => listener());
}

/** Subscribe to quiz progress changes (e.g. after review or retry). */
export function subscribeQuizProgressChanged(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Test hook: drop every progress listener. */
export function resetQuizProgressListeners(): void {
  listeners.clear();
}

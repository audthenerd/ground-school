'use client';

import { useCallback, useEffect, useState } from 'react';
import {
  areAllQuizzesComplete,
  firstIncompleteQuizScene,
  quizScenes,
  subscribeQuizProgressChanged,
  type QuizAttemptPhaseLike,
} from '@/lib/classroom/quiz-progress';
import { loadQuizAttemptState } from '@/lib/quiz/runtime';
import type { Scene } from '@/lib/types/stage';

export interface QuizProgress {
  /** False while the first load for a deck with quizzes is in flight. */
  readonly ready: boolean;
  readonly quizzesComplete: boolean;
  readonly firstIncompleteQuizId: string | null;
  readonly refresh: () => void;
}

/**
 * Tracks whether every quiz scene in the deck has been reviewed for the current learner.
 * Refreshes on mount, when the quiz scene set changes, and when QuizView notifies progress.
 */
export function useQuizProgress(
  stageId: string | undefined,
  scenes: readonly Scene[],
): QuizProgress {
  const quizIds = quizScenes(scenes).map((scene) => scene.id);
  const quizKey = quizIds.join('\0');
  const [tick, setTick] = useState(0);
  const [statesBySceneId, setStatesBySceneId] = useState<Record<string, QuizAttemptPhaseLike>>({});
  const [ready, setReady] = useState(quizIds.length === 0);

  const refresh = useCallback(() => {
    setTick((value) => value + 1);
  }, []);

  useEffect(() => subscribeQuizProgressChanged(refresh), [refresh]);

  useEffect(() => {
    if (!stageId || quizIds.length === 0) {
      setStatesBySceneId({});
      setReady(true);
      return;
    }

    let cancelled = false;
    setReady(false);
    const ids = quizIds;

    void (async () => {
      const next: Record<string, QuizAttemptPhaseLike> = {};
      await Promise.all(
        ids.map(async (sceneId) => {
          try {
            const { state } = await loadQuizAttemptState({ stageId, sceneId });
            next[sceneId] = state;
          } catch {
            next[sceneId] = undefined;
          }
        }),
      );
      if (cancelled) return;
      setStatesBySceneId(next);
      setReady(true);
    })();

    return () => {
      cancelled = true;
    };
    // quizKey is the stable identity of the quiz set; tick reloads after notify.
    // eslint-disable-next-line react-hooks/exhaustive-deps -- quizIds derived from quizKey
  }, [stageId, quizKey, tick]);

  const quizzesComplete = ready && areAllQuizzesComplete(scenes, statesBySceneId);
  const firstIncomplete = ready ? firstIncompleteQuizScene(scenes, statesBySceneId) : null;

  return {
    ready,
    quizzesComplete,
    firstIncompleteQuizId: firstIncomplete?.id ?? null,
    refresh,
  };
}

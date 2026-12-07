import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  areAllQuizzesComplete,
  firstIncompleteQuizScene,
  isQuizAttemptComplete,
  notifyQuizProgressChanged,
  quizScenes,
  resetQuizProgressListeners,
  subscribeQuizProgressChanged,
} from '@/lib/classroom/quiz-progress';
import type { Scene, QuizQuestion } from '@/lib/types/stage';

function slide(id: string, order: number): Scene {
  return {
    id,
    stageId: 's1',
    type: 'slide',
    title: id,
    order,
    content: { type: 'slide', canvas: {} as never },
  };
}

function quiz(id: string, order: number): Scene {
  const question: QuizQuestion = {
    id: `${id}-q`,
    type: 'single',
    question: 'q',
    options: [
      { value: 'a', label: 'A' },
      { value: 'b', label: 'B' },
    ],
    answer: ['a'],
    hasAnswer: true,
    points: 1,
  };
  return {
    id,
    stageId: 's1',
    type: 'quiz',
    title: id,
    order,
    content: { type: 'quiz', questions: [question] },
  };
}

describe('quizScenes', () => {
  it('returns only quiz-typed scenes in order', () => {
    const scenes = [slide('s1', 0), quiz('q1', 1), slide('s2', 2), quiz('q2', 3)];
    expect(quizScenes(scenes).map((scene) => scene.id)).toEqual(['q1', 'q2']);
  });
});

describe('isQuizAttemptComplete', () => {
  it('is true only for reviewed attempts', () => {
    expect(isQuizAttemptComplete(undefined)).toBe(false);
    expect(isQuizAttemptComplete({ phase: 'draft' })).toBe(false);
    expect(isQuizAttemptComplete({ phase: 'submitted' })).toBe(false);
    expect(isQuizAttemptComplete({ phase: 'reviewed' })).toBe(true);
  });
});

describe('areAllQuizzesComplete', () => {
  it('is true when the deck has no quizzes', () => {
    expect(areAllQuizzesComplete([slide('s1', 0)], {})).toBe(true);
  });

  it('is false when any quiz is missing or not reviewed', () => {
    const scenes = [quiz('q1', 0), quiz('q2', 1)];
    expect(areAllQuizzesComplete(scenes, {})).toBe(false);
    expect(areAllQuizzesComplete(scenes, { q1: { phase: 'reviewed' } })).toBe(false);
    expect(
      areAllQuizzesComplete(scenes, {
        q1: { phase: 'reviewed' },
        q2: { phase: 'draft' },
      }),
    ).toBe(false);
  });

  it('is true when every quiz is reviewed', () => {
    const scenes = [slide('s1', 0), quiz('q1', 1), quiz('q2', 2)];
    expect(
      areAllQuizzesComplete(scenes, {
        q1: { phase: 'reviewed' },
        q2: { phase: 'reviewed' },
      }),
    ).toBe(true);
  });
});

describe('firstIncompleteQuizScene', () => {
  it('returns the first unfinished quiz in scene order', () => {
    const scenes = [quiz('q1', 0), quiz('q2', 1)];
    expect(firstIncompleteQuizScene(scenes, { q1: { phase: 'reviewed' } })?.id).toBe('q2');
    expect(
      firstIncompleteQuizScene(scenes, {
        q1: { phase: 'reviewed' },
        q2: { phase: 'reviewed' },
      }),
    ).toBeNull();
  });
});

describe('quiz progress listeners', () => {
  afterEach(() => {
    resetQuizProgressListeners();
  });

  it('notifies subscribers and supports unsubscribe', () => {
    const first = vi.fn();
    const second = vi.fn();
    const unsubscribe = subscribeQuizProgressChanged(first);
    subscribeQuizProgressChanged(second);

    notifyQuizProgressChanged();
    expect(first).toHaveBeenCalledTimes(1);
    expect(second).toHaveBeenCalledTimes(1);

    unsubscribe();
    notifyQuizProgressChanged();
    expect(first).toHaveBeenCalledTimes(1);
    expect(second).toHaveBeenCalledTimes(2);
  });
});

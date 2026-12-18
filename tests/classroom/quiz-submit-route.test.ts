import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  getScene: vi.fn(),
  append: vi.fn(),
  findExisting: vi.fn(),
  sendEmail: vi.fn(),
  gradeShort: vi.fn(),
  resolveModel: vi.fn(),
}));

vi.mock('@/lib/config/feature-flags', () => ({ isServerPersistenceConfigured: () => true }));
vi.mock('@/lib/server/identity/with-owner', () => ({
  withRequestOwner: (
    _request: unknown,
    handler: (owner: { ownerId: string }, headers: Headers) => unknown,
  ) => handler({ ownerId: 'google:learner-1' }, new Headers()),
}));
vi.mock('@/lib/server/agent-runtime/owner-scoped-documents', () => ({
  getOwnerScopedDocumentStore: async () => ({ getSceneForGrading: mocks.getScene }),
}));
vi.mock('@/lib/persistence/classroom-quiz-scores', () => ({
  appendClassroomQuizScore: mocks.append,
  findClassroomQuizScoreForAttempt: mocks.findExisting,
}));
vi.mock('@/lib/server/email/send-quiz-result', () => ({
  sendQuizResultEmailSafe: mocks.sendEmail,
}));
vi.mock('@/lib/server/classroom-learner-profile', () => ({
  recordLearnerProfileFromRequest: vi.fn(),
}));
vi.mock('@/lib/server/quiz/short-answer-grader', () => ({
  gradeShortAnswerWithModel: mocks.gradeShort,
}));
vi.mock('@/lib/server/resolve-model', () => ({
  resolveModelFromRequest: mocks.resolveModel,
}));

import { POST } from '@/app/api/classroom/quiz-submit/route';

const quizScene = {
  id: 'scene-q',
  type: 'quiz',
  content: {
    type: 'quiz',
    questions: [
      {
        id: 'qa',
        type: 'single',
        question: 'Q?',
        options: [
          { value: 'A', label: 'a' },
          { value: 'B', label: 'b' },
        ],
        answer: ['A'],
        points: 1,
      },
      {
        id: 'qb',
        type: 'multiple',
        question: 'Q2?',
        options: [
          { value: 'A', label: 'a' },
          { value: 'B', label: 'b' },
        ],
        answer: ['A', 'B'],
        points: 2,
      },
    ],
  },
};

function post(body: unknown) {
  return POST(
    new NextRequest('http://localhost/api/classroom/quiz-submit', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: typeof body === 'string' ? body : JSON.stringify(body),
    }),
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.getScene.mockResolvedValue(quizScene);
  mocks.findExisting.mockResolvedValue(null);
  mocks.append.mockImplementation(async (input: Record<string, unknown>) => ({
    id: 'score-1',
    ...input,
  }));
});

describe('POST /api/classroom/quiz-submit', () => {
  it('records the server-computed score and ignores a client-sent one', async () => {
    const res = await post({
      stageId: 'stage-1',
      sceneId: 'scene-q',
      attemptId: 'attempt-1',
      answers: { qa: 'B', qb: ['A'] },
      earned: 999,
      total: 3,
      results: [{ questionId: 'qa', earned: 1 }],
    });
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ scoreId: 'score-1', earned: 0, total: 3 });
    expect(mocks.append).toHaveBeenCalledWith(
      expect.objectContaining({
        ownerId: 'google:learner-1',
        stageId: 'stage-1',
        sceneId: 'scene-q',
        attemptId: 'attempt-1',
        earned: 0,
        total: 3,
      }),
    );
    expect(mocks.sendEmail).toHaveBeenCalledWith(
      expect.objectContaining({ scoreId: 'score-1', earned: 0, total: 3 }),
    );
  });

  it('gives full marks only for the stored correct answers', async () => {
    const res = await post({
      stageId: 'stage-1',
      sceneId: 'scene-q',
      attemptId: 'attempt-2',
      answers: { qa: 'A', qb: ['B', 'A'] },
    });
    expect(await res.json()).toMatchObject({ earned: 3, total: 3 });
  });

  it('returns the recorded score when the same attempt is submitted again', async () => {
    mocks.findExisting.mockResolvedValue({ id: 'score-old', earned: 1, total: 3, results: [] });
    const res = await post({
      stageId: 'stage-1',
      sceneId: 'scene-q',
      attemptId: 'attempt-1',
      answers: { qa: 'A', qb: ['A', 'B'] },
    });
    expect(await res.json()).toMatchObject({ scoreId: 'score-old', earned: 1 });
    expect(mocks.append).not.toHaveBeenCalled();
    expect(mocks.sendEmail).not.toHaveBeenCalled();
  });

  it('refuses a scene that is not a quiz, or a course that does not exist', async () => {
    mocks.getScene.mockResolvedValueOnce({ id: 's', type: 'slide', content: { type: 'slide' } });
    const slide = await post({ stageId: 'stage-1', sceneId: 's', attemptId: 'a', answers: {} });
    expect(slide.status).toBe(404);

    mocks.getScene.mockResolvedValueOnce(null);
    const missing = await post({
      stageId: 'no-such-stage',
      sceneId: 'x',
      attemptId: 'a',
      answers: {},
    });
    expect(missing.status).toBe(404);
    expect(mocks.append).not.toHaveBeenCalled();
  });

  it('grades short answers with the resolved model, and falls back when none is configured', async () => {
    const shortScene = {
      id: 'scene-s',
      type: 'quiz',
      content: {
        type: 'quiz',
        questions: [{ id: 'qc', type: 'short_answer', question: 'Why?', points: 2 }],
      },
    };
    mocks.getScene.mockResolvedValue(shortScene);
    mocks.resolveModel.mockResolvedValueOnce({ model: 'm' });
    mocks.gradeShort.mockResolvedValueOnce({ score: 2, comment: 'Right.' });
    const graded = await post({
      stageId: 'stage-1',
      sceneId: 'scene-s',
      attemptId: 'a1',
      answers: { qc: 'Because.' },
    });
    expect(await graded.json()).toMatchObject({ earned: 2, total: 2 });

    mocks.resolveModel.mockRejectedValueOnce(new Error('No model is configured'));
    const fallback = await post({
      stageId: 'stage-1',
      sceneId: 'scene-s',
      attemptId: 'a2',
      answers: { qc: 'Because.' },
    });
    expect(await fallback.json()).toMatchObject({ earned: 1, total: 2 });
  });

  it('does not resolve a model for a quiz with no short answers', async () => {
    await post({ stageId: 'stage-1', sceneId: 'scene-q', attemptId: 'a3', answers: {} });
    expect(mocks.resolveModel).not.toHaveBeenCalled();
  });

  it('rejects bad JSON and missing ids', async () => {
    expect((await post('{bad')).status).toBe(400);
    expect((await post({ stageId: 'stage-1' })).status).toBe(400);
  });
});

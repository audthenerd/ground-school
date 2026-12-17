/**
 * POST /api/classroom/quiz-submit — grade a learner's quiz answers on the
 * server and record the score.
 *
 * The body carries only `{ stageId, sceneId, attemptId, answers, language? }`.
 * The quiz is read from the stored course, graded here (choice items against
 * the stored key, short answers with the quiz-grade model), and the score is
 * written under the caller's own owner id. Resubmitting the same attempt
 * returns the score already recorded instead of adding another.
 */
import type { NextRequest } from 'next/server';
import { NextResponse } from 'next/server';

import { isServerPersistenceConfigured } from '@/lib/config/feature-flags';
import { isShortAnswer } from '@/lib/quiz/grading';
import {
  appendClassroomQuizScore,
  findClassroomQuizScoreForAttempt,
} from '@/lib/persistence/classroom-quiz-scores';
import { getOwnerScopedDocumentStore } from '@/lib/server/agent-runtime/owner-scoped-documents';
import { recordLearnerProfileFromRequest } from '@/lib/server/classroom-learner-profile';
import { sendQuizResultEmailSafe } from '@/lib/server/email/send-quiz-result';
import { withRequestOwner } from '@/lib/server/identity/with-owner';
import { gradeQuizSubmission, normalizeQuizAnswers } from '@/lib/server/quiz/grade-submission';
import { gradeShortAnswerWithModel } from '@/lib/server/quiz/short-answer-grader';
import { modelAuthorizationResponse } from '@/lib/server/api-response';
import { resolveModelFromRequest, type ResolvedModel } from '@/lib/server/resolve-model';
import type { QuizQuestion } from '@/lib/types/stage';

export const runtime = 'nodejs';

const MAX_ID_CHARS = 400;

function readId(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed.length > 0 && trimmed.length <= MAX_ID_CHARS ? trimmed : null;
}

function quizQuestions(scene: unknown): QuizQuestion[] | null {
  if (typeof scene !== 'object' || scene === null) return null;
  const record = scene as { type?: unknown; content?: { type?: unknown; questions?: unknown } };
  if (record.type !== 'quiz' || record.content?.type !== 'quiz') return null;
  return Array.isArray(record.content.questions)
    ? (record.content.questions as QuizQuestion[])
    : null;
}

export async function POST(req: NextRequest) {
  if (!isServerPersistenceConfigured()) return new Response('Not found', { status: 404 });

  return withRequestOwner(req, async (principal, responseHeaders) => {
    let body: unknown;
    try {
      body = await req.json();
    } catch {
      return NextResponse.json(
        { error: 'invalid_json' },
        { status: 400, headers: responseHeaders },
      );
    }
    const record =
      typeof body === 'object' && body !== null ? (body as Record<string, unknown>) : null;
    const stageId = readId(record?.stageId);
    const sceneId = readId(record?.sceneId);
    const attemptId = readId(record?.attemptId);
    if (!record || !stageId || !sceneId || !attemptId) {
      return NextResponse.json(
        { error: 'missing_fields' },
        { status: 400, headers: responseHeaders },
      );
    }
    const language = typeof record.language === 'string' ? record.language : undefined;

    const store = await getOwnerScopedDocumentStore(principal);
    // The stored quiz whole: a learner's reads omit the answer key it grades against.
    const questions = quizQuestions(await store.getSceneForGrading(stageId, sceneId));
    if (!questions) {
      return NextResponse.json(
        { error: 'quiz_not_found' },
        { status: 404, headers: responseHeaders },
      );
    }

    const existing = await findClassroomQuizScoreForAttempt({
      stageId,
      ownerId: principal.ownerId,
      sceneId,
      attemptId,
    });
    if (existing) {
      return NextResponse.json(
        {
          scoreId: existing.id,
          earned: existing.earned,
          total: existing.total,
          results: existing.results,
        },
        { status: 200, headers: responseHeaders },
      );
    }

    const answers = normalizeQuizAnswers(questions, record.answers);

    // Resolve the grading model only when there is a short answer to grade.
    // An unauthorized model is refused outright; any other failure (no model
    // configured) falls back per item inside gradeQuizSubmission.
    let resolved: ResolvedModel | null = null;
    let resolveError: unknown = null;
    if (questions.some(isShortAnswer)) {
      try {
        resolved = await resolveModelFromRequest(req, record, 'quiz-grade');
      } catch (error) {
        const authorization = modelAuthorizationResponse(error);
        if (authorization) return authorization;
        resolveError = error;
      }
    }

    const graded = await gradeQuizSubmission(
      questions,
      answers,
      async (question, userAnswer) => {
        if (!resolved) throw resolveError ?? new Error('no grading model');
        return gradeShortAnswerWithModel(resolved, {
          question: question.question,
          userAnswer,
          points: question.points ?? 1,
          commentPrompt: question.commentPrompt,
          language,
        });
      },
      { language },
    );

    recordLearnerProfileFromRequest(req.headers, principal.ownerId);

    try {
      const score = await appendClassroomQuizScore({
        stageId,
        ownerId: principal.ownerId,
        sceneId,
        attemptId,
        earned: graded.earned,
        total: graded.total,
        results: graded.results,
      });
      sendQuizResultEmailSafe({
        headers: req.headers,
        principal,
        scoreId: score.id,
        stageId,
        sceneId,
        earned: graded.earned,
        total: graded.total,
      });
      return NextResponse.json(
        {
          scoreId: score.id,
          earned: graded.earned,
          total: graded.total,
          results: graded.results,
        },
        { status: 200, headers: responseHeaders },
      );
    } catch (error) {
      console.warn('[quiz-submit] storing the score failed', error);
      return NextResponse.json(
        { error: 'persist_failed' },
        { status: 500, headers: responseHeaders },
      );
    }
  });
}

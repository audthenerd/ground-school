/**
 * Grade a learner's quiz submission on the server, against the questions as
 * stored in the course. The browser sends only its answers; the score is
 * computed here, so a client cannot choose its own result.
 */
import type { QuizQuestion } from '@/lib/types/stage';
import { gradeChoiceQuestions, isShortAnswer, type QuestionResult } from '@/lib/quiz/grading';

/** Answers as the quiz UI produces them: option values, or free text. */
export type QuizAnswers = Record<string, string | string[]>;

/** Longest short answer accepted for grading. */
export const MAX_SHORT_ANSWER_CHARS = 4000;
/** Most option values accepted for one question. */
const MAX_CHOICE_VALUES = 50;
const MAX_CHOICE_VALUE_CHARS = 200;

export type ShortAnswerGrader = (
  question: QuizQuestion,
  userAnswer: string,
) => Promise<{ score: number; comment: string }>;

export interface GradedSubmission {
  readonly results: QuestionResult[];
  readonly earned: number;
  readonly total: number;
}

/**
 * Keep only answers to questions in this quiz, in the shape each question
 * type takes. Anything else in the body is dropped rather than trusted.
 */
export function normalizeQuizAnswers(questions: QuizQuestion[], raw: unknown): QuizAnswers {
  const answers: QuizAnswers = {};
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return answers;
  const record = raw as Record<string, unknown>;
  for (const question of questions) {
    if (!Object.prototype.hasOwnProperty.call(record, question.id)) continue;
    const value = record[question.id];
    if (isShortAnswer(question)) {
      if (typeof value === 'string') answers[question.id] = value.slice(0, MAX_SHORT_ANSWER_CHARS);
      continue;
    }
    const values = Array.isArray(value) ? value : typeof value === 'string' ? [value] : [];
    const clean = values
      .filter((v): v is string => typeof v === 'string' && v.length <= MAX_CHOICE_VALUE_CHARS)
      .slice(0, MAX_CHOICE_VALUES);
    answers[question.id] = question.type === 'single' ? (clean[0] ?? '') : clean;
  }
  return answers;
}

/**
 * Grade every question. Choice questions are compared with the stored key;
 * short answers go to `gradeShortAnswer`. When that grader fails, the item
 * keeps the existing fallback (half marks, `correct: null`).
 */
export async function gradeQuizSubmission(
  questions: QuizQuestion[],
  answers: QuizAnswers,
  gradeShortAnswer: ShortAnswerGrader,
  options: { language?: string } = {},
): Promise<GradedSubmission> {
  const choiceResults = gradeChoiceQuestions(questions, answers);
  const shortResults = await Promise.all(
    questions.filter(isShortAnswer).map(async (q): Promise<QuestionResult> => {
      const pts = q.points ?? 1;
      const userAnswer = typeof answers[q.id] === 'string' ? (answers[q.id] as string) : '';
      const bloom = q.bloomsLevel ? { bloomsLevel: q.bloomsLevel } : {};
      if (!userAnswer.trim()) {
        return { questionId: q.id, correct: false, status: 'incorrect', earned: 0, ...bloom };
      }
      try {
        const graded = await gradeShortAnswer(q, userAnswer);
        const earned = Math.max(0, Math.min(pts, graded.score));
        const correct = earned >= pts * 0.8;
        return {
          questionId: q.id,
          correct,
          status: correct ? 'correct' : 'incorrect',
          earned,
          aiComment: graded.comment,
          ...bloom,
        };
      } catch {
        return {
          questionId: q.id,
          correct: null,
          status: 'incorrect',
          earned: Math.round(pts * 0.5),
          aiComment:
            options.language === 'zh-CN'
              ? '评分服务暂时不可用，已给予基础分。'
              : 'Grading service unavailable. Base score given.',
          ...bloom,
        };
      }
    }),
  );

  const byId = new Map<string, QuestionResult>();
  for (const r of [...choiceResults, ...shortResults]) byId.set(r.questionId, r);
  // The key goes back with the results: the learner's copy of the quiz has
  // none, and the review shows it once the attempt is graded.
  const results = questions
    .map((q): QuestionResult | undefined => {
      const result = byId.get(q.id);
      if (!result) return undefined;
      return {
        ...result,
        ...(q.answer?.length ? { answerKey: [...q.answer] } : {}),
        ...(q.analysis ? { analysis: q.analysis } : {}),
      };
    })
    .filter((r): r is QuestionResult => r !== undefined);
  const earned = results.reduce((sum, r) => sum + r.earned, 0);
  const total = questions.reduce((sum, q) => sum + (q.points ?? 1), 0);
  return { results, earned, total };
}

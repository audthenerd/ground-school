/**
 * Client-side learner analytics: scene visit dwell, and quiz submission.
 * Visit calls are fire-and-forget; failures never break classroom UX.
 * Quiz scores are graded and recorded by the server (`submitQuizForGrading`).
 */

import type { QuestionResult } from '@/lib/quiz/grading';

const VISIT_URL = '/api/classroom/analytics/visit';
const QUIZ_SUBMIT_URL = '/api/classroom/quiz-submit';

function postJson(url: string, body: Record<string, unknown>): void {
  const payload = JSON.stringify(body);
  try {
    if (typeof navigator !== 'undefined' && typeof navigator.sendBeacon === 'function') {
      const blob = new Blob([payload], { type: 'application/json' });
      if (navigator.sendBeacon(url, blob)) return;
    }
  } catch {
    // fall through to fetch
  }
  void fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: payload,
    credentials: 'same-origin',
    keepalive: true,
  }).catch(() => {
    // best-effort
  });
}

export interface ActiveSceneVisit {
  visitId: string;
  stageId: string;
  sceneId: string;
}

/** Mint a visit id the client can correlate with enter/leave. */
export function mintVisitId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `visit-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

export function reportSceneVisitEnter(input: {
  visitId: string;
  stageId: string;
  sceneId: string;
  sceneType?: string | null;
}): void {
  postJson(VISIT_URL, {
    action: 'enter',
    visitId: input.visitId,
    stageId: input.stageId,
    sceneId: input.sceneId,
    sceneType: input.sceneType ?? null,
  });
}

export function reportSceneVisitLeave(visitId: string): void {
  postJson(VISIT_URL, {
    action: 'leave',
    visitId,
  });
}

export interface QuizSubmissionResult {
  readonly scoreId: string;
  readonly earned: number;
  readonly total: number;
  readonly results: QuestionResult[];
}

/**
 * Send the learner's answers for grading. The server grades them against the
 * stored quiz and records the score; the browser never reports a score itself.
 */
export async function submitQuizForGrading(input: {
  stageId: string;
  sceneId: string;
  attemptId: string;
  answers: Record<string, string | string[]>;
  language?: string;
}): Promise<QuizSubmissionResult> {
  const response = await fetch(QUIZ_SUBMIT_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    credentials: 'same-origin',
    body: JSON.stringify(input),
  });
  if (!response.ok) throw new Error(`quiz-submit: HTTP ${response.status}`);
  return (await response.json()) as QuizSubmissionResult;
}

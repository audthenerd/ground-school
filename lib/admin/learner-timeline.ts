/**
 * Merge visit / quiz-score / prompt rows into a single chronological timeline
 * for the admin learners view.
 */
import type { LearnerProgress } from '@/lib/admin/learner-progress';
import type { ClassroomPromptRow } from '@/lib/persistence/classroom-prompts';
import type { ClassroomProbeResultRow } from '@/lib/persistence/classroom-probe-results';
import type {
  ClassroomEmailNotificationRow,
  EmailNotificationStatus,
  LearnerEmailSummary,
} from '@/lib/persistence/classroom-email-notifications';
import type { ClassroomQuizScoreRow } from '@/lib/persistence/classroom-quiz-scores';
import type { ClassroomSceneVisitRow } from '@/lib/persistence/classroom-scene-visits';

export type LearnerTimelineEvent =
  | {
      kind: 'visit';
      id: string;
      at: string;
      sceneId: string;
      sceneType: string | null;
      enteredAt: string;
      leftAt: string | null;
      durationMs: number | null;
    }
  | {
      kind: 'quiz_score';
      id: string;
      at: string;
      sceneId: string;
      attemptId: string;
      earned: number;
      total: number;
      /** Per-Bloom's-level breakdown of scores. */
      bloomsBreakdown?: BloomsScoreBreakdown;
      emailSentAt?: string | null;
      resultEmailStatus?: 'sent' | 'failed' | 'skipped' | 'pending';
    }
  | {
      kind: 'email';
      id: string;
      at: string;
      sceneId: string | null;
      emailKind: ClassroomEmailNotificationRow['kind'];
      status: EmailNotificationStatus;
      recipientEmail: string | null;
      scoreId: string | null;
      error: string | null;
    }
  | {
      kind: 'prompt';
      id: string;
      at: string;
      sceneId: string | null;
      promptText: string;
      answerText?: string | null;
      answeredAt?: string | null;
      sessionType?: string | null;
      respondingAgentId?: string | null;
    }
  | {
      kind: 'probe_evidence';
      id: string;
      at: string;
      sceneId: string;
      assessmentLevel: 'L2' | 'L3';
      dimension: string;
      passed: boolean;
      evidenceNote: string;
      /** Explicit: interview evidence does not change standing. */
      subtitle: 'Interview evidence — not a standing change';
    };

/** Score breakdown by Bloom's taxonomy level. */
export interface BloomsScoreBreakdown {
  remember?: { earned: number; total: number };
  understand?: { earned: number; total: number };
  apply?: { earned: number; total: number };
  analyze?: { earned: number; total: number };
  evaluate?: { earned: number; total: number };
  create?: { earned: number; total: number };
  unclassified?: { earned: number; total: number };
}

export interface LearnerSummary {
  ownerId: string;
  /** Display name/email from the learner's Google sign-in, when recorded. */
  name: string | null;
  email: string | null;
  /** True when this learner is an admin (so the admin UI can hide them by default). */
  isAdmin: boolean;
  visitCount: number;
  totalDwellMs: number;
  /** Reviewed quiz attempts (retries included). See `progress` for distinct quizzes done. */
  quizCount: number;
  latestQuizEarned: number | null;
  latestQuizTotal: number | null;
  promptCount: number;
  lastActiveAt: string | null;
  /** Classroom progress; null when the released classroom's scenes are unavailable. */
  progress: LearnerProgress | null;
  reminderLastSentAt: string | null;
  reminderLastStatus: EmailNotificationStatus | null;
  reminderLastKind: ClassroomEmailNotificationRow['kind'] | null;
  incompleteReminderStatus: EmailNotificationStatus | null;
  incompleteReminderSentAt: string | null;
  individualReminderStatus: EmailNotificationStatus | null;
  individualReminderSentAt: string | null;
  resultEmailsSent: number;
  resultEmailsPending: number;
}

export function quizResultEmailStatus(input: {
  emailSentAt: Date | null;
  latestStatus?: EmailNotificationStatus | null;
}): 'sent' | 'failed' | 'skipped' | 'pending' {
  if (input.latestStatus === 'sent') return 'sent';
  if (input.latestStatus === 'failed' || input.latestStatus === 'skipped')
    return input.latestStatus;
  if (input.emailSentAt) return 'sent';
  return 'pending';
}

export function mergeLearnerTimeline(input: {
  visits: ClassroomSceneVisitRow[];
  scores: ClassroomQuizScoreRow[];
  prompts: ClassroomPromptRow[];
  probeResults?: ClassroomProbeResultRow[];
  notifications?: ClassroomEmailNotificationRow[];
  latestResultByScore?: ReadonlyMap<string, EmailNotificationStatus>;
}): LearnerTimelineEvent[] {
  const events: LearnerTimelineEvent[] = [];

  for (const visit of input.visits) {
    events.push({
      kind: 'visit',
      id: visit.id,
      at: visit.enteredAt.toISOString(),
      sceneId: visit.sceneId,
      sceneType: visit.sceneType,
      enteredAt: visit.enteredAt.toISOString(),
      leftAt: visit.leftAt?.toISOString() ?? null,
      durationMs: visit.durationMs,
    });
  }

  for (const score of input.scores) {
    events.push({
      kind: 'quiz_score',
      id: score.id,
      at: score.createdAt.toISOString(),
      sceneId: score.sceneId,
      attemptId: score.attemptId,
      earned: score.earned,
      total: score.total,
      bloomsBreakdown: computeBloomsBreakdown(score.results),
      emailSentAt: score.emailSentAt?.toISOString() ?? null,
      resultEmailStatus: quizResultEmailStatus({
        emailSentAt: score.emailSentAt,
        latestStatus: input.latestResultByScore?.get(score.id) ?? null,
      }),
    });
  }

  for (const notification of input.notifications ?? []) {
    events.push({
      kind: 'email',
      id: notification.id,
      at: (notification.sentAt ?? notification.createdAt).toISOString(),
      sceneId: notification.sceneId,
      emailKind: notification.kind,
      status: notification.status,
      recipientEmail: notification.recipientEmail,
      scoreId: notification.scoreId,
      error: notification.error,
    });
  }

  function computeBloomsBreakdown(
    results: Array<{ earned: number; bloomsLevel?: string }>,
  ): BloomsScoreBreakdown | undefined {
    if (!results || results.length === 0) return undefined;

    const breakdown: BloomsScoreBreakdown = {};
    for (const result of results) {
      const level = result.bloomsLevel ?? 'unclassified';
      const key = level as keyof BloomsScoreBreakdown;
      if (!breakdown[key]) {
        breakdown[key] = { earned: 0, total: 0 };
      }
      breakdown[key]!.earned += result.earned;
      breakdown[key]!.total += 1;
    }

    return Object.keys(breakdown).length > 0 ? breakdown : undefined;
  }

  for (const prompt of input.prompts) {
    events.push({
      kind: 'prompt',
      id: prompt.id,
      at: prompt.createdAt.toISOString(),
      sceneId: prompt.sceneId,
      promptText: prompt.promptText,
      answerText: prompt.answerText,
      answeredAt: prompt.answeredAt?.toISOString() ?? null,
      sessionType: prompt.sessionType,
      respondingAgentId: prompt.respondingAgentId,
    });
  }

  for (const probe of input.probeResults ?? []) {
    events.push({
      kind: 'probe_evidence',
      id: probe.id,
      at: probe.updatedAt.toISOString(),
      sceneId: probe.sceneId,
      assessmentLevel: probe.assessmentLevel,
      dimension: probe.dimension,
      passed: probe.passed,
      evidenceNote: probe.evidenceNote,
      subtitle: 'Interview evidence — not a standing change',
    });
  }

  events.sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : 0));
  return events;
}

export function buildLearnerSummaries(input: {
  visits: Array<{
    ownerId: string;
    visitCount: number;
    totalDwellMs: number;
    lastEnteredAt: Date;
  }>;
  scores: Array<{
    ownerId: string;
    quizCount: number;
    latestEarned: number;
    latestTotal: number;
    latestAt: Date;
  }>;
  prompts: Array<{
    ownerId: string;
    promptCount: number;
    lastPromptAt: Date;
  }>;
  profiles?: Array<{ ownerId: string; name: string | null; email: string | null }>;
  progressByOwner?: ReadonlyMap<string, LearnerProgress>;
  /** Decide whether a learner is an admin; defaults to nobody. */
  isAdminLearner?: (learner: { ownerId: string; email: string | null }) => boolean;
  emailByOwner?: ReadonlyMap<string, LearnerEmailSummary>;
}): LearnerSummary[] {
  const byOwner = new Map<string, LearnerSummary>();

  const ensure = (ownerId: string): LearnerSummary => {
    let row = byOwner.get(ownerId);
    if (!row) {
      row = {
        ownerId,
        name: null,
        email: null,
        isAdmin: false,
        progress: null,
        visitCount: 0,
        totalDwellMs: 0,
        quizCount: 0,
        latestQuizEarned: null,
        latestQuizTotal: null,
        promptCount: 0,
        lastActiveAt: null,
        reminderLastSentAt: null,
        reminderLastStatus: null,
        reminderLastKind: null,
        incompleteReminderStatus: null,
        incompleteReminderSentAt: null,
        individualReminderStatus: null,
        individualReminderSentAt: null,
        resultEmailsSent: 0,
        resultEmailsPending: 0,
      };
      byOwner.set(ownerId, row);
    }
    return row;
  };

  const bumpLast = (row: LearnerSummary, at: Date) => {
    const iso = at.toISOString();
    if (!row.lastActiveAt || iso > row.lastActiveAt) row.lastActiveAt = iso;
  };

  for (const visit of input.visits) {
    const row = ensure(visit.ownerId);
    row.visitCount = visit.visitCount;
    row.totalDwellMs = visit.totalDwellMs;
    bumpLast(row, visit.lastEnteredAt);
  }

  for (const score of input.scores) {
    const row = ensure(score.ownerId);
    row.quizCount = score.quizCount;
    row.latestQuizEarned = score.latestEarned;
    row.latestQuizTotal = score.latestTotal;
    bumpLast(row, score.latestAt);
  }

  for (const prompt of input.prompts) {
    const row = ensure(prompt.ownerId);
    row.promptCount = prompt.promptCount;
    bumpLast(row, prompt.lastPromptAt);
  }

  for (const profile of input.profiles ?? []) {
    const row = byOwner.get(profile.ownerId);
    if (!row) continue;
    row.name = profile.name;
    row.email = profile.email;
  }

  if (input.isAdminLearner) {
    for (const row of byOwner.values()) {
      row.isAdmin = input.isAdminLearner({ ownerId: row.ownerId, email: row.email });
    }
  }

  if (input.progressByOwner) {
    for (const row of byOwner.values()) {
      row.progress = input.progressByOwner.get(row.ownerId) ?? null;
    }
  }

  if (input.emailByOwner) {
    for (const row of byOwner.values()) {
      const email = input.emailByOwner.get(row.ownerId);
      if (!email) continue;
      row.reminderLastSentAt = email.reminderLastSentAt;
      row.reminderLastStatus = email.reminderLastStatus;
      row.reminderLastKind = email.reminderLastKind;
      row.incompleteReminderStatus = email.incompleteReminderStatus;
      row.incompleteReminderSentAt = email.incompleteReminderSentAt;
      row.individualReminderStatus = email.individualReminderStatus;
      row.individualReminderSentAt = email.individualReminderSentAt;
      row.resultEmailsSent = email.resultEmailsSent;
      row.resultEmailsPending = email.resultEmailsPending;
    }
  }

  return Array.from(byOwner.values()).sort((a, b) => {
    const aAt = a.lastActiveAt ?? '';
    const bAt = b.lastActiveAt ?? '';
    return aAt < bAt ? 1 : aAt > bAt ? -1 : 0;
  });
}

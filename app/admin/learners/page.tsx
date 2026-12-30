'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import {
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Circle,
  Loader2,
  Mail,
  RefreshCw,
  Search,
  SlidersHorizontal,
  CircleDashed,
  Clock3,
  Users,
} from 'lucide-react';

import type { LearnerProgressStatus, SceneProgressRow } from '@/lib/admin/learner-progress';
import type { LearnerSummary, LearnerTimelineEvent } from '@/lib/admin/learner-timeline';
import { ASSESSMENT_LEVELS, type AssessmentLevel } from '@/lib/ground-school/assessment-level';
import { useAuthSession } from '@/lib/hooks/use-auth-session';
import { useI18n } from '@/lib/hooks/use-i18n';
import { cn } from '@/lib/utils';

function formatDuration(ms: number): string {
  if (ms < 1000) return `${ms}ms`;
  const seconds = Math.round(ms / 1000);
  if (seconds < 60) return `${seconds}s`;
  const minutes = Math.floor(seconds / 60);
  const rem = seconds % 60;
  return rem ? `${minutes}m ${rem}s` : `${minutes}m`;
}

type StatusFilter = 'all' | LearnerProgressStatus;

const STATUS_STYLES: Record<LearnerProgressStatus, string> = {
  not_started: 'bg-muted text-muted-foreground',
  in_progress: 'bg-amber-100 text-amber-800 dark:bg-amber-950/40 dark:text-amber-300',
  completed: 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-300',
};

const STATUS_LABEL_KEYS: Record<LearnerProgressStatus, string> = {
  not_started: 'admin.learnersStatusNotStarted',
  in_progress: 'admin.learnersStatusInProgress',
  completed: 'admin.learnersStatusCompleted',
};

function learnerStatus(learner: LearnerSummary): LearnerProgressStatus {
  return learner.progress?.status ?? 'not_started';
}

function quizzesUnfinished(learner: LearnerSummary): boolean {
  const progress = learner.progress;
  return (
    progress != null &&
    progress.quizzesTotal > 0 &&
    progress.quizzesCompleted < progress.quizzesTotal
  );
}

function reminderDeliveryLabel(
  status: LearnerSummary['incompleteReminderStatus'],
  sentAt: string | null,
  t: (key: string, options?: Record<string, unknown>) => string,
): string {
  if (status === 'sent' && sentAt) {
    return t('admin.learnersEmailReceivedAt', { time: new Date(sentAt).toLocaleString() });
  }
  if (status === 'sent') return t('admin.learnersEmailReceived');
  if (status === 'failed') return t('admin.learnersEmailDeliveryFailed');
  if (status === 'skipped') return t('admin.learnersEmailDeliverySkipped');
  return t('admin.learnersEmailNotReceived');
}

function reminderKindLabel(
  kind:
    | LearnerSummary['reminderLastKind']
    | Extract<LearnerTimelineEvent, { kind: 'email' }>['emailKind']
    | null,
  t: (key: string, options?: Record<string, unknown>) => string,
): string {
  if (kind === 'quiz_reminder_individual') return t('admin.learnersEmailKindIndividualReminder');
  if (kind === 'quiz_result') return t('admin.learnersEmailKindResult');
  if (kind === 'quiz_reminder_incomplete' || kind === 'quiz_reminder') {
    return t('admin.learnersEmailKindIncompleteReminder');
  }
  return t('admin.learnersEmailKindReminder');
}

export default function AdminLearnersPage() {
  const { t } = useI18n();
  const router = useRouter();
  const { status: authStatus, session } = useAuthSession();
  const isAdmin = session?.authenticated === true && session.isAdmin === true;

  const [level, setLevel] = useState<AssessmentLevel>('L1');
  // The level on screen, so an answer for a level the admin has left is dropped.
  const levelRef = useRef(level);
  const [learners, setLearners] = useState<LearnerSummary[]>([]);
  const [stageId, setStageId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [expandedOwnerId, setExpandedOwnerId] = useState<string | null>(null);
  const [timeline, setTimeline] = useState<LearnerTimelineEvent[]>([]);
  const [timelineLoading, setTimelineLoading] = useState(false);
  const [sceneProgress, setSceneProgress] = useState<SceneProgressRow[]>([]);
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');
  const [query, setQuery] = useState('');
  const [showAdmins, setShowAdmins] = useState(true);
  const [passPercent, setPassPercent] = useState('80');
  const [passSource, setPassSource] = useState<'admin' | 'fallback' | null>(null);
  const [passSaving, setPassSaving] = useState(false);
  const [passMessage, setPassMessage] = useState<string | null>(null);
  const [emailConfigured, setEmailConfigured] = useState(true);
  const [sendingKey, setSendingKey] = useState<string | null>(null);
  const [emailMessage, setEmailMessage] = useState<string | null>(null);

  const load = useCallback(async () => {
    setError(null);
    try {
      const res = await fetch(`/api/admin/learners?level=${level}`, { credentials: 'same-origin' });
      if (res.status === 403) {
        router.replace('/');
        return;
      }
      if (!res.ok) throw new Error('Failed to load learners');
      const body = (await res.json()) as {
        stageId: string | null;
        learners?: LearnerSummary[];
        emailConfigured?: boolean;
      };
      if (levelRef.current !== level) return;
      setStageId(body.stageId);
      setLearners(body.learners ?? []);
      setEmailConfigured(body.emailConfigured !== false);
    } catch (err) {
      if (levelRef.current === level) {
        setError(err instanceof Error ? err.message : 'Failed to load');
      }
    } finally {
      if (levelRef.current === level) setLoading(false);
    }
  }, [level, router]);

  const loadTimeline = useCallback(
    async (ownerId: string) => {
      setTimelineLoading(true);
      setTimeline([]);
      setSceneProgress([]);
      try {
        const res = await fetch(
          `/api/admin/learners?ownerId=${encodeURIComponent(ownerId)}&level=${level}&limit=200`,
          { credentials: 'same-origin' },
        );
        if (!res.ok) throw new Error('Failed to load timeline');
        const body = (await res.json()) as {
          timeline?: LearnerTimelineEvent[];
          sceneProgress?: SceneProgressRow[];
        };
        if (levelRef.current !== level) return;
        setTimeline(body.timeline ?? []);
        setSceneProgress(body.sceneProgress ?? []);
      } catch {
        if (levelRef.current !== level) return;
        setTimeline([]);
        setSceneProgress([]);
      } finally {
        if (levelRef.current === level) setTimelineLoading(false);
      }
    },
    [level],
  );

  const loadPassMark = useCallback(async () => {
    try {
      const res = await fetch('/api/admin/quiz-settings', { credentials: 'same-origin' });
      if (!res.ok) return;
      const body = (await res.json()) as { passPercent?: number; source?: 'admin' | 'fallback' };
      if (typeof body.passPercent === 'number') setPassPercent(String(body.passPercent));
      if (body.source === 'admin' || body.source === 'fallback') setPassSource(body.source);
    } catch {
      // Keep the current field value if the read fails.
    }
  }, []);

  const savePassMark = useCallback(async () => {
    const value = Number(passPercent);
    if (!Number.isFinite(value) || value < 0 || value > 100) {
      setPassMessage(t('admin.learnersPassMarkInvalid'));
      return;
    }
    setPassSaving(true);
    setPassMessage(null);
    try {
      const res = await fetch('/api/admin/quiz-settings', {
        method: 'PUT',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ passPercent: value }),
      });
      if (!res.ok) throw new Error('save failed');
      const body = (await res.json()) as { passPercent: number };
      setPassPercent(String(body.passPercent));
      setPassSource('admin');
      setPassMessage(t('admin.learnersPassMarkSaved'));
    } catch {
      setPassMessage(t('admin.learnersPassMarkSaveFailed'));
    } finally {
      setPassSaving(false);
    }
  }, [passPercent, t]);

  useEffect(() => {
    if (authStatus === 'ready' && isAdmin) void load();
    if (authStatus === 'ready' && !isAdmin) router.replace('/');
  }, [authStatus, isAdmin, load, router]);

  // Apart from the learners, so switching level keeps an unsaved pass mark.
  useEffect(() => {
    if (authStatus === 'ready' && isAdmin) void loadPassMark();
  }, [authStatus, isAdmin, loadPassMark]);

  const chooseLevel = (next: AssessmentLevel) => {
    if (next === level) return;
    levelRef.current = next;
    setLevel(next);
    setLoading(true);
    setStageId(null);
    setLearners([]);
    setExpandedOwnerId(null);
    setTimeline([]);
    setSceneProgress([]);
    setTimelineLoading(false);
    setEmailMessage(null);
  };

  const adminCount = useMemo(
    () => learners.filter((learner) => learner.isAdmin).length,
    [learners],
  );

  // Admins are hidden by default so counts and the list reflect real learners.
  const shownLearners = useMemo(
    () => (showAdmins ? learners : learners.filter((learner) => !learner.isAdmin)),
    [learners, showAdmins],
  );

  const counts = useMemo(() => {
    const result = { total: shownLearners.length, not_started: 0, in_progress: 0, completed: 0 };
    for (const learner of shownLearners) result[learnerStatus(learner)] += 1;
    return result;
  }, [shownLearners]);

  const visibleLearners = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return shownLearners.filter((learner) => {
      if (statusFilter !== 'all' && learnerStatus(learner) !== statusFilter) return false;
      if (!needle) return true;
      return [learner.name, learner.email, learner.ownerId].some((value) =>
        value?.toLowerCase().includes(needle),
      );
    });
  }, [shownLearners, statusFilter, query]);

  const incompleteLearners = useMemo(
    () =>
      shownLearners.filter((learner) => {
        const progress = learner.progress;
        return (
          progress != null &&
          progress.quizzesTotal > 0 &&
          progress.quizzesCompleted < progress.quizzesTotal
        );
      }),
    [shownLearners],
  );

  const sendReminders = useCallback(
    async (input: { audience?: 'incomplete'; ownerIds?: string[] }) => {
      if (!emailConfigured) {
        setEmailMessage(t('admin.learnersEmailDisabled'));
        return;
      }
      const key = input.audience === 'incomplete' ? 'bulk' : (input.ownerIds?.[0] ?? 'one');
      setSendingKey(key);
      setEmailMessage(null);
      try {
        const res = await fetch('/api/admin/emails/reminders', {
          method: 'POST',
          credentials: 'same-origin',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ ...input, level }),
        });
        if (res.status === 403) {
          router.replace('/');
          return;
        }
        if (!res.ok) throw new Error('send failed');
        const body = (await res.json()) as { sent?: number; skipped?: number; failed?: number };
        setEmailMessage(
          t('admin.learnersEmailSendSummary', {
            sent: body.sent ?? 0,
            skipped: body.skipped ?? 0,
            failed: body.failed ?? 0,
          }),
        );
        await load();
        if (expandedOwnerId) await loadTimeline(expandedOwnerId);
      } catch {
        setEmailMessage(t('admin.learnersEmailSendFailed'));
      } finally {
        setSendingKey(null);
      }
    },
    [emailConfigured, expandedOwnerId, level, load, loadTimeline, router, t],
  );

  const sendIndividualReminder = useCallback(
    (learner: LearnerSummary) => {
      const confirmed = window.confirm(
        t('admin.learnersSendIndividualConfirm', {
          name: learner.name || learner.email || t('admin.learnersUnknown'),
        }),
      );
      if (!confirmed) return;
      void sendReminders({ ownerIds: [learner.ownerId] });
    },
    [sendReminders, t],
  );

  const sendBulkReminders = useCallback(() => {
    const withEmail = incompleteLearners.filter((learner) => learner.email).length;
    const missingEmail = incompleteLearners.length - withEmail;
    const confirmed = window.confirm(
      t('admin.learnersSendRemindersConfirm', {
        total: incompleteLearners.length,
        withEmail,
        missingEmail,
      }),
    );
    if (!confirmed) return;
    void sendReminders({ audience: 'incomplete' });
  }, [incompleteLearners, sendReminders, t]);

  const resendResult = useCallback(
    async (scoreId: string) => {
      if (!emailConfigured) {
        setEmailMessage(t('admin.learnersEmailDisabled'));
        return;
      }
      setSendingKey(`score:${scoreId}`);
      setEmailMessage(null);
      try {
        const res = await fetch('/api/admin/emails/quiz-results', {
          method: 'POST',
          credentials: 'same-origin',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ scoreId }),
        });
        if (res.status === 403) {
          router.replace('/');
          return;
        }
        if (!res.ok) throw new Error('resend failed');
        const body = (await res.json()) as { sent?: number; skipped?: number; failed?: number };
        setEmailMessage(
          t('admin.learnersEmailSendSummary', {
            sent: body.sent ?? 0,
            skipped: body.skipped ?? 0,
            failed: body.failed ?? 0,
          }),
        );
        await load();
        if (expandedOwnerId) await loadTimeline(expandedOwnerId);
      } catch {
        setEmailMessage(t('admin.learnersEmailSendFailed'));
      } finally {
        setSendingKey(null);
      }
    },
    [emailConfigured, expandedOwnerId, load, loadTimeline, router, t],
  );

  const toggleOwner = (ownerId: string) => {
    if (expandedOwnerId === ownerId) {
      setExpandedOwnerId(null);
      setTimeline([]);
      setSceneProgress([]);
      return;
    }
    setExpandedOwnerId(ownerId);
    void loadTimeline(ownerId);
  };

  if (authStatus === 'loading' || (authStatus === 'ready' && !isAdmin && loading)) {
    return (
      <div className="min-h-[100dvh] flex items-center justify-center text-muted-foreground">
        <Loader2 className="size-5 animate-spin" />
      </div>
    );
  }

  if (!isAdmin) return null;

  return (
    <div
      data-testid="admin-learners-page"
      className="w-full text-foreground px-4 py-8 md:px-8 max-w-7xl mx-auto"
    >
      <div className="flex flex-wrap items-center justify-between gap-4 mb-5">
        <div className="min-w-0">
          <h1 className="text-3xl font-semibold tracking-tight">{t('admin.learnersTitle')}</h1>
          <p className="mt-1 text-sm text-muted-foreground">{t('admin.learnersSubtitle')}</p>
          {stageId ? (
            <p className="mt-1 text-xs font-mono text-muted-foreground/80 truncate">
              {t('admin.learnersClassroomId', { id: stageId })}
            </p>
          ) : null}
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={sendBulkReminders}
            disabled={!emailConfigured || sendingKey === 'bulk' || incompleteLearners.length === 0}
            className="bg-primary text-primary-foreground shadow-sm inline-flex items-center gap-2 rounded-lg px-4 py-2 text-sm font-medium hover:bg-primary/90 disabled:opacity-50"
            data-testid="admin-send-quiz-reminders"
          >
            {sendingKey === 'bulk' ? (
              <Loader2 className="size-4 animate-spin" />
            ) : (
              <Mail className="size-4" />
            )}
            {t('admin.learnersSendReminders')}
          </button>
          <button
            disabled={loading}
            type="button"
            onClick={() => {
              setLoading(true);
              void load();
            }}
            className="p-2 rounded-lg border border-border text-muted-foreground hover:bg-muted"
            aria-label="Refresh"
          >
            <RefreshCw className={cn('size-4', loading && 'animate-spin')} />
          </button>
        </div>
      </div>
      <div className="mb-5 flex flex-wrap gap-2">
        {ASSESSMENT_LEVELS.map((option) => (
          <button
            key={option}
            type="button"
            aria-pressed={level === option}
            // A send in progress reports on, and reloads, the level it was sent for.
            disabled={sendingKey !== null}
            onClick={() => chooseLevel(option)}
            className={cn(
              'rounded-full px-3 py-1.5 text-xs font-semibold transition disabled:opacity-50',
              level === option
                ? 'bg-primary text-primary-foreground'
                : 'bg-card text-foreground/80 ring-1 ring-border hover:bg-muted',
            )}
          >
            {option}
          </button>
        ))}
      </div>
      {!emailConfigured ? (
        <p className="mb-4 text-xs text-muted-foreground">{t('admin.learnersEmailDisabled')}</p>
      ) : null}
      {emailMessage ? <p className="mb-4 text-sm text-muted-foreground">{emailMessage}</p> : null}
      <div className="mb-5 grid items-start gap-3 lg:grid-cols-[2fr_3fr]">
        <details className="group rounded-xl border border-border bg-card">
          <summary className="flex cursor-pointer list-none items-center gap-2 px-4 py-3 text-sm font-medium">
            <SlidersHorizontal className="size-4 text-muted-foreground" />
            {t('admin.learnersPassMark')}
            <ChevronDown className="ml-auto size-4 text-muted-foreground group-open:rotate-180" />
          </summary>
          <form
            className="border-t border-border p-4"
            onSubmit={(event) => {
              event.preventDefault();
              void savePassMark();
            }}
          >
            <label htmlFor="quiz-pass-percent" className="text-sm font-medium">
              {t('admin.learnersPassMark')}
            </label>
            <p className="mt-1 text-xs text-muted-foreground">{t('admin.learnersPassMarkHint')}</p>
            <div className="mt-2 flex flex-wrap items-center gap-2">
              <input
                required
                id="quiz-pass-percent"
                type="number"
                min={0}
                max={100}
                step="any"
                value={passPercent}
                onChange={(event) => {
                  setPassPercent(event.target.value);
                  setPassMessage(null);
                }}
                className="w-24 rounded-lg border border-border bg-background px-2 py-1.5 text-sm focus:outline-none focus:ring-2 focus:ring-primary/30"
              />
              <span className="text-sm text-muted-foreground">%</span>
              <button
                type="submit"
                disabled={passSaving}
                className="rounded-lg border border-border px-3 py-1.5 text-sm hover:bg-muted disabled:opacity-50"
              >
                {passSaving ? t('admin.learnersPassMarkSaving') : t('admin.learnersPassMarkSave')}
              </button>
              {passSource === 'fallback' ? (
                <span className="text-xs text-muted-foreground">
                  {t('admin.learnersPassMarkFallback')}
                </span>
              ) : null}
            </div>
            {passMessage ? (
              <p className="mt-2 text-xs text-muted-foreground">{passMessage}</p>
            ) : null}
          </form>
        </details>
        <details className="group rounded-xl border border-border bg-card">
          <summary className="flex cursor-pointer list-none items-center gap-2 px-4 py-3 text-sm font-medium">
            <Mail className="size-4 text-muted-foreground" />
            {t('admin.learnersEmailTypesTitle')}
            <ChevronDown className="ml-auto size-4 text-muted-foreground group-open:rotate-180" />
          </summary>
          <section className="border-t border-border p-4">
            <p className="mt-1 text-xs text-muted-foreground">
              {t('admin.learnersEmailTypesHint')}
            </p>
            <p className="mt-1 text-xs text-muted-foreground">{t('admin.learnersEmailNeedHint')}</p>
            <div className="mt-3 grid gap-2 2xl:grid-cols-3">
              <div className="rounded-lg border border-border px-3 py-2">
                <div className="text-sm font-medium">
                  {t('admin.learnersEmailTypeIncompleteTitle')}
                </div>
                <p className="mt-1 text-xs text-muted-foreground">
                  {t('admin.learnersEmailTypeIncompleteHint')}
                </p>
                <p className="mt-1 text-xs font-medium text-foreground/80">
                  {t('admin.learnersEmailNeedOptionalWhenUnfinished')}
                </p>
              </div>
              <div className="rounded-lg border border-border px-3 py-2">
                <div className="text-sm font-medium">
                  {t('admin.learnersEmailTypeIndividualTitle')}
                </div>
                <p className="mt-1 text-xs text-muted-foreground">
                  {t('admin.learnersEmailTypeIndividualHint')}
                </p>
                <p className="mt-1 text-xs font-medium text-foreground/80">
                  {t('admin.learnersEmailNeedOptional')}
                </p>
              </div>
              <div className="rounded-lg border border-border px-3 py-2">
                <div className="text-sm font-medium">{t('admin.learnersEmailTypeResultTitle')}</div>
                <p className="mt-1 text-xs text-muted-foreground">
                  {t('admin.learnersEmailTypeResultHint')}
                </p>
                <p className="mt-1 text-xs font-medium text-foreground/80">
                  {t('admin.learnersEmailNeedRequiredAfterGrade')}
                </p>
              </div>
            </div>
          </section>
        </details>
      </div>
      {error ? (
        <div className="mb-4 rounded-lg border border-red-200 bg-red-50 dark:bg-red-950/30 dark:border-red-900 px-3 py-2 text-sm text-red-700 dark:text-red-300">
          {error}
        </div>
      ) : null}
      {loading ? (
        <div className="flex items-center gap-2 text-sm text-muted-foreground">
          <Loader2 className="size-4 animate-spin" />
          {t('admin.learnersLoading')}
        </div>
      ) : learners.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t('admin.learnersEmpty')}</p>
      ) : (
        <>
          <div className="mb-4 grid grid-cols-2 gap-2 lg:grid-cols-4">
            {(
              [
                [
                  'all',
                  t('admin.learnersFilterAll'),
                  counts.total,
                  Users,
                  'bg-blue-100 text-blue-700',
                ],
                [
                  'completed',
                  t('admin.learnersStatusCompleted'),
                  counts.completed,
                  CheckCircle2,
                  'bg-emerald-100 text-emerald-700',
                ],
                [
                  'in_progress',
                  t('admin.learnersStatusInProgress'),
                  counts.in_progress,
                  Clock3,
                  'bg-amber-100 text-amber-700',
                ],
                [
                  'not_started',
                  t('admin.learnersStatusNotStarted'),
                  counts.not_started,
                  CircleDashed,
                  'bg-slate-100 text-slate-600',
                ],
              ] as const
            ).map(([value, label, count, Icon, tone]) => (
              <button
                key={value}
                type="button"
                onClick={() => setStatusFilter(value)}
                aria-pressed={statusFilter === value}
                className={cn(
                  'relative rounded-xl border p-4 text-left shadow-sm transition-colors hover:border-primary/60',
                  statusFilter === value
                    ? 'border-primary bg-card ring-1 ring-primary'
                    : 'border-border bg-card',
                )}
              >
                <Icon className={cn('absolute right-3 top-3 size-8 rounded-lg p-2', tone)} />
                <div className="text-3xl tabular-nums font-semibold leading-none">{count}</div>
                <div className="mt-2 text-sm text-muted-foreground">{label}</div>
              </button>
            ))}
          </div>
          <section className="rounded-2xl border border-border bg-card shadow-sm">
            <div className="flex flex-wrap items-center gap-4 border-b border-border p-4">
              <div className="relative min-w-[min(100%,16rem)] flex-1">
                <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
                <input
                  aria-label={t('admin.learnersSearchPlaceholder')}
                  type="search"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder={t('admin.learnersSearchPlaceholder')}
                  className="w-full rounded-lg border border-border bg-background py-2 pl-9 pr-3 text-sm focus:outline-none focus:ring-2 focus:ring-primary/30"
                />
              </div>
              <label className="flex w-fit cursor-pointer items-center gap-2 text-sm text-muted-foreground">
                <input
                  type="checkbox"
                  checked={showAdmins}
                  onChange={(e) => setShowAdmins(e.target.checked)}
                  className="size-4 rounded border-border accent-primary"
                />
                {t('admin.learnersShowAdmins')}
                {adminCount > 0 ? <span className="text-xs">({adminCount})</span> : null}
              </label>
            </div>
            {visibleLearners.length === 0 ? (
              <p className="p-8 text-center text-sm text-muted-foreground">
                {t('admin.learnersNoMatches')}
              </p>
            ) : null}
            <ul className="divide-y divide-border">
              {visibleLearners.map((learner) => {
                const open = expandedOwnerId === learner.ownerId;
                const progress = learner.progress;
                const status = learnerStatus(learner);
                const visitedPct =
                  progress && progress.scenesTotal > 0
                    ? Math.round((progress.scenesVisited / progress.scenesTotal) * 100)
                    : 0;
                return (
                  <li
                    key={learner.ownerId}
                    className="overflow-hidden first:rounded-t-none last:rounded-b-2xl"
                  >
                    <div className="flex flex-col items-stretch lg:flex-row lg:items-center hover:bg-muted/40">
                      <button
                        aria-expanded={open}
                        type="button"
                        onClick={() => toggleOwner(learner.ownerId)}
                        className="min-w-0 flex-1 flex items-start gap-3 p-4 text-left"
                      >
                        {open ? (
                          <ChevronDown className="size-4 mt-0.5 shrink-0 text-muted-foreground/80" />
                        ) : (
                          <ChevronRight className="size-4 mt-0.5 shrink-0 text-muted-foreground/80" />
                        )}
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <span
                              aria-hidden="true"
                              className="hidden sm:grid size-9 place-items-center rounded-full bg-primary/10 text-sm font-semibold uppercase text-primary"
                            >
                              {(learner.name || learner.email || '?').trim().slice(0, 1)}
                            </span>
                            <div className="min-w-24 flex-1">
                              <div className="truncate text-sm font-medium">
                                {learner.name || learner.email || t('admin.learnersUnknown')}
                              </div>
                              {learner.name && learner.email ? (
                                <div className="truncate text-xs text-muted-foreground">
                                  {learner.email}
                                </div>
                              ) : null}
                            </div>
                            {learner.isAdmin ? (
                              <span className="shrink-0 rounded-full border border-border px-2 py-0.5 text-xs text-muted-foreground">
                                {t('admin.learnersAdminBadge')}
                              </span>
                            ) : null}
                            <span
                              className={cn(
                                'shrink-0 rounded-full px-2 py-0.5 text-xs font-medium',
                                STATUS_STYLES[status],
                              )}
                            >
                              {t(STATUS_LABEL_KEYS[status])}
                            </span>
                          </div>
                          {progress ? (
                            <div className="mt-3 space-y-2">
                              <div className="h-1.5 w-full overflow-hidden rounded-full bg-muted">
                                <div
                                  className={cn(
                                    'h-full rounded-full',
                                    progress.courseComplete ? 'bg-emerald-500' : 'bg-primary',
                                  )}
                                  style={{ width: `${visitedPct}%` }}
                                />
                              </div>
                              <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
                                <span>
                                  {t('admin.learnersScenes')}: {progress.scenesVisited}/
                                  {progress.scenesTotal}
                                </span>
                                <span>
                                  {t('admin.learnersQuizzesDone')}: {progress.quizzesCompleted}/
                                  {progress.quizzesTotal}
                                </span>
                                {progress.currentSceneIndex != null ? (
                                  <span className="min-w-0 truncate">
                                    {t('admin.learnersCurrentScene')}: {progress.currentSceneIndex}.{' '}
                                    {progress.currentSceneTitle}
                                  </span>
                                ) : null}
                              </div>
                            </div>
                          ) : null}
                          <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
                            <span>
                              {t('admin.learnersVisits')}: {learner.visitCount} (
                              {formatDuration(learner.totalDwellMs)})
                            </span>
                            <span>
                              {t('admin.learnersQuiz')}:{' '}
                              {learner.latestQuizEarned != null && learner.latestQuizTotal != null
                                ? `${learner.latestQuizEarned}/${learner.latestQuizTotal}`
                                : '—'}
                              {learner.quizCount > 1 ? ` ×${learner.quizCount}` : ''}
                            </span>
                            <span>
                              {t('admin.learnersPrompts')}: {learner.promptCount}
                            </span>
                            <span>
                              {t('admin.learnersLastActive')}:{' '}
                              {learner.lastActiveAt
                                ? new Date(learner.lastActiveAt).toLocaleString()
                                : '—'}
                            </span>
                          </div>
                        </div>
                      </button>
                      <div className="px-4 pb-4 lg:py-3">
                        <button
                          type="button"
                          onClick={() => sendIndividualReminder(learner)}
                          disabled={!emailConfigured || sendingKey === learner.ownerId}
                          className="rounded-lg border border-border px-3 py-1.5 text-xs hover:bg-muted disabled:opacity-50"
                          data-testid="admin-send-learner-reminder"
                        >
                          {sendingKey === learner.ownerId
                            ? t('admin.learnersSendingReminder')
                            : t('admin.learnersSendReminder')}
                        </button>
                      </div>
                    </div>
                    {open ? (
                      <div className="border-t border-border bg-muted/40 px-3 py-3">
                        <div className="mb-4 rounded-xl bg-card p-4">
                          <div className="font-mono text-[10px] text-muted-foreground/70 break-all">
                            {learner.ownerId}
                          </div>
                          <h3 className="mt-2 text-sm font-medium">
                            {t('admin.learnersEmailTypesTitle')}
                          </h3>
                          <ul className="mt-2 space-y-1">
                            {(
                              [
                                {
                                  title: t('admin.learnersEmailTypeIncompleteTitle'),
                                  need: quizzesUnfinished(learner)
                                    ? t('admin.learnersEmailNeedNeeded')
                                    : t('admin.learnersEmailNeedNotNeeded'),
                                  delivery: learner.email
                                    ? reminderDeliveryLabel(
                                        learner.incompleteReminderStatus,
                                        learner.incompleteReminderSentAt,
                                        t,
                                      )
                                    : t('admin.learnersNoEmail'),
                                  tone:
                                    learner.incompleteReminderStatus === 'sent'
                                      ? 'sent'
                                      : quizzesUnfinished(learner)
                                        ? 'pending'
                                        : 'idle',
                                },
                                {
                                  title: t('admin.learnersEmailTypeIndividualTitle'),
                                  need: t('admin.learnersEmailNeedOptional'),
                                  delivery: learner.email
                                    ? reminderDeliveryLabel(
                                        learner.individualReminderStatus,
                                        learner.individualReminderSentAt,
                                        t,
                                      )
                                    : t('admin.learnersNoEmail'),
                                  tone:
                                    learner.individualReminderStatus === 'sent' ? 'sent' : 'idle',
                                },
                                {
                                  title: t('admin.learnersEmailTypeResultTitle'),
                                  need:
                                    (learner.quizCount ?? 0) > 0
                                      ? t('admin.learnersEmailNeedRequired')
                                      : t('admin.learnersEmailNeedNotYet'),
                                  delivery:
                                    (learner.quizCount ?? 0) === 0
                                      ? t('admin.learnersEmailNotRequiredYet')
                                      : learner.resultEmailsPending > 0
                                        ? t('admin.learnersEmailResultPending', {
                                            pending: learner.resultEmailsPending,
                                            sent: learner.resultEmailsSent ?? 0,
                                          })
                                        : t('admin.learnersEmailResultReceived', {
                                            sent: learner.resultEmailsSent ?? 0,
                                          }),
                                  tone:
                                    (learner.quizCount ?? 0) === 0
                                      ? 'idle'
                                      : learner.resultEmailsPending > 0
                                        ? 'pending'
                                        : 'sent',
                                },
                              ] as const
                            ).map((row) => (
                              <li
                                key={row.title}
                                className="flex flex-wrap items-baseline gap-x-2 text-xs text-muted-foreground"
                              >
                                <span className="font-medium text-foreground/80">{row.title}</span>
                                <span>{row.need}</span>
                                <span
                                  className={cn(
                                    row.tone === 'pending'
                                      ? 'text-amber-800 dark:text-amber-300'
                                      : row.tone === 'sent'
                                        ? 'text-emerald-700 dark:text-emerald-300'
                                        : undefined,
                                  )}
                                >
                                  {row.delivery}
                                </span>
                              </li>
                            ))}
                          </ul>
                        </div>
                        {sceneProgress.length > 0 ? (
                          <div className="mb-4">
                            <div className="mb-2 text-xs font-medium uppercase tracking-wide text-muted-foreground">
                              {t('admin.learnersChecklistTitle')}
                            </div>
                            <ol className="space-y-1">
                              {sceneProgress.map((row) => {
                                const isQuiz = row.type === 'quiz';
                                const done = isQuiz ? row.quizCompleted === true : row.visited;
                                const isCurrent = learner.progress?.currentSceneId === row.sceneId;
                                return (
                                  <li
                                    key={row.sceneId}
                                    className={cn(
                                      'flex items-center gap-2 rounded-md border bg-card px-3 py-1.5 text-sm',
                                      isCurrent ? 'border-primary' : 'border-border',
                                    )}
                                  >
                                    {done ? (
                                      <CheckCircle2 className="size-4 shrink-0 text-emerald-500" />
                                    ) : (
                                      <Circle className="size-4 shrink-0 text-muted-foreground/50" />
                                    )}
                                    <span className="w-6 shrink-0 text-xs text-muted-foreground">
                                      {row.index}
                                    </span>
                                    <span className="min-w-0 flex-1 truncate">{row.title}</span>
                                    <span className="shrink-0 rounded bg-muted px-1.5 py-0.5 text-[10px] uppercase text-muted-foreground">
                                      {row.type}
                                    </span>
                                    <span className="shrink-0 text-xs text-muted-foreground">
                                      {isQuiz
                                        ? row.quizCompleted
                                          ? `${row.quizEarned}/${row.quizTotal}${
                                              (row.quizAttempts ?? 0) > 1
                                                ? ` · ${row.quizAttempts} ${t('admin.learnersAttempts')}`
                                                : ''
                                            }`
                                          : t('admin.learnersQuizPending')
                                        : row.visited
                                          ? formatDuration(row.dwellMs)
                                          : t('admin.learnersNotVisited')}
                                    </span>
                                  </li>
                                );
                              })}
                            </ol>
                          </div>
                        ) : null}
                        {timelineLoading ? (
                          <div className="flex items-center gap-2 text-sm text-muted-foreground">
                            <Loader2 className="size-4 animate-spin" />
                            {t('admin.learnersTimelineLoading')}
                          </div>
                        ) : timeline.length === 0 ? (
                          <p className="text-sm text-muted-foreground">
                            {t('admin.learnersTimelineEmpty')}
                          </p>
                        ) : (
                          <ol className="space-y-2">
                            {timeline.map((event) => (
                              <li
                                key={`${event.kind}-${event.id}`}
                                className={cn(
                                  'rounded-md border border-border bg-card px-3 py-2 text-sm',
                                )}
                              >
                                <div className="text-xs font-mono text-muted-foreground/80 mb-1">
                                  {new Date(event.at).toLocaleString()} · {event.kind}
                                  {event.sceneId ? ` · scene ${event.sceneId}` : ''}
                                </div>
                                {event.kind === 'visit' ? (
                                  <div>
                                    {event.sceneType ?? 'scene'} · dwell{' '}
                                    {event.durationMs != null
                                      ? formatDuration(event.durationMs)
                                      : t('admin.learnersDwellOpen')}
                                  </div>
                                ) : null}
                                {event.kind === 'quiz_score' ? (
                                  <div>
                                    <div className="flex flex-wrap items-center gap-2">
                                      <span>
                                        {t('admin.learnersQuizScore')}: {event.earned}/{event.total}
                                      </span>
                                      <span className="rounded-full bg-muted px-2 py-0.5 text-xs text-muted-foreground">
                                        {event.resultEmailStatus === 'sent'
                                          ? t('admin.learnersResultEmailSent')
                                          : event.resultEmailStatus === 'failed'
                                            ? t('admin.learnersResultEmailFailed')
                                            : t('admin.learnersResultEmailPending')}
                                      </span>
                                      {event.resultEmailStatus !== 'sent' ? (
                                        <button
                                          type="button"
                                          onClick={() => void resendResult(event.id)}
                                          disabled={
                                            !emailConfigured || sendingKey === `score:${event.id}`
                                          }
                                          className="rounded-lg border border-border px-2 py-0.5 text-xs hover:bg-muted disabled:opacity-50"
                                        >
                                          {sendingKey === `score:${event.id}`
                                            ? t('admin.learnersResendingResult')
                                            : t('admin.learnersResendResult')}
                                        </button>
                                      ) : null}
                                    </div>
                                    {event.bloomsBreakdown ? (
                                      <div className="mt-2 text-xs">
                                        <div className="font-medium text-foreground/80 mb-1">
                                          {t('admin.bloomsBreakdown')}:
                                        </div>
                                        <div className="grid grid-cols-2 md:grid-cols-3 gap-x-4 gap-y-1">
                                          {(
                                            [
                                              'remember',
                                              'understand',
                                              'apply',
                                              'analyze',
                                              'evaluate',
                                              'create',
                                            ] as const
                                          ).map((level) => {
                                            const data = event.bloomsBreakdown?.[level];
                                            if (!data) return null;
                                            return (
                                              <div key={level} className="flex justify-between">
                                                <span className="capitalize text-muted-foreground">
                                                  {level}:
                                                </span>
                                                <span
                                                  className={
                                                    data.earned === data.total
                                                      ? 'text-green-600'
                                                      : 'text-foreground/90'
                                                  }
                                                >
                                                  {data.earned}/{data.total}
                                                </span>
                                              </div>
                                            );
                                          })}
                                          {event.bloomsBreakdown?.unclassified ? (
                                            <div className="flex justify-between">
                                              <span className="text-muted-foreground/80">
                                                {t('admin.bloomsUnclassified')}:
                                              </span>
                                              <span className="text-foreground/90">
                                                {event.bloomsBreakdown.unclassified.earned}/
                                                {event.bloomsBreakdown.unclassified.total}
                                              </span>
                                            </div>
                                          ) : null}
                                        </div>
                                      </div>
                                    ) : null}
                                  </div>
                                ) : null}
                                {event.kind === 'email' ? (
                                  <div>
                                    <div>
                                      {reminderKindLabel(event.emailKind, t)}
                                      {' · '}
                                      {event.status === 'sent'
                                        ? t('admin.learnersEmailStatusSent')
                                        : event.status === 'failed'
                                          ? t('admin.learnersEmailStatusFailed')
                                          : t('admin.learnersEmailStatusSkipped')}
                                      {event.recipientEmail ? ` · ${event.recipientEmail}` : ''}
                                    </div>
                                    {event.error ? (
                                      <div className="mt-1 text-xs text-muted-foreground">
                                        {event.error}
                                      </div>
                                    ) : null}
                                  </div>
                                ) : null}
                                {event.kind === 'prompt' ? (
                                  <div className="space-y-2">
                                    <div className="whitespace-pre-wrap break-words">
                                      {event.promptText}
                                    </div>
                                    {event.answerText ? (
                                      <div className="whitespace-pre-wrap break-words rounded-md bg-muted/60 px-2.5 py-2 text-foreground/90">
                                        {event.answerText}
                                      </div>
                                    ) : null}
                                    {event.sessionType ? (
                                      <div className="text-[10px] uppercase tracking-wide text-muted-foreground/80">
                                        {event.sessionType}
                                      </div>
                                    ) : null}
                                  </div>
                                ) : null}
                                {event.kind === 'probe_evidence' ? (
                                  <div>
                                    <div className="font-medium">
                                      {event.assessmentLevel} · {event.dimension}{' '}
                                      {event.passed ? 'Pass' : 'Fail'}
                                    </div>
                                    <div className="text-xs text-amber-700 dark:text-amber-300 mt-0.5">
                                      {event.subtitle}
                                    </div>
                                    <div className="mt-1 whitespace-pre-wrap break-words text-foreground/90">
                                      {event.evidenceNote}
                                    </div>
                                  </div>
                                ) : null}
                              </li>
                            ))}
                          </ol>
                        )}
                      </div>
                    ) : null}
                  </li>
                );
              })}
            </ul>
          </section>
        </>
      )}
    </div>
  );
}

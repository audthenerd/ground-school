'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  BookOpen,
  Check,
  ChevronRight,
  CircleAlert,
  Clock3,
  ExternalLink,
  FileText,
  Layers3,
  Loader2,
  MessageSquareText,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Trash2,
  UserRound,
  Volume2,
} from 'lucide-react';

import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import {
  candidateCurrentScene,
  candidateProgressPercent,
  candidateProgressPhase,
  estimateGenerationRemainingMs,
  formatRemainingDuration,
} from '@/lib/ground-school/candidate-progress';
import { useAuthSession } from '@/lib/hooks/use-auth-session';
import { useI18n } from '@/lib/hooks/use-i18n';
import { cn } from '@/lib/utils';
import {
  DEFAULT_CURRICULUM_DRAFT_COUNT,
  isAssessmentLevel,
  type AssessmentLevel,
} from '@/lib/ground-school/assessment-level';
import { curriculumPreviewHref } from '@/lib/workbench/classroom-exit';

interface CandidateActivityLine {
  ts: string;
  type: string;
  summary: string;
}

interface CandidateView {
  id: string;
  stageId: string | null;
  runId: string;
  label: string | null;
  status: 'generating' | 'ready' | 'failed' | 'superseded';
  assessmentLevel?: AssessmentLevel;
  runState: string | null;
  step?: string | null;
  scenesCompleted: number | null;
  scenesTotal: number | null;
  outlineTitle: string | null;
  errorMessage?: string | null;
  errorStep?: string | null;
  createdAt: string;
  runUpdatedAt?: string | null;
  activity?: CandidateActivityLine[];
}

interface ModelOption {
  id: string;
  providerId: string;
  modelId: string;
  label: string;
}

interface ReleaseView {
  stageId: string;
  candidateId: string;
  approvedBy: string;
  approvedAt: string;
  assessmentLevel?: AssessmentLevel;
}

interface BankReadinessRow {
  level: AssessmentLevel;
  availableTotal: number;
  targetCount: number;
  ready: boolean;
}

interface Overview {
  release: ReleaseView | null;
  releases?: ReleaseView[];
  candidates: CandidateView[];
  models?: ModelOption[];
  currentModel?: string | null;
  bankReadiness?: BankReadinessRow[];
  levelHelpers?: Record<AssessmentLevel, string>;
}

interface PromptRow {
  id: string;
  ownerId: string;
  learnerName?: string | null;
  learnerEmail?: string | null;
  sceneId: string | null;
  promptText: string;
  answerText?: string | null;
  answeredAt?: string | null;
  sessionType?: string | null;
  createdAt: string;
}

/** A candidate's narration audit, as the card shows it. */
interface NarrationSummary {
  voicedLines: number;
  narrationLines: number;
  /** The admin-facing sentence, or null when every narration line has audio. */
  warning: string | null;
  /** A few words for the card; null with the warning. */
  summary: string | null;
  /** The admin-facing sentence when more than one provider voiced it, or null. */
  voicesWarning: string | null;
  /** A few words for the card; null with `voicesWarning`. */
  voicesSummary: string | null;
}

export default function AdminCurriculumPage() {
  const { t } = useI18n();
  const router = useRouter();
  const { status: authStatus, session } = useAuthSession();
  const isAdmin = session?.authenticated === true && session.isAdmin === true;

  const [overview, setOverview] = useState<Overview | null>(null);
  const [prompts, setPrompts] = useState<PromptRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [generating, setGenerating] = useState(false);
  const [approvingId, setApprovingId] = useState<string | null>(null);
  const [resumingId, setResumingId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [selectedModel, setSelectedModel] = useState<string>('');
  const [selectedLevel, setSelectedLevel] = useState<AssessmentLevel>('L1');
  const [nowMs, setNowMs] = useState(() => Date.now());
  /** Explicit open/closed; failed candidates default open until the admin toggles. */
  const [activityExpandedById, setActivityExpandedById] = useState<Record<string, boolean>>({});
  /** Narration audits of finished candidates, by candidate id. */
  const [narrationById, setNarrationById] = useState<Record<string, NarrationSummary>>({});
  const narrationRequestedRef = useRef(new Set<string>());

  const hasGenerating =
    overview?.candidates.some((candidate) => candidate.status === 'generating') ?? false;

  useEffect(() => {
    const level = new URLSearchParams(window.location.search).get('level');
    if (isAssessmentLevel(level)) setSelectedLevel(level);
  }, []);

  const load = useCallback(
    async (options?: { includePrompts?: boolean }) => {
      const includePrompts = options?.includePrompts ?? true;
      setError(null);
      try {
        const overviewPromise = fetch('/api/admin/curriculum/rsaf-commands', {
          credentials: 'same-origin',
        });
        const promptsPromise = includePrompts
          ? fetch('/api/admin/curriculum/rsaf-commands/prompts?limit=50', {
              credentials: 'same-origin',
            })
          : null;

        const [overviewRes, promptsRes] = await Promise.all([overviewPromise, promptsPromise]);
        if (overviewRes.status === 403 || promptsRes?.status === 403) {
          router.replace('/');
          return;
        }
        if (!overviewRes.ok) throw new Error('Failed to load curriculum');
        const overviewBody = (await overviewRes.json()) as Overview;
        setOverview(overviewBody);
        setSelectedModel((prev) => {
          if (prev) return prev;
          const current = overviewBody.currentModel ?? '';
          const models = overviewBody.models ?? [];
          if (current && models.some((m) => m.id === current)) return current;
          return models[0]?.id ?? '';
        });
        if (promptsRes?.ok) {
          const promptsBody = (await promptsRes.json()) as { prompts?: PromptRow[] };
          setPrompts(promptsBody.prompts ?? []);
        }
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Failed to load');
      } finally {
        setLoading(false);
      }
    },
    [router],
  );

  // Audit each finished candidate's narration once per page load, so a
  // classroom with lines left without audio is flagged before it is approved.
  useEffect(() => {
    for (const candidate of overview?.candidates ?? []) {
      if (!candidate.stageId) continue;
      if (candidate.status !== 'ready' && candidate.status !== 'superseded') continue;
      if (narrationRequestedRef.current.has(candidate.id)) continue;
      narrationRequestedRef.current.add(candidate.id);
      void fetch(
        `/api/admin/curriculum/rsaf-commands/candidates/${encodeURIComponent(candidate.id)}/narration`,
        { credentials: 'same-origin' },
      )
        .then(async (res) => {
          if (!res.ok) return;
          const body = (await res.json()) as {
            audit: { voicedLines: number; narrationLines: number };
            warning: string | null;
            summary: string | null;
            voicesWarning?: string | null;
            voicesSummary?: string | null;
          };
          setNarrationById((prev) => ({
            ...prev,
            [candidate.id]: {
              voicedLines: body.audit.voicedLines,
              narrationLines: body.audit.narrationLines,
              warning: body.warning,
              summary: body.summary,
              voicesWarning: body.voicesWarning ?? null,
              voicesSummary: body.voicesSummary ?? null,
            },
          }));
        })
        .catch(() => {
          // The card simply shows no audit; approving is unaffected.
        });
    }
  }, [overview]);

  // Keep a stable ref so the poll interval does not restart on every overview update.
  const loadRef = useRef(load);
  loadRef.current = load;

  useEffect(() => {
    if (authStatus === 'loading') return;
    if (!isAdmin) {
      router.replace('/');
      return;
    }
    void load();
  }, [authStatus, isAdmin, load, router]);

  // Poll overview only while a candidate is generating (prompts are static during that).
  useEffect(() => {
    if (!hasGenerating) return;
    const timer = setInterval(() => {
      void loadRef.current({ includePrompts: false });
    }, 4000);
    return () => clearInterval(timer);
  }, [hasGenerating]);

  // Keep the student prompt feed current while learners are chatting.
  useEffect(() => {
    if (!isAdmin) return;
    const timer = setInterval(() => {
      void loadRef.current({ includePrompts: true });
    }, 8000);
    return () => clearInterval(timer);
  }, [isAdmin]);

  // Tick the clock so "time left" counts down between polls.
  useEffect(() => {
    if (!hasGenerating) return;
    setNowMs(Date.now());
    const timer = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [hasGenerating]);

  const isActivityExpanded = (candidate: CandidateView) =>
    activityExpandedById[candidate.id] ?? candidate.status === 'failed';

  const toggleActivity = (candidate: CandidateView) => {
    const next = !isActivityExpanded(candidate);
    setActivityExpandedById((prev) => ({ ...prev, [candidate.id]: next }));
  };

  const progressPhaseLabel = (candidate: CandidateView) => {
    const phase = candidateProgressPhase({
      runState: candidate.runState,
      step: candidate.step ?? null,
      scenesTotal: candidate.scenesTotal,
    });
    switch (phase) {
      case 'preparing':
        return t('admin.progressPreparing');
      case 'outlining':
        return t('admin.progressOutlining');
      case 'agents':
        return t('admin.progressAgents');
      case 'scenes': {
        const scene = candidateCurrentScene({
          step: candidate.step ?? null,
          scenesCompleted: candidate.scenesCompleted,
          scenesTotal: candidate.scenesTotal,
        });
        return scene
          ? t('admin.progressScene', { current: scene.current, total: scene.total })
          : t('admin.progressGenerating');
      }
      default:
        return t('admin.progressGenerating');
    }
  };

  const generateCandidates = async () => {
    setGenerating(true);
    setError(null);
    try {
      const res = await fetch('/api/admin/curriculum/rsaf-commands/candidates', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          count: DEFAULT_CURRICULUM_DRAFT_COUNT,
          level: selectedLevel,
          ...(selectedModel ? { model: selectedModel } : {}),
        }),
      });
      if (res.status === 403) {
        router.replace('/');
        return;
      }
      if (!res.ok) {
        const body = (await res.json().catch(() => ({}))) as { message?: string };
        throw new Error(body.message ?? 'Failed to start generation');
      }
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to generate');
    } finally {
      setGenerating(false);
    }
  };

  const approve = async (candidateId: string) => {
    const narration = narrationById[candidateId];
    const narrationWarnings = [narration?.warning, narration?.voicesWarning].filter(Boolean);
    if (
      !window.confirm(
        `Approve this ${selectedLevel} classroom as the shared version for all students at this level?` +
          narrationWarnings.map((warning) => `\n\nWarning: ${warning}`).join(''),
      )
    )
      return;
    setApprovingId(candidateId);
    setError(null);
    try {
      const res = await fetch('/api/admin/curriculum/rsaf-commands/approve', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ candidateId }),
      });
      if (res.status === 403) {
        router.replace('/');
        return;
      }
      if (!res.ok) {
        const body = (await res.json().catch(() => ({}))) as { message?: string };
        throw new Error(body.message ?? 'Failed to approve');
      }
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to approve');
    } finally {
      setApprovingId(null);
    }
  };

  const resumeCandidate = async (candidateId: string) => {
    setResumingId(candidateId);
    setError(null);
    try {
      const res = await fetch(
        `/api/admin/curriculum/rsaf-commands/candidates/${encodeURIComponent(candidateId)}/resume`,
        { method: 'POST', credentials: 'same-origin' },
      );
      if (res.status === 403) {
        router.replace('/');
        return;
      }
      if (!res.ok) {
        const body = (await res.json().catch(() => ({}))) as { message?: string };
        throw new Error(body.message ?? t('admin.resumeFailed'));
      }
      await load({ includePrompts: false });
    } catch (err) {
      setError(err instanceof Error ? err.message : t('admin.resumeFailed'));
    } finally {
      setResumingId(null);
    }
  };

  const removeCandidate = async (candidateId: string, isLive: boolean) => {
    const message = isLive ? t('admin.deleteLiveConfirm') : t('admin.deleteConfirm');
    if (!window.confirm(message)) return;
    setDeletingId(candidateId);
    setError(null);
    try {
      const res = await fetch(
        `/api/admin/curriculum/rsaf-commands/candidates/${encodeURIComponent(candidateId)}`,
        { method: 'DELETE', credentials: 'same-origin' },
      );
      if (res.status === 403) {
        router.replace('/');
        return;
      }
      if (!res.ok) {
        const body = (await res.json().catch(() => ({}))) as { message?: string };
        throw new Error(body.message ?? 'Failed to delete');
      }
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to delete');
    } finally {
      setDeletingId(null);
    }
  };

  const classroomPreviewHref = (stageId: string) => curriculumPreviewHref(stageId, selectedLevel);

  if (authStatus === 'loading' || (authStatus === 'ready' && !isAdmin && loading)) {
    return (
      <div className="min-h-[100dvh] flex items-center justify-center text-muted-foreground">
        <Loader2 className="size-5 animate-spin" />
      </div>
    );
  }

  if (!isAdmin) {
    return null;
  }

  const statusLabel = (status: CandidateView['status']) => {
    switch (status) {
      case 'ready':
        return t('admin.statusReady');
      case 'generating':
        return t('admin.statusGenerating');
      case 'failed':
        return t('admin.statusFailed');
      case 'superseded':
        return t('admin.statusSuperseded');
    }
  };

  const selectedCandidates = (overview?.candidates ?? []).filter(
    (candidate) => (candidate.assessmentLevel ?? 'L1') === selectedLevel,
  );
  const liveRelease =
    overview?.releases?.find((release) => (release.assessmentLevel ?? 'L1') === selectedLevel) ??
    (selectedLevel === 'L1' ? overview?.release : null) ??
    null;
  const selectedReadiness = overview?.bankReadiness?.find((row) => row.level === selectedLevel);
  const readyCandidates = selectedCandidates.filter((candidate) => candidate.status === 'ready');

  return (
    <div data-testid="admin-curriculum-page" className="w-full text-foreground">
      <header className="border-b border-gray-100 bg-white/80 backdrop-blur-xl dark:border-gray-800 dark:bg-slate-900/80">
        <div className="mx-auto flex max-w-7xl items-center justify-between gap-4 px-4 py-4 md:px-8">
          <div>
            <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-[0.16em] text-primary">
              <ShieldCheck className="size-4" />
              Ground School admin
            </div>
            <h1 className="mt-1 text-xl font-semibold tracking-tight md:text-2xl">
              {t('admin.curriculumTitle')}
            </h1>
          </div>
          <button
            type="button"
            onClick={() => void load()}
            className="inline-flex size-9 items-center justify-center rounded-lg border border-border text-muted-foreground transition hover:bg-muted hover:text-foreground"
            aria-label="Refresh"
          >
            <RefreshCw className={cn('size-4', loading && 'animate-spin')} />
          </button>
        </div>
      </header>

      <main className="mx-auto max-w-7xl px-4 py-7 md:px-8 md:py-10">
        <div className="mb-7 flex flex-col gap-2 md:flex-row md:items-end md:justify-between">
          <div>
            <p className="text-sm font-medium text-primary">Curriculum operations</p>
            <h2 className="mt-1 text-3xl font-semibold tracking-[-0.03em] text-foreground">
              Build, review and release classrooms.
            </h2>
            <p className="mt-2 max-w-2xl text-sm leading-6 text-muted-foreground">
              {t('admin.curriculumSubtitle')}
            </p>
          </div>
          <div className="flex items-center gap-2 text-xs text-muted-foreground">
            <span className="size-2 rounded-full bg-emerald-500" />
            Curriculum service online
          </div>
        </div>

        {error ? (
          <div className="mb-5 flex items-start gap-3 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
            <CircleAlert className="mt-0.5 size-4 shrink-0" />
            {error}
          </div>
        ) : null}

        <section className="mb-6 overflow-hidden rounded-2xl border border-border bg-card">
          <div className="h-1 bg-primary" />
          <div className="grid gap-5 p-5 lg:p-6 xl:grid-cols-[minmax(18rem,0.8fr)_minmax(0,1.2fr)] xl:items-end">
            <div className="max-w-2xl">
              <div className="flex items-center gap-2 text-sm font-semibold text-foreground">
                <Sparkles className="size-4 text-primary" />
                Candidate generator
              </div>
              <p className="mt-2 text-sm leading-6 text-muted-foreground">
                {overview?.levelHelpers?.[selectedLevel] ??
                  'Generate a draft classroom, review it, then approve it for learners.'}
              </p>
            </div>
            <div className="grid min-w-0 gap-3 sm:grid-cols-[10rem_minmax(0,1fr)]">
              <label className="grid min-w-0 gap-1.5 text-xs font-medium text-muted-foreground">
                Assessment level
                <select
                  data-testid="admin-curriculum-level"
                  value={selectedLevel}
                  onChange={(event) => setSelectedLevel(event.target.value as AssessmentLevel)}
                  disabled={generating}
                  className="h-10 w-full min-w-0 rounded-lg border border-border bg-card px-3 text-sm font-medium text-foreground outline-none transition focus:border-primary focus:ring-2 focus:ring-primary/20"
                >
                  <option value="L1">L1 Immersed</option>
                  <option value="L2">L2 Capable</option>
                  <option value="L3">L3 Lead-Capable</option>
                </select>
              </label>
              {(overview?.models?.length ?? 0) > 0 ? (
                <label className="grid min-w-0 gap-1.5 text-xs font-medium text-muted-foreground">
                  Generation model
                  <select
                    data-testid="admin-curriculum-model"
                    value={selectedModel}
                    onChange={(event) => setSelectedModel(event.target.value)}
                    disabled={generating}
                    className="h-10 w-full min-w-0 rounded-lg border border-border bg-card px-3 text-sm text-foreground outline-none transition focus:border-primary focus:ring-2 focus:ring-primary/20"
                  >
                    {(overview?.models ?? []).map((model) => (
                      <option key={model.id} value={model.id}>
                        {model.label}
                      </option>
                    ))}
                  </select>
                </label>
              ) : (
                <div />
              )}
              <button
                type="button"
                data-testid="admin-generate-candidates"
                onClick={() => void generateCandidates()}
                disabled={generating}
                className="inline-flex h-10 items-center justify-center gap-2 whitespace-nowrap rounded-lg bg-primary px-4 text-sm font-semibold text-primary-foreground transition hover:bg-primary/90 disabled:cursor-not-allowed disabled:opacity-50 sm:col-span-2 sm:justify-self-end"
              >
                {generating ? (
                  <Loader2 className="size-4 animate-spin" />
                ) : (
                  <Sparkles className="size-4 shrink-0" />
                )}
                {generating ? t('admin.generating') : t('admin.generateCandidates')}
              </button>
            </div>
          </div>
        </section>

        <section className="mb-6 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
          <div className="rounded-xl border border-border bg-card p-4">
            <div className="flex items-center justify-between text-xs font-medium text-muted-foreground">
              Live release <ShieldCheck className="size-4 text-primary" />
            </div>
            <div className="mt-3 text-2xl font-semibold tracking-tight">
              {liveRelease ? selectedLevel : '—'}
            </div>
            <p className="mt-1 text-xs text-muted-foreground/80">
              {liveRelease ? 'Approved classroom active' : 'No classroom released'}
            </p>
          </div>
          <div className="rounded-xl border border-border bg-card p-4">
            <div className="flex items-center justify-between text-xs font-medium text-muted-foreground">
              Candidate set <Layers3 className="size-4 text-primary" />
            </div>
            <div className="mt-3 text-2xl font-semibold tracking-tight">
              {selectedCandidates.length}
            </div>
            <p className="mt-1 text-xs text-muted-foreground/80">
              {readyCandidates.length} ready for review
            </p>
          </div>
          <div className="rounded-xl border border-border bg-card p-4">
            <div className="flex items-center justify-between text-xs font-medium text-muted-foreground">
              Question bank <BookOpen className="size-4 text-primary" />
            </div>
            <div className="mt-3 text-2xl font-semibold tracking-tight">
              {selectedReadiness
                ? `${selectedReadiness.availableTotal}/${selectedReadiness.targetCount}`
                : '—'}
            </div>
            <p className="mt-1 text-xs text-muted-foreground/80">
              {selectedReadiness?.ready ? 'Coverage target met' : 'Coverage needs attention'}
            </p>
          </div>
          <div className="rounded-xl border border-border bg-card p-4">
            <div className="flex items-center justify-between text-xs font-medium text-muted-foreground">
              Learner prompts <MessageSquareText className="size-4 text-primary" />
            </div>
            <div className="mt-3 text-2xl font-semibold tracking-tight">{prompts.length}</div>
            <p className="mt-1 text-xs text-muted-foreground/80">Recent prompts available</p>
          </div>
        </section>

        <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_22rem]">
          <div className="space-y-6">
            <section
              data-testid="admin-live-release"
              className="rounded-2xl border border-border bg-card p-5 md:p-6"
            >
              <div className="mb-5 flex items-center justify-between gap-3">
                <div>
                  <div className="flex items-center gap-2">
                    <span className="size-2 rounded-full bg-emerald-500" />
                    <h3 className="text-base font-semibold">{t('admin.approvedLive')}</h3>
                  </div>
                  <p className="mt-1 text-sm text-muted-foreground">
                    Current {selectedLevel} learner release
                  </p>
                </div>
                <span className="rounded-md bg-muted px-2 py-1 font-mono text-xs font-semibold text-foreground/80">
                  {selectedLevel}
                </span>
              </div>

              {!liveRelease ? (
                <div className="rounded-xl border border-dashed border-border bg-muted/60 px-4 py-7 text-center">
                  <FileText className="mx-auto size-5 text-muted-foreground/80" />
                  <p className="mt-2 text-sm font-medium text-foreground/80">
                    {t('admin.noRelease')}
                  </p>
                  <p className="mt-1 text-xs text-muted-foreground/80">
                    Approve a ready candidate to publish it here.
                  </p>
                </div>
              ) : (
                <div className="space-y-3">
                  <div className="flex flex-col gap-4 rounded-xl border border-primary/15 bg-primary/5 p-4 sm:flex-row sm:items-center sm:justify-between">
                    <div className="min-w-0">
                      <div className="truncate font-mono text-xs font-semibold text-primary">
                        {liveRelease.stageId}
                      </div>
                      <div className="mt-1 flex items-center gap-1.5 text-xs text-muted-foreground">
                        <Clock3 className="size-3.5" />
                        Approved {new Date(liveRelease.approvedAt).toLocaleString()}
                      </div>
                    </div>
                    <div className="flex shrink-0 flex-wrap items-center gap-2">
                      <Link
                        href={classroomPreviewHref(liveRelease.stageId)}
                        className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-primary/20 bg-card px-3 text-xs font-semibold text-primary transition hover:bg-accent"
                      >
                        {t('admin.preview')}
                        <ExternalLink className="size-3.5" />
                      </Link>
                      <Tooltip>
                        <TooltipTrigger asChild>
                          <Link
                            href={`/admin/characters?candidateId=${encodeURIComponent(liveRelease.candidateId)}`}
                            data-testid="admin-regenerate-characters-live"
                            title={t('admin.manageCharactersHint')}
                            className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-primary/20 bg-card px-3 text-xs font-semibold text-primary transition hover:bg-accent"
                          >
                            <UserRound className="size-3.5" />
                            {t('admin.manageCharacters')}
                          </Link>
                        </TooltipTrigger>
                        <TooltipContent side="bottom" sideOffset={6} className="max-w-xs text-left">
                          {t('admin.manageCharactersHint')}
                        </TooltipContent>
                      </Tooltip>
                      <button
                        type="button"
                        data-testid="admin-delete-live"
                        onClick={() => void removeCandidate(liveRelease.candidateId, true)}
                        disabled={deletingId === liveRelease.candidateId}
                        className="inline-flex size-9 items-center justify-center rounded-lg border border-red-200 bg-card text-red-600 transition hover:bg-red-50 disabled:opacity-50"
                        aria-label={t('admin.delete')}
                      >
                        {deletingId === liveRelease.candidateId ? (
                          <Loader2 className="size-4 animate-spin" />
                        ) : (
                          <Trash2 className="size-4" />
                        )}
                      </button>
                    </div>
                  </div>
                </div>
              )}
            </section>

            <section
              id="candidate-review"
              className="overflow-hidden rounded-2xl border border-border bg-card"
            >
              <div className="flex items-center justify-between border-b border-border px-5 py-4 md:px-6">
                <div>
                  <h3 className="text-base font-semibold">Candidate review</h3>
                  <p className="mt-1 text-sm text-muted-foreground">
                    Compare generated classrooms before release.
                  </p>
                </div>
                <span className="text-xs font-medium text-muted-foreground/80">
                  {selectedCandidates.length} total
                </span>
              </div>

              <div className="divide-y divide-border">
                {loading && !overview ? (
                  <div className="flex justify-center py-14 text-muted-foreground/80">
                    <Loader2 className="size-5 animate-spin" />
                  </div>
                ) : null}

                {selectedCandidates.map((candidate, index) => {
                  const isLive = liveRelease?.candidateId === candidate.id;
                  const isGenerating = candidate.status === 'generating';
                  const progress = isGenerating
                    ? candidateProgressPercent({
                        scenesCompleted: candidate.scenesCompleted,
                        scenesTotal: candidate.scenesTotal,
                      })
                    : null;
                  const remainingMs = isGenerating
                    ? estimateGenerationRemainingMs({
                        createdAt: candidate.createdAt,
                        scenesCompleted: candidate.scenesCompleted,
                        scenesTotal: candidate.scenesTotal,
                        nowMs,
                      })
                    : null;
                  const sceneRatio =
                    isGenerating && (candidate.scenesTotal ?? 0) > 0
                      ? `${candidate.scenesCompleted ?? 0}/${candidate.scenesTotal}`
                      : null;
                  const activity = candidate.activity ?? [];
                  const showDiagnostics =
                    isGenerating ||
                    candidate.status === 'failed' ||
                    candidate.status === 'ready' ||
                    activity.length > 0;
                  const activityExpanded = isActivityExpanded(candidate);
                  const startedAt = Date.parse(candidate.createdAt);
                  const elapsedMs =
                    Number.isFinite(startedAt) && (isGenerating || candidate.status === 'failed')
                      ? Math.max(0, nowMs - startedAt)
                      : null;
                  const lastUpdatedAt = candidate.runUpdatedAt
                    ? Date.parse(candidate.runUpdatedAt)
                    : NaN;
                  const staleMs =
                    isGenerating && Number.isFinite(lastUpdatedAt)
                      ? Math.max(0, nowMs - lastUpdatedAt)
                      : null;
                  return (
                    <article
                      key={candidate.id}
                      data-testid={`admin-candidate-${candidate.id}`}
                      className={cn('p-5 md:p-6', isLive && 'bg-primary/5')}
                    >
                      <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="font-mono text-xs font-semibold text-muted-foreground/80">
                              CANDIDATE {String(index + 1).padStart(2, '0')}
                            </span>
                            {candidate.status === 'failed' && candidate.errorMessage ? (
                              <Tooltip>
                                <TooltipTrigger asChild>
                                  <span
                                    tabIndex={0}
                                    className="cursor-help rounded-md bg-red-50 px-2 py-1 text-[11px] font-semibold text-red-700"
                                  >
                                    {statusLabel(candidate.status)}
                                  </span>
                                </TooltipTrigger>
                                <TooltipContent
                                  side="bottom"
                                  sideOffset={6}
                                  className="max-w-sm break-words text-left"
                                >
                                  {candidate.errorStep
                                    ? `${candidate.errorStep}: ${candidate.errorMessage}`
                                    : candidate.errorMessage}
                                </TooltipContent>
                              </Tooltip>
                            ) : (
                              <span
                                className={cn(
                                  'rounded-md px-2 py-1 text-[11px] font-semibold',
                                  candidate.status === 'ready' && 'bg-emerald-50 text-emerald-700',
                                  candidate.status === 'generating' && 'bg-amber-50 text-amber-700',
                                  candidate.status === 'failed' && 'bg-red-50 text-red-700',
                                  candidate.status === 'superseded' &&
                                    'bg-muted text-muted-foreground',
                                )}
                              >
                                {statusLabel(candidate.status)}
                              </span>
                            )}
                            {isLive ? (
                              <span className="rounded-md bg-primary px-2 py-1 text-[11px] font-semibold text-primary-foreground">
                                LIVE
                              </span>
                            ) : null}
                          </div>
                          <h4 className="mt-2 truncate text-base font-semibold text-foreground">
                            {candidate.label ?? candidate.id.slice(0, 8)}
                          </h4>
                          {candidate.outlineTitle ? (
                            <p className="mt-1 text-sm text-muted-foreground">
                              {candidate.outlineTitle}
                            </p>
                          ) : null}
                          {narrationById[candidate.id] ? (
                            <p
                              data-testid={`admin-candidate-narration-${candidate.id}`}
                              title={narrationById[candidate.id].warning ?? undefined}
                              className={cn(
                                'mt-2 flex items-start gap-1.5 text-xs',
                                narrationById[candidate.id].warning
                                  ? 'font-medium text-amber-700'
                                  : 'text-muted-foreground',
                              )}
                            >
                              {narrationById[candidate.id].warning ? (
                                <CircleAlert className="mt-px size-3.5 shrink-0" />
                              ) : (
                                <Volume2 className="mt-px size-3.5 shrink-0" />
                              )}
                              <span>
                                {narrationById[candidate.id].summary ??
                                  `All ${narrationById[candidate.id].narrationLines} narration lines have audio`}
                              </span>
                            </p>
                          ) : null}
                          {narrationById[candidate.id]?.voicesSummary ? (
                            <p
                              data-testid={`admin-candidate-voices-${candidate.id}`}
                              title={narrationById[candidate.id].voicesWarning ?? undefined}
                              className="mt-1 flex items-start gap-1.5 text-xs font-medium text-amber-700"
                            >
                              <CircleAlert className="mt-px size-3.5 shrink-0" />
                              <span>{narrationById[candidate.id].voicesSummary}</span>
                            </p>
                          ) : null}
                          {isGenerating ? (
                            <div
                              className="mt-4 max-w-sm"
                              data-testid={`admin-candidate-progress-${candidate.id}`}
                            >
                              <div className="mb-1.5 flex items-center justify-between gap-3 text-[11px] font-medium text-muted-foreground">
                                <span className="min-w-0 truncate">
                                  {progressPhaseLabel(candidate)}
                                </span>
                                <span className="shrink-0 tabular-nums text-muted-foreground/80">
                                  {remainingMs !== null
                                    ? t('admin.progressTimeLeft', {
                                        time: formatRemainingDuration(remainingMs),
                                      })
                                    : sceneRatio
                                      ? t('admin.progressScenesDone', { ratio: sceneRatio })
                                      : t('admin.progressWaitingOutline')}
                                </span>
                              </div>
                              <div className="h-1.5 overflow-hidden rounded-full bg-muted">
                                {progress !== null ? (
                                  <div
                                    className="h-full rounded-full bg-primary transition-[width] duration-500 ease-out"
                                    style={{ width: `${progress}%` }}
                                  />
                                ) : (
                                  <div
                                    aria-hidden
                                    className="h-full w-1/3 rounded-full bg-primary/50 motion-safe:animate-[candidate-progress-indeterminate_1.4s_ease-in-out_infinite]"
                                  />
                                )}
                              </div>
                              {remainingMs !== null && sceneRatio ? (
                                <p className="mt-1.5 text-[11px] tabular-nums text-muted-foreground/80">
                                  {t('admin.progressScenesDone', { ratio: sceneRatio })}
                                </p>
                              ) : null}
                              {elapsedMs !== null ? (
                                <p className="mt-1.5 text-[11px] tabular-nums text-muted-foreground/80">
                                  {t('admin.progressElapsed', {
                                    time: formatRemainingDuration(elapsedMs),
                                  })}
                                  {staleMs !== null && staleMs > 60_000
                                    ? ` · ${t('admin.progressStale', {
                                        time: formatRemainingDuration(staleMs),
                                      })}`
                                    : null}
                                </p>
                              ) : null}
                            </div>
                          ) : null}
                          {showDiagnostics ? (
                            <div className="mt-3 max-w-lg">
                              <button
                                type="button"
                                onClick={() => toggleActivity(candidate)}
                                className="inline-flex cursor-pointer items-center gap-1 text-[11px] font-semibold text-muted-foreground transition hover:text-foreground/90"
                                data-testid={`admin-candidate-activity-toggle-${candidate.id}`}
                              >
                                <ChevronRight
                                  className={cn(
                                    'size-3.5 transition-transform',
                                    activityExpanded && 'rotate-90',
                                  )}
                                />
                                {t('admin.progressActivity')}
                                {activity.length > 0 ? ` (${activity.length})` : ''}
                              </button>
                              {activityExpanded ? (
                                <div
                                  className="mt-2 max-h-40 overflow-y-auto rounded-lg border border-border bg-muted/60 px-3 py-2 font-mono text-[11px] leading-relaxed text-foreground/80"
                                  data-testid={`admin-candidate-activity-${candidate.id}`}
                                >
                                  {candidate.errorMessage ? (
                                    <p className="mb-2 whitespace-pre-wrap break-words text-red-700">
                                      {candidate.errorStep
                                        ? `Failed ${candidate.errorStep}: ${candidate.errorMessage}`
                                        : candidate.errorMessage}
                                    </p>
                                  ) : null}
                                  {activity.length > 0 ? (
                                    <ul className="space-y-1">
                                      {activity.map((line, lineIndex) => (
                                        <li
                                          key={`${line.ts}-${line.type}-${lineIndex}`}
                                          className="flex gap-2"
                                        >
                                          <span className="shrink-0 tabular-nums text-muted-foreground/80">
                                            {new Date(line.ts).toLocaleTimeString()}
                                          </span>
                                          <span className="min-w-0 break-words">
                                            {line.summary}
                                          </span>
                                        </li>
                                      ))}
                                    </ul>
                                  ) : (
                                    <p className="text-muted-foreground/80">
                                      {t('admin.progressActivityEmpty')}
                                    </p>
                                  )}
                                </div>
                              ) : null}
                            </div>
                          ) : null}
                        </div>

                        <div className="flex shrink-0 flex-wrap items-center gap-2">
                          {candidate.stageId ? (
                            <Link
                              href={classroomPreviewHref(candidate.stageId)}
                              className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-border px-3 text-xs font-semibold text-foreground/80 transition hover:border-muted-foreground/40 hover:bg-muted"
                            >
                              {t('admin.preview')}
                              <ExternalLink className="size-3.5" />
                            </Link>
                          ) : null}
                          {candidate.stageId &&
                          (candidate.status === 'ready' || candidate.status === 'superseded') ? (
                            <Tooltip>
                              <TooltipTrigger asChild>
                                <Link
                                  href={`/admin/characters?candidateId=${encodeURIComponent(candidate.id)}`}
                                  data-testid={`admin-regenerate-characters-${candidate.id}`}
                                  title={t('admin.manageCharactersHint')}
                                  className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-border px-3 text-xs font-semibold text-foreground/80 transition hover:border-muted-foreground/40 hover:bg-muted"
                                >
                                  <UserRound className="size-3.5" />
                                  {t('admin.manageCharacters')}
                                </Link>
                              </TooltipTrigger>
                              <TooltipContent
                                side="bottom"
                                sideOffset={6}
                                className="max-w-xs text-left"
                              >
                                {t('admin.manageCharactersHint')}
                              </TooltipContent>
                            </Tooltip>
                          ) : null}
                          {candidate.status === 'failed' ? (
                            <button
                              type="button"
                              data-testid={`admin-resume-candidate-${candidate.id}`}
                              onClick={() => void resumeCandidate(candidate.id)}
                              disabled={
                                resumingId === candidate.id ||
                                deletingId === candidate.id ||
                                approvingId === candidate.id
                              }
                              className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-primary px-3 text-xs font-semibold text-primary-foreground transition hover:bg-primary/90 disabled:opacity-50"
                            >
                              {resumingId === candidate.id ? (
                                <Loader2 className="size-3.5 animate-spin" />
                              ) : (
                                <RefreshCw className="size-3.5" />
                              )}
                              {resumingId === candidate.id
                                ? t('admin.resuming')
                                : t('admin.resume')}
                            </button>
                          ) : null}
                          {candidate.status === 'ready' && !isLive ? (
                            <button
                              type="button"
                              data-testid="admin-approve"
                              onClick={() => void approve(candidate.id)}
                              disabled={
                                approvingId === candidate.id ||
                                deletingId === candidate.id ||
                                resumingId === candidate.id
                              }
                              className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-primary px-3 text-xs font-semibold text-primary-foreground transition hover:bg-primary/90 disabled:opacity-50"
                            >
                              {approvingId === candidate.id ? (
                                <Loader2 className="size-3.5 animate-spin" />
                              ) : (
                                <Check className="size-3.5" />
                              )}
                              {approvingId === candidate.id
                                ? t('admin.approving')
                                : t('admin.approve')}
                            </button>
                          ) : null}
                          <button
                            type="button"
                            data-testid="admin-delete-candidate"
                            onClick={() => void removeCandidate(candidate.id, isLive)}
                            disabled={
                              deletingId === candidate.id ||
                              approvingId === candidate.id ||
                              resumingId === candidate.id
                            }
                            className="inline-flex size-9 items-center justify-center rounded-lg border border-red-200 text-red-600 transition hover:bg-red-50 disabled:opacity-50"
                            aria-label={t('admin.delete')}
                          >
                            {deletingId === candidate.id ? (
                              <Loader2 className="size-4 animate-spin" />
                            ) : (
                              <Trash2 className="size-4" />
                            )}
                          </button>
                        </div>
                      </div>
                    </article>
                  );
                })}

                {overview && selectedCandidates.length === 0 ? (
                  <div className="px-5 py-14 text-center">
                    <Layers3 className="mx-auto size-6 text-muted-foreground/50" />
                    <p className="mt-3 text-sm font-medium text-foreground/80">
                      No {selectedLevel} candidates yet
                    </p>
                    <p className="mt-1 text-xs text-muted-foreground/80">
                      Generate a candidate set to begin review.
                    </p>
                  </div>
                ) : null}
              </div>
            </section>
          </div>

          <aside className="space-y-6">
            <section
              data-testid="admin-bank-readiness"
              className="rounded-2xl border border-border bg-card p-5"
            >
              <div className="flex items-center justify-between">
                <div>
                  <h3 className="text-sm font-semibold">Question coverage</h3>
                  <p className="mt-1 text-xs text-muted-foreground/80">
                    Readiness by assessment level
                  </p>
                </div>
                <BookOpen className="size-4 text-primary" />
              </div>
              <div className="mt-5 space-y-4">
                {(overview?.bankReadiness ?? []).map((row) => {
                  const coverage = row.targetCount
                    ? Math.min(100, Math.round((row.availableTotal / row.targetCount) * 100))
                    : 0;
                  return (
                    <div key={row.level}>
                      <div className="mb-2 flex items-center justify-between text-xs">
                        <span
                          className={cn(
                            'font-semibold',
                            row.level === selectedLevel ? 'text-primary' : 'text-foreground/80',
                          )}
                        >
                          {row.level}
                        </span>
                        <span className="font-mono text-muted-foreground/80">
                          {row.availableTotal}/{row.targetCount}
                        </span>
                      </div>
                      <div className="h-1.5 overflow-hidden rounded-full bg-muted">
                        <div
                          className={cn(
                            'h-full rounded-full',
                            row.ready ? 'bg-primary' : 'bg-amber-400',
                          )}
                          style={{ width: `${coverage}%` }}
                        />
                      </div>
                    </div>
                  );
                })}
              </div>
              <Link
                href="/admin/question-bank"
                className="mt-5 flex items-center justify-between border-t border-border pt-4 text-xs font-semibold text-primary"
              >
                Manage question bank
                <ChevronRight className="size-4" />
              </Link>
            </section>

            <section className="rounded-2xl border border-border bg-card p-5">
              <div className="flex items-center justify-between gap-3">
                <div>
                  <h3 className="text-sm font-semibold">{t('admin.promptsTitle')}</h3>
                  <p className="mt-1 text-xs text-muted-foreground/80">Latest learner activity</p>
                </div>
                <MessageSquareText className="size-4 text-primary" />
              </div>

              {prompts.length === 0 ? (
                <p className="mt-5 rounded-lg bg-muted/60 px-3 py-4 text-sm text-muted-foreground">
                  {t('admin.promptsEmpty')}
                </p>
              ) : (
                <ul className="mt-5 max-h-[30rem] space-y-4 overflow-y-auto pr-1">
                  {prompts.map((prompt) => (
                    <li
                      key={prompt.id}
                      className="border-b border-border pb-4 last:border-0 last:pb-0"
                    >
                      <div className="text-[11px] font-medium text-foreground/70">
                        {prompt.learnerName || prompt.learnerEmail || prompt.ownerId}
                      </div>
                      <div className="mt-1 line-clamp-3 text-sm leading-5 text-foreground/80">
                        {prompt.promptText}
                      </div>
                      {prompt.answerText ? (
                        <div className="mt-2 line-clamp-4 rounded-md bg-muted/60 px-2.5 py-2 text-sm leading-5 text-foreground/90">
                          {prompt.answerText}
                        </div>
                      ) : (
                        <div className="mt-2 text-xs text-muted-foreground">
                          {t('admin.promptsAwaitingAnswer')}
                        </div>
                      )}
                      <div className="mt-2 flex items-center gap-1.5 text-[10px] text-muted-foreground/80">
                        <Clock3 className="size-3" />
                        {new Date(prompt.createdAt).toLocaleString()}
                        {prompt.sessionType ? (
                          <span className="rounded bg-muted px-1.5 py-0.5 text-[10px] text-muted-foreground">
                            {prompt.sessionType}
                          </span>
                        ) : null}
                      </div>
                    </li>
                  ))}
                </ul>
              )}
              <Link
                href="/admin/learners"
                className="mt-5 flex items-center justify-between border-t border-border pt-4 text-xs font-semibold text-primary"
              >
                {t('admin.promptsSeeLearners')}
                <ChevronRight className="size-4" />
              </Link>
            </section>
          </aside>
        </div>
      </main>
    </div>
  );
}

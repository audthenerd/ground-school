'use client';

import { Suspense, useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import {
  ArrowLeft,
  BookOpen,
  ExternalLink,
  Loader2,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Users,
} from 'lucide-react';

import {
  CharacterVoicePicker,
  useAdminVoiceProviders,
  type CharacterVoiceSelection,
} from '@/components/admin/character-voice-picker';
import { AvatarDisplay } from '@/components/ui/avatar-display';
import { useAuthSession } from '@/lib/hooks/use-auth-session';
import { useI18n } from '@/lib/hooks/use-i18n';
import { invalidateWarmStageDocument } from '@/lib/store/stage';
import { cn } from '@/lib/utils';

type AssessmentLevel = 'L1' | 'L2' | 'L3';

interface CandidateView {
  id: string;
  stageId: string | null;
  label: string | null;
  status: 'generating' | 'ready' | 'failed' | 'superseded';
  assessmentLevel?: AssessmentLevel;
  outlineTitle: string | null;
}

interface ReleaseView {
  stageId: string;
  candidateId: string;
  assessmentLevel?: AssessmentLevel;
}

interface Overview {
  candidates?: CandidateView[];
  releases?: ReleaseView[];
  release?: ReleaseView | null;
}

interface CastAgent {
  id: string;
  name: string;
  role: string;
  persona: string;
  avatar: string;
  voiceConfig?: CharacterVoiceSelection;
}

interface CastView {
  candidateId: string;
  stageId: string;
  agents: CastAgent[];
}

function roleLabel(role: string, t: (key: string) => string): string {
  if (role === 'teacher') return t('admin.roleInstructor');
  if (role === 'assistant') return t('admin.roleWingman');
  return role;
}

function AdminCharactersPageInner() {
  const { t } = useI18n();
  const router = useRouter();
  const searchParams = useSearchParams();
  const { status: authStatus, session } = useAuthSession();
  const isAdmin = session?.authenticated === true && session.isAdmin === true;
  const voiceProviders = useAdminVoiceProviders();

  const initialCandidateId = searchParams.get('candidateId')?.trim() || '';

  const [overview, setOverview] = useState<Overview | null>(null);
  const [selectedLevel, setSelectedLevel] = useState<AssessmentLevel>('L1');
  const [selectedCandidateId, setSelectedCandidateId] = useState(initialCandidateId);
  const [cast, setCast] = useState<CastView | null>(null);
  const [loading, setLoading] = useState(true);
  const [castLoading, setCastLoading] = useState(false);
  const [regenerating, setRegenerating] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadOverview = useCallback(async () => {
    setError(null);
    try {
      const res = await fetch('/api/admin/curriculum/rsaf-commands', {
        credentials: 'same-origin',
      });
      if (res.status === 403) {
        router.replace('/');
        return;
      }
      if (!res.ok) throw new Error('Failed to load curriculum');
      const body = (await res.json()) as Overview;
      setOverview(body);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load');
    } finally {
      setLoading(false);
    }
  }, [router]);

  const loadCast = useCallback(
    async (candidateId: string) => {
      if (!candidateId) {
        setCast(null);
        return;
      }
      setCastLoading(true);
      setError(null);
      try {
        const res = await fetch(
          `/api/admin/curriculum/rsaf-commands/agent-voices?candidateId=${encodeURIComponent(candidateId)}`,
          { credentials: 'same-origin' },
        );
        if (res.status === 403) {
          router.replace('/');
          return;
        }
        if (!res.ok) {
          const body = (await res.json().catch(() => ({}))) as { message?: string };
          throw new Error(body.message ?? t('admin.charactersLoadFailed'));
        }
        const body = (await res.json()) as CastView;
        setCast(body);
      } catch (err) {
        setCast(null);
        setError(err instanceof Error ? err.message : t('admin.charactersLoadFailed'));
      } finally {
        setCastLoading(false);
      }
    },
    [router, t],
  );

  useEffect(() => {
    if (authStatus === 'loading') return;
    if (!isAdmin) {
      router.replace('/');
      return;
    }
    void loadOverview();
  }, [authStatus, isAdmin, loadOverview, router]);

  const selectedCandidates = useMemo(
    () =>
      (overview?.candidates ?? []).filter(
        (candidate) => (candidate.assessmentLevel ?? 'L1') === selectedLevel,
      ),
    [overview, selectedLevel],
  );

  const liveRelease =
    overview?.releases?.find((release) => (release.assessmentLevel ?? 'L1') === selectedLevel) ??
    (selectedLevel === 'L1' ? overview?.release : null) ??
    null;

  const manageableCandidates = selectedCandidates.filter(
    (candidate) =>
      (candidate.status === 'ready' || candidate.status === 'superseded') && candidate.stageId,
  );

  useEffect(() => {
    if (!overview) return;
    if (
      selectedCandidateId &&
      manageableCandidates.some((candidate) => candidate.id === selectedCandidateId)
    ) {
      return;
    }
    const preferred =
      manageableCandidates.find((candidate) => candidate.id === liveRelease?.candidateId) ??
      manageableCandidates[0];
    setSelectedCandidateId(preferred?.id ?? '');
  }, [overview, manageableCandidates, liveRelease, selectedCandidateId]);

  useEffect(() => {
    if (!selectedCandidateId) {
      setCast(null);
      return;
    }
    void loadCast(selectedCandidateId);
  }, [selectedCandidateId, loadCast]);

  const regenerate = async () => {
    if (!selectedCandidateId) return;
    const isLive = selectedCandidateId === liveRelease?.candidateId;
    const message = isLive
      ? t('admin.regenerateCharactersLiveConfirm')
      : t('admin.regenerateCharactersConfirm');
    if (!window.confirm(message)) return;

    setRegenerating(true);
    setError(null);
    try {
      const res = await fetch('/api/admin/curriculum/rsaf-commands/regenerate-agents', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ candidateId: selectedCandidateId }),
      });
      if (res.status === 403) {
        router.replace('/');
        return;
      }
      if (!res.ok) {
        const body = (await res.json().catch(() => ({}))) as { message?: string };
        throw new Error(body.message ?? t('admin.regenerateCharactersFailed'));
      }
      const body = (await res.json()) as CastView;
      if (body.stageId) invalidateWarmStageDocument(body.stageId);
      setCast(body);
      await loadOverview();
    } catch (err) {
      setError(err instanceof Error ? err.message : t('admin.regenerateCharactersFailed'));
    } finally {
      setRegenerating(false);
    }
  };

  const saveVoice = async (agentId: string, selection: CharacterVoiceSelection) => {
    if (!selectedCandidateId) return;
    const res = await fetch('/api/admin/curriculum/rsaf-commands/agent-voices', {
      method: 'PATCH',
      credentials: 'same-origin',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        candidateId: selectedCandidateId,
        agentId,
        voiceConfig: selection,
      }),
    });
    if (res.status === 403) {
      router.replace('/');
      return;
    }
    if (!res.ok) {
      const body = (await res.json().catch(() => ({}))) as { message?: string };
      throw new Error(body.message ?? t('admin.charactersVoiceSaveFailed'));
    }
    const body = (await res.json()) as CastView;
    if (body.stageId) invalidateWarmStageDocument(body.stageId);
    setCast(body);
  };

  if (authStatus === 'loading' || (authStatus === 'ready' && !isAdmin && loading)) {
    return (
      <div className="flex min-h-[100dvh] items-center justify-center text-slate-500">
        <Loader2 className="size-5 animate-spin" />
      </div>
    );
  }

  if (!isAdmin) return null;

  const selectedIsLive = selectedCandidateId === liveRelease?.candidateId;

  return (
    <div
      data-testid="admin-characters-page"
      className="min-h-[100dvh] w-full bg-[#f4f7fb] text-[#172033]"
    >
      <header className="border-b border-[#dce3ec] bg-white">
        <div className="mx-auto flex max-w-7xl flex-col gap-4 px-4 py-4 md:px-8 lg:flex-row lg:items-center lg:justify-between">
          <div className="flex items-center gap-4">
            <Link
              href="/admin/curriculum"
              className="inline-flex size-10 shrink-0 items-center justify-center rounded-xl border border-[#dce3ec] text-slate-500 transition hover:border-slate-300 hover:bg-slate-50 hover:text-[#172033]"
              aria-label={t('admin.backCurriculum')}
            >
              <ArrowLeft className="size-4" />
            </Link>
            <div>
              <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-[0.16em] text-[#2563eb]">
                <ShieldCheck className="size-4" />
                Ground School admin
              </div>
              <h1 className="mt-1 text-xl font-semibold tracking-tight md:text-2xl">
                {t('admin.charactersTitle')}
              </h1>
            </div>
          </div>

          <nav className="flex flex-wrap items-center gap-2" aria-label="Admin navigation">
            <Link
              href="/admin/curriculum"
              className="inline-flex h-9 items-center gap-2 rounded-lg px-3 text-sm font-medium text-slate-600 transition hover:bg-slate-100 hover:text-[#172033]"
            >
              {t('admin.curriculumLink')}
            </Link>
            <Link
              href="/admin/learners"
              className="inline-flex h-9 items-center gap-2 rounded-lg px-3 text-sm font-medium text-slate-600 transition hover:bg-slate-100 hover:text-[#172033]"
            >
              <Users className="size-4" />
              {t('admin.learnersLink')}
            </Link>
            <Link
              href="/admin/question-bank"
              className="inline-flex h-9 items-center gap-2 rounded-lg px-3 text-sm font-medium text-slate-600 transition hover:bg-slate-100 hover:text-[#172033]"
            >
              <BookOpen className="size-4" />
              {t('admin.questionBankLink')}
            </Link>
            <button
              type="button"
              onClick={() => {
                void loadOverview();
                if (selectedCandidateId) void loadCast(selectedCandidateId);
              }}
              className="inline-flex size-9 items-center justify-center rounded-lg border border-[#dce3ec] text-slate-500 transition hover:bg-slate-50 hover:text-[#172033]"
              aria-label="Refresh"
            >
              <RefreshCw className={cn('size-4', (loading || castLoading) && 'animate-spin')} />
            </button>
          </nav>
        </div>
      </header>

      <main className="mx-auto max-w-7xl px-4 py-7 md:px-8 md:py-10">
        <div className="mb-7">
          <p className="text-sm font-medium text-[#2563eb]">{t('admin.charactersEyebrow')}</p>
          <h2 className="mt-1 text-3xl font-semibold tracking-[-0.03em] text-[#172033]">
            {t('admin.charactersHeading')}
          </h2>
          <p className="mt-2 max-w-2xl text-sm leading-6 text-slate-500">
            {t('admin.charactersSubtitle')}
          </p>
        </div>

        {error ? (
          <div className="mb-5 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
            {error}
          </div>
        ) : null}

        <div className="mb-5 flex flex-wrap gap-2">
          {(['L1', 'L2', 'L3'] as const).map((level) => (
            <button
              key={level}
              type="button"
              onClick={() => setSelectedLevel(level)}
              className={cn(
                'rounded-full px-3 py-1.5 text-xs font-semibold transition',
                selectedLevel === level
                  ? 'bg-[#2563eb] text-white'
                  : 'bg-white text-slate-600 ring-1 ring-[#dce3ec] hover:bg-slate-50',
              )}
            >
              {level}
            </button>
          ))}
        </div>

        <section className="rounded-2xl border border-[#dce3ec] bg-white p-5 shadow-sm">
          <div className="flex flex-col gap-4 md:flex-row md:items-end md:justify-between">
            <div className="min-w-0 flex-1">
              <label className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                {t('admin.charactersClassroom')}
              </label>
              <select
                value={selectedCandidateId}
                onChange={(event) => setSelectedCandidateId(event.target.value)}
                className="mt-2 h-10 w-full max-w-xl rounded-xl border border-[#dce3ec] bg-white px-3 text-sm outline-none focus-visible:ring-2 focus-visible:ring-[#2563eb]"
              >
                {manageableCandidates.length === 0 ? (
                  <option value="">{t('admin.charactersNoClassrooms')}</option>
                ) : (
                  manageableCandidates.map((candidate) => (
                    <option key={candidate.id} value={candidate.id}>
                      {(candidate.outlineTitle || candidate.label || candidate.id) +
                        (candidate.id === liveRelease?.candidateId
                          ? ` (${t('admin.statusLive')})`
                          : ` (${candidate.status})`)}
                    </option>
                  ))
                )}
              </select>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {cast?.stageId ? (
                <Link
                  href={`/classroom/${encodeURIComponent(cast.stageId)}?fresh=1`}
                  className="inline-flex h-10 items-center gap-2 rounded-xl border border-[#dce3ec] px-3 text-sm font-medium text-slate-600 transition hover:bg-slate-50"
                >
                  <ExternalLink className="size-4" />
                  {t('admin.previewRegeneratedCast')}
                </Link>
              ) : null}
              <button
                type="button"
                disabled={!selectedCandidateId || regenerating}
                onClick={() => void regenerate()}
                className="inline-flex h-10 items-center gap-2 rounded-xl bg-[#2563eb] px-3 text-sm font-semibold text-white transition hover:bg-[#1d4ed8] disabled:cursor-not-allowed disabled:opacity-50"
              >
                {regenerating ? (
                  <Loader2 className="size-4 animate-spin" />
                ) : (
                  <Sparkles className="size-4" />
                )}
                {selectedIsLive
                  ? t('admin.regenerateCharactersLive')
                  : t('admin.regenerateCharacters')}
              </button>
            </div>
          </div>

          <div className="mt-6">
            {castLoading ? (
              <div className="flex items-center gap-2 py-10 text-sm text-slate-500">
                <Loader2 className="size-4 animate-spin" />
                {t('admin.charactersLoadingCast')}
              </div>
            ) : !cast || cast.agents.length === 0 ? (
              <p className="py-10 text-sm text-slate-500">{t('admin.charactersEmptyCast')}</p>
            ) : (
              <ul className="space-y-3">
                {cast.agents.map((agent) => (
                  <li
                    key={agent.id}
                    className="flex flex-col gap-3 rounded-xl border border-[#e8eef5] bg-[#f8fafc] p-4 sm:flex-row sm:items-center sm:justify-between"
                  >
                    <div className="flex min-w-0 items-start gap-3">
                      <div className="size-12 shrink-0 overflow-hidden rounded-full bg-white ring-1 ring-[#dce3ec]">
                        <AvatarDisplay src={agent.avatar} />
                      </div>
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <p className="truncate text-sm font-semibold text-[#172033]">
                            {agent.name}
                          </p>
                          <span className="rounded-full bg-white px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-slate-500 ring-1 ring-[#dce3ec]">
                            {roleLabel(agent.role, t)}
                          </span>
                        </div>
                        <p className="mt-1 line-clamp-2 text-xs leading-5 text-slate-500">
                          {agent.persona}
                        </p>
                      </div>
                    </div>
                    <CharacterVoicePicker
                      value={agent.voiceConfig ?? null}
                      providers={voiceProviders}
                      onSelect={(selection) => saveVoice(agent.id, selection)}
                    />
                  </li>
                ))}
              </ul>
            )}
          </div>
        </section>
      </main>
    </div>
  );
}

export default function AdminCharactersPage() {
  return (
    <Suspense
      fallback={
        <div className="flex min-h-[100dvh] items-center justify-center text-slate-500">
          <Loader2 className="size-5 animate-spin" />
        </div>
      }
    >
      <AdminCharactersPageInner />
    </Suspense>
  );
}

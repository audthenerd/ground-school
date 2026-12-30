'use client';

import { Suspense, useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import {
  ChevronDown,
  CircleAlert,
  ExternalLink,
  Loader2,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Volume2,
} from 'lucide-react';
import { toast } from 'sonner';

import {
  CharacterVoicePicker,
  useAdminVoiceProviders,
  type CharacterVoiceSelection,
} from '@/components/admin/character-voice-picker';
import { AdminSetupChecklist } from '@/components/admin/admin-setup-checklist';
import { LessonVoice } from '@/components/admin/lesson-voice';
import { AvatarDisplay } from '@/components/ui/avatar-display';
import { castVoices } from '@/lib/admin/cast-voices';
import { defaultVoiceFor, slotTTSModel } from '@/lib/audio/tts-selection';
import { providerName } from '@/lib/ground-school/narration-audit';
import { useModelCapabilities } from '@/lib/model-settings/use-model-settings';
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
  const { tts } = useModelCapabilities();

  const initialCandidateId = searchParams.get('candidateId')?.trim() || '';

  const [overview, setOverview] = useState<Overview | null>(null);
  const [chosenLevel, setChosenLevel] = useState<AssessmentLevel | null>(null);
  const [selectedCandidateId, setSelectedCandidateId] = useState(initialCandidateId);
  const [cast, setCast] = useState<CastView | null>(null);
  const [loading, setLoading] = useState(true);
  const [castLoading, setCastLoading] = useState(false);
  const [regenerating, setRegenerating] = useState(false);
  const [regeneratingSpeech, setRegeneratingSpeech] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [voiceRevision, setVoiceRevision] = useState(0);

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

  // Until the admin picks a level, follow the classroom the link asked for. A
  // fixed L1 start would swap an L2/L3 classroom for the L1 one below.
  const selectedLevel =
    chosenLevel ??
    overview?.candidates?.find((candidate) => candidate.id === initialCandidateId)
      ?.assessmentLevel ??
    'L1';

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

  const voices = useMemo(
    () =>
      castVoices(
        cast?.agents ?? [],
        voiceProviders,
        tts
          ? {
              providerId: tts.registryId,
              voiceId: defaultVoiceFor(tts.registryId, slotTTSModel(tts), tts.options, tts.voices),
            }
          : null,
      ),
    [cast, voiceProviders, tts],
  );
  const narrator = voices.get(cast?.agents.find((agent) => agent.role === 'teacher')?.id ?? '');
  const narratorLabel = (() => {
    if (!narrator) return null;
    const name = voiceProviders
      .find((provider) => provider.providerId === narrator.providerId)
      ?.voices.find((voice) => voice.id === narrator.voiceId)?.name;
    return `${name ?? narrator.voiceId} (${providerName(narrator.providerId)})`;
  })();

  const busy = regenerating || regeneratingSpeech;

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

  const regenerateSpeech = async () => {
    if (!selectedCandidateId || !cast?.stageId || !narratorLabel) return;
    const isLive = selectedCandidateId === liveRelease?.candidateId;
    const message = isLive
      ? t('admin.regenerateLessonAudioLiveConfirm', { voice: narratorLabel })
      : t('admin.regenerateLessonAudioConfirm', { voice: narratorLabel });
    if (!window.confirm(message)) return;

    setRegeneratingSpeech(true);
    setError(null);
    try {
      const res = await fetch('/api/admin/curriculum/rsaf-commands/regenerate-speech', {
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
        const body = (await res.json().catch(() => ({}))) as { message?: string; error?: string };
        throw new Error(body.message ?? body.error ?? t('admin.regenerateLessonAudioFailed'));
      }
      const body = (await res.json()) as {
        stageId?: string;
        generated?: number;
        failed?: number;
      };
      if (body.stageId) invalidateWarmStageDocument(body.stageId);
      const generated = body.generated ?? 0;
      const failed = body.failed ?? 0;
      const failedSuffix =
        failed > 0 ? t('admin.regenerateLessonAudioFailedSuffix', { failed: String(failed) }) : '';
      toast.success(
        t('admin.regenerateLessonAudioSuccess', {
          generated: String(generated),
          failedSuffix,
        }),
      );
    } catch (err) {
      const message = err instanceof Error ? err.message : t('admin.regenerateLessonAudioFailed');
      setError(message);
      toast.error(message);
    } finally {
      setRegeneratingSpeech(false);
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
    toast.success(t('admin.charactersVoiceSaved'));
  };

  if (authStatus === 'loading' || (authStatus === 'ready' && !isAdmin && loading)) {
    return (
      <div className="flex min-h-[100dvh] items-center justify-center text-muted-foreground">
        <Loader2 className="size-5 animate-spin" />
      </div>
    );
  }

  if (!isAdmin) return null;

  const selectedIsLive = selectedCandidateId === liveRelease?.candidateId;

  return (
    <div data-testid="admin-characters-page" className="w-full text-foreground">
      <header className="border-b border-gray-100 bg-white/80 backdrop-blur-xl dark:border-gray-800 dark:bg-slate-900/80">
        <div className="mx-auto flex max-w-7xl items-center justify-between gap-4 px-4 py-4 md:px-8">
          <div>
            <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-[0.16em] text-primary">
              <ShieldCheck className="size-4" />
              Ground School admin
            </div>
            <h1 className="mt-1 text-xl font-semibold tracking-tight md:text-2xl">
              {t('admin.charactersTitle')}
            </h1>
          </div>
          <button
            type="button"
            onClick={() => {
              void loadOverview();
              if (selectedCandidateId) void loadCast(selectedCandidateId);
            }}
            className="inline-flex size-9 items-center justify-center rounded-lg border border-border text-muted-foreground transition hover:bg-muted hover:text-foreground"
            aria-label="Refresh"
          >
            <RefreshCw className={cn('size-4', (loading || castLoading) && 'animate-spin')} />
          </button>
        </div>
      </header>

      <main className="mx-auto max-w-7xl px-4 py-7 md:px-8 md:py-10">
        <div className="mb-7">
          <p className="text-sm font-medium text-primary">{t('admin.charactersEyebrow')}</p>
          <h2 className="mt-1 text-3xl font-semibold tracking-[-0.03em] text-foreground">
            {t('admin.charactersHeading')}
          </h2>
          <p className="mt-2 max-w-2xl text-sm leading-6 text-muted-foreground">
            {t('admin.charactersSubtitle')}
          </p>
          <div className="mt-4 flex max-w-2xl gap-2.5 rounded-xl border border-amber-200/80 bg-amber-50/80 px-3.5 py-3 text-sm leading-5 text-amber-950 dark:border-amber-900/50 dark:bg-amber-950/30 dark:text-amber-100">
            <CircleAlert className="mt-0.5 size-4 shrink-0 text-amber-600 dark:text-amber-400" />
            <p>{t('admin.charactersVoiceAudioNote')}</p>
          </div>
        </div>

        {error ? (
          <div className="mb-5 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
            {error}
          </div>
        ) : null}

        <AdminSetupChecklist refreshKey={voiceRevision} />
        <LessonVoice onChange={() => setVoiceRevision((current) => current + 1)} />

        <div className="mb-5 flex flex-wrap gap-2">
          {(['L1', 'L2', 'L3'] as const).map((level) => (
            <button
              key={level}
              type="button"
              aria-pressed={selectedLevel === level}
              onClick={() => setChosenLevel(level)}
              className={cn(
                'rounded-full px-3 py-1.5 text-xs font-semibold transition',
                selectedLevel === level
                  ? 'bg-primary text-primary-foreground'
                  : 'bg-card text-foreground/80 ring-1 ring-border hover:bg-muted',
              )}
            >
              {level}
            </button>
          ))}
        </div>

        <section className="rounded-2xl border border-border bg-card p-5 shadow-sm">
          <div className="space-y-2">
            <label
              htmlFor="admin-characters-classroom"
              className="block text-xs font-semibold uppercase tracking-wide text-muted-foreground"
            >
              {t('admin.charactersClassroom')}
            </label>
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
              <div className="relative min-w-0 flex-1">
                <select
                  id="admin-characters-classroom"
                  value={selectedCandidateId}
                  onChange={(event) => setSelectedCandidateId(event.target.value)}
                  className="h-10 w-full appearance-none rounded-xl border border-border bg-card py-2 pl-3 pr-10 text-sm font-medium text-foreground outline-none transition focus:border-primary focus:ring-2 focus:ring-primary/20"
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
                <ChevronDown
                  aria-hidden
                  className="pointer-events-none absolute right-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground"
                />
              </div>

              <div className="flex shrink-0 flex-wrap items-center gap-2">
                {cast?.stageId ? (
                  <Link
                    href={`/classroom/${encodeURIComponent(cast.stageId)}?fresh=1`}
                    className="inline-flex h-10 items-center gap-2 rounded-xl border border-border px-3 text-sm font-medium text-foreground/80 transition hover:bg-muted"
                  >
                    <ExternalLink className="size-4" />
                    {t('admin.previewRegeneratedCast')}
                  </Link>
                ) : null}
                <button
                  type="button"
                  disabled={!selectedCandidateId || busy}
                  onClick={() => void regenerate()}
                  className="inline-flex h-10 items-center gap-2 rounded-xl bg-primary px-3 text-sm font-semibold text-primary-foreground transition hover:bg-primary/90 disabled:cursor-not-allowed disabled:opacity-50"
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
                <button
                  type="button"
                  data-testid="admin-regenerate-lesson-audio"
                  disabled={!selectedCandidateId || !cast?.stageId || !narratorLabel || busy}
                  onClick={() => void regenerateSpeech()}
                  className="inline-flex h-10 items-center gap-2 rounded-xl border border-border bg-card px-3 text-sm font-semibold text-foreground transition hover:bg-muted disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {regeneratingSpeech ? (
                    <Loader2 className="size-4 animate-spin" />
                  ) : (
                    <Volume2 className="size-4" />
                  )}
                  {regeneratingSpeech
                    ? t('admin.regeneratingLessonAudio')
                    : selectedIsLive
                      ? t('admin.regenerateLessonAudioLive')
                      : t('admin.regenerateLessonAudio')}
                </button>
              </div>
            </div>
          </div>

          <div className="mt-6">
            {castLoading ? (
              <div className="flex items-center gap-2 py-10 text-sm text-muted-foreground">
                <Loader2 className="size-4 animate-spin" />
                {t('admin.charactersLoadingCast')}
              </div>
            ) : !cast || cast.agents.length === 0 ? (
              <p className="py-10 text-sm text-muted-foreground">
                {t('admin.charactersEmptyCast')}
              </p>
            ) : (
              <ul className="space-y-3">
                {cast.agents.map((agent) => (
                  <li
                    key={agent.id}
                    className="flex flex-col gap-3 rounded-xl border border-border bg-muted/50 p-4 sm:flex-row sm:items-center sm:justify-between"
                  >
                    <div className="flex min-w-0 items-start gap-3">
                      <div className="size-12 shrink-0 overflow-hidden rounded-full bg-white ring-1 ring-border">
                        <AvatarDisplay src={agent.avatar} />
                      </div>
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <p className="truncate text-sm font-semibold text-foreground">
                            {agent.name}
                          </p>
                          <span className="rounded-full bg-white px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-muted-foreground ring-1 ring-border">
                            {roleLabel(agent.role, t)}
                          </span>
                        </div>
                        <p className="mt-1 line-clamp-2 text-xs leading-5 text-muted-foreground">
                          {agent.persona}
                        </p>
                      </div>
                    </div>
                    <CharacterVoicePicker
                      value={voices.get(agent.id) ?? null}
                      automatic={voices.get(agent.id)?.automatic}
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
        <div className="flex min-h-[100dvh] items-center justify-center text-muted-foreground">
          <Loader2 className="size-5 animate-spin" />
        </div>
      }
    >
      <AdminCharactersPageInner />
    </Suspense>
  );
}

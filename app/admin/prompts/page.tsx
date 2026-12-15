'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { FileText, Loader2, RefreshCw, RotateCcw, Save } from 'lucide-react';

import { ASSESSMENT_LEVELS, type AssessmentLevel } from '@/lib/ground-school/assessment-level';
import { useAuthSession } from '@/lib/hooks/use-auth-session';
import { useI18n } from '@/lib/hooks/use-i18n';
import { cn } from '@/lib/utils';

type PromptSource = 'admin' | 'fallback';

interface PromptSettingValue {
  id: string;
  text: string;
  source: PromptSource;
}

interface PromptSettingsSnapshot {
  brief: PromptSettingValue;
  requirements: Record<AssessmentLevel, PromptSettingValue>;
}

const LEVEL_LABELS: Record<AssessmentLevel, string> = {
  L1: 'L1 Immersed',
  L2: 'L2 Capable',
  L3: 'L3 Lead-Capable',
};

function sourceLabel(source: PromptSource, t: (key: string) => string): string {
  return source === 'admin'
    ? t('admin.promptSettingsSourceAdmin')
    : t('admin.promptSettingsSourceBuiltin');
}

function saveErrorMessage(error: string | undefined, t: (key: string) => string): string {
  if (error === 'missing_sortie_marker') return t('admin.promptSettingsMissingMarker');
  if (error === 'invalid_assessment_level') return t('admin.promptSettingsInvalidLevel');
  if (error === 'invalid_prompt_text') return t('admin.promptSettingsInvalid');
  return t('admin.promptSettingsSaveFailed');
}

export default function AdminPromptsPage() {
  const { t } = useI18n();
  const router = useRouter();
  const { status: authStatus, session } = useAuthSession();
  const isAdmin = session?.authenticated === true && session.isAdmin === true;

  const [settings, setSettings] = useState<PromptSettingsSnapshot | null>(null);
  const [briefDraft, setBriefDraft] = useState('');
  const [requirementDrafts, setRequirementDrafts] = useState<Record<AssessmentLevel, string>>({
    L1: '',
    L2: '',
    L3: '',
  });
  const [selectedLevel, setSelectedLevel] = useState<AssessmentLevel>('L1');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [briefSaving, setBriefSaving] = useState(false);
  const [requirementSaving, setRequirementSaving] = useState(false);
  const [briefMessage, setBriefMessage] = useState<string | null>(null);
  const [requirementMessage, setRequirementMessage] = useState<string | null>(null);

  const applySnapshot = useCallback((snapshot: PromptSettingsSnapshot) => {
    setSettings(snapshot);
    setBriefDraft(snapshot.brief.text);
    setRequirementDrafts({
      L1: snapshot.requirements.L1.text,
      L2: snapshot.requirements.L2.text,
      L3: snapshot.requirements.L3.text,
    });
  }, []);

  const load = useCallback(async () => {
    setError(null);
    try {
      const res = await fetch('/api/admin/prompt-settings', { credentials: 'same-origin' });
      if (res.status === 403) {
        router.replace('/');
        return;
      }
      if (!res.ok) throw new Error(t('admin.promptSettingsLoadFailed'));
      applySnapshot((await res.json()) as PromptSettingsSnapshot);
    } catch (err) {
      setError(err instanceof Error ? err.message : t('admin.promptSettingsLoadFailed'));
    } finally {
      setLoading(false);
    }
  }, [applySnapshot, router, t]);

  const briefDirty = settings != null && briefDraft !== settings.brief.text;
  const requirementDirty =
    settings != null &&
    requirementDrafts[selectedLevel] !== settings.requirements[selectedLevel].text;
  const anyDirty =
    briefDirty ||
    ASSESSMENT_LEVELS.some(
      (level) => settings != null && requirementDrafts[level] !== settings.requirements[level].text,
    );

  useEffect(() => {
    if (authStatus === 'ready' && isAdmin) void load();
    if (authStatus === 'ready' && !isAdmin) router.replace('/');
  }, [authStatus, isAdmin, load, router]);

  useEffect(() => {
    const onBeforeUnload = (event: BeforeUnloadEvent) => {
      if (!anyDirty) return;
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, [anyDirty]);

  const confirmDiscard = (dirty: boolean): boolean => {
    if (!dirty) return true;
    return window.confirm(t('admin.promptSettingsUnsaved'));
  };

  const savePrompt = async (promptId: string, text: string): Promise<PromptSettingValue> => {
    const res = await fetch('/api/admin/prompt-settings', {
      method: 'PUT',
      credentials: 'same-origin',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ promptId, text }),
    });
    if (res.status === 403) {
      router.replace('/');
      throw new Error(t('admin.forbidden'));
    }
    const body = (await res.json().catch(() => ({}))) as PromptSettingValue & { error?: string };
    if (!res.ok) throw new Error(saveErrorMessage(body.error, t));
    return body;
  };

  const resetPrompt = async (promptId: string): Promise<PromptSettingValue> => {
    const res = await fetch('/api/admin/prompt-settings', {
      method: 'PUT',
      credentials: 'same-origin',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ promptId, reset: true }),
    });
    if (res.status === 403) {
      router.replace('/');
      throw new Error(t('admin.forbidden'));
    }
    const body = (await res.json().catch(() => ({}))) as PromptSettingValue & { error?: string };
    if (!res.ok) throw new Error(t('admin.promptSettingsSaveFailed'));
    return body;
  };

  const saveBrief = async () => {
    setBriefSaving(true);
    setBriefMessage(null);
    try {
      const saved = await savePrompt(settings?.brief.id ?? 'generation-system-brief', briefDraft);
      setSettings((current) => (current ? { ...current, brief: saved } : current));
      setBriefDraft(saved.text);
      setBriefMessage(t('admin.promptSettingsSaved'));
    } catch (err) {
      setBriefMessage(err instanceof Error ? err.message : t('admin.promptSettingsSaveFailed'));
    } finally {
      setBriefSaving(false);
    }
  };

  const resetBrief = async () => {
    if (!window.confirm(t('admin.promptSettingsResetConfirm'))) return;
    setBriefSaving(true);
    setBriefMessage(null);
    try {
      const saved = await resetPrompt(settings?.brief.id ?? 'generation-system-brief');
      setSettings((current) => (current ? { ...current, brief: saved } : current));
      setBriefDraft(saved.text);
      setBriefMessage(t('admin.promptSettingsSaved'));
    } catch (err) {
      setBriefMessage(err instanceof Error ? err.message : t('admin.promptSettingsSaveFailed'));
    } finally {
      setBriefSaving(false);
    }
  };

  const saveRequirement = async () => {
    const current = settings?.requirements[selectedLevel];
    if (!current) return;
    setRequirementSaving(true);
    setRequirementMessage(null);
    try {
      const saved = await savePrompt(current.id, requirementDrafts[selectedLevel]);
      setSettings((prev) =>
        prev ? { ...prev, requirements: { ...prev.requirements, [selectedLevel]: saved } } : prev,
      );
      setRequirementDrafts((prev) => ({ ...prev, [selectedLevel]: saved.text }));
      setRequirementMessage(t('admin.promptSettingsSaved'));
    } catch (err) {
      setRequirementMessage(
        err instanceof Error ? err.message : t('admin.promptSettingsSaveFailed'),
      );
    } finally {
      setRequirementSaving(false);
    }
  };

  const resetRequirement = async () => {
    const current = settings?.requirements[selectedLevel];
    if (!current) return;
    if (!window.confirm(t('admin.promptSettingsResetConfirm'))) return;
    setRequirementSaving(true);
    setRequirementMessage(null);
    try {
      const saved = await resetPrompt(current.id);
      setSettings((prev) =>
        prev ? { ...prev, requirements: { ...prev.requirements, [selectedLevel]: saved } } : prev,
      );
      setRequirementDrafts((prev) => ({ ...prev, [selectedLevel]: saved.text }));
      setRequirementMessage(t('admin.promptSettingsSaved'));
    } catch (err) {
      setRequirementMessage(
        err instanceof Error ? err.message : t('admin.promptSettingsSaveFailed'),
      );
    } finally {
      setRequirementSaving(false);
    }
  };

  const briefSource = settings?.brief.source ?? 'fallback';
  const requirementSource = settings?.requirements[selectedLevel].source ?? 'fallback';

  const levelDirty = useMemo(
    () =>
      ASSESSMENT_LEVELS.reduce(
        (acc, level) => {
          acc[level] =
            settings != null && requirementDrafts[level] !== settings.requirements[level].text;
          return acc;
        },
        { L1: false, L2: false, L3: false } as Record<AssessmentLevel, boolean>,
      ),
    [requirementDrafts, settings],
  );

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
      data-testid="admin-prompts-page"
      className="w-full text-foreground px-4 py-8 md:px-8 max-w-6xl mx-auto"
    >
      <div className="flex items-center justify-between gap-4 mb-6">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight flex items-center gap-2">
            <FileText className="size-6 text-primary" />
            {t('admin.promptSettingsTitle')}
          </h1>
          <p className="mt-1 text-sm text-muted-foreground">{t('admin.promptSettingsSubtitle')}</p>
        </div>
        <button
          type="button"
          onClick={() => {
            if (!confirmDiscard(anyDirty)) return;
            setLoading(true);
            void load();
          }}
          className="p-2 rounded-lg border border-border text-muted-foreground hover:bg-muted"
          aria-label="Refresh"
        >
          <RefreshCw className="size-4" />
        </button>
      </div>

      {error ? <p className="mb-4 text-sm text-destructive">{error}</p> : null}

      {loading || !settings ? (
        <div className="flex items-center gap-2 text-sm text-muted-foreground">
          <Loader2 className="size-4 animate-spin" />
          {t('common.loading')}
        </div>
      ) : (
        <div className="grid gap-6">
          <section className="rounded-xl border border-border bg-card p-4 md:p-5">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <h2 className="text-base font-semibold">{t('admin.promptSettingsBriefTitle')}</h2>
                <p className="mt-1 text-sm text-muted-foreground">
                  {t('admin.promptSettingsBriefHint')}
                </p>
              </div>
              <span
                data-testid="admin-prompt-brief-source"
                className={cn(
                  'rounded-full px-2.5 py-1 text-xs font-medium',
                  briefSource === 'admin'
                    ? 'bg-primary/10 text-primary'
                    : 'bg-muted text-muted-foreground',
                )}
              >
                {sourceLabel(briefSource, t)}
              </span>
            </div>
            <textarea
              data-testid="admin-prompt-brief"
              value={briefDraft}
              onChange={(event) => setBriefDraft(event.target.value)}
              rows={18}
              className="mt-4 w-full rounded-lg border border-border bg-background px-3 py-2 font-mono text-xs leading-5 text-foreground outline-none focus:border-primary focus:ring-2 focus:ring-primary/20"
            />
            <div className="mt-3 flex flex-wrap items-center gap-2">
              <button
                type="button"
                data-testid="admin-prompt-brief-save"
                onClick={() => void saveBrief()}
                disabled={briefSaving || !briefDirty}
                className="inline-flex h-10 items-center gap-2 rounded-lg bg-primary px-4 text-sm font-semibold text-primary-foreground disabled:cursor-not-allowed disabled:opacity-50"
              >
                {briefSaving ? (
                  <Loader2 className="size-4 animate-spin" />
                ) : (
                  <Save className="size-4" />
                )}
                {briefSaving ? t('admin.promptSettingsSaving') : t('admin.promptSettingsSave')}
              </button>
              <button
                type="button"
                data-testid="admin-prompt-brief-reset"
                onClick={() => void resetBrief()}
                disabled={briefSaving}
                className="inline-flex h-10 items-center gap-2 rounded-lg border border-border px-4 text-sm font-medium hover:bg-muted disabled:cursor-not-allowed disabled:opacity-50"
              >
                <RotateCcw className="size-4" />
                {t('admin.promptSettingsReset')}
              </button>
              {briefMessage ? (
                <p className="text-sm text-muted-foreground">{briefMessage}</p>
              ) : null}
            </div>
          </section>

          <section className="rounded-xl border border-border bg-card p-4 md:p-5">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <h2 className="text-base font-semibold">
                  {t('admin.promptSettingsRequirementTitle')}
                </h2>
                <p className="mt-1 text-sm text-muted-foreground">
                  {t('admin.promptSettingsRequirementHint')}
                </p>
              </div>
              <span
                data-testid="admin-prompt-requirement-source"
                className={cn(
                  'rounded-full px-2.5 py-1 text-xs font-medium',
                  requirementSource === 'admin'
                    ? 'bg-primary/10 text-primary'
                    : 'bg-muted text-muted-foreground',
                )}
              >
                {sourceLabel(requirementSource, t)}
              </span>
            </div>
            <div className="mt-4 flex flex-wrap gap-2">
              {ASSESSMENT_LEVELS.map((level) => (
                <button
                  key={level}
                  type="button"
                  data-testid={`admin-prompt-level-${level}`}
                  onClick={() => {
                    if (level === selectedLevel) return;
                    if (!confirmDiscard(requirementDirty)) return;
                    if (requirementDirty && settings) {
                      setRequirementDrafts((prev) => ({
                        ...prev,
                        [selectedLevel]: settings.requirements[selectedLevel].text,
                      }));
                    }
                    setSelectedLevel(level);
                    setRequirementMessage(null);
                  }}
                  className={cn(
                    'rounded-lg border px-3 py-1.5 text-sm font-medium',
                    selectedLevel === level
                      ? 'border-primary bg-primary/10 text-primary'
                      : 'border-border text-muted-foreground hover:bg-muted',
                  )}
                >
                  {LEVEL_LABELS[level]}
                  {levelDirty[level] ? ' *' : ''}
                </button>
              ))}
            </div>
            <textarea
              data-testid="admin-prompt-requirement"
              value={requirementDrafts[selectedLevel]}
              onChange={(event) =>
                setRequirementDrafts((prev) => ({ ...prev, [selectedLevel]: event.target.value }))
              }
              rows={16}
              className="mt-4 w-full rounded-lg border border-border bg-background px-3 py-2 font-mono text-xs leading-5 text-foreground outline-none focus:border-primary focus:ring-2 focus:ring-primary/20"
            />
            <div className="mt-3 flex flex-wrap items-center gap-2">
              <button
                type="button"
                data-testid="admin-prompt-requirement-save"
                onClick={() => void saveRequirement()}
                disabled={requirementSaving || !requirementDirty}
                className="inline-flex h-10 items-center gap-2 rounded-lg bg-primary px-4 text-sm font-semibold text-primary-foreground disabled:cursor-not-allowed disabled:opacity-50"
              >
                {requirementSaving ? (
                  <Loader2 className="size-4 animate-spin" />
                ) : (
                  <Save className="size-4" />
                )}
                {requirementSaving
                  ? t('admin.promptSettingsSaving')
                  : t('admin.promptSettingsSave')}
              </button>
              <button
                type="button"
                data-testid="admin-prompt-requirement-reset"
                onClick={() => void resetRequirement()}
                disabled={requirementSaving}
                className="inline-flex h-10 items-center gap-2 rounded-lg border border-border px-4 text-sm font-medium hover:bg-muted disabled:cursor-not-allowed disabled:opacity-50"
              >
                <RotateCcw className="size-4" />
                {t('admin.promptSettingsReset')}
              </button>
              {requirementMessage ? (
                <p className="text-sm text-muted-foreground">{requirementMessage}</p>
              ) : null}
            </div>
          </section>
        </div>
      )}
    </div>
  );
}

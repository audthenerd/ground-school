'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { CircleAlert, Loader2, Volume2, Wrench } from 'lucide-react';

import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import {
  describeRepairProgress,
  type CandidateIssue,
  type CandidateRepairJob,
  type CandidateRepairKind,
} from '@/lib/ground-school/candidate-issues';

export interface CandidateModelOption {
  id: string;
  label: string;
}

export interface CandidateIssueReport {
  issues: CandidateIssue[];
  narrationLines: number;
  voicedLines: number;
}

function candidateUrl(id: string, path: string) {
  return `/api/admin/curriculum/rsaf-commands/candidates/${encodeURIComponent(id)}/${path}`;
}

/** Issue reports and repair jobs of the finished candidates on the page. */
export function useCandidateIssues(candidateIds: readonly string[]) {
  const [reports, setReports] = useState<Record<string, CandidateIssueReport>>({});
  const [repairs, setRepairs] = useState<Record<string, CandidateRepairJob>>({});
  const [starting, setStarting] = useState<Record<string, CandidateRepairKind>>({});
  const [startErrors, setStartErrors] = useState<
    Record<string, { kind: CandidateRepairKind; message: string }>
  >({});
  const requested = useRef(new Map<string, Promise<CandidateIssueReport | null>>());

  const load = useCallback((id: string) => {
    const request = (async () => {
      try {
        const res = await fetch(candidateUrl(id, 'issues'), { credentials: 'same-origin' });
        if (!res.ok) return null;
        const body = (await res.json()) as CandidateIssueReport & {
          repair?: CandidateRepairJob | null;
        };
        if (!Array.isArray(body.issues)) return null;
        const report: CandidateIssueReport = {
          issues: body.issues,
          narrationLines: body.narrationLines ?? 0,
          voicedLines: body.voicedLines ?? 0,
        };
        setReports((prev) => ({ ...prev, [id]: report }));
        setRepairs((prev) => {
          const next = { ...prev };
          if (body.repair) next[id] = body.repair;
          else delete next[id];
          return next;
        });
        return report;
      } catch {
        return null;
      }
    })();
    requested.current.set(id, request);
    return request;
  }, []);

  const key = candidateIds.join('\n');
  useEffect(() => {
    for (const id of key ? key.split('\n') : []) {
      if (!requested.current.has(id)) void load(id);
    }
  }, [key, load]);

  const running = Object.entries(repairs)
    .filter(([, job]) => job.status === 'running')
    .map(([id]) => id)
    .join('\n');
  useEffect(() => {
    if (!running) return;
    let stopped = false;
    const finished = new Set<string>();
    const poll = async () => {
      for (const id of running.split('\n')) {
        if (stopped || finished.has(id)) continue;
        try {
          const res = await fetch(candidateUrl(id, 'repairs'), { credentials: 'same-origin' });
          if (!res.ok || stopped) continue;
          const { repair } = (await res.json()) as { repair: CandidateRepairJob | null };
          if (repair?.status === 'running') {
            setRepairs((prev) => ({ ...prev, [id]: repair }));
            continue;
          }
          finished.add(id);
          if (!(await load(id))) {
            setRepairs((prev) => {
              const next = { ...prev };
              if (repair) next[id] = repair;
              else delete next[id];
              return next;
            });
          }
        } catch {
          // The next poll tries again.
        }
      }
    };
    const timer = setInterval(() => void poll(), 2000);
    return () => {
      stopped = true;
      clearInterval(timer);
    };
  }, [running, load]);

  const start = useCallback(
    async (id: string, kind: CandidateRepairKind, options: { model?: string; live?: boolean }) => {
      if (
        options.live &&
        !window.confirm(
          'This classroom is live. Learners will see the repair as it is saved. Continue?',
        )
      ) {
        return;
      }
      setStartErrors((prev) => {
        const next = { ...prev };
        delete next[id];
        return next;
      });
      setStarting((prev) => ({ ...prev, [id]: kind }));
      try {
        const res = await fetch(candidateUrl(id, 'repairs'), {
          method: 'POST',
          credentials: 'same-origin',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            kind,
            ...(options.model ? { model: options.model } : {}),
            ...(options.live ? { confirmLive: true } : {}),
          }),
        });
        const body = (await res.json().catch(() => ({}))) as {
          repair?: CandidateRepairJob;
          message?: string;
          error?: string;
        };
        if (body.error === 'busy') {
          await load(id);
          return;
        }
        if (!res.ok || !body.repair) throw new Error(body.message ?? 'Could not start the repair');
        const job = body.repair;
        setRepairs((prev) => ({ ...prev, [id]: job }));
        if (job.status !== 'running') await load(id);
      } catch (error) {
        setStartErrors((prev) => ({
          ...prev,
          [id]: { kind, message: error instanceof Error ? error.message : String(error) },
        }));
      } finally {
        setStarting((prev) => {
          const next = { ...prev };
          delete next[id];
          return next;
        });
      }
    },
    [load],
  );

  const isRepairing = (id: string) => !!starting[id] || repairs[id]?.status === 'running';
  const reportFor = async (id: string) =>
    reports[id] ?? (await (requested.current.get(id) ?? load(id)));

  return { reports, repairs, starting, startErrors, start, isRepairing, reportFor };
}

export function ModelPicker({
  models,
  current,
  actionLabel,
  disabled,
  onPick,
  testId,
}: {
  models: readonly CandidateModelOption[];
  current?: string | null;
  actionLabel: string;
  disabled?: boolean;
  onPick: (model: string) => void;
  testId?: string;
}) {
  const others = models.filter((model) => model.id !== current);
  const [selected, setSelected] = useState(others[0]?.id ?? '');
  if (!others.length) return null;
  const value = others.some((model) => model.id === selected) ? selected : others[0]!.id;
  return (
    <div className="mt-2 flex flex-wrap items-center gap-2" data-testid={testId}>
      <select
        aria-label="Another model"
        value={value}
        onChange={(event) => setSelected(event.target.value)}
        disabled={disabled}
        className="h-8 min-w-0 max-w-full flex-1 rounded-md border border-border bg-card px-2 text-xs text-foreground outline-none focus:border-primary"
      >
        {others.map((model) => (
          <option key={model.id} value={model.id}>
            {model.label}
          </option>
        ))}
      </select>
      <button
        type="button"
        onClick={() => onPick(value)}
        disabled={disabled}
        className="inline-flex h-8 items-center rounded-md bg-primary px-3 text-xs font-semibold text-primary-foreground transition hover:bg-primary/90 disabled:opacity-50"
      >
        {actionLabel}
      </button>
    </div>
  );
}

function slideTitles(issue: CandidateIssue): string {
  return issue.slides
    .map(({ slide, title }) => (title ? `${slide}. ${title}` : `${slide}`))
    .join('\n');
}

export function CandidateIssues({
  candidateId,
  state,
  models,
  model,
  live,
  disabled,
}: {
  candidateId: string;
  state: ReturnType<typeof useCandidateIssues>;
  models: readonly CandidateModelOption[];
  model?: string | null;
  live: boolean;
  disabled?: boolean;
}) {
  const report = state.reports[candidateId];
  if (!report) return null;
  const job = state.repairs[candidateId];
  const startingKind = state.starting[candidateId];
  const startError = state.startErrors[candidateId];
  const busy = state.isRepairing(candidateId);

  const failure =
    startError ??
    (job?.status === 'failed'
      ? { kind: job.kind, message: job.error ?? 'The repair failed.' }
      : null);
  const orphan =
    failure && !busy && !report.issues.some((issue) => issue.fix?.action === failure.kind) ? (
      <p className="mt-2 max-w-2xl break-words text-xs text-red-700 dark:text-red-400" role="alert">
        {failure.message}
      </p>
    ) : null;

  if (!report.issues.length) {
    if (orphan) return orphan;
    return report.narrationLines > 0 ? (
      <p
        data-testid={`admin-candidate-narration-${candidateId}`}
        className="mt-2 flex items-start gap-1.5 text-xs text-muted-foreground"
      >
        <Volume2 className="mt-px size-3.5 shrink-0" />
        <span>All {report.narrationLines} narration lines have audio</span>
      </p>
    ) : null;
  }

  return (
    <>
      {orphan}
      <ul
        className="mt-3 max-w-2xl divide-y divide-amber-200/70 rounded-xl border border-amber-200 bg-amber-50/60 dark:border-amber-900 dark:bg-amber-950/20"
        data-testid={`admin-candidate-issues-${candidateId}`}
        aria-label="Open issues"
      >
        {report.issues.map((issue) => {
          const fix = issue.fix;
          const active =
            !!fix &&
            (startingKind === fix.action || (job?.status === 'running' && job.kind === fix.action));
          const error = fix && !busy && failure?.kind === fix.action ? failure.message : null;
          const retryWithModel = fix?.action === 'narration-script' || fix?.action === 'flashcards';
          return (
            <li
              key={issue.kind}
              className="px-3.5 py-3"
              data-testid={`admin-candidate-issue-${issue.kind}`}
            >
              <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
                <div className="flex min-w-0 gap-2">
                  <CircleAlert className="mt-0.5 size-4 shrink-0 text-amber-600" />
                  <div className="min-w-0">
                    <p className="text-sm font-medium text-foreground">{issue.title}</p>
                    {issue.where ? (
                      <p
                        className="mt-0.5 text-xs font-medium text-foreground/70"
                        title={slideTitles(issue)}
                      >
                        {issue.where}
                      </p>
                    ) : null}
                    <p className="mt-0.5 text-xs text-muted-foreground">{issue.effect}</p>
                    {issue.detail ? (
                      <p className="mt-0.5 break-words text-xs text-muted-foreground">
                        {issue.detail}
                      </p>
                    ) : null}
                  </div>
                </div>
                {fix ? (
                  <button
                    type="button"
                    data-testid={`admin-candidate-fix-${fix.action}`}
                    disabled={busy || disabled}
                    onClick={() => void state.start(candidateId, fix.action, { live })}
                    className="inline-flex h-8 shrink-0 items-center gap-1.5 self-start whitespace-nowrap rounded-md border border-border bg-card px-3 text-xs font-semibold text-foreground transition hover:bg-muted disabled:opacity-60"
                  >
                    {active ? (
                      <Loader2 className="size-3.5 animate-spin" />
                    ) : (
                      <Wrench className="size-3.5" />
                    )}
                    <span className="tabular-nums" aria-live={active ? 'polite' : undefined}>
                      {active
                        ? describeRepairProgress(
                            job?.status === 'running' && job.kind === fix.action
                              ? job
                              : { kind: fix.action, done: 0, total: 0 },
                          )
                        : fix.label}
                    </span>
                  </button>
                ) : null}
              </div>
              {error && fix ? (
                <div className="mt-2 pl-6">
                  <p className="break-words text-xs text-red-700 dark:text-red-400" role="alert">
                    {error}
                  </p>
                  {retryWithModel ? (
                    <ModelPicker
                      models={models}
                      current={job?.kind === fix.action ? (job.model ?? model) : model}
                      actionLabel="Retry with this model"
                      disabled={disabled}
                      onPick={(picked) =>
                        void state.start(candidateId, fix.action, { live, model: picked })
                      }
                    />
                  ) : null}
                </div>
              ) : null}
            </li>
          );
        })}
      </ul>
    </>
  );
}

export function ApproveWithIssuesDialog({
  issues,
  level,
  onClose,
  onFixFirst,
  onApprove,
}: {
  issues: readonly CandidateIssue[] | null;
  level: string;
  onClose: () => void;
  onFixFirst: () => void;
  onApprove: () => void;
}) {
  return (
    <AlertDialog open={!!issues} onOpenChange={(open) => !open && onClose()}>
      <AlertDialogContent data-testid="admin-approve-issues-dialog">
        <AlertDialogHeader>
          <AlertDialogTitle>Approve with open issues?</AlertDialogTitle>
          <AlertDialogDescription>
            This classroom will become the shared {level} version for all students at this level.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <ul className="max-h-72 space-y-3 overflow-y-auto text-sm">
          {(issues ?? []).map((issue) => (
            <li key={issue.kind} className="rounded-lg bg-muted/60 px-3 py-2">
              <p className="font-medium">{issue.title}</p>
              {issue.where ? <p className="text-xs text-foreground/70">{issue.where}</p> : null}
              <p className="mt-0.5 text-xs text-muted-foreground">{issue.effect}</p>
            </li>
          ))}
        </ul>
        <AlertDialogFooter>
          <AlertDialogCancel onClick={onFixFirst}>Fix first</AlertDialogCancel>
          <AlertDialogAction data-testid="admin-approve-anyway" onClick={onApprove}>
            Approve anyway
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

'use client';

import { useState } from 'react';
import { CircleAlert, Loader2, RefreshCw, SkipForward, Sparkles } from 'lucide-react';

import { ModelPicker, type CandidateModelOption } from '@/components/admin/candidate-issues';
import {
  describeCandidateFailure,
  type CandidateFailureInput,
} from '@/lib/ground-school/candidate-issues';
import { cn } from '@/lib/utils';

export interface ResumeOptions {
  model?: string;
  skipScene?: number;
}

function buttonClass(primary: boolean) {
  return cn(
    'inline-flex h-8 items-center gap-1.5 rounded-md px-3 text-xs font-semibold transition disabled:opacity-50',
    primary
      ? 'bg-primary text-primary-foreground hover:bg-primary/90'
      : 'border border-border bg-card text-foreground hover:bg-muted',
  );
}

export function CandidateFailure({
  candidateId,
  failure,
  models,
  model,
  resuming,
  disabled,
  resumable,
  onResume,
}: {
  candidateId: string;
  failure: CandidateFailureInput;
  models: readonly CandidateModelOption[];
  model?: string | null;
  resuming: boolean;
  disabled?: boolean;
  resumable: boolean;
  onResume: (options?: ResumeOptions) => void;
}) {
  const [picking, setPicking] = useState(false);
  const described = describeCandidateFailure(failure);
  const canSwitch = models.some((option) => option.id !== model);
  const preferOther = canSwitch && described.preferOtherModel;
  const scene = failure.failedScene;

  const retry = (
    <button
      key="retry"
      type="button"
      data-testid={`admin-resume-candidate-${candidateId}`}
      disabled={disabled || resuming}
      onClick={() => onResume()}
      className={buttonClass(!preferOther)}
    >
      {resuming ? (
        <Loader2 className="size-3.5 animate-spin" />
      ) : (
        <RefreshCw className="size-3.5" />
      )}
      {resuming ? 'Resuming…' : 'Try again'}
    </button>
  );
  const other = canSwitch ? (
    <button
      key="other"
      type="button"
      data-testid={`admin-resume-other-model-${candidateId}`}
      aria-expanded={picking}
      disabled={disabled || resuming}
      onClick={() => setPicking((open) => !open)}
      className={buttonClass(preferOther)}
    >
      <Sparkles className="size-3.5" />
      Retry with another model
    </button>
  ) : null;

  return (
    <div
      className="mt-3 max-w-2xl rounded-xl border border-red-200 bg-red-50/60 px-3.5 py-3 dark:border-red-900 dark:bg-red-950/20"
      data-testid={`admin-candidate-failure-${candidateId}`}
    >
      <div className="flex gap-2">
        <CircleAlert className="mt-0.5 size-4 shrink-0 text-red-600" />
        <div className="min-w-0">
          <p className="break-words text-sm font-medium text-foreground">{described.headline}</p>
          <p className="mt-0.5 text-xs text-muted-foreground">
            {described.explanation} {described.saved}
          </p>
          {model ? (
            <p className="mt-0.5 break-all text-xs text-muted-foreground">
              Model: {models.find((option) => option.id === model)?.label ?? model}
            </p>
          ) : null}
        </div>
      </div>
      {resumable ? (
        <div className="mt-3">
          <div className="flex flex-wrap gap-2">
            {preferOther ? [other, retry] : [retry, other]}
            {described.canSkip && scene ? (
              <button
                type="button"
                data-testid={`admin-skip-scene-${candidateId}`}
                disabled={disabled || resuming}
                onClick={() => onResume({ skipScene: scene.index })}
                className={buttonClass(false)}
              >
                <SkipForward className="size-3.5" />
                Skip this {scene.type === 'interactive' ? 'activity' : 'slide'} and continue
              </button>
            ) : null}
          </div>
          {picking ? (
            <ModelPicker
              models={models}
              current={model}
              actionLabel="Retry with this model"
              disabled={disabled || resuming}
              onPick={(picked) => onResume({ model: picked })}
              testId={`admin-resume-model-picker-${candidateId}`}
            />
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

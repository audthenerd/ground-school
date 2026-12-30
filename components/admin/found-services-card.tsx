'use client';

import { useMemo, useState } from 'react';
import { CircleAlert, CircleCheck, Loader2 } from 'lucide-react';

import {
  canTest,
  errorText,
  primaryButton,
  secondaryButton,
  testSavedProvider,
} from '@/components/settings/managed-model-fields';
import { setupChecks, type SetupCheck } from '@/lib/admin/setup';
import type { SharedModelConfigView, SharedProviderView } from '@/lib/model-settings/managed';
import type { SpeechServiceStatus } from '@/lib/server/speech-service';

type Result =
  | { state: 'testing' }
  | { state: 'ok' | 'untested'; text: string }
  | { state: 'failed'; text: string };

async function speechServiceIsOff(): Promise<boolean> {
  try {
    const response = await fetch('/api/admin/speech-service', { cache: 'no-store' });
    if (!response.ok) return false;
    const { state } = (await response.json()) as SpeechServiceStatus;
    return state === 'stopped' || state === 'starting';
  } catch {
    return false;
  }
}

async function runCheck(check: SetupCheck, provider?: SharedProviderView): Promise<Result> {
  if (!canTest(check.capability)) return { state: 'untested', text: 'Can’t be tested here' };
  // The self-hosted voice may be off until a lesson needs it; that is no fault.
  if (provider?.speechService && (await speechServiceIsOff())) {
    return { state: 'untested', text: 'Voice is off. It starts when you generate a lesson.' };
  }
  try {
    await testSavedProvider(check.capability, check.provider, check.model, { silent: true });
    return { state: 'ok', text: 'Works' };
  } catch (error) {
    return { state: 'failed', text: errorText(error) };
  }
}

/** A name an admin recognises; generic connections go by the name they were given. */
function serviceName(provider: SharedProviderView): string {
  if (provider.speechService) return 'Kokoro voice';
  if (provider.operatorManaged || provider.preset === 'openai-compatible') {
    return provider.id.charAt(0).toUpperCase() + provider.id.slice(1);
  }
  return provider.presetName;
}

const listFormat = new Intl.ListFormat('en', { type: 'conjunction' });

/**
 * The AI services the server's files already configure, offered in one step:
 * test every model in use, then take them over.
 */
export function FoundServicesCard({
  view,
  busy,
  onUse,
}: {
  view: SharedModelConfigView;
  busy: boolean;
  onUse: () => Promise<boolean>;
}) {
  const checks = useMemo(() => setupChecks(view), [view]);
  const [results, setResults] = useState<Result[] | null>(null);
  const testing = results?.some((result) => result.state === 'testing') ?? false;
  const failed = results?.filter((result) => result.state === 'failed').length ?? 0;
  const names = [...new Set(view.providers.map(serviceName))];

  const start = async () => {
    setResults(checks.map(() => ({ state: 'testing' })));
    const finished = await Promise.all(
      checks.map(async (check, index) => {
        const provider = view.providers.find((entry) => entry.id === check.provider);
        const result = await runCheck(check, provider);
        setResults((current) => current?.map((old, at) => (at === index ? result : old)) ?? null);
        return result;
      }),
    );
    if (finished.every((result) => result.state !== 'failed')) await onUse();
  };

  return (
    <section
      data-testid="found-services"
      className="rounded-xl border border-primary/40 bg-card p-4 md:p-5"
    >
      <h2 className="text-base font-semibold">We found {listFormat.format(names)}. Use these?</h2>
      <p className="mt-1 text-sm text-muted-foreground">
        They are already set up on this server. We’ll test them first, then save them here. After
        that, you add, change or remove AI services on this page, not in the server’s files.
      </p>

      <ul className="mt-3 divide-y divide-border" aria-live="polite">
        {checks.map((check, index) => {
          const result = results?.[index];
          const provider = view.providers.find((entry) => entry.id === check.provider);
          return (
            <li
              key={`${check.capability} ${check.provider} ${check.model ?? ''}`}
              className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm"
            >
              <span className="min-w-0">
                <span className="font-medium">
                  {provider ? serviceName(provider) : check.provider}
                </span>{' '}
                {check.model && (
                  <span className="break-all text-muted-foreground">{check.model}</span>
                )}
              </span>
              {result && (
                <span
                  className={`inline-flex items-center gap-1.5 ${
                    result.state === 'failed' ? 'text-destructive' : 'text-muted-foreground'
                  }`}
                >
                  {result.state === 'testing' && <Loader2 className="size-4 animate-spin" />}
                  {result.state === 'ok' && <CircleCheck className="size-4 text-emerald-600" />}
                  {result.state === 'failed' && <CircleAlert className="size-4" />}
                  {result.state === 'testing' ? 'Testing…' : result.text}
                </span>
              )}
            </li>
          );
        })}
      </ul>

      {failed > 0 && !testing && (
        <p role="alert" className="mt-2 text-sm">
          {failed === 1 ? 'One test' : `${failed} tests`} failed, so nothing is saved yet. Try
          again, or use them anyway and fix the rest on this page.
        </p>
      )}

      <div className="mt-4 flex flex-wrap gap-2">
        <button
          type="button"
          data-testid="use-found-services"
          className={primaryButton}
          disabled={busy || testing}
          onClick={() => void start()}
        >
          {(busy || testing) && <Loader2 className="size-4 animate-spin" />}
          {testing ? 'Testing…' : failed ? 'Test again' : 'Test and use these'}
        </button>
        {failed > 0 && !testing && (
          <button
            type="button"
            data-testid="use-found-services-anyway"
            className={secondaryButton}
            disabled={busy}
            onClick={() => void onUse()}
          >
            Use them anyway
          </button>
        )}
      </div>
    </section>
  );
}

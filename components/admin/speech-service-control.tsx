'use client';

import { useCallback, useEffect, useState } from 'react';
import { Loader2, Volume2 } from 'lucide-react';

import type { SpeechServiceState, SpeechServiceStatus } from '@/lib/server/speech-service';
import { cn } from '@/lib/utils';

const ENDPOINT = '/api/admin/speech-service';

const COPY: Record<Exclude<SpeechServiceState, 'unconfigured'>, { label: string; help: string }> = {
  stopped: {
    label: 'Voice is off',
    help: 'It starts by itself when you generate a classroom. You can also start it now.',
  },
  starting: { label: 'Voice is starting', help: 'This usually takes less than a minute.' },
  running: {
    label: 'Voice is on',
    help: 'New classrooms will be narrated. If you stop it, it starts again when needed.',
  },
  failed: { label: 'Voice did not start', help: 'Try again, or check the server log.' },
};

async function request(method: 'GET' | 'POST' | 'DELETE'): Promise<SpeechServiceStatus | null> {
  try {
    const res = await fetch(ENDPOINT, { method, credentials: 'same-origin' });
    return res.ok ? ((await res.json()) as SpeechServiceStatus) : null;
  } catch {
    return null;
  }
}

/** Whether the self-hosted narration voice is running, with a button to start or stop it. */
export function SpeechServiceControl() {
  const [status, setStatus] = useState<SpeechServiceStatus | null>(null);
  const [pending, setPending] = useState<'start' | 'stop' | null>(null);
  const [stopFailed, setStopFailed] = useState(false);

  const refresh = useCallback(() => {
    void request('GET').then((next) => {
      if (next) setStatus(next);
    });
  }, []);

  const state = status?.state;
  useEffect(refresh, [refresh]);
  useEffect(() => {
    if (state === 'unconfigured') return;
    const timer = setInterval(refresh, state === 'starting' ? 2000 : 15_000);
    return () => clearInterval(timer);
  }, [refresh, state]);

  if (!status || status.state === 'unconfigured') return null;

  const start = async () => {
    setPending('start');
    setStopFailed(false);
    setStatus((await request('POST')) ?? { state: 'failed', canStart: true });
    setPending(null);
  };
  const stop = async () => {
    setPending('stop');
    setStopFailed(false);
    const next = await request('DELETE');
    if (next) setStatus(next);
    setStopFailed(!next || next.state === 'running');
    setPending(null);
  };
  const copy = COPY[status.state];
  const stopping = pending === 'stop';
  const starting = pending === 'start' || status.state === 'starting';

  return (
    <section
      data-testid="admin-speech-service"
      className="mb-6 flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-border bg-card p-5"
    >
      <div className="flex items-start gap-3" role="status">
        <Volume2 className="mt-0.5 size-4 shrink-0 text-primary" />
        <div>
          <div className="flex items-center gap-2 text-sm font-semibold text-foreground">
            {copy.label}
            <span
              className={cn(
                'size-2 rounded-full',
                status.state === 'running' && 'bg-emerald-500',
                status.state === 'starting' && 'bg-amber-500',
                status.state === 'failed' && 'bg-red-500',
                status.state === 'stopped' && 'bg-muted-foreground/40',
              )}
            />
          </div>
          <p className="mt-1 text-sm text-muted-foreground">
            {status.state === 'stopped' && !status.canStart
              ? 'It can’t be started from here. Ask whoever runs the server to start it.'
              : stopFailed && status.state === 'running'
                ? 'The voice is still on. A classroom may be using it. Try again in a moment.'
                : copy.help}
          </p>
        </div>
      </div>
      {status.canStart || starting ? (
        <button
          type="button"
          data-testid="admin-start-speech-service"
          onClick={() => void start()}
          disabled={starting}
          className="inline-flex h-10 items-center justify-center gap-2 rounded-lg bg-primary px-4 text-sm font-semibold text-primary-foreground transition hover:bg-primary/90 disabled:cursor-not-allowed disabled:opacity-50"
        >
          {starting ? <Loader2 className="size-4 animate-spin" /> : null}
          {starting ? 'Starting…' : 'Start voice'}
        </button>
      ) : status.canStop ? (
        <button
          type="button"
          data-testid="admin-stop-speech-service"
          onClick={() => void stop()}
          disabled={stopping}
          className="inline-flex h-10 items-center justify-center gap-2 rounded-lg border border-border px-4 text-sm font-semibold text-foreground transition hover:bg-muted disabled:cursor-not-allowed disabled:opacity-50"
        >
          {stopping ? <Loader2 className="size-4 animate-spin" /> : null}
          {stopping ? 'Stopping…' : 'Stop voice'}
        </button>
      ) : null}
    </section>
  );
}

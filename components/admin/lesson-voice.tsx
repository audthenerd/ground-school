'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { Loader2, Volume2 } from 'lucide-react';

import { SpeechServiceControl } from '@/components/admin/speech-service-control';
import {
  errorText,
  primaryButton,
  secondaryButton,
} from '@/components/settings/managed-model-fields';
import { serviceName, voiceInUse } from '@/lib/admin/setup';
import { modelSettingsClient } from '@/lib/model-settings/client';
import type { SharedModelConfigChange, SharedModelConfigView } from '@/lib/model-settings/managed';

const ENDPOINT = '/api/admin/model-config';

async function request(init?: RequestInit): Promise<SharedModelConfigView | null> {
  const response = await fetch(ENDPOINT, { cache: 'no-store', ...init });
  // Not found: this deployment is not managed in the app.
  if (response.status === 404) return null;
  const body = await response.json().catch(() => null);
  if (!response.ok) throw new Error(body?.error?.message ?? `Request failed (${response.status})`);
  return body as SharedModelConfigView;
}

function change(revision: number | null, next: SharedModelConfigChange) {
  return request({
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ revision, change: next }),
  });
}

/** Add the self-hosted voice if needed, then narrate with it even if voice was switched off. */
async function connectKokoro(view: SharedModelConfigView): Promise<SharedModelConfigView | null> {
  let next: SharedModelConfigView | null = view;
  if (view.speechServiceAvailable) {
    next = await change(view.revision, { kind: 'speech-service' });
  }
  const kokoro = next?.providers.find((provider) => provider.speechService);
  if (!next || !kokoro || voiceInUse(next)) return next;
  return change(next.revision, {
    kind: 'slot',
    slot: 'tts',
    assignment: { model: kokoro.id },
  });
}

/**
 * The voice service lessons use: turn the self-hosted voice on or off, or
 * connect it when no voice is chosen. Services with their own key are added on
 * the Models page.
 */
export function LessonVoice({ onChange }: { onChange?: () => void }) {
  const [view, setView] = useState<SharedModelConfigView | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setView(await request());
    } catch (err) {
      setError(errorText(err));
    } finally {
      setLoaded(true);
    }
  }, []);
  useEffect(() => {
    void load();
  }, [load]);

  if (!loaded) return null;
  const voice = view ? voiceInUse(view) : undefined;
  if (!view || voice?.speechService) return <SpeechServiceControl />;

  const canUseKokoro =
    view.managed &&
    view.secret.ready &&
    (view.speechServiceAvailable || view.providers.some((provider) => provider.speechService));

  const connect = async () => {
    setBusy(true);
    setError(null);
    try {
      setView(await connectKokoro(view));
      void modelSettingsClient.load({ fresh: true });
      onChange?.();
    } catch (err) {
      setError(errorText(err));
      await load();
    } finally {
      setBusy(false);
    }
  };

  let title = 'No voice yet';
  let help = 'Lessons are silent until you choose a voice service.';
  let link = 'Add a voice service';
  if (voice) {
    title = `Lessons use ${serviceName(voice)}`;
    help = 'Pick each character’s voice below.';
    link = 'Change voice service';
  } else if (!view.managed) {
    help = 'Set up your AI services on the Models page first.';
    link = 'Open Models';
  }

  return (
    <section
      data-testid="admin-lesson-voice"
      className="mb-6 flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-border bg-card p-5"
    >
      <div className="flex items-start gap-3">
        <Volume2 className="mt-0.5 size-4 shrink-0 text-primary" />
        <div>
          <h3 className="text-sm font-semibold text-foreground">{title}</h3>
          <p className="mt-1 text-sm text-muted-foreground">{help}</p>
          {error && (
            <p role="alert" className="mt-1 text-sm text-destructive">
              {error}
            </p>
          )}
        </div>
      </div>
      <div className="flex flex-wrap gap-2">
        {!voice && canUseKokoro && (
          <button
            type="button"
            data-testid="use-kokoro-voice"
            className={primaryButton}
            disabled={busy}
            onClick={() => void connect()}
          >
            {busy && <Loader2 className="size-4 animate-spin" />} Use the Kokoro voice
          </button>
        )}
        <Link href="/admin/models" className={secondaryButton}>
          {link}
        </Link>
      </div>
    </section>
  );
}

'use client';

import { useState } from 'react';
import { KeyRound } from 'lucide-react';

import { secondaryButton } from '@/components/settings/managed-model-fields';
import type { InstanceSecretReadiness } from '@/lib/model-settings/managed';

const BACKED_UP_KEY = 'ground-school:encryption-key-backed-up';

const PROBLEMS: Record<
  Extract<InstanceSecretReadiness, { ready: false }>['problem'],
  { title: string; help: string }
> = {
  weak: {
    title: 'The encryption key is too short',
    help: 'OPENMAIC_SECRET_KEY needs at least 32 random characters. Ask whoever runs the server to replace it, or to remove it so Ground School makes its own, then restart.',
  },
  damaged: {
    title: 'The encryption key file is damaged',
    help: 'Ask whoever runs the server to restore this file from its backup:',
  },
  'not-writable': {
    title: 'The server can’t save an encryption key',
    help: 'Ask whoever runs the server to make this file’s folder writable, or to set OPENMAIC_SECRET_KEY:',
  },
};

function readBackedUp(): string | null {
  try {
    return localStorage.getItem(BACKED_UP_KEY);
  } catch {
    return null;
  }
}

/**
 * What an admin has to know about the key that encrypts saved API keys:
 * nothing while all is well, a backup reminder once the server made its own,
 * and what to fix when keys can't be saved.
 */
export function EncryptionKeyNotice({
  secret,
  managed,
}: {
  secret: InstanceSecretReadiness;
  managed: boolean;
}) {
  // Rendered only after the settings load, so never on the server.
  const [backedUp, setBackedUp] = useState(readBackedUp);

  if (!secret.ready) {
    const { title, help } = PROBLEMS[secret.problem];
    return (
      <section
        data-testid="encryption-key-problem"
        className="rounded-xl border border-destructive bg-card p-4 md:p-5"
      >
        <h2 className="text-base font-semibold">{title}</h2>
        <p className="mt-1 text-sm text-muted-foreground">
          {help} {secret.file && <code className="break-all">{secret.file}</code>}
        </p>
        <p className="mt-1 text-sm text-muted-foreground">AI services can’t be saved until then.</p>
      </section>
    );
  }

  if (!managed || secret.source !== 'file' || !secret.kid || backedUp === secret.kid) return null;
  const { kid, file } = secret;
  return (
    <section
      data-testid="encryption-key-backup"
      className="rounded-xl border border-amber-500/60 bg-card p-4 md:p-5"
    >
      <h2 className="flex items-center gap-2 text-base font-semibold">
        <KeyRound className="size-4 text-amber-600" /> Back up your encryption key
      </h2>
      <p className="mt-1 text-sm text-muted-foreground">
        Ground School made a key that locks your saved API keys. Copy this file on the server to
        somewhere safe, such as a password manager. If it is lost, you’ll have to enter every API
        key again.
      </p>
      <p className="mt-2 text-sm">
        <code className="break-all">{file}</code>
      </p>
      <button
        type="button"
        className={`${secondaryButton} mt-3`}
        onClick={() => {
          try {
            localStorage.setItem(BACKED_UP_KEY, kid);
          } catch {
            // Without storage the reminder comes back next time.
          }
          setBackedUp(kid);
        }}
      >
        I’ve saved a copy
      </button>
    </section>
  );
}

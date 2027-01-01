'use client';

import { useCallback, useEffect, useState } from 'react';

import { activateProfileAccount } from '@/lib/store/user-profile';

export type AuthSession =
  | {
      authenticated: true;
      configured: true;
      sub: string;
      email: string;
      name: string;
      givenName: string;
      picture: string;
      isAdmin: boolean;
    }
  | {
      authenticated: false;
      configured: boolean;
    };

type SessionState =
  | { status: 'loading'; session: null }
  | { status: 'ready'; session: AuthSession }
  | { status: 'error'; session: null };

async function fetchSession(): Promise<AuthSession | null> {
  try {
    const res = await fetch('/api/auth/session', { credentials: 'same-origin' });
    return res.ok ? ((await res.json()) as AuthSession) : null;
  } catch {
    return null;
  }
}

/**
 * The read shared by every component mounting at the same time: a page and
 * its profile link ask once between them. Dropped once answered, so a later
 * mount asks again, and `refresh` never joins it.
 */
let mountRead: Promise<AuthSession | null> | null = null;
function readSessionOnMount(): Promise<AuthSession | null> {
  mountRead ??= fetchSession().finally(() => {
    mountRead = null;
  });
  return mountRead;
}

/**
 * Client Google auth session for the landing greeting. Each answer also makes
 * that account's class profile the active one.
 * Sign-in navigates to `/api/auth/google/start`; sign-out POSTs logout.
 */
export function useAuthSession() {
  const [state, setState] = useState<SessionState>({ status: 'loading', session: null });

  const show = useCallback((session: AuthSession | null) => {
    if (session?.authenticated) activateProfileAccount(session);
    setState(session ? { status: 'ready', session } : { status: 'error', session: null });
    return session;
  }, []);

  const refresh = useCallback(async () => show(await fetchSession()), [show]);

  useEffect(() => {
    void readSessionOnMount().then(show);
  }, [show]);

  /** `next` is the page to come back to; the server checks it stays on this site. */
  const signIn = useCallback((next?: string | null) => {
    const query = next ? `?${new URLSearchParams({ next })}` : '';
    window.location.assign(`/api/auth/google/start${query}`);
  }, []);

  /** Resolves to whether the server ended the session; rejects when it can't be reached. */
  const signOut = useCallback(async () => {
    try {
      const res = await fetch('/api/auth/logout', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'content-type': 'application/json' },
        body: '{}',
      });
      return res.ok;
    } finally {
      await refresh();
    }
  }, [refresh]);

  /**
   * After OAuth redirect (`?auth=success`), claim anonymous work into the
   * Google owner. Ignores 409 NO_PENDING_CLAIM (nothing to move).
   */
  const claimAnonymousWork = useCallback(async () => {
    try {
      const res = await fetch('/api/identity/claim', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'content-type': 'application/json' },
        body: '{}',
      });
      if (res.status === 409) return { ok: true as const, status: 'none' as const };
      if (!res.ok) return { ok: false as const };
      const body = (await res.json()) as { status?: string };
      return { ok: true as const, status: body.status ?? 'claimed' };
    } catch {
      return { ok: false as const };
    }
  }, []);

  return {
    status: state.status,
    session: state.session,
    refresh,
    signIn,
    signOut,
    claimAnonymousWork,
  };
}

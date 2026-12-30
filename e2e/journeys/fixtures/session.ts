/**
 * Signed-in users for the journeys, without Google.
 *
 * The server keeps a Google sign-in in an HMAC-signed `gs_google_session`
 * cookie (lib/server/identity/host/google-session.ts). The journey server is
 * configured with a test-only secret (../env.ts), so a test signs the same
 * cookie the OAuth callback would set and the server treats it as that user.
 */
import { createHmac } from 'node:crypto';

import type { BrowserContext } from '@playwright/test';

import { JOURNEYS_ADMIN_EMAIL, JOURNEYS_ORIGIN, JOURNEYS_SESSION_SECRET } from '../env';

export const SESSION_COOKIE = 'gs_google_session';

export interface JourneyUser {
  sub: string;
  email: string;
  name: string;
  givenName: string;
  picture?: string;
}

export const USERS = {
  admin: {
    sub: 'journeys-admin',
    email: JOURNEYS_ADMIN_EMAIL,
    name: 'Ada Admin',
    givenName: 'Ada',
  },
  /** The admin allowlist ignores case. */
  adminUpperCase: {
    sub: 'journeys-admin-uc',
    email: JOURNEYS_ADMIN_EMAIL.toUpperCase(),
    name: 'Upper Admin',
    givenName: 'Upper',
  },
  learner: {
    sub: 'journeys-learner-1',
    email: 'learner1@journeys.test',
    name: 'Lee Learner',
    givenName: 'Lee',
  },
  otherLearner: {
    sub: 'journeys-learner-2',
    email: 'learner2@journeys.test',
    name: 'Kim Learner',
    givenName: 'Kim',
  },
} satisfies Record<string, JourneyUser>;

export type UserName = keyof typeof USERS;

/** The owner id the server gives a signed-in user's work. */
export const ownerIdOf = (user: UserName) => `google:${USERS[user].sub}`;

/** A session token as the OAuth callback signs it. */
export function sessionToken(
  user: JourneyUser,
  { secret = JOURNEYS_SESSION_SECRET, expiresInSeconds = 24 * 60 * 60 } = {},
): string {
  const payload = {
    picture: '',
    ...user,
    exp: Math.floor(Date.now() / 1000) + expiresInSeconds,
  };
  const encoded = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  return `${encoded}.${createHmac('sha256', secret).update(encoded).digest('hex')}`;
}

/** The Cookie header for one user, for API calls outside a page. */
export function cookieHeader(
  user: UserName | JourneyUser,
  options?: Parameters<typeof sessionToken>[1],
) {
  const who = typeof user === 'string' ? USERS[user] : user;
  return `${SESSION_COOKIE}=${sessionToken(who, options)}`;
}

/** Sign a browser context in as one user. */
export async function signIn(context: BrowserContext, user: UserName | JourneyUser): Promise<void> {
  const who = typeof user === 'string' ? USERS[user] : user;
  await context.addCookies([
    { name: SESSION_COOKIE, value: sessionToken(who), url: JOURNEYS_ORIGIN },
  ]);
}

import { isAdminEmail } from '@/lib/server/identity/admin-emails';
import { resolveGoogleAuthConfig } from '@/lib/server/identity/host/google-auth-config';
import {
  clearOAuthStateCookieHeader,
  decodeStateCookie,
  exchangeCodeForProfile,
  GOOGLE_OAUTH_STATE_COOKIE,
  GoogleOAuthError,
  sessionCookieForProfile,
} from '@/lib/server/identity/host/google-oauth';
import { hasAnonymousOwner } from '@/lib/server/identity/navigation';

export const runtime = 'nodejs';

function readCookie(request: Request, name: string): string | undefined {
  const encoded = request.headers.get('cookie');
  if (!encoded) return undefined;
  for (const item of encoded.split(';')) {
    const separator = item.indexOf('=');
    if (separator < 0 || item.slice(0, separator).trim() !== name) continue;
    try {
      return decodeURIComponent(item.slice(separator + 1).trim());
    } catch {
      return undefined;
    }
  }
  return undefined;
}

function redirectTo(
  configOrigin: string,
  path: string,
  query: Record<string, string>,
  setCookies: string[],
): Response {
  const url = new URL(path, configOrigin);
  for (const [key, value] of Object.entries(query)) {
    url.searchParams.set(key, value);
  }
  const headers = new Headers({ Location: url.toString(), 'cache-control': 'no-store' });
  for (const cookie of setCookies) headers.append('Set-Cookie', cookie);
  return new Response(null, { status: 302, headers });
}

/**
 * `GET /api/auth/google/callback` — finish Google OAuth, set session cookie.
 * Lands on the page the visitor asked for before signing in; otherwise admins land on
 * `/admin/curriculum` and learners on home. Failures return to `/login`, keeping that page.
 */
export async function GET(request: Request): Promise<Response> {
  const config = resolveGoogleAuthConfig();
  if (!config) {
    return Response.json(
      { success: false, error: 'Google sign-in is not configured' },
      { status: 503 },
    );
  }

  const clearState = clearOAuthStateCookieHeader();
  const url = new URL(request.url);
  const stored = decodeStateCookie(readCookie(request, GOOGLE_OAUTH_STATE_COOKIE));
  const returnPath = stored?.returnPath;
  const fail = (reason: string) =>
    redirectTo(
      config.publicOrigin,
      '/login',
      { auth: 'error', reason, ...(returnPath ? { next: returnPath } : {}) },
      [clearState],
    );
  const error = url.searchParams.get('error');
  if (error) return fail(error);

  const code = url.searchParams.get('code');
  const state = url.searchParams.get('state');
  if (!code || !state || !stored || state !== stored.state) {
    return fail('invalid_state');
  }

  try {
    const profile = await exchangeCodeForProfile(config, code, stored.codeVerifier);
    const sessionCookie = sessionCookieForProfile(config, profile);
    // Curriculum admins skip the learner home claim flow and go straight to the console.
    if (isAdminEmail(profile.email)) {
      return redirectTo(config.publicOrigin, returnPath ?? '/admin/curriculum', {}, [
        clearState,
        sessionCookie,
      ]);
    }
    // Home is what moves work made before signing in to this account, so a
    // browser that has some goes there first instead of to the page it asked for.
    if (returnPath && !hasAnonymousOwner(request.headers)) {
      return redirectTo(config.publicOrigin, returnPath, {}, [clearState, sessionCookie]);
    }
    return redirectTo(config.publicOrigin, '/', { auth: 'success' }, [clearState, sessionCookie]);
  } catch (err) {
    const reason =
      err instanceof GoogleOAuthError
        ? err.code
        : err instanceof Error
          ? 'oauth_failed'
          : 'oauth_failed';
    return fail(reason);
  }
}

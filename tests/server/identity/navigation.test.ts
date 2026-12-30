import { NextRequest } from 'next/server';
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest';

import { configureOwnerAuthentication } from '@/lib/server/identity';
import {
  resetOwnerAuthenticationForTests,
  validateOwnerIdentityConfiguration,
  warnAboutOwnerIdentityConfiguration,
} from '@/lib/server/identity/registry';
import type { OwnerAuthMethod } from '@/lib/server/identity/types';
import { resolveRequestOwner } from '@/lib/server/identity/resolve';
import { isDocumentNavigation } from '@/lib/server/identity/navigation';
import {
  createGoogleSessionToken,
  GOOGLE_SESSION_COOKIE,
} from '@/lib/server/identity/host/google-session';
import { proxy } from '@/proxy';

const GOOGLE_SESSION_SECRET = 'd'.repeat(32);
const GOOGLE_PROFILE = {
  sub: 'mw-user',
  email: 'mw@example.com',
  name: 'Middleware User',
  givenName: 'Middleware',
  picture: 'https://example.com/mw.jpg',
};

function stubGoogleAuthEnv(): void {
  vi.stubEnv('GOOGLE_OAUTH_CLIENT_ID', 'client-id');
  vi.stubEnv('GOOGLE_OAUTH_CLIENT_SECRET', 'client-secret');
  vi.stubEnv('AUTH_SESSION_SECRET', GOOGLE_SESSION_SECRET);
  vi.stubEnv('AUTH_PUBLIC_ORIGIN', 'http://localhost:3000');
}

/**
 * The page request establishes the anonymous owner (proxy.ts,
 * lib/server/identity/navigation.ts): one cookie, minted on the document
 * response with the route handlers' own format and attributes, before the
 * page can send an API request that would mint one of its own.
 */

const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const EXISTING = 'a652e716-0e2e-47f5-8432-4ee60f6f0977';

const DOCUMENT_HEADERS = {
  accept: 'text/html,application/xhtml+xml',
  'sec-fetch-dest': 'document',
  'sec-fetch-mode': 'navigate',
};

function pageRequest(
  path = '/',
  headers: Record<string, string> = {},
  method = 'GET',
): NextRequest {
  return new NextRequest(`http://localhost${path}`, {
    method,
    headers: { ...DOCUMENT_HEADERS, ...headers },
  });
}

function mintedId(setCookie: string | null): string {
  const match = /^anonymous_id=([^;]*);/.exec(setCookie ?? '');
  if (!match) throw new Error(`no anonymous cookie in ${String(setCookie)}`);
  return match[1]!;
}

/** The cookie a route handler mints for a request without one. */
async function serverMintedCookie(): Promise<string> {
  const outcome = await resolveRequestOwner(new Request('http://localhost/api/stages'));
  if (!outcome.ok || !outcome.setCookies?.[0]) throw new Error('the server minted nothing');
  return outcome.setCookies[0];
}

afterEach(() => {
  vi.unstubAllEnvs();
  resetOwnerAuthenticationForTests();
});

describe('the page request establishes the anonymous owner', () => {
  it('mints one cookie on a first page load, with the attributes a route handler uses', async () => {
    const response = await proxy(pageRequest());

    const setCookie = response.headers.get('set-cookie');
    const id = mintedId(setCookie);
    expect(id).toMatch(UUID_V4);
    const server = await serverMintedCookie();
    expect(setCookie).toBe(server.replace(mintedId(server), id));
    // The rest of this request (the page render) sees the same owner.
    expect(response.headers.get('x-middleware-request-cookie')).toContain(`anonymous_id=${id}`);
  });

  it('uses the Secure attribute exactly when the route handlers do', async () => {
    vi.stubEnv('NODE_ENV', 'production');
    const secure = (await proxy(pageRequest())).headers.get('set-cookie')!;
    expect(secure).toMatch(/; Secure$/);
    const server = await serverMintedCookie();
    expect(secure).toBe(server.replace(mintedId(server), mintedId(secure)));

    vi.stubEnv('COOKIE_SECURE', '0');
    const plain = (await proxy(pageRequest())).headers.get('set-cookie')!;
    expect(plain).not.toMatch(/Secure/);
    const plainServer = await serverMintedCookie();
    expect(plain).toBe(plainServer.replace(mintedId(plainServer), mintedId(plain)));
  });

  it('never replaces a valid anonymous cookie', async () => {
    const response = await proxy(
      pageRequest('/', { cookie: `theme=dark; anonymous_id=${EXISTING}` }),
    );
    expect(response.headers.get('set-cookie')).toBeNull();
    expect(response.headers.get('x-middleware-request-cookie')).toBeNull();
  });

  it('replaces a malformed cookie, as a route handler would, and forwards only the new one', async () => {
    const response = await proxy(
      pageRequest('/classroom/x', { cookie: 'theme=dark; anonymous_id=not-a-uuid; lang=en' }),
    );
    const id = mintedId(response.headers.get('set-cookie'));
    expect(id).toMatch(UUID_V4);
    const forwarded = response.headers.get('x-middleware-request-cookie')!;
    expect(forwarded).toContain(`anonymous_id=${id}`);
    expect(forwarded).not.toContain('not-a-uuid');
    expect(forwarded).toContain('theme=dark');
    expect(forwarded).toContain('lang=en');
  });

  it('mints a different owner for each browser', async () => {
    const first = mintedId((await proxy(pageRequest())).headers.get('set-cookie'));
    const second = mintedId((await proxy(pageRequest())).headers.get('set-cookie'));
    expect(first).not.toBe(second);
  });

  it('mints on a page the access-code modal guards, and nothing on a refused API request', async () => {
    vi.stubEnv('ACCESS_CODE', 'demo-code-that-is-long-enough');
    const page = await proxy(pageRequest());
    expect(mintedId(page.headers.get('set-cookie'))).toMatch(UUID_V4);

    const api = await proxy(new NextRequest('http://localhost/api/stages'));
    expect(api.status).toBe(401);
    expect(api.headers.get('set-cookie')).toBeNull();
  });

  it('does not mint a claim candidate when a Google session cookie is already present', async () => {
    const response = await proxy(pageRequest('/', { cookie: 'gs_google_session=present' }));
    expect(response.headers.get('set-cookie')).toBeNull();
    expect(response.headers.get('x-middleware-request-cookie')).toBeNull();
  });

  it('lets Google auth routes through the access-code gate', async () => {
    vi.stubEnv('ACCESS_CODE', 'demo-code-that-is-long-enough');
    const response = await proxy(new NextRequest('http://localhost/api/auth/google/callback'));
    expect(response.status).not.toBe(401);
    expect(response.headers.get('x-middleware-next')).toBe('1');
    expect(response.headers.get('set-cookie')).toBeNull();
  });

  it.each([
    ['an API request', '/api/stages', {}],
    ['an RSC fetch', '/classroom/x', { rsc: '1', 'sec-fetch-dest': 'empty' }],
    ['a router prefetch', '/classroom/x', { 'next-router-prefetch': '1' }],
    ['a Server Action', '/workbench', { 'next-action': 'abc' }],
    ['a script fetch', '/', { 'sec-fetch-dest': 'empty', accept: '*/*' }],
    ['an image', '/logo.png', { 'sec-fetch-dest': 'image', accept: 'image/*' }],
  ])('does not mint for %s', async (_label, path, headers) => {
    const response = await proxy(pageRequest(path, headers as Record<string, string>));
    expect(response.headers.get('set-cookie')).toBeNull();
  });

  it('does not mint for a POST to a page', async () => {
    const response = await proxy(pageRequest('/', {}, 'POST'));
    expect(response.headers.get('set-cookie')).toBeNull();
  });

  it('does not mint when single-user mode resolves every request to one owner', async () => {
    vi.stubEnv('OWNER_SINGLE_USER', 'true');
    const response = await proxy(pageRequest());
    expect(response.headers.get('set-cookie')).toBeNull();
  });

  it('does not mint when a shared team owner resolves every request', async () => {
    vi.stubEnv('ACCESS_CODE', 'demo-code-that-is-long-enough');
    vi.stubEnv('PERSISTENCE_SHARED_OWNER_ID', 'team');
    const response = await proxy(pageRequest());
    expect(response.headers.get('set-cookie')).toBeNull();
  });

  it('does not mint on a configuration the boot refuses', async () => {
    vi.stubEnv('OWNER_SINGLE_USER', 'maybe');
    const response = await proxy(pageRequest());
    expect(response.headers.get('set-cookie')).toBeNull();
  });

  it.each(['false', '0', 'FALSE'])(
    'does not mint when OWNER_ANONYMOUS_PREMINT=%s turns it off',
    async (value) => {
      vi.stubEnv('OWNER_ANONYMOUS_PREMINT', value);
      const response = await proxy(pageRequest());
      expect(response.headers.get('set-cookie')).toBeNull();
      expect(response.headers.get('x-middleware-request-cookie')).toBeNull();
    },
  );

  it.each(['true', '1', ''])('mints with OWNER_ANONYMOUS_PREMINT=%j', async (value) => {
    vi.stubEnv('OWNER_ANONYMOUS_PREMINT', value);
    const response = await proxy(pageRequest());
    expect(mintedId(response.headers.get('set-cookie'))).toMatch(UUID_V4);
  });

  it('does not mint on a malformed OWNER_ANONYMOUS_PREMINT, which the boot refuses', async () => {
    vi.stubEnv('OWNER_ANONYMOUS_PREMINT', 'off');
    const response = await proxy(pageRequest());
    expect(response.headers.get('set-cookie')).toBeNull();
  });

  it('mints when single-user mode is explicitly off', async () => {
    vi.stubEnv('OWNER_SINGLE_USER', 'false');
    const response = await proxy(pageRequest());
    expect(mintedId(response.headers.get('set-cookie'))).toMatch(UUID_V4);
  });
});

describe('Google login gate', () => {
  it('redirects unsigned document navigations to /login when Google auth is on', async () => {
    stubGoogleAuthEnv();
    const response = await proxy(pageRequest('/classroom/abc'));
    expect(response.status).toBe(307);
    expect(response.headers.get('location')).toBe('http://localhost/login?next=%2Fclassroom%2Fabc');
    expect(response.headers.get('set-cookie')).toBeNull();
  });

  it('answers 401 for unsigned API requests when Google auth is on', async () => {
    stubGoogleAuthEnv();
    const response = await proxy(new NextRequest('http://localhost/api/stages'));
    expect(response.status).toBe(401);
    await expect(response.json()).resolves.toMatchObject({ errorCode: 'UNAUTHORIZED' });
  });

  it('lets /login through without minting an anonymous cookie', async () => {
    stubGoogleAuthEnv();
    const response = await proxy(pageRequest('/login'));
    expect(response.status).toBe(200);
    expect(response.headers.get('x-middleware-next')).toBe('1');
    expect(response.headers.get('set-cookie')).toBeNull();
  });

  it('sends signed-in visitors away from /login', async () => {
    stubGoogleAuthEnv();
    const token = createGoogleSessionToken(GOOGLE_PROFILE, GOOGLE_SESSION_SECRET);
    const response = await proxy(
      pageRequest('/login?next=%2Fclassroom%2Fx', {
        cookie: `${GOOGLE_SESSION_COOKIE}=${encodeURIComponent(token)}`,
      }),
    );
    expect(response.status).toBe(307);
    expect(response.headers.get('location')).toBe('http://localhost/classroom/x');
  });

  it.each(['%09', '%0A', '%0D'])(
    'does not follow a next path that hides another site behind %s',
    async (hidden) => {
      stubGoogleAuthEnv();
      const token = createGoogleSessionToken(GOOGLE_PROFILE, GOOGLE_SESSION_SECRET);
      const response = await proxy(
        pageRequest(`/login?next=/${hidden}/evil.example/steal`, {
          cookie: `${GOOGLE_SESSION_COOKIE}=${encodeURIComponent(token)}`,
        }),
      );
      expect(response.headers.get('location')).toBe('http://localhost/');
    },
  );

  it('sends signed-in admins from /login to /admin/curriculum by default', async () => {
    stubGoogleAuthEnv();
    vi.stubEnv('ADMIN_EMAILS', GOOGLE_PROFILE.email);
    const token = createGoogleSessionToken(GOOGLE_PROFILE, GOOGLE_SESSION_SECRET);
    const response = await proxy(
      pageRequest('/login', {
        cookie: `${GOOGLE_SESSION_COOKIE}=${encodeURIComponent(token)}`,
      }),
    );
    expect(response.status).toBe(307);
    expect(response.headers.get('location')).toBe('http://localhost/admin/curriculum');
  });

  it('still honors an explicit next path for signed-in admins', async () => {
    stubGoogleAuthEnv();
    vi.stubEnv('ADMIN_EMAILS', GOOGLE_PROFILE.email);
    const token = createGoogleSessionToken(GOOGLE_PROFILE, GOOGLE_SESSION_SECRET);
    const response = await proxy(
      pageRequest('/login?next=%2Fclassroom%2Fx', {
        cookie: `${GOOGLE_SESSION_COOKIE}=${encodeURIComponent(token)}`,
      }),
    );
    expect(response.status).toBe(307);
    expect(response.headers.get('location')).toBe('http://localhost/classroom/x');
  });

  it('lets signed-in users through to the app', async () => {
    stubGoogleAuthEnv();
    const token = createGoogleSessionToken(GOOGLE_PROFILE, GOOGLE_SESSION_SECRET);
    const response = await proxy(
      pageRequest('/', {
        cookie: `${GOOGLE_SESSION_COOKIE}=${encodeURIComponent(token)}`,
      }),
    );
    expect(response.status).toBe(200);
    expect(response.headers.get('x-middleware-next')).toBe('1');
    expect(response.headers.get('set-cookie')).toBeNull();
  });

  it('keeps auth and health routes public while Google auth is on', async () => {
    stubGoogleAuthEnv();
    const auth = await proxy(new NextRequest('http://localhost/api/auth/session'));
    expect(auth.status).not.toBe(401);
    const health = await proxy(new NextRequest('http://localhost/api/health'));
    expect(health.status).not.toBe(401);
  });

  it('does not redirect brand/static asset fetches to /login', async () => {
    stubGoogleAuthEnv();
    const response = await proxy(
      pageRequest('/brand/ground-school-mark-minimal.svg', {
        'sec-fetch-dest': 'image',
        accept: 'image/avif,image/webp,image/apng,image/*,*/*;q=0.8',
      }),
    );
    expect(response.status).not.toBe(307);
    expect(response.status).not.toBe(302);
    expect(response.headers.get('location')).toBeNull();
  });

  it('does not treat RSC fetches as gated document navigations', async () => {
    stubGoogleAuthEnv();
    const response = await proxy(
      pageRequest('/classroom/x', {
        rsc: '1',
        'sec-fetch-dest': 'empty',
        accept: '*/*',
      }),
    );
    expect(response.headers.get('location')).toBeNull();
    expect(response.status).not.toBe(307);
  });
});

describe('isDocumentNavigation', () => {
  const request = (headers: Record<string, string>, pathname = '/', method = 'GET') => ({
    method,
    pathname,
    headers: new Headers(headers),
  });

  it('trusts Fetch Metadata when present', () => {
    expect(isDocumentNavigation(request({ 'sec-fetch-dest': 'document' }))).toBe(true);
    expect(isDocumentNavigation(request({ 'sec-fetch-dest': 'iframe', accept: 'text/html' }))).toBe(
      false,
    );
  });

  it('falls back to Accept for a client without Fetch Metadata', () => {
    expect(isDocumentNavigation(request({ accept: 'text/html' }))).toBe(true);
    expect(isDocumentNavigation(request({ accept: 'application/json' }))).toBe(false);
    expect(isDocumentNavigation(request({}))).toBe(false);
  });

  it('never treats an API path as a page', () => {
    expect(isDocumentNavigation(request({ 'sec-fetch-dest': 'document' }, '/api/stages'))).toBe(
      false,
    );
  });
});

describe('OWNER_ANONYMOUS_PREMINT at boot', () => {
  const hostMethod: OwnerAuthMethod = {
    name: 'host-session',
    authenticate: async () => ({ status: 'not-applicable' }),
  };
  let warn: MockInstance<(...args: unknown[]) => void>;
  const premintWarnings = () =>
    warn.mock.calls.flat().filter((line) => String(line).includes('OWNER_ANONYMOUS_PREMINT'))
      .length;

  beforeEach(() => {
    warn = vi.spyOn(console, 'warn').mockImplementation(() => {}) as MockInstance<
      (...args: unknown[]) => void
    >;
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('refuses a malformed value and accepts the documented ones', () => {
    vi.stubEnv('OWNER_ANONYMOUS_PREMINT', 'off');
    expect(() => validateOwnerIdentityConfiguration()).toThrow(
      /OWNER_ANONYMOUS_PREMINT must be "true", "1", "false" or "0", got "off"/,
    );
    for (const value of ['', 'true', '1', 'false', '0', 'False']) {
      vi.stubEnv('OWNER_ANONYMOUS_PREMINT', value);
      expect(validateOwnerIdentityConfiguration()).toBe('anonymousCookie');
    }
  });

  it('warns once when a host turns the anonymous fallback off but pages still mint', () => {
    configureOwnerAuthentication({ methods: [hostMethod], anonymousFallback: false });
    warnAboutOwnerIdentityConfiguration();
    warnAboutOwnerIdentityConfiguration();
    expect(premintWarnings()).toBe(1);
    expect(warn.mock.calls.flat().join(' ')).toMatch(/Set OWNER_ANONYMOUS_PREMINT=false/);
  });

  it('does not warn once pre-minting is off, or while the anonymous fallback is on', () => {
    vi.stubEnv('OWNER_ANONYMOUS_PREMINT', 'false');
    configureOwnerAuthentication({ methods: [hostMethod], anonymousFallback: false });
    warnAboutOwnerIdentityConfiguration();
    resetOwnerAuthenticationForTests();
    vi.stubEnv('OWNER_ANONYMOUS_PREMINT', '');
    configureOwnerAuthentication({ methods: [hostMethod] });
    warnAboutOwnerIdentityConfiguration();
    resetOwnerAuthenticationForTests();
    warnAboutOwnerIdentityConfiguration();
    expect(premintWarnings()).toBe(0);
  });
});

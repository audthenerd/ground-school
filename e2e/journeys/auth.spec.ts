/**
 * Signing in and the session, for both roles (AUTH-*, ADM-AUTH-*, LRN-AC-01/02/09
 * in tests/manual/admin-vs-learner-test-cases.md).
 */
import { JOURNEYS_ORIGIN } from './env';
import { cookieHeader, USERS } from './fixtures/session';
import { expect, test } from './fixtures/test';

const session = (cookie?: string) =>
  fetch(`${JOURNEYS_ORIGIN}/api/auth/session`, { headers: cookie ? { cookie } : {} }).then(
    (response) => response.json(),
  );

test.describe('signed out', () => {
  test('a page sends you to sign in, and comes back to it afterwards (AUTH-01, AUTH-09)', async ({
    as,
  }) => {
    const page = await as(null);
    await page.goto('/admin/learners');
    await expect(page).toHaveURL(/\/login\?next=%2Fadmin%2Flearners$/);
  });

  test('the Google button carries the page to come back to', async ({ as }) => {
    const page = await as(null);
    await page.route('**/api/auth/google/start**', (route) => route.fulfill({ body: 'stub' }));
    await page.goto('/admin/learners');
    const started = page.waitForRequest('**/api/auth/google/start**');
    await page.getByRole('button', { name: /google/i }).click();
    expect(new URL((await started).url()).searchParams.get('next')).toBe('/admin/learners');
  });

  test('an API answers 401, and the login page stays open (AUTH-03, AUTH-04)', async () => {
    const api = await fetch(`${JOURNEYS_ORIGIN}/api/curriculum/rsaf-commands`);
    expect(api.status).toBe(401);
    const login = await fetch(`${JOURNEYS_ORIGIN}/login`, { redirect: 'manual' });
    expect(login.status).toBe(200);
  });

  test('a ?next= to another site is not followed (AUTH-08)', async ({ as }) => {
    const page = await as('learner');
    await page.goto('/login?next=//evil.example/steal');
    await expect(page).toHaveURL(`${JOURNEYS_ORIGIN}/`);
  });
});

test.describe('the session', () => {
  test('names the user and whether they are an admin (AUTH-13, LRN-AC-01)', async () => {
    expect(await session(cookieHeader('learner'))).toMatchObject({
      authenticated: true,
      email: USERS.learner.email,
      isAdmin: false,
    });
    expect(await session(cookieHeader('admin'))).toMatchObject({
      authenticated: true,
      isAdmin: true,
    });
  });

  test('the admin allowlist ignores letter case (ADM-AUTH-02)', async () => {
    expect(await session(cookieHeader('adminUpperCase'))).toMatchObject({ isAdmin: true });
  });

  test('a forged or expired session is signed out (AUTH-12, LRN-AC-09)', async () => {
    const forged = cookieHeader('admin', { secret: 'not-the-servers-secret-0123456789abcdef' });
    const expired = cookieHeader('admin', { expiresInSeconds: -60 });
    for (const cookie of [forged, expired]) {
      expect(await session(cookie)).toMatchObject({ authenticated: false });
      const api = await fetch(`${JOURNEYS_ORIGIN}/api/admin/learners`, { headers: { cookie } });
      expect(api.status).toBe(401);
    }
  });

  test('signing in lands an admin on the curriculum and a learner at home (ADM-AUTH-01, LRN-AC-02, AUTH-10)', async ({
    as,
  }) => {
    const admin = await as('admin');
    await admin.goto('/login');
    await expect(admin).toHaveURL(/\/admin\/curriculum$/);
    const learner = await as('learner');
    await learner.goto('/login');
    await expect(learner).toHaveURL(`${JOURNEYS_ORIGIN}/`);
  });

  test('signing out ends the session (AUTH-11)', async ({ as }) => {
    const page = await as('learner');
    await page.goto('/');
    const response = await page.request.post('/api/auth/logout');
    expect(response.ok()).toBe(true);
    await page.goto('/');
    await expect(page).toHaveURL(/\/login/);
  });
});

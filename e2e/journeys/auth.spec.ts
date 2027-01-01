/**
 * Signing in and the session, for both roles (AUTH-*, ADM-AUTH-*, LRN-AC-01/02/09
 * in tests/manual/admin-vs-learner-test-cases.md).
 */
import { JOURNEYS_ORIGIN } from './env';
import { cookieHeader, signIn, USERS } from './fixtures/session';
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

test.describe('the profile page', () => {
  test('a learner opens it from home, sees their account and signs out', async ({ as }) => {
    const page = await as('learner');
    await page.goto('/');
    // The bottom-left link is the only way in: the greeting is plain text.
    await expect(page.getByTestId('home-greeting')).toContainText('Hi, ');
    await expect(page.locator('a[href="/profile"]')).toHaveCount(1);
    await page.getByTestId('open-profile').click();
    const profile = page.getByTestId('profile-page');
    await expect(profile.getByTestId('profile-account')).toContainText(USERS.learner.name);
    await expect(profile.getByTestId('profile-account')).toContainText(USERS.learner.email);
    await expect(profile.getByTestId('profile-role')).toHaveText('Student');
    await expect(profile.getByTestId('profile-open-admin')).toHaveCount(0);

    await profile.getByTestId('profile-sign-out').click();
    await expect(page).toHaveURL(/\/login$/);
    await page.goto('/profile');
    await expect(page).toHaveURL(/\/login\?next=%2Fprofile$/);
  });

  test('an admin opens it from the console sidebar and signs out', async ({ as }) => {
    const page = await as('admin');
    await page.goto('/admin/curriculum');
    await page.getByTestId('admin-profile-link').click();
    const profile = page.getByTestId('profile-page');
    await expect(profile.getByTestId('profile-role')).toHaveText('Admin');
    await expect(profile.getByTestId('profile-open-admin')).toBeVisible();

    await profile.getByTestId('profile-sign-out').click();
    await expect(page).toHaveURL(/\/login$/);
  });

  test('another account on the same browser gets its own class profile', async ({ as }) => {
    const page = await as('learner');
    const bio = page.getByPlaceholder('Tell us about yourself');
    const card = page.getByRole('region', { name: 'How you appear in class' });
    await page.goto('/profile');
    await expect(card).toContainText(USERS.learner.givenName);
    await bio.fill('I build radar tools');
    await page.getByTestId('profile-sign-out').click();
    await expect(page).toHaveURL(/\/login$/);

    await signIn(page.context(), 'admin');
    await page.goto('/profile');
    await expect(card).toContainText(USERS.admin.givenName);
    await expect(card).not.toContainText(USERS.learner.givenName);
    await expect(bio).toHaveValue('');

    // The first person's details are still there when they return.
    await signIn(page.context(), 'learner');
    await page.goto('/profile');
    await expect(card).toContainText(USERS.learner.givenName);
    await expect(bio).toHaveValue('I build radar tools');
  });

  test('a sign-out that fails says so and stays on the page', async ({ as }) => {
    const page = await as('learner');
    await page.goto('/profile');
    await page.route('**/api/auth/logout', (route) => route.abort());
    await page.getByTestId('profile-sign-out').click();
    await expect(page.getByText('Could not sign you out.')).toBeVisible();
    await expect(page.getByTestId('profile-sign-out')).toBeEnabled();
    await expect(page).toHaveURL(/\/profile$/);
  });

  test('the Google picture loads without naming this site, and one that fails shows the default', async ({
    as,
  }) => {
    const page = await as('learner');
    await signIn(page.context(), { ...USERS.learner, picture: 'https://pictures.test/lee.png' });
    let refuseAll = false;
    await page.route('https://pictures.test/**', (route) =>
      refuseAll || route.request().headers().referer
        ? route.fulfill({ status: 403 })
        : route.fulfill({ path: 'public/avatars/teacher-2.png' }),
    );
    // One under Account, one under How you appear in class.
    const pictures = page.getByTestId('profile-page').locator('img');
    const loaded = () =>
      pictures.evaluateAll((all) =>
        all.map((img) => (img as HTMLImageElement).naturalWidth > 0 && img.getAttribute('src')),
      );

    await page.goto('/profile');
    const google = 'https://pictures.test/lee.png';
    await expect.poll(loaded).toEqual([google, google]);

    refuseAll = true;
    await page.reload();
    await expect.poll(loaded).toEqual(['/avatars/user.png', '/avatars/user.png']);
  });
});

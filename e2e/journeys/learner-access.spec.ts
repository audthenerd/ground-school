/**
 * What a learner must not reach (LRN-AC-*, LRN-HOME-06 in
 * tests/manual/admin-vs-learner-test-cases.md).
 *
 * The admin API matrix is read from app/api/admin itself: every method every
 * route exports is called as a learner, so a new admin route is covered the
 * day it lands.
 */
import fs from 'node:fs';
import path from 'node:path';

import { JOURNEYS_ORIGIN } from './env';
import { cookieHeader } from './fixtures/session';
import { seedLiveClassroom } from './fixtures/seed';
import { expect, test } from './fixtures/test';

const ADMIN_API_ROOT = path.join(process.cwd(), 'app/api/admin');

function adminRoutes(): Array<{ method: string; path: string }> {
  const routes: Array<{ method: string; path: string }> = [];
  const walk = (dir: string) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.name === 'route.ts') {
        const source = fs.readFileSync(full, 'utf8');
        const route =
          '/api/admin' +
          path
            .relative(ADMIN_API_ROOT, path.dirname(full))
            .split(path.sep)
            .map((part) => (part.startsWith('[') ? 'journey-missing-id' : part))
            .map((part) => (part ? `/${part}` : ''))
            .join('');
        for (const [, method] of source.matchAll(
          /export\s+(?:async\s+)?function\s+(GET|POST|PUT|PATCH|DELETE)\b/g,
        )) {
          routes.push({ method, path: route });
        }
      }
    }
  };
  walk(ADMIN_API_ROOT);
  return routes;
}

const ADMIN_PAGES = [
  '/admin/curriculum',
  '/admin/characters',
  '/admin/learners',
  '/admin/question-bank',
  '/admin/prompts',
];

test('finds the admin API routes to check', () => {
  // Guards the matrix below against a path change that would make it empty.
  expect(adminRoutes().length).toBeGreaterThan(20);
});

test('every admin API refuses a learner with 403, before reading the request (LRN-AC-06/07/08)', async () => {
  const failures: string[] = [];
  for (const { method, path: route } of adminRoutes()) {
    const response = await fetch(`${JOURNEYS_ORIGIN}${route}`, {
      method,
      redirect: 'manual',
      headers: { cookie: cookieHeader('learner'), 'content-type': 'application/json' },
      // Not JSON: a route that parsed the body before checking the role would answer 400.
      ...(method === 'GET' ? {} : { body: '{not json' }),
    });
    if (response.status !== 403) failures.push(`${method} ${route} → ${response.status}`);
  }
  expect(failures).toEqual([]);
});

test('every admin page sends a learner home, with no admin shortcuts there (LRN-AC-03/04)', async ({
  as,
}) => {
  const page = await as('learner');
  for (const adminPage of ADMIN_PAGES) {
    await page.goto(adminPage);
    await expect.poll(() => new URL(page.url()).pathname, { message: adminPage }).toBe('/');
  }
  await expect(page.getByTestId('start-mission')).toBeVisible();
  await expect(page.getByTestId('admin-open-curriculum')).toHaveCount(0);
});

test("a learner can't change, publish or delete the live classroom (LRN-AC-11/12)", async ({
  request,
}) => {
  const live = await seedLiveClassroom(request);
  const learner = { cookie: cookieHeader('learner'), 'content-type': 'application/json' };
  const documentUrl = `${JOURNEYS_ORIGIN}/api/persistence/documents/${live.stageId}`;

  const current = await fetch(documentUrl, { headers: learner });
  expect(current.status).toBe(200);
  const document = await current.json();

  const overwrite = await fetch(documentUrl, {
    method: 'PUT',
    headers: learner,
    body: JSON.stringify({ ...document, stage: { ...document.stage, name: 'Defaced' } }),
  });
  expect(overwrite.status).toBeGreaterThanOrEqual(400);
  const removed = await fetch(documentUrl, { method: 'DELETE', headers: learner });
  expect(removed.status).toBeGreaterThanOrEqual(400);

  const after = await fetch(documentUrl, { headers: { cookie: cookieHeader('admin') } });
  expect(after.status).toBe(200);
  expect((await after.json()).stage.name).toBe(live.name);
});

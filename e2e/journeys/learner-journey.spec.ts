/**
 * A learner's mission, start to finish, against the real server
 * (LRN-HOME-*, LRN-CLS-*, LRN-QZ-*, LRN-AC-10 in
 * tests/manual/admin-vs-learner-test-cases.md).
 */
import type { Page } from '@playwright/test';

import { JOURNEYS_ORIGIN } from './env';
import { goToSlide } from './fixtures/classroom';
import { PROBE, QUIZ, seedLiveClassroom, sql, type SeededClassroom } from './fixtures/seed';
import { cookieHeader, ownerIdOf } from './fixtures/session';
import { expect, test } from './fixtures/test';

test.describe.configure({ mode: 'serial' });

let live: SeededClassroom & { candidateId: string };

test.beforeAll(async ({ request }) => {
  live = await seedLiveClassroom(request, 'L1');
});

/** Every course document the page fetched, as text. */
function captureDocuments(page: Page): string[] {
  const bodies: string[] = [];
  page.on('response', async (response) => {
    if (!/\/api\/(persistence\/documents|stages)\//.test(response.url())) return;
    try {
      bodies.push(await response.text());
    } catch {
      // A redirect or aborted body: nothing to inspect.
    }
  });
  return bodies;
}

async function openLiveClassroom(page: Page) {
  await page.goto('/');
  await page.getByTestId('start-mission').click({ timeout: 30_000 });
  await page.waitForURL(new RegExp(`/classroom/${live.stageId}\\b`), { timeout: 30_000 });
}

async function scoresOf(owner: string) {
  return sql<{ earned: number; total: number; attempt_id: string }>(
    'SELECT earned, total, attempt_id FROM classroom_quiz_scores WHERE stage_id = $1 AND owner_id = $2 ORDER BY created_at',
    [live.stageId, owner],
  );
}

test('Start Mission opens the live classroom, and its slides play in order (LRN-HOME-03, LRN-CLS-01/03)', async ({
  as,
}) => {
  const page = await as('learner');
  await openLiveClassroom(page);
  await expect(page.getByText(live.titles[0]).filter({ visible: true }).first()).toBeVisible();
  await goToSlide(page, 2);
  await expect(page.getByText(live.titles[1]).filter({ visible: true }).first()).toBeVisible();
  await goToSlide(page, 3);
  await expect(page.getByRole('button', { name: /start quiz/i })).toBeVisible();
});

test('the quiz: the answer key stays on the server until the learner submits (LRN-QZ-01..06, LRN-QZ-14)', async ({
  as,
}) => {
  const page = await as('learner');
  const documents = captureDocuments(page);
  await openLiveClassroom(page);
  await goToSlide(page, 3);
  await page.getByRole('button', { name: /start quiz/i }).click();

  // Before submitting: neither the page nor anything it downloaded holds the key.
  await expect(page.getByText(QUIZ.single.question)).toBeVisible();
  expect(documents.length).toBeGreaterThan(0);
  for (const body of documents) expect(body).not.toContain(QUIZ.analysisMarker);
  await expect(page.getByText(QUIZ.analysisMarker)).toHaveCount(0);

  // One right (1 point), one half right (0 of 2 points).
  await page.getByText(QUIZ.single.right, { exact: true }).click();
  await page.getByText(QUIZ.multiple.right[0], { exact: true }).click();
  await page.getByRole('button', { name: /submit answers/i }).click();

  // After submitting, the server's grading brings the explanations with it.
  await expect(page.getByText(QUIZ.analysisMarker).filter({ visible: true }).first()).toBeVisible({
    timeout: 30_000,
  });
  await expect.poll(() => scoresOf(ownerIdOf('learner'))).toHaveLength(1);
  const [score] = await scoresOf(ownerIdOf('learner'));
  expect(score).toMatchObject({ earned: 1, total: 3 });

  // The report survives a reload (LRN-QZ-06).
  await page.reload();
  await goToSlide(page, 3);
  await expect(page.getByText(QUIZ.analysisMarker).filter({ visible: true }).first()).toBeVisible({
    timeout: 30_000,
  });
});

test('a forged score is ignored: the server grades the answers it is sent (LRN-QZ-13)', async () => {
  const post = (body: Record<string, unknown>) =>
    fetch(`${JOURNEYS_ORIGIN}/api/classroom/quiz-submit`, {
      method: 'POST',
      headers: { cookie: cookieHeader('otherLearner'), 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
  const sceneId = `${live.stageId}-quiz`;
  const forged = await post({
    stageId: live.stageId,
    sceneId,
    attemptId: 'journey-forged',
    answers: { 'q-single': 'B' },
    earned: 999,
    total: 3,
    results: [],
  });
  expect(forged.ok).toBe(true);
  // Resubmitting the same attempt with the right answers changes nothing.
  await post({
    stageId: live.stageId,
    sceneId,
    attemptId: 'journey-forged',
    answers: { 'q-single': 'A', 'q-multiple': ['A', 'B'] },
  });
  expect(await scoresOf(ownerIdOf('otherLearner'))).toEqual([
    expect.objectContaining({ earned: 0, total: 3, attempt_id: 'journey-forged' }),
  ]);
  // The score route the browser used to report to is gone.
  const old = await fetch(`${JOURNEYS_ORIGIN}/api/classroom/analytics/quiz-score`, {
    method: 'POST',
    headers: { cookie: cookieHeader('otherLearner'), 'content-type': 'application/json' },
    body: JSON.stringify({ stageId: live.stageId, sceneId, attemptId: 'x', earned: 3, total: 3 }),
  });
  expect(old.status).toBe(404);
});

test("an L2 learner sees the probe pack's prompts, never the assessor rubric (LRN-AC-10)", async ({
  as,
  request,
}) => {
  const l2 = await seedLiveClassroom(request, 'L2');
  const page = await as('learner');
  const documents = captureDocuments(page);
  await page.goto(`/classroom/${l2.stageId}?from=curriculum-release&level=L2`);
  await goToSlide(page, 3);
  await expect(page.getByText(PROBE.stem).filter({ visible: true }).first()).toBeVisible();
  await expect(page.getByText(PROBE.rubricMarker)).toHaveCount(0);
  for (const body of documents) expect(body).not.toContain(PROBE.rubricMarker);
});

test('with nothing live, Start Mission says so instead of opening a classroom (LRN-HOME-04)', async ({
  as,
}) => {
  // Runs last in this file: it takes every classroom off the air. Later files seed their own.
  await sql('DELETE FROM curriculum_releases');
  const page = await as('learner');
  await page.goto('/');
  await page.getByTestId('start-mission').click({ timeout: 30_000 });
  await expect(page.getByText(/classroom not released yet/i).first()).toBeVisible();
  expect(new URL(page.url()).pathname).toBe('/');
});

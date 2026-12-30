/**
 * An admin's console, against the real server (ADM-NAV-*, ADM-CUR-*,
 * ADM-LRN-*, ADM-CLS-01, X-01 in tests/manual/admin-vs-learner-test-cases.md).
 */
import { JOURNEYS_ORIGIN } from './env';
import { goToSlide } from './fixtures/classroom';
import {
  addCandidate,
  approveCandidate,
  PROBE,
  seedClassroom,
  seedLiveClassroom,
  sql,
} from './fixtures/seed';
import { cookieHeader } from './fixtures/session';
import { expect, test } from './fixtures/test';

test.describe.configure({ mode: 'serial' });

const liveStageId = async (level: 'L1' | 'L2') => {
  const response = await fetch(`${JOURNEYS_ORIGIN}/api/curriculum/rsaf-commands?level=${level}`, {
    headers: { cookie: cookieHeader('learner') },
  });
  return ((await response.json()) as { stageId: string | null }).stageId;
};

test('home links to the console, and the sidebar reaches every admin page (ADM-NAV-01/02)', async ({
  as,
}) => {
  const page = await as('admin');
  await page.goto('/');
  await page.getByTestId('admin-open-curriculum').click();
  await expect(page.getByTestId('admin-curriculum-page')).toBeVisible();
  for (const [link, pageId] of [
    ['admin-characters-link', 'admin-characters-page'],
    ['admin-learners-link', 'admin-learners-page'],
    ['admin-question-bank-link', 'admin-question-bank-page'],
    ['admin-prompts-link', 'admin-prompts-page'],
    ['admin-curriculum-link', 'admin-curriculum-page'],
  ]) {
    await page.getByTestId(link).click();
    await expect(page.getByTestId(pageId), link).toBeVisible();
  }
});

test('Manage characters opens the classroom it was clicked on, at its own level', async ({
  as,
  request,
}) => {
  // A live L1 classroom is what the page used to fall back to.
  await seedLiveClassroom(request, 'L1');
  const l2 = await seedClassroom(request, { level: 'L2' });
  const candidateId = await addCandidate(l2.stageId, {
    level: 'L2',
    label: 'Journey L2 characters',
  });

  const page = await as('admin');
  await page.goto(`/admin/characters?candidateId=${candidateId}`);
  const picker = page.locator('#admin-characters-classroom');
  await expect(page.getByRole('button', { name: 'L2', exact: true })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await expect(picker).toHaveValue(candidateId);

  // Picking a level still works after arriving by link.
  await page.getByRole('button', { name: 'L1', exact: true }).click();
  await expect(picker).not.toHaveValue(candidateId);
});

test('approving a candidate makes it what learners open, at its own level only (ADM-CUR-12/14, X-01)', async ({
  as,
  request,
}) => {
  const first = await seedLiveClassroom(request, 'L1');
  const l2Before = await liveStageId('L2');
  const next = await seedClassroom(request, { level: 'L1' });
  const candidateId = await addCandidate(next.stageId, {
    level: 'L1',
    label: 'Journey next release',
  });

  const page = await as('admin');
  await page.goto('/admin/curriculum');
  const card = page.getByTestId(`admin-candidate-${candidateId}`);
  await expect(card).toBeVisible();
  // Seeded classrooms have no stored audio, so approval lists that issue first.
  await expect(card).toContainText('Needs attention');
  await card.getByTestId('admin-approve').click();
  const review = page.getByTestId('admin-approve-issues-dialog');
  await expect(review).toContainText('Missing audio');
  await review.getByRole('button', { name: 'Fix first' }).click();
  await expect(review).toHaveCount(0);
  await card.getByTestId('admin-approve').click();
  await page.getByTestId('admin-approve-anyway').click();
  await expect(page.getByTestId('admin-live-release')).toContainText(next.stageId);

  expect(await liveStageId('L1')).toBe(next.stageId);
  expect(await liveStageId('L2')).toBe(l2Before);

  // A learner who had the old one open lands on the new one from home.
  const learner = await as('learner');
  await learner.goto(`/classroom/${first.stageId}?from=curriculum-release&level=L1`);
  await learner.goto('/');
  await learner.getByTestId('start-mission').click({ timeout: 30_000 });
  await learner.waitForURL(new RegExp(`/classroom/${next.stageId}\\b`));
});

test('a candidate that is still generating cannot be approved (ADM-CUR-13)', async ({
  request,
}) => {
  const classroom = await seedClassroom(request);
  const candidateId = await addCandidate(classroom.stageId);
  await sql("UPDATE curriculum_candidates SET status = 'generating' WHERE id = $1", [candidateId]);
  const response = await fetch(`${JOURNEYS_ORIGIN}/api/admin/curriculum/rsaf-commands/approve`, {
    method: 'POST',
    headers: { cookie: cookieHeader('admin'), 'content-type': 'application/json' },
    body: JSON.stringify({ candidateId }),
  });
  expect(response.status).toBe(409);
});

test('deleting a candidate removes its card; deleting an unknown one is a 404 (ADM-CUR-15/17)', async ({
  as,
  request,
}) => {
  const classroom = await seedClassroom(request);
  const candidateId = await addCandidate(classroom.stageId, { label: 'Journey to delete' });
  const page = await as('admin');
  await page.goto('/admin/curriculum');
  const card = page.getByTestId(`admin-candidate-${candidateId}`);
  page.once('dialog', (dialog) => dialog.accept());
  await card.getByTestId('admin-delete-candidate').click();
  await expect(card).toHaveCount(0);
  expect(await sql('SELECT 1 FROM curriculum_candidates WHERE id = $1', [candidateId])).toEqual([]);

  const unknown = await fetch(
    `${JOURNEYS_ORIGIN}/api/admin/curriculum/rsaf-commands/candidates/journey-no-such-candidate`,
    { method: 'DELETE', headers: { cookie: cookieHeader('admin') } },
  );
  expect(unknown.status).toBe(404);
});

test("the Learners page lists a learner's quiz attempt on the live classroom (ADM-LRN-02)", async ({
  as,
  request,
}) => {
  const live = await seedLiveClassroom(request, 'L1');
  const submit = await fetch(`${JOURNEYS_ORIGIN}/api/classroom/quiz-submit`, {
    method: 'POST',
    headers: { cookie: cookieHeader('learner'), 'content-type': 'application/json' },
    body: JSON.stringify({
      stageId: live.stageId,
      sceneId: `${live.stageId}-quiz`,
      attemptId: 'journey-admin-view',
      answers: { 'q-single': 'A', 'q-multiple': ['A', 'B'] },
    }),
  });
  expect(submit.ok).toBe(true);

  const page = await as('admin');
  await page.goto('/admin/learners');
  const roster = page.getByTestId('admin-learners-page');
  await expect(roster.getByText('Lee Learner').first()).toBeVisible();
});

test('the Learners page shows each level its own learners', async ({ as, request }) => {
  await seedLiveClassroom(request, 'L1');
  const l2 = await seedLiveClassroom(request, 'L2');
  const learner = await as('learner');
  const visited = learner.waitForResponse(
    (response) => response.url().includes('/api/classroom/analytics/') && response.ok(),
  );
  await learner.goto(`/classroom/${l2.stageId}?from=curriculum-release&level=L2`);
  await visited;

  const page = await as('admin');
  await page.goto('/admin/learners');
  const roster = page.getByTestId('admin-learners-page');
  await expect(roster.getByText('No learner activity recorded yet.')).toBeVisible();
  await roster.getByRole('button', { name: 'L2', exact: true }).click();
  await expect(roster.getByText('Lee Learner').first()).toBeVisible();
  await expect(roster).toContainText(l2.stageId);
  await roster.getByRole('button', { name: 'L1', exact: true }).click();
  await expect(roster.getByText('Lee Learner')).toHaveCount(0);
});

test('the pass mark accepts 0–100 and refuses anything else (ADM-LRN-09/10/11)', async () => {
  const put = (passPercent: unknown) =>
    fetch(`${JOURNEYS_ORIGIN}/api/admin/quiz-settings`, {
      method: 'PUT',
      headers: { cookie: cookieHeader('admin'), 'content-type': 'application/json' },
      body: JSON.stringify({ passPercent }),
    }).then((response) => response.status);
  for (const bad of [-1, 101, 'seventy', null]) expect(await put(bad), String(bad)).toBe(400);
  for (const good of [0, 100, 70]) expect(await put(good), String(good)).toBe(200);
  const read = await fetch(`${JOURNEYS_ORIGIN}/api/admin/quiz-settings`, {
    headers: { cookie: cookieHeader('admin') },
  });
  expect(await read.json()).toMatchObject({ passPercent: 70 });
});

test('an admin sees the probe rubric that learners never get (ADM-CLS-01)', async ({
  as,
  request,
}) => {
  const l2 = await seedLiveClassroom(request, 'L2');
  const page = await as('admin');
  await page.goto(`/classroom/${l2.stageId}?from=curriculum-release&level=L2`);
  await goToSlide(page, 3);
  await expect(page.getByText(PROBE.stem).filter({ visible: true }).first()).toBeVisible();
  await expect(page.getByText(PROBE.rubricMarker).filter({ visible: true }).first()).toBeVisible();
});

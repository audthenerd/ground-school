import { test, expect } from '../fixtures/base';
import { HomePage } from '../pages/home.page';
import { createSettingsStorage } from '../fixtures/test-data/settings';

const SETTINGS_STORAGE = createSettingsStorage();

test.describe('Admin curriculum', () => {
  test.describe.configure({ timeout: 90_000 });

  test.beforeEach(async ({ page }) => {
    await page.addInitScript((settings) => {
      localStorage.setItem('maic:account:settings-storage', settings);
      localStorage.setItem('locale', 'en-US');
    }, SETTINGS_STORAGE);
  });

  test('non-admin is redirected away from /admin/curriculum and has no shield on home', async ({
    page,
    mockApi,
  }) => {
    await mockApi.mockAuthSession({ authenticated: true, isAdmin: false, name: 'Learner' });
    await mockApi.mockAdminCurriculum();

    // Hit the admin route first: the client gate redirects before the heavy home
    // library queries run, so this stays reliable on a cold Next compile.
    await page.goto('/admin/curriculum', { waitUntil: 'domcontentloaded' });
    await expect.poll(() => new URL(page.url()).pathname, { timeout: 60_000 }).toBe('/');
    await expect(page.getByTestId('admin-curriculum-page')).toHaveCount(0);

    const home = new HomePage(page);
    await expect(home.logo).toBeVisible({ timeout: 30_000 });
    await expect(home.adminOpenCurriculum).toHaveCount(0);
  });

  test('admin can open curriculum, generate a candidate, and approve a ready one', async ({
    page,
    mockApi,
  }) => {
    await mockApi.mockAuthSession({
      authenticated: true,
      isAdmin: true,
      email: 'admin@example.com',
    });
    const admin = await mockApi.mockAdminCurriculum({
      candidates: [
        {
          id: 'cand-ready',
          stageId: 'stage-ready',
          label: 'Ready sortie',
          status: 'ready',
          outlineTitle: 'RSAF Commands',
          scenesCompleted: 2,
          scenesTotal: 2,
        },
      ],
    });

    const home = new HomePage(page);
    await home.goto();
    await expect(home.adminOpenCurriculum).toBeVisible({ timeout: 30_000 });
    await home.adminOpenCurriculum.click();
    await expect(page).toHaveURL(/\/admin\/curriculum/, { timeout: 60_000 });

    const curriculum = page.getByTestId('admin-curriculum-page');
    await expect(curriculum).toBeVisible({ timeout: 30_000 });
    await expect(page.getByTestId('admin-live-release')).toContainText(/No classroom is live yet/i);
    await expect(page.getByTestId('admin-candidate-cand-ready')).toBeVisible();

    page.once('dialog', (dialog) => dialog.accept());
    await page.getByTestId('admin-approve').click();
    await expect.poll(() => admin.approveCalls.length).toBe(1);
    await expect(page.getByTestId('admin-live-release')).toContainText('stage-ready');

    await page.getByTestId('admin-generate-candidates').click();
    await expect.poll(() => admin.generateCalls).toMatchObject([{ count: 1, level: 'L1' }]);
    await expect(page.getByTestId(/admin-candidate-cand-/)).toHaveCount(2);

    page.once('dialog', (dialog) => dialog.accept());
    await page
      .getByTestId('admin-candidate-cand-ready')
      .getByTestId('admin-delete-candidate')
      .click();
    await expect.poll(() => admin.deleteCalls.length).toBe(1);
    await expect(page.getByTestId('admin-candidate-cand-ready')).toHaveCount(0);
  });

  test('admin can fix a candidate issue or approve with it open', async ({ page, mockApi }) => {
    await mockApi.mockAuthSession({
      authenticated: true,
      isAdmin: true,
      email: 'admin@example.com',
    });
    const issue = {
      kind: 'flashcards',
      title: 'Fallback flashcards',
      slides: [],
      where: null,
      effect: 'Learners get generic prompts.',
      count: 1,
      fix: { action: 'flashcards', label: 'Regenerate flashcards' },
    };
    const ready = (id: string) => ({
      id,
      stageId: `stage-${id}`,
      label: id,
      status: 'ready' as const,
    });
    const admin = await mockApi.mockAdminCurriculum({
      candidates: [ready('cand-fix'), ready('cand-open')],
      issues: { 'cand-fix': [issue], 'cand-open': [issue] },
      extraModels: ['other:model'],
    });
    await page.goto('/admin/curriculum', { waitUntil: 'domcontentloaded' });

    const card = page.getByTestId('admin-candidate-cand-fix');
    await expect(card).toContainText('Needs attention', { timeout: 60_000 });
    const fix = card.getByTestId('admin-candidate-fix-flashcards');
    await fix.click();
    await expect(fix).toContainText('Regenerating flashcards');
    await expect(card.getByTestId('admin-approve')).toBeDisabled();
    await expect(card.getByTestId('admin-delete-candidate')).toBeDisabled();

    admin.finishRepair('cand-fix', 'The current flashcards were kept.');
    await expect(card.getByRole('alert')).toHaveText('The current flashcards were kept.');
    await card.getByRole('button', { name: 'Retry with this model' }).click();
    await expect
      .poll(() => admin.repairCalls.at(-1))
      .toEqual({
        kind: 'flashcards',
        model: 'other:model',
      });
    admin.finishRepair('cand-fix');
    await expect(card.getByTestId('admin-candidate-narration-cand-fix')).toBeVisible();
    await expect(card).not.toContainText('Needs attention');

    const open = page.getByTestId('admin-candidate-cand-open');
    await open.getByTestId('admin-approve').click();
    const review = page.getByTestId('admin-approve-issues-dialog');
    await expect(review).toContainText('Fallback flashcards');
    await review.getByRole('button', { name: 'Fix first' }).click();
    await expect(review).toHaveCount(0);
    expect(admin.approveCalls).toHaveLength(0);
    await open.getByTestId('admin-approve').click();
    await page.getByTestId('admin-approve-anyway').click();
    await expect.poll(() => admin.approveCalls.length).toBe(1);
  });

  test('admin can resume a failed candidate with another model or skip its failed scene', async ({
    page,
    mockApi,
  }) => {
    await mockApi.mockAuthSession({
      authenticated: true,
      isAdmin: true,
      email: 'admin@example.com',
    });
    const failed = (id: string) => ({
      id,
      stageId: `stage-${id}`,
      label: id,
      status: 'failed' as const,
      runState: 'paused',
      step: 'scene:7:content',
      errorStep: 'scene:7:content',
      errorMessage: 'Failed to generate content',
      errorCode: 'GENERATION_FAILED',
      failedScene: { index: 7, title: 'Command match', type: 'interactive' },
      attempts: 6,
      model: 'google:gemini-3.5-flash-lite',
      scenesCompleted: 7,
      scenesTotal: 11,
    });
    const admin = await mockApi.mockAdminCurriculum({
      candidates: [failed('cand-a'), failed('cand-b')],
      extraModels: ['other:model'],
    });
    await page.goto('/admin/curriculum', { waitUntil: 'domcontentloaded' });

    const panel = page.getByTestId('admin-candidate-failure-cand-a');
    await expect(panel).toContainText('Could not generate the activity “Command match” (scene 8)', {
      timeout: 60_000,
    });
    await expect(panel).toContainText('7 of 11 scenes are saved.');
    const details = page.getByTestId('admin-candidate-activity-toggle-cand-a');
    await expect(details).toContainText('Technical details');
    await expect(page.getByTestId('admin-candidate-activity-cand-a')).toHaveCount(0);
    await details.click();
    await expect(page.getByTestId('admin-candidate-activity-cand-a')).toBeVisible();

    await panel.getByTestId('admin-resume-other-model-cand-a').click();
    await panel.getByRole('button', { name: 'Retry with this model' }).click();
    await expect.poll(() => admin.resumeCalls).toEqual([{ model: 'other:model' }]);

    await page.getByTestId('admin-skip-scene-cand-b').click();
    await expect.poll(() => admin.resumeCalls.at(-1)).toEqual({ skipScene: 7 });
  });
});

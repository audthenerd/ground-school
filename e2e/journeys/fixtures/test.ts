/**
 * The journeys' `test`: a page signed in as a chosen user, in English, with
 * autoplay off so a classroom waits for the test's clicks.
 */
import { test as base, type Browser, type Page } from '@playwright/test';

import { createSettingsStorage, SETTINGS_KV_KEY } from '../../fixtures/test-data/settings';
import { signIn, type UserName } from './session';

const SETTINGS = createSettingsStorage({ autoPlayLecture: false });

export async function pageAs(browser: Browser, user: UserName | null): Promise<Page> {
  const context = await browser.newContext({ locale: 'en-US' });
  if (user) await signIn(context, user);
  await context.addInitScript(
    ({ key, settings }) => {
      localStorage.setItem(key, settings);
      localStorage.setItem('locale', 'en-US');
    },
    { key: SETTINGS_KV_KEY, settings: SETTINGS },
  );
  return context.newPage();
}

type Fixtures = {
  /** Opens a page signed in as `user` (null: signed out); closed after the test. */
  as: (user: UserName | null) => Promise<Page>;
};

export const test = base.extend<Fixtures>({
  as: async ({ browser }, use) => {
    const pages: Page[] = [];
    await use(async (user) => {
      const page = await pageAs(browser, user);
      pages.push(page);
      return page;
    });
    for (const page of pages) await page.context().close();
  },
});

export { expect } from '@playwright/test';

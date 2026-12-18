/** Moving through a classroom the way a learner does: the toolbar's Next button. */
import { expect, type Page } from '@playwright/test';

/** The toolbar's "2/3" counter: the current slide, 1-based. */
export async function currentSlide(page: Page): Promise<number> {
  const counter = page.getByText(/^\s*\d+\s*\/\s*\d+\s*$/).first();
  await counter.waitFor({ state: 'visible', timeout: 30_000 });
  return Number((await counter.innerText()).split('/')[0].trim());
}

/** Click Next until the toolbar shows slide `target` (1-based). */
export async function goToSlide(page: Page, target: number): Promise<void> {
  const next = page.locator('button[aria-label="Next scene"]');
  for (let guard = 0; guard < 20; guard++) {
    const at = await currentSlide(page);
    if (at === target) return;
    if (at > target) throw new Error(`Already past slide ${target} (at ${at})`);
    await next.click();
    await expect.poll(() => currentSlide(page)).toBe(at + 1);
  }
  throw new Error(`Never reached slide ${target}`);
}

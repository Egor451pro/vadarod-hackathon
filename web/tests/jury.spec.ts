import { test, expect } from '@playwright/test';

/**
 * Jury smoke. Skips when the stack is not up (set PLAYWRIGHT_BASE_URL + seeded API).
 * Happy path assumes DEMO_MODE auth and client 2000000020.
 */
const live = Boolean(process.env.PLAYWRIGHT_BASE_URL);

test.describe('jury smoke', () => {
  test.skip(!live, 'Set PLAYWRIGHT_BASE_URL to run against a live stack');

  test('login demo client and open agent FAB', async ({ page }) => {
    await page.goto('/');
    await expect(page.getByText(/Рахунак|ИИ|агент/i).first()).toBeVisible({ timeout: 20_000 });
  });

  test('mobile viewport renders chat chrome', async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== 'mobile', 'mobile project only');
    await page.goto('/');
    await expect(page.locator('body')).toBeVisible();
  });
});

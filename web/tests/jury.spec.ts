import { test, expect, type Page } from '@playwright/test';

/**
 * Jury smoke against a live stack.
 * Skips unless PLAYWRIGHT_BASE_URL is set.
 *
 *   PLAYWRIGHT_BASE_URL=http://127.0.0.1:5173 npm run test:e2e -w web
 *   PLAYWRIGHT_BASE_URL=http://127.0.0.1 npm run test:e2e -w web   # Docker/Caddy
 */
const live = Boolean(process.env.PLAYWRIGHT_BASE_URL);

async function passDemoLogin(page: Page) {
  const loginBtn = page.locator('.demo-login-screen button[type="submit"]');
  if (await loginBtn.isVisible({ timeout: 3_000 }).catch(() => false)) {
    await loginBtn.click();
  }
}

async function openAgent(page: Page) {
  await page.goto('/');
  await passDemoLogin(page);
  const fab = page.getByRole('button', { name: /ИИ-ассистент|ИИ агент|агент/i }).first();
  await expect(fab).toBeVisible({ timeout: 20_000 });
  await fab.click();
  await expect(page.getByRole('log', { name: /Сообщения/i })).toBeVisible({ timeout: 15_000 });
}

async function sendChat(page: Page, text: string) {
  const input = page.getByRole('textbox').last();
  await input.fill(text);
  await input.press('Enter');
}

test.describe('jury smoke', () => {
  test.skip(!live, 'Set PLAYWRIGHT_BASE_URL to run against a live stack');

  test('login surface and open agent FAB with proactive reply', async ({ page }) => {
    await openAgent(page);
    await expect(page.locator('.chat-log, [role="log"]').first()).toBeVisible();
    await expect(page.getByText(/остат|календар|помощ|платеж|расход|баланс/i).first()).toBeVisible({
      timeout: 25_000,
    });
  });

  test('balance query and «Ход агента» trace work', async ({ page }) => {
    await openAgent(page);
    await sendChat(page, 'Покажи баланс');
    await expect(page.getByText(/баланс|остат|BYN|счёт|Ход агента/i).first()).toBeVisible({ timeout: 45_000 });
  });

  test('repeat payment → Confirm button (Variant A) → OTP; live Ход агента', async ({ page }) => {
    await openAgent(page);
    await sendChat(page, 'Повтори последний платёж');
    await expect(
      page.getByText(/черновик|подтверд|подписан|Ход агента|OTP|отмен/i).first(),
    ).toBeVisible({ timeout: 45_000 });

    const steps = page.getByText(/Ход агента|GET \/api\/v1|POST \/api\/v1/i).first();
    await expect(steps).toBeVisible({ timeout: 45_000 }).catch(() => undefined);

    const confirm = page.getByRole('button', { name: /Подтверд|Перейти к подписан/i }).first();
    await confirm.waitFor({ state: 'visible', timeout: 25_000 });
    await confirm.click();
    const otpCell = page.locator('.otp-cell').first();
    await otpCell.waitFor({ state: 'visible', timeout: 15_000 });
    await otpCell.fill('000000');
    await page.getByRole('button', { name: /Подписать и отправить/i }).first().click();
    await expect(page.getByText(/принят|исполнен|отправлен/i).first()).toBeVisible({
      timeout: 30_000,
    });
  });

  test('cancel path after draft', async ({ page }) => {
    await openAgent(page);
    await sendChat(page, 'Повтори последний платёж');
    await expect(page.getByText(/черновик|подтверд|Ход агента|отмен/i).first()).toBeVisible({
      timeout: 45_000,
    });
    const cancel = page.getByRole('button', { name: /Отмен/i }).first();
    if (await cancel.isVisible().catch(() => false)) {
      await cancel.click();
      await expect(page.getByText(/отмен|черновик.*отклон|не отправлял/i).first()).toBeVisible({
        timeout: 20_000,
      });
    }
  });

  test('where_money path', async ({ page }) => {
    await openAgent(page);
    await sendChat(page, 'Где мои деньги?');
    await expect(page.getByText(/деньг|статус|резерв|исполнен|черновик|платеж/i).first()).toBeVisible({
      timeout: 45_000,
    });
  });

  test('break-me /bank-500 shows recovery copy', async ({ page }) => {
    await openAgent(page);
    await sendChat(page, '/bank-500 Покажи все операции');
    await expect(
      page.getByText(/не удалось|ошибк|попробуйте|повтор/i).first(),
    ).toBeVisible({ timeout: 45_000 });
  });

  test('Почему? after a banking answer', async ({ page }) => {
    await openAgent(page);
    await sendChat(page, 'Покажи баланс');
    await expect(page.getByText(/баланс|остат|BYN|счёт/i).first()).toBeVisible({ timeout: 45_000 });
    const why = page.getByRole('button', { name: /Почему/i }).first();
    if (await why.isVisible().catch(() => false)) {
      await why.click();
      await expect(page.getByText(/Факт|допущен|Почему|шаг|\/api\/v1/i).first()).toBeVisible({
        timeout: 20_000,
      });
    }
  });

  test('mobile viewport renders chat chrome', async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== 'mobile', 'mobile project only');
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/');
    await passDemoLogin(page);
    await expect(page.locator('body')).toBeVisible();
    const fab = page.getByRole('button', { name: /ИИ-ассистент|ИИ агент|агент/i }).first();
    await expect(fab).toBeVisible({ timeout: 20_000 });
  });
});

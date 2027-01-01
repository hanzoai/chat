import { test, expect } from '@playwright/test';

test.describe('hanzo chat smoke', () => {
  test('mounts the shell and shows the composer', async ({ page }) => {
    await page.goto('/');
    await expect(page.locator('#root')).not.toBeEmpty({ timeout: 30_000 });
    await expect(page.locator('textarea').first()).toBeVisible({ timeout: 20_000 });
  });

  test('reload keeps the app usable (history persistence path)', async ({ page }) => {
    await page.goto('/');
    await expect(page.locator('#root')).not.toBeEmpty({ timeout: 30_000 });
    await page.reload();
    await expect(page.locator('#root')).not.toBeEmpty({ timeout: 30_000 });
  });

  test('typing into the composer throws no page errors', async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(String(e)));
    await page.goto('/');
    const box = page.locator('textarea').first();
    await expect(box).toBeVisible({ timeout: 20_000 });
    await box.click();
    await box.fill('hello from smoke test');
    await page.keyboard.press('Enter');
    await page.waitForTimeout(800);
    expect(errors.filter((e) => !/fetch|network|Failed to load/i.test(e))).toEqual([]);
  });

  test('renders a streamed reply from a mocked chat completion', async ({ page }) => {
    await page.route('**/v1/chat/completions', async (route) => {
      await route.fulfill({
        status: 200,
        headers: { 'content-type': 'text/event-stream', 'access-control-allow-origin': '*', 'access-control-allow-headers': '*' },
        body: 'data: {"choices":[{"delta":{"content":"Hello smoke"}}]}\n\ndata: [DONE]\n\n',
      });
    });
    await page.goto('/');
    const box = page.locator('textarea').first();
    await expect(box).toBeVisible({ timeout: 20_000 });
    await box.fill('hi');
    await page.keyboard.press('Enter');
    await expect(page.getByText('Hello smoke')).toBeVisible({ timeout: 15_000 });
  });
});



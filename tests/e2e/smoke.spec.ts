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
});

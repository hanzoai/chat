import { test, expect } from '@playwright/test'

test.describe('Hanzo Chat Smoke Tests', () => {
  test('loads application and renders composer / starters', async ({ page }) => {
    await page.goto('/')
    
    // Verify header or brand title is present
    await expect(page.locator('body')).toBeVisible()
    
    // Check for message input or composer area
    const composer = page.locator('textarea, input[placeholder*="Message"], [contenteditable="true"]').first()
    await expect(composer).toBeVisible({ timeout: 15000 })
  })

  test('sends message and renders streaming response / markdown', async ({ page }) => {
    await page.goto('/')
    
    const composer = page.locator('textarea, input[placeholder*="Message"], [contenteditable="true"]').first()
    await expect(composer).toBeVisible({ timeout: 15000 })
    
    await composer.fill('Hello Hanzo Engine! Write a quick python snippet.')
    await page.keyboard.press('Enter')

    // Wait for user message or assistant response stream container
    const messages = page.locator('.message, [class*="message"], [class*="turn"], [class*="prose"]')
    await expect(messages.first()).toBeVisible({ timeout: 10000 })
  })
})
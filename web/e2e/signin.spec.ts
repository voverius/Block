import type { Page } from '@playwright/test'
import { expect, test } from './block'

const main = (page: Page) => page.locator('main.content:visible')

test('the stored app leaves the addresses of a sign-in to the server', async ({ page }) => {
  await page.goto('/')
  await expect
    .poll(() => page.evaluate(() => !!navigator.serviceWorker.controller), { timeout: 15_000 })
    .toBe(true)
  const stored = await page.goto('/any/page')
  expect(stored?.fromServiceWorker()).toBe(true)
  const passed = await page.goto('/cdn-cgi/access/authorized?nonce=1')
  expect(passed?.fromServiceWorker()).toBe(false)
})

test.describe('behind a sign-in page', () => {
  // Without the stored app, the test can stand in for that page.
  test.use({ serviceWorkers: 'block' })

  test('an expired sign-in in front of Block says so and leads back to the page', async ({
    page,
  }) => {
    await page.goto('/#/library')
    await expect(main(page)).toBeVisible()
    let gated = true
    await page.route('**/api/sync**', (route) =>
      gated
        ? route.fulfill({ status: 302, headers: { location: 'https://login.example.org/' } })
        : route.continue(),
    )
    await page.reload()
    await expect(page.getByText('Your sign-in has expired.')).toBeVisible()
    const button = page.getByRole('button', { name: 'Sign in to sync' })
    await expect(button).toBeVisible()
    gated = false
    const asked = page.waitForRequest((r) => r.url().includes('/api/open?at=%23%2Flibrary'))
    await button.click()
    await asked
    await expect(page).toHaveURL(/\/#\/library$/)
    await expect(button).toHaveCount(0)
  })
})

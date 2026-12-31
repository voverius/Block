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

  test('an expired sign-in in front of Block shows nothing and leads back to the page', async ({
    page,
  }) => {
    await page.goto('/#/library')
    await expect(main(page)).toBeVisible()
    let gated = true
    await page.route(/\/api\/(sync|auth\/session)/, (route) =>
      gated
        ? route.fulfill({ status: 302, headers: { location: 'https://login.example.org/' } })
        : route.continue(),
    )
    // The first visit to that page does not help: Block asks for a press, and stays closed.
    const asked = () => page.waitForRequest((r) => r.url().includes('/api/open?at=%23%2Flibrary'))
    const first = asked()
    await page.reload()
    await first
    const button = page.getByRole('button', { name: 'Sign in' })
    await expect(button).toBeVisible()
    await expect(page.locator('main.content')).toHaveCount(0)
    gated = false
    const second = asked()
    await button.click()
    await second
    await expect(page).toHaveURL(/\/#\/library$/)
    await expect(main(page)).toBeVisible()
  })

  test('signed out, a page shows nothing and goes to the page to sign in on', async ({
    page,
    errors,
  }) => {
    await page.goto('/#/library')
    await expect(main(page)).toBeVisible()
    await page.route('**/api/auth/login', (route) =>
      route.fulfill({ contentType: 'text/html', body: 'Sign in to Block' }),
    )
    await page.route('**/api/auth/session', (route) =>
      route.fulfill({ json: { login: true, signed_in: false, person: null, people: [] } }),
    )
    await page.route('**/api/sync**', (route) =>
      route.fulfill({ status: 401, json: { error: 'sign in required' } }),
    )
    await page.goto('about:blank')
    // Whatever shows on the way there is noted: the app itself never may.
    await page.addInitScript(() => {
      new MutationObserver(() => {
        if (document.querySelector('main.content')) localStorage.setItem('seen', 'yes')
      }).observe(document, { childList: true, subtree: true })
    })
    await page.goto('/#/library')
    await expect(page.getByText('Sign in to Block')).toBeVisible()
    expect(await page.evaluate(() => localStorage.getItem('seen'))).toBeNull()
    // Nor when the server is out of reach.
    await page.route('**/api/**', (route) => route.abort())
    await page.goto('/#/library')
    await expect(page.getByText('Sign in to open Block')).toBeVisible()
    await expect(page.locator('main.content')).toHaveCount(0)
    // The browser logs the requests cut off here itself.
    errors.splice(0, errors.length, ...errors.filter((e) => !e.includes('ERR_FAILED')))
  })
})

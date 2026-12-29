import { randomUUID } from 'node:crypto'
import type { Page } from '@playwright/test'
import { expect, test, unique, type Server } from './block'

const isPhone = (page: Page) => page.viewportSize()!.width < 768

// `home` is one setting shared by every test: put it back.
test.afterEach(async ({ server }) => {
  await setHome(server, 'overview')
})

async function setHome(server: Server, home: string) {
  const rows = await server.rows('budget_settings')
  const value = rows.find((row) => row.id === 'app')?.value as object | undefined
  const res = await server.push({
    budget_settings: [{ id: 'app', value: { ...value, home } }],
  })
  expect(res.status()).toBe(200)
}

/** What this device would read before its first paint. */
const cachedHome = (page: Page) =>
  page.evaluate(
    () => (JSON.parse(localStorage.getItem('block.settings') ?? '{}') as { home?: string }).home,
  )

/** Opens the bare address the way a new launch does. */
async function launch(page: Page) {
  await page.goto('about:blank')
  await page.goto('/')
}

test('the page picked as home is where the bare address leads', async ({ page, server }) => {
  await page.goto('/#/settings')
  await page.getByRole('button', { name: /^Home/ }).click()
  await page.getByRole('option', { name: 'Calendar', exact: true }).click()
  await server.waitFor(
    'budget_settings',
    (row) => (row.value as { home?: string }).home === 'calendar',
  )
  await launch(page)
  await expect(page).toHaveURL(/#\/calendar/)
  // A reload stays where it is.
  await page.goto('/#/reports')
  await page.reload()
  await expect(page).toHaveURL(/#\/reports/)
})

test('a list can be home, for the bare address and the logo', async ({ page, server }) => {
  const name = unique('Home')
  const { list } = await server.list(name)
  await setHome(server, `loc:${list}`)
  const there = new RegExp(`#/folders/list/${list}`)
  await page.goto('/#/settings')
  await expect.poll(() => cachedHome(page)).toBe(`loc:${list}`)
  await launch(page)
  await expect(page).toHaveURL(there)
  await page.goto('/#/reports')
  const logo = page.getByRole('button', { name: `Block, open ${name} list`, exact: true })
  await logo.click()
  await expect(page).toHaveURL(there)
  await page.goBack()
  await expect(page).toHaveURL(/#\/reports/)
})

test('on a phone Overview stays reachable when the logo leads elsewhere', async ({
  page,
  server,
}) => {
  test.skip(!isPhone(page), 'phones only')
  await setHome(server, 'calendar')
  await page.goto('/#/settings')
  await expect.poll(() => cachedHome(page)).toBe('calendar')
  const logo = page.getByRole('button', { name: 'Block, open Calendar', exact: true })
  await logo.tap()
  await expect(page).toHaveURL(/#\/calendar/)
  // Calendar has its own place in the bar, so only that one is lit.
  const bar = page.getByRole('navigation', { name: 'Apps' })
  await expect(bar.locator('[aria-current=page]')).toHaveText('Calendar')
  const menu = page.getByRole('banner').getByRole('button', { name: 'Menu' })
  await menu.tap()
  await page.getByRole('menuitemradio', { name: 'Overview' }).tap()
  await expect(page).toHaveURL(/#\/today$/)
  await expect(logo).not.toHaveAttribute('aria-current', 'page')
})

test('a home that is gone opens Overview and is not overwritten', async ({ page, server }) => {
  const home = 'loc:00000000-0000-4000-8000-000000000000'
  await setHome(server, home)
  await page.goto('/#/settings')
  await expect.poll(() => cachedHome(page)).toBe(home)
  await launch(page)
  await expect(page).toHaveURL(/#\/today/)
  expect(await cachedHome(page)).toBe(home)
})

test('an opened subscription lists its months as ledger rows', async ({ page, server }) => {
  const id = randomUUID()
  const name = unique('Plan')
  // Last year: twelve months exist and all of them are past due.
  const year = new Date().getFullYear() - 1
  const value = {
    id,
    name,
    category: 'Software',
    currency: 'EUR',
    amount: 1234,
    anchor: `${year}-01-05`,
    years: [],
    stopped: null,
  }
  const series = { id: `sub:${id}`, value }
  expect((await server.push({ budget_settings: [series] })).status()).toBe(200)

  await page.goto('/#/budget')
  await page.getByRole('button', { name: 'Previous year' }).click()
  await page.getByRole('button', { name: `Expand ${name}` }).click()
  const expenses = page.getByRole('region', { name: 'Expenses' })
  const rows = expenses.locator('tr.bd-pay')
  await expect(rows).toHaveCount(12)
  const january = rows.filter({ hasText: `January ${year}` })
  await expect(january).toContainText('€12.34')
  if (isPhone(page)) {
    await expect(january).toContainText(`${year}-01-05 · Overdue`)
    await january.getByRole('button', { name: `Actions for January ${year}` }).tap()
    await page.getByRole('menuitem', { name: 'Mark paid' }).tap()
    await expect(january).toContainText('· Paid')
  } else {
    const cells = january.getByRole('cell')
    await expect(cells.nth(0)).toHaveText(`January ${year}`)
    await expect(cells.nth(1)).toHaveText(`${year}-01-05`)
    await expect(cells.nth(2)).toContainText('Overdue')
    await expect(cells.nth(3)).toHaveText('€12.34')
    await january.hover()
    await january.getByRole('button', { name: 'Mark paid' }).click()
    await expect(cells.nth(2)).toHaveText('Paid')
  }
  await server.waitFor('expenses', (row) => row.series_id === id && row.status === 'paid')
  await server.push({ budget_settings: [{ ...series, deleted_at: Date.now() }] })
})

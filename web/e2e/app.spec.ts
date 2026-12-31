import type { Page } from '@playwright/test'
import { expect, test, unique, watch } from './block'

const isPhone = (page: Page) => page.viewportSize()!.width < 768

/** The page of the current address: hidden ones stay in the document. */
const main = (page: Page) => page.locator('main.content:visible')

test('every page opens without errors or sideways scrolling', async ({ page, server }) => {
  const { list, hash } = await server.list(unique('Pages'))
  await server.task(list, unique('A task with a rather long name that has to fit the page'), {
    start_at: Date.now(),
  })
  const pages = [
    'today',
    'calendar',
    'folders',
    'timer',
    'budget',
    'reports',
    'library',
    'settings',
  ]
  const hashes = [...pages.map((name) => `#/${name}`), hash]
  for (const at of hashes) {
    await page.goto('about:blank')
    await page.goto(`/${at}`)
    await expect(main(page)).toHaveCount(1)
    await expect(main(page)).toContainText(/\w/)
    const over = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    )
    expect(over, `pixels ${at} is wider than the screen`).toBeLessThanOrEqual(0)
  }
})

test('a first space, list and task made in the app survive a reload', async ({ page, server }) => {
  const space = unique('Space')
  const list = unique('List')
  const task = unique('Task')
  await page.goto('/#/folders')
  const tree = page.getByRole('navigation', { name: 'Folders' })
  // The header's "+": an empty tree offers a second button of the same name.
  await tree.locator('header').getByRole('button', { name: 'New space' }).click()
  await tree.getByLabel('New space name').fill(space)
  await tree.getByLabel('New space name').press('Enter')
  await server.waitFor('containers', (row) => row.name === space)
  // A phone opens the new space over the tree.
  await page.goto('/#/folders')
  await tree.getByText(space).hover()
  await tree.getByRole('button', { name: `Add inside ${space}` }).click()
  await page.getByRole('menuitem', { name: /list/i }).click()
  await tree.getByLabel('New list name').fill(list)
  await tree.getByLabel('New list name').press('Enter')
  const { id } = await server.waitFor('containers', (row) => row.name === list)

  await page.goto(`/#/folders/list/${id as string}`)
  await main(page).getByRole('button', { name: 'New task' }).click()
  await page.keyboard.type(task)
  await page.keyboard.press('Enter')
  await expect(main(page).getByText(task)).toBeVisible()
  await server.waitFor('items', (row) => row.name === task && row.container_id === id)
  await page.reload()
  await expect(main(page).getByText(task)).toBeVisible()
})

test('starting and stopping the timer leaves a time entry', async ({ page, server }) => {
  const { list } = await server.list(unique('Timer'))
  const name = unique('Tracked')
  const id = await server.task(list, name)
  await page.goto('/#/timer')
  await page.getByLabel('Search for a task').fill(name)
  await page.getByRole('button', { name: new RegExp(`^${name}`) }).click()
  await page.getByRole('button', { name: `Start timer on ${name}` }).click()
  const running = await server.waitFor(
    'time_entries',
    (row) => row.item_id === id && row.end_at === null,
  )
  await page.goto('/#/timer')
  await page
    .getByRole('button', { name: /^Stop( timer)?$/ })
    .first()
    .click()
  const done = await server.waitFor(
    'time_entries',
    (row) => row.id === running.id && row.end_at !== null,
  )
  expect(done.end_at as number).toBeGreaterThanOrEqual(done.start_at as number)
})

test('a planned block shows on the calendar', async ({ page, server }) => {
  const { list } = await server.list(unique('Calendar'))
  const name = unique('Planned')
  const start = new Date()
  start.setUTCHours(10, 0, 0, 0)
  await server.task(list, name, {
    start_at: start.getTime(),
    due_at: start.getTime() + 2 * 3_600_000,
    start_has_time: 1,
    due_has_time: 1,
  })
  await page.goto('/#/calendar')
  await expect(main(page).locator('.fc-event', { hasText: name })).toBeVisible()
})

test('an expense added in Budget survives a reload', async ({ page, server }) => {
  const name = unique('Expense')
  await page.goto('/#/budget')
  await main(page)
    .getByRole('button', { name: /^Add expense/ })
    .click()
  await page.getByRole('menuitem', { name: 'Expense', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: 'Add expense' })
  await dialog.getByLabel('Name').fill(name)
  await dialog.getByLabel('Amount').fill('12.50')
  await dialog.getByRole('button', { name: /^(Add|Save)/ }).click()
  const row = await server.waitFor('expenses', (expense) => expense.name === name)
  expect(row.amount).toBe(1250)
  await page.reload()
  await expect(main(page).getByText(name).first()).toBeVisible()
})

test('a link to an open task opens it again after a reload', async ({ page, server }) => {
  const { list, hash } = await server.list(unique('Link'))
  const name = unique('Linked')
  const id = await server.task(list, name)
  await page.goto(`/${hash}/task/${id}`)
  for (const reload of [true, false]) {
    await expect(page.getByRole('dialog').getByText(name).first()).toBeVisible()
    expect(new URL(page.url()).hash).toBe(`${hash}/task/${id}`)
    if (reload) await page.reload()
  }
})

test('a second device gets a change made on the first', async ({ page, browser, server }) => {
  const { list, hash } = await server.list(unique('Two devices'))
  const name = unique('Shared')
  await server.task(list, name)
  await page.goto(`/${hash}`)
  await expect(main(page).getByText(name)).toBeVisible()

  const context = await browser.newContext({ baseURL: new URL(page.url()).origin })
  const other = await context.newPage()
  const errors = watch(other)
  await other.goto(`/${hash}`)
  await expect(main(other).getByText(name)).toBeVisible()
  const added = unique('From the other device')
  await main(other).getByRole('button', { name: 'New task' }).click()
  await other.keyboard.type(added)
  await other.keyboard.press('Enter')
  await server.waitFor('items', (row) => row.name === added)
  expect(errors).toEqual([])
  await context.close()

  await page.reload()
  await expect(main(page).getByText(added)).toBeVisible()
})

test('a client older than the server cannot write', async ({ server }) => {
  const min = await server.minBuild()
  expect(min).toBeGreaterThan(0)
  const name = unique('Stale')
  const rows = { containers: [{ id: name, name, source_kind: 'space', position: 1 }] }
  const refused = await server.push(rows, min - 1)
  expect(refused.status()).toBe(426)
  expect(await refused.json()).toMatchObject({ min_build: min })
  expect((await server.rows('containers')).some((row) => row.name === name)).toBe(false)
  expect((await server.push(rows, min)).status()).toBe(200)
})

test('the phone bottom bar and menu reach every page', async ({ page }) => {
  test.skip(!isPhone(page), 'phones only')
  await page.goto('/#/today')
  const bar = page.getByRole('navigation', { name: 'Apps' })
  const labels = ['Plan', 'Timer', 'Block, open Overview', 'Money', 'Library']
  await expect(bar.getByRole('button')).toHaveCount(labels.length)
  for (const [i, label] of labels.entries()) {
    await expect(bar.getByRole('button').nth(i)).toHaveAccessibleName(label)
  }
  const stops = { Plan: 'today', Timer: 'timer', Money: 'budget', Library: 'library' }
  for (const [label, dest] of Object.entries(stops)) {
    await bar.getByRole('button', { name: label }).tap()
    await expect(page).toHaveURL(new RegExp(`#/${dest}`))
  }
  await bar.getByRole('button', { name: 'Block, open Overview' }).tap()
  await expect(page).toHaveURL(/#\/today$/)

  const menu = page.getByRole('banner').getByRole('button', { name: 'Menu' })
  await menu.tap()
  const entries = page.getByRole('menu', { name: 'Menu' }).locator('.cm-item')
  await expect(entries).toHaveText([
    'Overview',
    'Calendar',
    'Folders',
    'Timer',
    'Budget',
    'Reports',
    'Library',
    'Routines',
    'Customize bar',
  ])
  await page.getByRole('menuitem', { name: 'Routines' }).tap()
  await expect(page.getByRole('dialog', { name: 'Routines' })).toBeVisible()
  await page.keyboard.press('Escape')
  const places = {
    Calendar: 'calendar',
    Folders: 'folders',
    Timer: 'timer',
    Budget: 'budget',
    Overview: 'today',
    Reports: 'reports',
    Library: 'library',
  }
  for (const [label, dest] of Object.entries(places)) {
    await menu.tap()
    await page.getByRole('menuitemradio', { name: label }).tap()
    await expect(page).toHaveURL(new RegExp(`#/${dest}`))
    await menu.tap()
    await expect(page.getByRole('menuitemradio', { name: label })).toBeChecked()
    await page.keyboard.press('Escape')
    await expect(page.getByRole('menu')).toHaveCount(0)
  }
  // Settings is behind the one account button, and no key is named where there are none.
  const banner = page.getByRole('banner')
  await expect(banner.getByRole('button')).toHaveCount(3)
  await expect(banner).not.toContainText('Ctrl')
  await banner.getByRole('button', { name: /^Account/ }).tap()
  await page.getByRole('menuitem', { name: 'Settings' }).tap()
  await expect(page).toHaveURL(/#\/settings/)
})

test('the pinned budget summary keeps its gap under the toolbar', async ({ page }) => {
  await page.setViewportSize({ width: page.viewportSize()!.width, height: 500 })
  await page.goto('/#/budget')
  const summary = page.locator('.bd-top > :first-child')
  await expect(summary).toBeVisible()
  // Against the toolbar: on phones the app header above it slides away while scrolling.
  const gap = () =>
    page.locator('.bd-top').evaluate((el) => {
      const bar = el.closest('.content')!.querySelector('.page-bar')!
      const top = el.firstElementChild!.getBoundingClientRect().top
      return Math.round(top - bar.getBoundingClientRect().bottom)
    })
  const atRest = await gap()
  expect(atRest).toBeGreaterThan(0)
  await summary.hover()
  await page.mouse.wheel(0, 600)
  await expect(page.locator('.bd-top')).toHaveClass(/stuck/)
  await expect.poll(gap).toBe(atRest)
})

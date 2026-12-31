import type { Page } from '@playwright/test'
import { expect, test, unique } from './block'

const main = (page: Page) => page.locator('main.content:visible')
const button = (page: Page, name: string | RegExp) =>
  page.getByRole('button', { name, exact: typeof name === 'string' })

/** Whether anything on the page is wider than the window. */
const overflows = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth)

/** Drawings come from outside: here every one of them is a single pixel. */
test.beforeEach(async ({ page }) => {
  const pixel =
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='
  await page.route('**/api/drawings/**', (route) =>
    route.fulfill({ contentType: 'image/png', body: Buffer.from(pixel, 'base64') }),
  )
})

test('a workout is started, logged and finished, and fills its Gym block', async ({
  page,
  server,
}) => {
  await page.goto('/#/sports')
  await main(page)
    .getByRole('button', { name: /^Start/ })
    .first()
    .click()
  await expect(page).toHaveURL(/#\/sports\/log\//)
  const id = /log\/([^/?]+)/.exec(page.url())![1]!
  await expect(page.getByText(/^Set 1 of /)).toBeVisible()
  await button(page, /^More: (Reps|Seconds)/).click()
  await button(page, 'Set done').click()
  await expect(page.getByText(/^Set 2 of /)).toBeVisible()
  expect(await overflows(page)).toBe(false)

  // The set is on the server, and a reload goes on where it was.
  await server.waitFor('workout_sets', (row) => row.workout_id === id && row.set_no === 1)
  await page.reload()
  await expect(page.getByText(/^Set 2 of /)).toBeVisible()
  await button(page, 'Finish').click()
  await expect(page.getByText('Done', { exact: true })).toBeVisible()
  await button(page, 'Save').click()
  await expect(page).toHaveURL(/#\/sports$/)
  const workout = await server.waitFor(
    'workouts',
    (row) => row.id === id && row.finished_at !== null,
  )
  const task = await server.waitFor(
    'items',
    (row) => row.id === workout.task_id && row.status === 'complete',
  )
  expect(task.name).toBe('Gym')
})

test('a deleted exercise leaves the lists, stays on the server and comes back with Undo', async ({
  page,
  server,
}) => {
  const [id, name] = [unique('exercise'), unique('Press')]
  const [shipped] = await server.rows('exercises')
  const now = Date.now()
  await server.push({
    exercises: [{ ...shipped, id, name, movement: id, created_at: now, updated_at: now }],
  })
  await page.goto(`/#/sports/exercises/${encodeURIComponent(id)}`)
  await expect(main(page).getByText(name).first()).toBeVisible()
  await button(page, 'Delete').click()
  await server.waitFor('exercise_marks', (row) => row.exercise_id === id && row.hidden === 1)
  expect((await server.rows('exercises')).some((row) => row.id === id)).toBe(true)
  await page.getByRole('button', { name: /^Undo/ }).click()
  await server.waitFor('exercise_marks', (row) => row.exercise_id === id && row.hidden === 0)
})

test('a drink and a meal count at once, on the page and on the server', async ({
  page,
  server,
}) => {
  await page.goto('/#/food')
  await main(page).getByRole('button', { name: 'Beer 330 ml', exact: true }).click()
  await server.waitFor('food_entries', (row) => row.name === 'Beer')
  const eaten = main(page).locator('.fd-eaten')
  await expect(eaten.getByText('Drinks')).toBeVisible()

  // One that an agent logs arrives like that of another device.
  const name = unique('Soup')
  const date = await page.evaluate(() => new Date().toLocaleDateString('sv'))
  const log = { request_id: name, date, name, kcal: 420, protein: 30 }
  const sent = await page.request.post('/api/food/log', { data: log })
  expect(await sent.json()).toMatchObject({ created: true })
  const again = await page.request.post('/api/food/log', { data: log })
  expect(await again.json()).toMatchObject({ created: false })
  await page.reload()
  await expect(eaten.getByText(name)).toBeVisible()
  expect(await overflows(page)).toBe(false)
})

for (const [at, part] of [
  ['food/dishes', 'Meals'],
  ['food/plan', 'Diet'],
  ['sports/workouts', 'Plan'],
  ['sports/exercises', 'Exercises'],
  ['sports/history', 'History'],
] as const) {
  test(`${at} opens and fits the window`, async ({ page }) => {
    await page.goto(`/#/${at}`)
    await expect(page).toHaveURL(new RegExp(`#/${at}$`))
    await expect(main(page).locator('.sp').first()).toBeVisible()
    // An unknown address shows the section's first page, whose part of the bar is another.
    await expect(main(page).locator('.sp-parts [aria-current=page]')).toHaveText(part)
    expect(await overflows(page)).toBe(false)
  })
}

test('Settings asks for a Garmin key and says when it is not taken', async ({ page }) => {
  let state: Record<string, unknown> = { connected: false }
  await page.route('**/api/me/garmin', async (route) => {
    const request = route.request()
    if (request.method() === 'PUT') {
      state = { connected: true, added_at: 1, synced_at: Date.now(), error: null, syncing: false }
      expect(request.postDataJSON()).toEqual({ key: 'invented-key' })
    }
    if (request.method() === 'DELETE') state = { connected: false }
    await route.fulfill({ json: state })
  })
  await page.goto('/#/settings/account')
  await button(page, 'Connect').click()
  const dialog = page.getByRole('dialog', { name: 'Connect Garmin' })
  await dialog.getByLabel('Garmin key').fill('invented-key')
  await dialog.getByRole('button', { name: 'Connect', exact: true }).click()
  await expect(dialog).toHaveCount(0)
  await expect(page.getByText(/^Last synced /)).toBeVisible()
  await button(page, 'Disconnect').click()
  await expect(page.getByText('Not connected')).toBeVisible()
})

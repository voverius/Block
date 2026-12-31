import type { Page } from '@playwright/test'
import { expect, test, unique, type Server } from './block'

const isPhone = (page: Page) => page.viewportSize()!.width < 768
const main = (page: Page) => page.locator('main.content:visible')
const titles = (page: Page) => main(page).locator('.lv-row .lv-title')
const viewsOf = async (server: Server, list: string) =>
  (await server.rows('views')).filter((row) => row.location_id === list)

test('a header click sorts, and the next one sorts the other way', async ({ page, server }) => {
  const { list, hash } = await server.list(unique('Sort'))
  await server.task(list, 'Banana', { position: 1 })
  await server.task(list, 'Apple', { position: 2 })
  await page.goto(`/${hash}`)
  await expect(titles(page)).toHaveText(['Banana', 'Apple'])

  const header = main(page).locator('.lv th.lv-name')
  const sort = main(page).getByRole('button', { name: 'Sort by Name' })
  await sort.click()
  await expect(titles(page)).toHaveText(['Apple', 'Banana'])
  await expect(header).toHaveAttribute('aria-sort', 'ascending')
  await sort.click()
  await expect(titles(page)).toHaveText(['Banana', 'Apple'])
  await expect(header).toHaveAttribute('aria-sort', 'descending')

  // The column menu stays one right click (or long press) away.
  await header.dispatchEvent('contextmenu')
  await page.getByText('Clear sort').click()
  await expect(header).not.toHaveAttribute('aria-sort', /./)
})

test('a double click on a fresh header makes one view holding both clicks', async ({
  page,
  server,
}) => {
  const { list, hash } = await server.list(unique('Once'))
  await server.task(list, 'Banana', { position: 1 })
  await page.goto(`/${hash}`)
  await main(page).getByRole('button', { name: 'Sort by Name' }).dblclick()
  await server.waitFor(
    'views',
    (row) => row.location_id === list && JSON.stringify(row.settings).includes('"dir":-1'),
  )
  // A second creation would arrive as a second row: give it time to.
  await page.waitForTimeout(1500)
  expect(await viewsOf(server, list)).toHaveLength(1)
  await expect(page.getByRole('tab')).toHaveCount(0)
  await page.reload()
  await expect(main(page).locator('.lv th.lv-name')).toHaveAttribute('aria-sort', 'descending')
})

test('arrow keys on a fresh list keep every step and the focus', async ({ page, server }) => {
  test.skip(isPhone(page), 'a phone has no column resizing')
  const { list, hash } = await server.list(unique('Keys'))
  await server.task(list, 'A task')
  await page.goto(`/${hash}`)
  const header = main(page).locator('.lv th.lv-name')
  const width = async () => Math.round((await header.boundingBox())!.width)
  await expect(titles(page)).toHaveCount(1)
  await expect(header).toBeVisible()
  const before = await width()
  const grip = main(page).getByRole('separator', { name: 'Resize Name' })
  await grip.focus()
  for (let i = 0; i < 5; i++) await page.keyboard.press('ArrowRight', { delay: 50 })
  await expect.poll(width).toBe(before + 40)
  await expect(grip).toBeFocused()
  await page.waitForTimeout(1500)
  expect(await viewsOf(server, list)).toHaveLength(1)
  await page.reload()
  await expect(titles(page)).toHaveCount(1)
  await expect(header).toBeVisible()
  await expect.poll(width).toBe(before + 40)
})

test('the column chevron closes the menu it opened', async ({ page, server }) => {
  test.skip(isPhone(page), 'touch opens the column menu by holding')
  const { list, hash } = await server.list(unique('Chevron'))
  await server.task(list, 'A task')
  await page.goto(`/${hash}`)
  await main(page).locator('.lv th.lv-name').hover()
  const chevron = main(page).getByRole('button', { name: 'Name column options' })
  await chevron.click()
  await expect(page.getByRole('menu')).toBeVisible()
  await chevron.click()
  await expect(page.getByRole('menu')).toHaveCount(0)
})

test('holding a header opens its menu and does not sort', async ({ page, server }) => {
  test.skip(!isPhone(page), 'a mouse uses the chevron or the right button')
  const { list, hash } = await server.list(unique('Hold'))
  await server.task(list, 'A task')
  await page.goto(`/${hash}`)
  const header = main(page).locator('.lv th.lv-name')
  const box = (await main(page).getByRole('button', { name: 'Sort by Name' }).boundingBox())!
  const touch = await page.context().newCDPSession(page)
  // Real touch input: a long hold must survive the release, whatever opened under the finger.
  await touch.send('Input.dispatchTouchEvent', {
    type: 'touchStart',
    touchPoints: [{ x: box.x + 20, y: box.y + box.height / 2 }],
  })
  await page.waitForTimeout(700)
  await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
  await page.waitForTimeout(600)
  await expect(page.getByText('Sort ascending')).toBeVisible()
  await expect(header).not.toHaveAttribute('aria-sort', /./)
})

test('a completed task with completed subtasks can be expanded', async ({ page, server }) => {
  const { list, hash } = await server.list(unique('Closed'))
  const parent = await server.task(list, 'Finished parent', { status: 'complete' })
  await server.task(list, 'Finished child', { status: 'complete', parent_item_id: parent })
  await page.goto(`/${hash}`)
  await main(page).getByRole('button', { name: 'Show closed tasks' }).first().click()
  await expect(titles(page).filter({ hasText: 'Finished parent' })).toBeVisible()
  const arrow = main(page).getByRole('button', { name: /^(Expand|Collapse) subtasks$/ })
  await expect(arrow).toBeVisible()
  if ((await arrow.getAttribute('aria-expanded')) === 'false') await arrow.click()
  await expect(titles(page).filter({ hasText: 'Finished child' })).toBeVisible()
  // All of the toggle answers, also the count beside the arrow on a phone; so does the status.
  const reach = (selector: string) =>
    main(page)
      .locator('.lv-row', { hasText: 'Finished parent' })
      .locator(selector)
      .evaluate((el) => {
        const box = el.getBoundingClientRect()
        const hit = document.elementFromPoint(box.right - 1, box.top + box.height / 2)
        return hit?.closest('button') === el.closest('button')
      })
  if (page.viewportSize()!.width < 768) expect(await reach('.lv-caret-n')).toBe(true)
  expect(await reach('.lv-status svg')).toBe(true)
})

test('the entry form opens above the footer and hides its Add Task', async ({ page, server }) => {
  const { list, hash } = await server.list(unique('Footer'))
  await server.task(list, 'First task')
  await page.goto(`/${hash}`)
  const add = main(page).getByRole('button', { name: 'Add Task', exact: true })
  await add.click()
  await expect(add).toHaveCount(0)
  await expect(main(page).locator('.lv-addrow + .lv-foot')).toHaveCount(1)
  const name = unique('Added from the footer')
  await page.keyboard.type(name)
  await page.keyboard.press('Enter')
  await server.waitFor('items', (row) => row.name === name && row.container_id === list)
})

test('the Name column keeps the width it was given', async ({ page, server }) => {
  test.skip(isPhone(page), 'a phone has no column resizing')
  const { list, hash } = await server.list(unique('Width'))
  await server.task(list, 'A task')
  await page.goto(`/${hash}`)
  const header = main(page).locator('.lv th.lv-name')
  await expect(titles(page)).toHaveCount(1)
  await expect(header).toBeVisible()
  const width = async () => Math.round((await header.boundingBox())!.width)
  const before = await width()
  const grip = (await main(page).getByRole('separator', { name: 'Resize Name' }).boundingBox())!
  await page.mouse.move(grip.x + grip.width / 2, grip.y + 8)
  await page.mouse.down()
  await page.mouse.move(grip.x + grip.width / 2 + 100, grip.y + 8, { steps: 5 })
  await page.mouse.up()
  await expect.poll(width).toBeGreaterThan(before + 80)
  await expect(header).not.toHaveAttribute('aria-sort', /./)
  const dragged = await width()
  // Arrow keys faster than a render: no step is lost.
  await main(page)
    .getByRole('separator', { name: 'Resize Name' })
    .evaluate((grip) => {
      for (let i = 0; i < 5; i++)
        grip.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }))
    })
  await expect.poll(width).toBe(dragged + 40)
  const given = await width()
  await server.waitFor(
    'views',
    (row) => row.location_id === list && JSON.stringify(row.settings).includes('"name"'),
  )
  await page.reload()
  await expect(titles(page)).toHaveCount(1)
  await expect(header).toBeVisible()
  await expect.poll(width).toBe(given)
})

/** A finger dragging by `dy`: the header only follows the user's own scrolling. */
async function swipe(page: Page, dy: number) {
  const touch = await page.context().newCDPSession(page)
  const from = dy < 0 ? 600 : 300
  const send = (type: 'touchStart' | 'touchMove' | 'touchEnd', y?: number) =>
    touch.send('Input.dispatchTouchEvent', {
      type,
      touchPoints: y === undefined ? [] : [{ x: 200, y }],
    })
  await send('touchStart', from)
  for (let i = 1; i <= 10; i++) await send('touchMove', from + (dy * i) / 10)
  // A finger that rests before it lifts does not fling, so the next tap is a tap.
  await page.waitForTimeout(150)
  await send('touchEnd')
  await touch.detach()
}

test('the toolbar row leaves with the phone header, unless it is in use', async ({
  page,
  server,
}) => {
  test.skip(!isPhone(page), 'phones only')
  const { list, hash } = await server.list(unique('Away'))
  for (let i = 0; i < 40; i++) await server.task(list, `Task ${i}`, { position: i })
  await page.goto(`/${hash}`)
  await expect(titles(page)).toHaveCount(40)
  const header = page.getByRole('banner')
  const row = main(page).locator('.page-sub')

  await swipe(page, -300)
  await expect(header).toHaveClass(/away/)
  await expect(row).toBeHidden()
  await swipe(page, 150)
  await expect(header).not.toHaveClass(/away/)
  await expect(row).toBeVisible()

  // A search with text in it stays on screen.
  await main(page).getByRole('button', { name: 'Search tasks' }).tap()
  await main(page).getByRole('textbox', { name: 'Search tasks' }).fill('Task')
  await swipe(page, -300)
  await expect(header).toHaveClass(/away/)
  await expect(row).toBeVisible()
})

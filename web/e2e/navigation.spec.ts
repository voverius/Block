import type { Page } from '@playwright/test'
import { expect, test, unique, type Server } from './block'

const isPhone = (page: Page) => page.viewportSize()!.width < 768
const bar = (page: Page) => page.getByRole('navigation', { name: 'Apps' })
const nav = (page: Page) => (isPhone(page) ? 'navPhone' : 'nav')
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })

// The arrangement is one setting shared by every test: put it back.
test.afterEach(async ({ server }) => {
  await server.set('nav', { groups: [], hidden: [] })
  await server.set('navPhone', { groups: [], hidden: [] })
  await server.set('home', 'overview')
  await server.set('homePhone', '')
})

/** Each kind of device has its own. */
const stored = async (server: Server, id: string) =>
  (await server.rows('settings')).find((r) => r.id === id)?.value as {
    groups: { name: string; items: string[] }[]
    hidden: string[]
  }
const groups = async (server: Server, id: string) =>
  (await stored(server, id)).groups.map((g) => g.items.join(' '))

async function customize(page: Page) {
  if (isPhone(page)) {
    await page.getByRole('banner').getByRole('button', { name: 'Menu' }).tap()
    await page.getByRole('menuitem', { name: 'Customize bar' }).tap()
  } else {
    await page.goto('/#/settings/appearance')
    await button(page, 'Customize navigation').click()
  }
}

test('every page keeps its place and size in the rail', async ({ page }) => {
  test.skip(isPhone(page), 'the phone has a bar')
  await page.goto('/#/today')
  const plan = bar(page).getByRole('group', { name: 'Plan' })
  await expect(plan.getByRole('button')).toHaveText(['Overview', 'Calendar', 'Folders'])
  const money = bar(page).getByRole('group', { name: 'Money' })
  await expect(money.getByRole('button')).toHaveText(['Budget', 'Reports'])
  await expect(bar(page).getByRole('button', { name: 'Customize' })).toHaveCount(0)

  // The pages are all the words there are: no group names, and the avatar stands alone.
  await expect(bar(page)).not.toContainText(/Plan|Money|Settings/)

  const places = () =>
    bar(page)
      .locator('.rail-btn')
      .evaluateAll((all) =>
        all.map((b) => {
          const { x, y, width, height } = b.getBoundingClientRect()
          return [x, y, width, height]
        }),
      )
  const before = await places()
  for (const [label, dest] of [
    ['Reports', 'reports'],
    ['Library', 'library'],
    ['Calendar', 'calendar'],
  ] as const) {
    const go = bar(page).getByRole('button', { name: label, exact: true })
    await go.click()
    await expect(page).toHaveURL(new RegExp(`#/${dest}`))
    await expect(go).toHaveAttribute('aria-current', 'page')
    expect(await places()).toEqual(before)
  }
})

test('the rail labels only what has no name in sight, and beside it', async ({ page }) => {
  test.skip(isPhone(page), 'the phone has a bar')
  await page.goto('/#/today')
  const tip = page.getByRole('tooltip')
  const logo = button(page, 'Block, open Overview')
  // The page scrolls to the hour as it loads, which closes a label.
  await expect(async () => {
    await page.mouse.move(700, 20)
    await logo.hover()
    await expect(tip).toHaveText('Block, open Overview', { timeout: 1500 })
  }).toPass()
  const at = (await logo.boundingBox())!
  expect((await tip.boundingBox())!.x).toBeGreaterThanOrEqual(at.x + at.width)
  await bar(page).getByRole('button', { name: 'Calendar' }).hover()
  await expect(tip).toHaveCount(0)
  // Longer than the wait before a label shows.
  await page.waitForTimeout(600)
  await expect(tip).toHaveCount(0)
})

test('a tap on a group of the phone goes back to where it was left', async ({ page }) => {
  test.skip(!isPhone(page), 'phones only')
  await page.goto('/#/today')
  await bar(page).getByRole('button', { name: 'Money' }).tap()
  await expect(page).toHaveURL(/#\/budget/)
  const strip = page.getByRole('navigation', { name: 'Money' })
  await strip.getByRole('button', { name: 'Reports' }).tap()
  await expect(page).toHaveURL(/#\/reports/)
  await bar(page).getByRole('button', { name: 'Plan' }).tap()
  await expect(page).toHaveURL(/#\/today/)
  await expect(strip).toHaveCount(0)
  await bar(page).getByRole('button', { name: 'Money' }).tap()
  await expect(page).toHaveURL(/#\/reports/)
})

test('pages are dragged between groups, and undone', async ({ page, server }) => {
  await page.goto('/#/today')
  await customize(page)
  const grip = page.getByRole('button', { name: /^Move Reports/ })
  const onto = page.getByRole('button', { name: /^Move Calendar/ })
  await grip.scrollIntoViewIfNeeded()
  const from = (await grip.boundingBox())!
  const to = (await onto.boundingBox())!
  const start = { x: from.x + 10, y: from.y + from.height / 2 }
  const end = { x: to.x + 10, y: to.y + 6 }
  if (isPhone(page)) {
    const touch = await page.context().newCDPSession(page)
    const send = (type: 'touchStart' | 'touchMove' | 'touchEnd', at?: typeof start) =>
      touch.send('Input.dispatchTouchEvent', { type, touchPoints: at ? [at] : [] })
    await send('touchStart', start)
    await send('touchMove', { x: start.x, y: start.y - 20 })
    await send('touchMove', end)
    await send('touchEnd')
  } else {
    await page.mouse.move(start.x, start.y)
    await page.mouse.down()
    await page.mouse.move(start.x, start.y - 20)
    await page.mouse.move(end.x, end.y)
    await page.mouse.up()
  }
  await expect
    .poll(async () => (await groups(server, nav(page))).slice(0, 3))
    .toEqual(['today reports calendar folders', 'timer', 'budget'])
  await button(page, 'Undo').click()
  await expect.poll(async () => (await stored(server, nav(page))).groups).toEqual([])
})

test('groups are named, filled and emptied, and a list is pinned', async ({ page, server }) => {
  const name = unique('Pin')
  const { list } = await server.list(name)
  await page.goto('/#/today')
  await customize(page)
  await button(page, 'Hide Library').click()
  await expect.poll(async () => (await stored(server, nav(page))).hidden).toEqual(['library'])
  await button(page, 'New group').click()
  const field = page.getByRole('textbox', { name: 'Name of New group' })
  await expect(field).toBeFocused()
  await page.keyboard.type('Mine')
  await page.keyboard.press('Enter')
  await expect
    .poll(async () => (await stored(server, nav(page))).groups.some((g) => g.name === 'Mine'))
    .toBe(true)
  await page.getByRole('button', { name: /^Pin a space/ }).click()
  await page.keyboard.type(name)
  await page.getByRole('option', { name: `${name} space / ${name} list` }).click()
  await expect.poll(async () => (await groups(server, nav(page))).at(-1)).toBe(`loc:${list}`)
  // With the keys, over the edge into the group above.
  await page
    .getByRole('button', { name: `Move ${name} list`, exact: false })
    .last()
    .press('ArrowUp')
  await expect
    .poll(
      async () => (await stored(server, nav(page))).groups.find((g) => g.name === 'Mine')?.items,
    )
    .toEqual([`loc:${list}`])
  await button(page, `Open Block with ${name} list`).click()
  await server.waitFor(
    'settings',
    (r) => r.id === (isPhone(page) ? 'homePhone' : 'home') && r.value === `loc:${list}`,
  )
  await button(page, 'Done').click()

  await page.reload()
  if (isPhone(page)) await page.getByRole('banner').getByRole('button', { name: 'Menu' }).tap()
  // Alone in its group, it goes by the name of that.
  const pin = isPhone(page)
    ? page.getByRole('menuitemradio', { name: `${name} list` })
    : bar(page).getByRole('button', { name: 'Mine', exact: true })
  await pin.click()
  await expect(page).toHaveURL(new RegExp(`#/folders/list/${list}`))
  // A hidden page still opens by its address.
  await page.goto('/#/library')
  await expect(page.locator('main.view-library')).toBeVisible()
})

test('the phone is arranged apart from the desktop', async ({ page, server }) => {
  await server.set('home', 'calendar')
  await page.goto('/#/today')
  await customize(page)
  const tabs = page.getByRole('radiogroup', { name: 'Arrange' })
  const here = isPhone(page) ? 'Phone' : 'Desktop'
  await expect(tabs.getByRole('radio', { name: here })).toBeChecked()
  await tabs.getByRole('radio', { name: 'Phone' }).click()
  await expect(button(page, 'Open Block with Calendar')).toHaveAttribute('aria-pressed', 'true')
  await button(page, 'Hide Folders').click()
  await expect.poll(async () => (await stored(server, 'navPhone'))?.hidden).toEqual(['folders'])
  await button(page, 'Open Block with Budget').click()
  await server.waitFor('settings', (r) => r.id === 'homePhone' && r.value === 'budget')
  // The desktop keeps its own.
  await tabs.getByRole('radio', { name: 'Desktop' }).click()
  await expect(button(page, 'Hide Folders')).toBeVisible()
  await expect(button(page, 'Open Block with Calendar')).toHaveAttribute('aria-pressed', 'true')
  await button(page, 'Done').click()
  await page.goto('about:blank')
  await page.goto('/')
  await expect(page).toHaveURL(isPhone(page) ? /#\/budget/ : /#\/calendar/)

  await customize(page)
  await tabs.getByRole('radio', { name: 'Phone' }).click()
  await button(page, 'Same as desktop').click()
  await expect.poll(async () => (await stored(server, 'navPhone')).hidden).toEqual([])
  await server.waitFor('settings', (r) => r.id === 'homePhone' && r.value === '')
})

test('a finger resting on the bar arranges it, as does its button', async ({ page }) => {
  test.skip(!isPhone(page), 'phones only')
  await page.goto('/#/today')
  const plan = (await bar(page).getByRole('button', { name: 'Money' }).boundingBox())!
  const touch = await page.context().newCDPSession(page)
  const at = { x: plan.x + plan.width / 2, y: plan.y + plan.height / 2 }
  await touch.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [at] })
  const editor = page.getByRole('radiogroup', { name: 'Arrange' })
  await expect(editor).toBeVisible()
  await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
  await expect(page).toHaveURL(/#\/today/)
  await expect(editor).toBeVisible()
  await button(page, 'Done').click()
  await expect(editor).toHaveCount(0)
  await button(page, 'Customize bar').tap()
  await expect(editor).toBeVisible()
})

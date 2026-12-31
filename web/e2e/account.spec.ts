import type { Browser, BrowserContextOptions, Page } from '@playwright/test'
import { randomUUID } from 'node:crypto'
import { expect, test, unique, watch } from './block'

const main = (page: Page) => page.locator('main.content:visible')
const account = (page: Page) => page.locator('button[aria-label^="Account"]')
const entries = (page: Page) => page.getByRole('menu').getByRole('menuitem')
const isPhone = (page: Page) => page.viewportSize()!.width < 768
/** What leads to the settings: on a phone the menu is the one way to all of them. */
const profile = (page: Page) => (isPhone(page) ? 'Settings' : 'Profile')
/** Marks the page, so that a reload would show. */
const mark = (page: Page) => page.evaluate(() => void Object.assign(window, { marked: true }))
const marked = (page: Page) => page.evaluate(() => 'marked' in window)

test('the only person gives themselves a name and a colour from the avatar', async ({
  page,
  server,
}) => {
  // The tests of the other screen size may have named them already.
  const session = await (await page.request.get('/api/auth/session')).json()
  const { people } = session as { people: { name: string }[] }
  await page.goto('/')
  await expect(account(page)).toHaveAccessibleName(
    people.length ? `Account of ${people[0]!.name}` : 'Account',
  )
  await mark(page)
  await account(page).click()
  await expect(entries(page)).toHaveText([profile(page)])
  await entries(page).click()
  await expect(page).toHaveURL(isPhone(page) ? /#\/settings$/ : /#\/settings\/account/)

  // A phone comes to the list first.
  if (isPhone(page)) await page.locator('.st-link', { hasText: 'Account' }).click()
  const section = page.getByRole('region', { name: 'Account' })
  await expect(section).toBeInViewport()
  // Nobody else is here and nobody signed in, so there is nothing to log out of.
  await expect(page.getByRole('button', { name: 'Log out' })).toHaveCount(0)
  const name = section.getByLabel('Name')
  for (const next of ['alexandra', 'Alex']) {
    await name.fill(next)
    await name.press('Enter')
    await expect(account(page)).toHaveAccessibleName(`Account of ${next}`)
    await expect(account(page)).toHaveText('A')
  }
  const fill = () =>
    account(page)
      .locator('.who-av')
      .evaluate((el) => getComputedStyle(el).backgroundColor)
  for (const [colour, rgb] of [
    ['Teal', 'rgb(15, 133, 119)'],
    ['Blue', 'rgb(59, 111, 224)'],
  ] as const) {
    await section.getByRole('button', { name: colour }).click()
    await expect.poll(fill).toBe(rgb)
    await expect(section.getByRole('button', { name: colour })).toHaveAttribute(
      'aria-pressed',
      'true',
    )
  }
  // Another device changes it: this one hears of it when it is looked at again.
  for (const [color, rgb] of [
    ['rose', 'rgb(201, 68, 122)'],
    ['blue', 'rgb(59, 111, 224)'],
  ]) {
    const id = (
      (await (await page.request.get('/api/auth/session')).json()) as {
        people: { id: string }[]
      }
    ).people[0]!.id
    const headers = { 'X-Block-Person': id }
    expect((await page.request.patch('/api/me', { headers, data: { color } })).status()).toBe(200)
    await page.evaluate(() => void document.dispatchEvent(new Event('visibilitychange')))
    await expect.poll(fill).toBe(rgb)
  }
  expect(await marked(page)).toBe(true)
  await page.goto('/#/settings/calendar')
  // They go on under their name, and so does a device that opens Block for the first time.
  // The last of quick changes is the one that stays.
  for (const [last, value] of [
    ['12-hour', '12h'],
    ['24-hour', '24h'],
  ] as const) {
    for (const choice of ['12-hour', '24-hour', last]) {
      await page.getByRole('radio', { name: choice }).click()
    }
    await server.waitFor('settings', (row) => row.id === 'timeFormat' && row.value === value)
  }
  await page.reload()
  await expect(account(page)).toHaveAccessibleName('Account of Alex')
  await account(page).click()
  await expect(entries(page)).toHaveText([profile(page)])
})

/** A JPEG of 400 × 300, red on the left and blue on the right, as a phone held upright saves it:
 *  lying on its side, with a note that it is to be turned and one that says where it was taken. */
async function photo(page: Page): Promise<Buffer> {
  const url = await page.evaluate(() => {
    const canvas = document.createElement('canvas')
    canvas.width = 400
    canvas.height = 300
    const to = canvas.getContext('2d')!
    to.fillStyle = '#f00'
    to.fillRect(0, 0, 200, 300)
    to.fillStyle = '#00f'
    to.fillRect(200, 0, 200, 300)
    return canvas.toDataURL('image/jpeg', 0.95)
  })
  const jpeg = Buffer.from(url.split(',')[1]!, 'base64')
  const place = Buffer.from('taken at home\0')
  const entry = (tag: number, type: number, count: number, value: Buffer) => {
    const head = Buffer.alloc(8)
    head.writeUInt16BE(tag, 0)
    head.writeUInt16BE(type, 2)
    head.writeUInt32BE(count, 4)
    return Buffer.concat([head, value])
  }
  const tiff = Buffer.concat([
    Buffer.from('4d4d002a000000080002', 'hex'),
    entry(0x010e, 2, place.length, Buffer.from('00000026', 'hex')),
    entry(0x0112, 3, 1, Buffer.from('00060000', 'hex')),
    Buffer.alloc(4),
    place,
  ])
  const exif = Buffer.concat([Buffer.from('Exif\0\0'), tiff])
  const mark = Buffer.from([0xff, 0xe1, 0, 0])
  mark.writeUInt16BE(exif.length + 2, 2)
  return Buffer.concat([jpeg.subarray(0, 2), mark, exif, jpeg.subarray(2)])
}

/** A green PNG. */
async function square(page: Page): Promise<Buffer> {
  const url = await page.evaluate(() => {
    const canvas = document.createElement('canvas')
    canvas.width = canvas.height = 300
    const to = canvas.getContext('2d')!
    to.fillStyle = '#0a0'
    to.fillRect(0, 0, 300, 300)
    return canvas.toDataURL('image/png')
  })
  return Buffer.from(url.split(',')[1]!, 'base64')
}

test('a picture is chosen from the avatar, shown everywhere and removed', async ({
  page,
  browser,
  errors,
  baseURL,
  viewport,
  isMobile,
  hasTouch,
}) => {
  expect((await page.request.patch('/api/me', { data: { name: 'Alex' } })).status()).toBe(200)
  await page.goto('/#/settings/account')
  await mark(page)
  const section = page.getByRole('region', { name: 'Account' })
  const choose = section.getByRole('button', { name: 'Choose picture' })
  const change = section.getByRole('button', { name: 'Change picture' })
  const shown = account(page).locator('img')
  const pick = async (from: () => Promise<unknown>, file: Parameters<Page['setInputFiles']>[1]) => {
    const [chooser] = await Promise.all([page.waitForEvent('filechooser'), from()])
    await chooser.setFiles(file as Parameters<typeof chooser.setFiles>[0])
  }
  try {
    // With nothing to remove the files open at once.
    await choose.focus()
    await pick(() => page.keyboard.press('Enter'), {
      name: 'notes.jpg',
      mimeType: 'image/jpeg',
      buffer: Buffer.from('not a picture'),
    })
    await expect(page.getByText('This file cannot be read as a picture')).toBeVisible()
    await expect(shown).toHaveCount(0)

    const buffer = await photo(page)
    expect(buffer.includes('taken at home')).toBe(true)
    await pick(() => choose.click(), { name: 'me.jpg', mimeType: 'image/jpeg', buffer })
    await expect(change.locator('img')).toBeVisible()
    await expect(shown).toBeVisible()

    // Small, square, the right way up and without a word of where it was taken.
    const url = (await shown.getAttribute('src'))!
    const stored = await page.request.get(url)
    expect(stored.headers()['content-type']).toBe('image/webp')
    const bytes = await stored.body()
    for (const word of ['Exif', 'EXIF', 'taken']) expect(bytes.includes(word)).toBe(false)
    const seen = await page.evaluate(async (at) => {
      const image = await createImageBitmap(await (await fetch(at)).blob())
      const canvas = document.createElement('canvas')
      canvas.width = image.width
      canvas.height = image.height
      const to = canvas.getContext('2d')!
      to.drawImage(image, 0, 0)
      const colour = (y: number) => {
        const [r, , b] = to.getImageData(image.width / 2, y, 1, 1).data
        return r! > 200 && b! < 60 ? 'red' : b! > 200 && r! < 60 ? 'blue' : `${r} ${b}`
      }
      return [image.width, image.height, colour(20), colour(image.height - 20)]
    }, url)
    expect(seen).toEqual([256, 256, 'red', 'blue'])

    // Another one takes its place, chosen from the menu: on a phone its sheet closes just then.
    await pick(
      async () => {
        await change.click()
        await entries(page).filter({ hasText: 'Choose' }).click()
      },
      { name: 'face.png', mimeType: 'image/png', buffer: await square(page) },
    )
    await expect(shown).not.toHaveAttribute('src', url)
    const next = (await shown.getAttribute('src'))!
    expect((await page.request.get(url)).status()).toBe(404)

    // Another device shows it, and hears of it when it goes.
    const other = await device(browser, { baseURL, viewport, isMobile, hasTouch })
    await other.page.goto('/')
    const theirs = account(other.page).locator('img')
    await expect(theirs).toHaveAttribute('src', next)
    // What was seen once is there when Block opens without a connection.
    await other.page.evaluate(() => navigator.serviceWorker.ready.then(() => undefined))
    await other.page.reload()
    await expect
      .poll(() => other.page.evaluate(async (at) => !!(await caches.match(at)), next))
      .toBe(true)
    await other.page.context().setOffline(true)
    await other.page.reload()
    const width = () => theirs.evaluate((img: HTMLImageElement) => img.naturalWidth)
    await expect.poll(width).toBe(256)
    await other.page.context().setOffline(false)

    await change.click()
    await expect(entries(page)).toHaveText(['Choose picture', 'Remove picture'])
    await entries(page).filter({ hasText: 'Remove' }).click()
    await expect(choose).toBeVisible()
    await expect(shown).toHaveCount(0)
    await expect(account(page)).toHaveText('A')
    await other.page.evaluate(() => void document.dispatchEvent(new Event('visibilitychange')))
    await expect(account(other.page).locator('img')).toHaveCount(0)
    await expect(account(other.page)).toHaveText('A')
    expect(other.errors.filter((e) => !e.includes('ERR_INTERNET'))).toEqual([])
    await other.page.context().close()
    expect(await marked(page)).toBe(true)
  } finally {
    await page.request.delete('/api/me/picture')
  }
  expect(errors).toEqual([])
})

test('without a connection a name stays as it is and says why', async ({ page, errors }) => {
  await page.goto('/#/settings/account')
  const name = page.getByRole('region', { name: 'Account' }).getByLabel('Name')
  const was = await name.inputValue()
  await page.context().setOffline(true)
  await name.fill('Kim')
  await name.press('Enter')
  await expect(page.getByText('Changing this needs a connection')).toBeVisible()
  await expect(name).toHaveValue(was)
  await page.context().setOffline(false)
  // The browser logs the failed requests itself.
  errors.splice(0, errors.length, ...errors.filter((e) => !e.includes('ERR_INTERNET')))
})

test('the menu works by keyboard', async ({ page, isMobile }) => {
  test.skip(isMobile, 'a phone has none')
  // At once: Overview is still scrolling its calendar to now, which is no reason to close.
  await page.goto('/')
  await account(page).focus()
  await page.keyboard.press('Enter')
  await expect(page.getByRole('menu')).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(page.getByRole('menu')).toHaveCount(0)
  await expect(account(page)).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(page.getByRole('menu')).toBeFocused()
  await page.keyboard.press('ArrowDown')
  await page.keyboard.press('Enter')
  await expect(page).toHaveURL(isPhone(page) ? /#\/settings$/ : /#\/settings\/account/)
})

test('Settings shows one page at a time, each from its top', async ({ page, isMobile }) => {
  await page.setViewportSize({ width: page.viewportSize()!.width, height: 420 })
  const top = () =>
    main(page)
      .locator('.view')
      .evaluate((view) => view.scrollTop)
  const list = page.getByRole('navigation', { name: 'Settings' })
  const region = (name: string) => page.getByRole('region', { name })
  await page.goto('/#/today')
  await page.goto('/#/settings')
  await expect(list.getByRole('button')).toHaveText([
    /^Account/,
    /^Appearance/,
    /^Calendar and time/,
    /^Money/,
    /^Sync/,
  ])
  // A phone starts with the list, a desktop has the first page beside it.
  await expect(main(page).getByRole('region')).toHaveCount(isMobile ? 0 : 1)
  await list.getByRole('button', { name: 'Calendar and time' }).click()
  await expect(page).toHaveURL(/#\/settings\/calendar/)
  await expect(region('Calendar and time')).toBeVisible()
  await expect(main(page).getByRole('region')).toHaveCount(1)
  await expect(list).toHaveCount(isMobile ? 0 : 1)
  // What is rarely changed is out of the way until it is asked for.
  await expect(page.getByLabel('Year view list')).toBeHidden()
  await page.getByText('More', { exact: true }).click()
  await page.getByLabel('Year view list').scrollIntoViewIfNeeded()
  await expect.poll(top).toBeGreaterThan(0)
  if (isMobile) {
    await page.goto('/#/settings/labour')
    await page.goto('/#/settings')
    await list.getByRole('button', { name: 'Money' }).click()
    await page.getByRole('button', { name: 'All settings' }).click()
    await expect(page).toHaveURL(/#\/settings$/)
    await expect(list).toBeVisible()
  } else {
    await account(page).click()
    await entries(page).filter({ hasText: 'Profile' }).click()
    await expect(region('Account')).toBeVisible()
    await expect(list.locator('[aria-current=page]')).toHaveText(/^Account/)
  }
  await expect.poll(top).toBe(0)
})

/** Another device of the same person. */
async function device(browser: Browser, like: BrowserContextOptions) {
  const page = await (await browser.newContext(like)).newPage()
  return { page, errors: watch(page) }
}

test('two devices change different settings and keep both', async ({
  page,
  browser,
  server,
  baseURL,
  viewport,
  isMobile,
  hasTouch,
}) => {
  await server.set('weekStart', 1)
  await server.set('timeFormat', '24h')
  await server.set('dateFormat', 'dmy')
  const like = { baseURL, viewport, isMobile, hasTouch }
  const other = await device(browser, like)
  const radio = (p: Page, name: string) => main(p).getByRole('radio', { name })
  // While the first sync of the new device is slow, there is nothing on it to change yet.
  let release = () => {}
  const held = new Promise<void>((done) => (release = done))
  await other.page.route(/\/api\/sync/, async (route) => {
    await held
    await route.continue()
  })
  await page.goto('/#/settings/calendar')
  await expect(radio(page, 'dd/mm/yyyy')).toBeChecked()
  await other.page.goto('/#/settings/calendar')
  await expect(other.page.getByRole('region', { name: 'Calendar and time' })).toBeVisible()
  await expect(other.page.getByRole('radio')).toHaveCount(0)
  release()
  await expect(radio(other.page, 'dd/mm/yyyy')).toBeChecked()
  // Both change something before either hears of the other.
  await radio(page, 'Sunday').click()
  await radio(other.page, '12-hour').click()
  await server.waitFor('settings', (row) => row.id === 'weekStart' && row.value === 0)
  await server.waitFor('settings', (row) => row.id === 'timeFormat' && row.value === '12h')
  await other.page.evaluate(() => window.dispatchEvent(new Event('online')))
  await page.evaluate(() => window.dispatchEvent(new Event('online')))
  for (const p of [page, other.page]) {
    for (const choice of ['Sunday', '12-hour', 'dd/mm/yyyy']) {
      await expect(radio(p, choice)).toBeChecked()
    }
  }
  const stored = Object.fromEntries((await server.rows('settings')).map((r) => [r.id, r.value]))
  expect(stored).toMatchObject({ weekStart: 0, timeFormat: '12h', dateFormat: 'dmy' })
  expect(other.errors).toEqual([])
  await other.page.context().close()
  await server.set('weekStart', 1)
  await server.set('timeFormat', '24h')
  await server.set('dateFormat', 'iso')
})

/** The tables of the browser database as v0.3.1 left them, in Dexie's notation. */
const STORES_0_3_1 = {
  containers: 'id, parent_id',
  items: 'id, container_id, parent_item_id, start_at',
  time_entries: 'id, item_id, start_at, end_at',
  tags: 'id, name',
  item_tags: '[item_id+tag_id], item_id',
  time_entry_tags: '[time_entry_id+tag_id]',
  checklists: 'id, item_id',
  checklist_items: 'id, checklist_id',
  field_defs: 'id, container_id',
  field_values: '[item_id+field_def_id], item_id',
  comments: 'id, item_id',
  attachments: 'id, item_id',
  outbox: 'k',
  meta: 'key',
  recurrences: 'id, item_id',
  reminders: 'id, item_id',
  statuses: 'id, container_id',
  item_links: '[item_id+other_item_id+kind], item_id, other_item_id',
  field_locations: '[field_def_id+container_id], container_id',
  views: 'id, location_id',
  report_cards: 'id, position',
  expenses: 'id, date, parent_id, build_id',
  budget_settings: 'id',
  builds: 'id, date',
  routines: 'id, position',
  routine_targets: '[routine_id+effective_from], routine_id',
  routine_checkins: '[routine_id+date], routine_id, date',
}

test('a device of v0.3.1 with an unsent edit keeps it through the upgrade', async ({
  page,
  server,
}) => {
  await server.set('weekStart', 1)
  await server.set('dateFormat', 'dmy')
  const pulled = await (await page.request.get('/api/sync?since=0')).json()
  const { rev, db_id } = pulled as { rev: number; db_id: string }
  const space = randomUUID()
  const at = Date.now() + 1
  const row = { created_at: at, updated_at: at, deleted_at: null }
  const old = { weekStart: 0, workStart: 420, workEnd: 1080 }
  const rows = {
    budget_settings: [{ id: 'app', value: old, ...row }],
    containers: [{ id: space, parent_id: null, name: unique('Unsent'), position: 1, ...row }],
    outbox: [
      { k: 'budget_settings|app', table: 'budget_settings', key: 'app' },
      { k: `containers|${space}`, table: 'containers', key: space },
    ],
    meta: [
      { key: 'rev', value: rev },
      { key: 'dbId', value: db_id },
      { key: 'lastSync', value: at },
    ],
  }
  // A page of the same address without the app.
  await page.goto('/api/health')
  await page.evaluate(
    ([stores, data]) =>
      new Promise<void>((done, fail) => {
        const paths = (index: string) =>
          index.startsWith('[') ? index.slice(1, -1).split('+') : index
        const open = indexedDB.open('block', 170)
        open.onerror = () => fail(new Error('cannot make the old copy'))
        open.onupgradeneeded = () => {
          for (const [name, schema] of Object.entries(stores)) {
            const [key, ...indexes] = schema.split(', ')
            const table = open.result.createObjectStore(name, { keyPath: paths(key!) })
            for (const index of indexes) table.createIndex(index, paths(index))
            for (const r of (data as Record<string, object[]>)[name] ?? []) table.put(r)
          }
        }
        open.onsuccess = () => {
          open.result.close()
          done()
        }
      }),
    [STORES_0_3_1, rows] as const,
  )
  // Until everything has been pulled, no figure that may be wrong and nothing to change.
  let release = () => {}
  const held = new Promise<void>((done) => (release = done))
  await page.route(/\/api\/sync\?/, async (route) => {
    await held
    await route.continue()
  })
  await page.goto('/#/budget')
  await expect(account(page)).toBeVisible()
  await expect(main(page)).not.toContainText('€')
  await page.goto('/#/settings/calendar')
  await expect(page.getByRole('region', { name: 'Calendar and time' })).toBeVisible()
  await expect(page.getByRole('radio')).toHaveCount(0)
  release()
  await expect(page.getByRole('radio', { name: 'Sunday' })).toBeChecked()
  await expect(page.getByRole('radio', { name: 'dd/mm/yyyy' })).toBeChecked()
  await server.waitFor('settings', (r) => r.id === 'weekStart' && r.value === 0)
  await server.waitFor('containers', (r) => r.id === space)
  expect((await server.rows('budget_settings')).map((r) => r.id)).not.toContain('app')
  await server.set('weekStart', 1)
  await server.set('dateFormat', 'iso')
})

test('the phone header fits a narrow screen, also while offline', async ({
  page,
  isMobile,
  errors,
}) => {
  test.skip(!isMobile, 'the rail has room')
  const header = page.getByRole('banner')
  /** Every button of the header lies on the screen and beside the one before it. */
  async function fits(names: (string | RegExp)[], width: number) {
    let end = 0
    for (const name of names) {
      const box = (await header.getByRole('button', { name, exact: true }).boundingBox())!
      expect(box.x, `${name} at ${width}`).toBeGreaterThanOrEqual(end)
      expect(box.width, `${name} at ${width}`).toBeGreaterThanOrEqual(40)
      end = box.x + box.width
    }
    expect(end).toBeLessThanOrEqual(width)
  }
  await page.goto('/#/calendar')
  for (const width of [375, 320]) {
    await page.setViewportSize({ width, height: 700 })
    await expect(header.getByRole('button', { name: /^Offline/ })).toHaveCount(0)
    await fits(['Menu', 'Search', /^Account/], width)
    await page.context().setOffline(true)
    await expect(header.getByRole('button', { name: /^Offline/ })).toBeVisible()
    await fits(['Menu', 'Search', /^Offline/, /^Account/], width)
    await page.context().setOffline(false)
  }
  errors.splice(0, errors.length, ...errors.filter((e) => !e.includes('ERR_INTERNET')))
})

import type { APIRequestContext, Page } from '@playwright/test'
import { expect, test, unique } from './block'

/** The ids of Alex (the owner), Sam and Kim, whom `block people` put on this install. */
async function ids(request: APIRequestContext): Promise<Record<string, string>> {
  const session = await (await request.get('/api/auth/session')).json()
  const { people } = session as { people: { id: string; name: string }[] }
  expect(
    people.map((p) => p.name),
    'needs a stack for these people, see scripts/smoke.sh',
  ).toEqual(['Alex', 'Sam', 'Kim'])
  return Object.fromEntries(people.map((p) => [p.name, p.id]))
}

/** Several people, one install, each with own data. */
test('each person has data of their own, chosen on the device', async ({ page, server }) => {
  const id = await ids(page.request)
  const alexSpace = unique('Alex')
  const samSpace = unique('Sam')
  await server.as(id.Alex!).list(alexSpace)
  await server.as(id.Sam!).list(samSpace)
  const tree = page.getByRole('navigation', { name: 'Folders' })
  const choice = page.getByRole('heading', { name: 'Who is using Block?' })
  const sees = async (mine: string, theirs: string) => {
    await page.goto('about:blank')
    await page.goto('/#/folders')
    await expect(tree.getByText(`${mine} space`)).toBeVisible()
    await expect(tree.getByText(`${theirs} space`)).toHaveCount(0)
  }
  const switchTo = async (from: string, to: string) => {
    await page.goto('/#/settings')
    await expect(page.getByText(`Using as ${from}`)).toBeVisible()
    await page.getByRole('button', { name: 'Switch', exact: true }).click()
    await page.getByRole('button', { name: to, exact: true }).click()
    await expect(page.getByText(`Using as ${to}`)).toBeVisible()
  }

  await page.goto('/')
  await expect(choice).toBeVisible()
  await page.getByRole('button', { name: 'Alex', exact: true }).click()
  await expect(choice).toHaveCount(0)
  await sees(alexSpace, samSpace)
  await switchTo('Alex', 'Sam')
  await sees(samSpace, alexSpace)
  await switchTo('Sam', 'Alex')
  await sees(alexSpace, samSpace)
})

/** Kim is seeded by no test, so starts like a new person: every step leads to the next. */
test('a new person gets from nothing to a first task', async ({ page, server }) => {
  // A retry finds what the attempt before made: take it away again.
  const kim = server.as((await ids(page.request)).Kim!)
  for (const table of ['items', 'containers']) {
    const now = Date.now()
    const rows = (await kim.rows(table)).map((row) => ({
      ...row,
      updated_at: now,
      deleted_at: now,
    }))
    if (rows.length) expect((await kim.push({ [table]: rows })).status()).toBe(200)
  }
  const tree = page.getByRole('navigation', { name: 'Folders' })

  await page.goto('/')
  await page.getByRole('button', { name: 'Kim', exact: true }).click()
  await page
    .getByRole('region', { name: 'Get started' })
    .getByRole('button', { name: 'New space' })
    .click()
  await tree.getByLabel('New space name').fill('Home')
  await tree.getByLabel('New space name').press('Enter')
  await expect(page.getByText('No lists yet')).toBeVisible()
  await page.getByRole('button', { name: 'New list' }).click()
  await page.getByLabel('List name').fill('Errands')
  await page.getByLabel('List name').press('Enter')
  // Wait for the new list's page: the space page shows a table for a moment before it.
  const list = await kim.waitFor('containers', (row) => row.name === 'Errands')
  await expect(page).toHaveURL(new RegExp(list.id as string))
  await page
    .locator('main.content:visible')
    .getByRole('button', { name: 'Add Task' })
    .first()
    .click()
  await page.getByLabel('Task name').fill('Buy bread')
  await page.getByLabel('Task name').press('Enter')
  await expect(page.locator('table.lv').getByText('Buy bread')).toBeVisible()
  await kim.waitFor('items', (row) => row.name === 'Buy bread')
})

/** Whether the copy of a person on this device has a space. */
const hasSpace = (page: Page, person: string, space: string) =>
  page.evaluate(
    ([name, id]) =>
      new Promise<boolean>((done, fail) => {
        const open = indexedDB.open(name!)
        open.onerror = () => fail(new Error(`cannot open ${name}`))
        open.onsuccess = () => {
          const get = open.result.transaction('containers').objectStore('containers').get(id!)
          get.onsuccess = () => {
            open.result.close()
            done(!!get.result)
          }
        }
      }),
    [`block-${person}`, space],
  )

const sizes = {
  desktop: { viewport: { width: 1440, height: 900 } },
  phone: { viewport: { width: 375, height: 812 }, hasTouch: true, isMobile: true },
}
for (const [size, use] of Object.entries(sizes)) {
  test.describe(`the account on a ${size}`, () => {
    test.use(use)
    const account = (page: Page, name: string) =>
      page.getByRole('button', { name: `Account of ${name}` })
    const choice = (page: Page) => page.getByRole('dialog', { name: 'Who is using Block?' })
    const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })

    /** Opens Block for someone on a device that never saw it. */
    async function open(page: Page, name: string, at = '/') {
      await page.goto(at)
      await expect(page.getByRole('heading', { name: 'Who is using Block?' })).toBeVisible()
      // Someone has to be chosen: there is nothing to go back to.
      await expect(button(page, 'Cancel')).toHaveCount(0)
      await page.keyboard.press('Escape')
      await button(page, name).click()
      await expect(account(page, name)).toBeVisible()
    }
    async function ask(page: Page, name: string) {
      await account(page, name).click()
      await page.getByRole('menuitem', { name: 'Switch user' }).click()
      await expect(choice(page)).toBeVisible()
    }

    test('cancelling a switch leaves the page as it was', async ({ page, server }) => {
      const id = (await ids(page.request)).Sam!
      const sam = server.as(id)
      await open(page, 'Sam', '/#/settings')
      // Something typed and not saved, a mark that a reload would lose, and a place on the page.
      await page.getByRole('button', { name: 'Add rate change' }).click()
      const draft = page.getByLabel('New hourly rate in euro')
      await draft.fill('12.5')
      await page.evaluate(() => void Object.assign(window, { marked: true }))
      const url = page.url()
      const ways = {
        Cancel: () => button(page, 'Cancel').last().click(),
        Escape: () => page.keyboard.press('Escape'),
        Back: () => page.goBack().then(() => undefined),
        'the same person': () => choice(page).getByRole('button', { name: 'Sam' }).click(),
      }
      for (const [way, close] of Object.entries(ways)) {
        await test.step(way, async () => {
          await ask(page, 'Sam')
          // The app goes on under it.
          const { space } = await sam.list(unique(`While asking, ${way}`))
          await page.evaluate(() => window.dispatchEvent(new Event('online')))
          await expect.poll(() => hasSpace(page, id, space)).toBe(true)
          await close()
          await expect(choice(page)).toHaveCount(0)
          await expect(draft).toHaveValue('12.5')
          expect(page.url()).toBe(url)
        })
      }
      expect(await page.evaluate(() => 'marked' in window)).toBe(true)
      // What is written afterwards still arrives.
      await page.getByRole('radio', { name: '12-hour' }).click()
      await sam.waitFor('settings', (row) => row.id === 'timeFormat' && row.value === '12h')
      await sam.set('timeFormat', '24h')
    })

    test('a switch sends what was not sent before it goes', async ({ page, server }) => {
      const sam = server.as((await ids(page.request)).Sam!)
      await sam.set('weekStart', 1)
      await open(page, 'Sam', '/#/settings')
      await expect(page.getByRole('radio', { name: 'Monday' })).toBeChecked()
      await page.getByRole('radio', { name: 'Sunday' }).click()
      await ask(page, 'Sam')
      await choice(page).getByRole('button', { name: 'Alex' }).click()
      await expect(account(page, 'Alex')).toBeVisible()
      const rows = await sam.rows('settings')
      expect(rows.find((row) => row.id === 'weekStart')?.value).toBe(0)
      await sam.set('weekStart', 1)
    })

    test('the menu says who, and a name is one person’s only', async ({ page, errors }) => {
      const id = await ids(page.request)
      const rename = (name: string) =>
        page.request.patch('/api/me', {
          headers: { 'X-Block-Person': id.Sam! },
          data: { name },
        })
      try {
        await open(page, 'Sam')
        await account(page, 'Sam').click()
        await expect(page.getByRole('menu').getByRole('menuitem')).toHaveText([
          'Profile',
          'Switch user',
        ])
        await expect(page.locator('.cm-who, .ui-sheet').first()).toContainText('Sam')
        await page.getByRole('menuitem', { name: 'Profile' }).click()
        const name = page.getByRole('region', { name: 'Account' }).getByLabel('Name')
        await name.fill('alex')
        await name.press('Enter')
        await expect(page.getByText('Someone else has that name')).toBeVisible()
        await expect(name).toHaveValue('Sam')
        await name.fill('Samuel')
        await name.press('Enter')
        await expect(account(page, 'Samuel')).toBeVisible()
        await page.getByRole('button', { name: 'Switch', exact: true }).click()
        await expect(choice(page).locator('.dg-people .btn')).toHaveText([
          'AAlex',
          'SSamuel',
          'KKim',
        ])
        // The browser logs the refused name itself.
        errors.splice(0, errors.length, ...errors.filter((e) => !e.includes('409')))
      } finally {
        expect((await rename('Sam')).status()).toBe(200)
      }
    })
  })
}

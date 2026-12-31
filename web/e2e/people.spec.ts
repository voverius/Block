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

/** Meals are one list for all; what each ate of them is their own. */
test('a meal someone else added can be edited, and stays theirs', async ({ page, server }) => {
  const id = await ids(page.request)
  const [alex, sam] = [server.as(id.Alex!), server.as(id.Sam!)]
  const name = unique('Stew')
  const meal = { id: name, title: name, own: 1, portions: 2, kcal: 600, protein: 40 }
  const line = { recipe_id: name, amount: 100, unit: 'g', grams: 100 }
  const date = new Date().toLocaleDateString('sv')
  const eaten = { id: name, date, name, portions: 1, kcal: 600, recipe_id: name, source: 'hand' }
  const pushed = await sam.push({
    recipes: [{ ...meal, figures_basis: 'stated', suggestable: 1, tags: ['Dinner', 'Beef'] }],
    recipe_ingredients: [
      { ...line, id: `${name} 1`, name: 'Beef', position: 1 },
      { ...line, id: `${name} 2`, name: 'Leek', position: 2 },
    ],
    food_entries: [eaten],
  })
  expect(pushed.status()).toBe(200)

  await page.goto('/')
  await page.getByRole('button', { name: 'Alex', exact: true }).click()
  await page.goto('/#/food/dishes')
  const search = page.getByRole('searchbox', { name: 'Search meals' })
  await search.fill(name)
  await page.locator('.fd-mcard-open').filter({ hasText: name }).click()
  const dialog = page.getByRole('dialog', { name })
  await expect(dialog.getByText('by Sam')).toBeVisible()
  await dialog.getByRole('button', { name: 'Edit', exact: true }).click()
  await page.getByLabel('Name', { exact: true }).fill(`${name} mild`)
  await page.getByRole('button', { name: 'Just the calories' }).click()
  await page.getByLabel('kcal a portion').fill('450')
  await page.getByRole('button', { name: 'Save', exact: true }).click()

  // Sam gets the change, is still who added it, and ate what they ate.
  const changed = await sam.waitFor('recipes', (r) => r.id === name && r.title !== name)
  expect(changed).toMatchObject({ title: `${name} mild`, kcal: 450, created_by: id.Sam })
  expect(await sam.rows('food_entries')).toContainEqual(expect.objectContaining(eaten))
  expect((await alex.rows('food_entries')).some((e) => e.recipe_id === name)).toBe(false)
  await search.fill(name)
  const card = page.locator('.fd-mcard-open').filter({ hasText: `${name} mild` })
  await expect(card.getByRole('img', { name: 'By Sam' })).toBeVisible()

  await card.click()
  await page.getByRole('dialog').getByRole('button', { name: 'Edit', exact: true }).click()
  await page.getByRole('button', { name: 'Remove Leek' }).click()
  await page.getByRole('button', { name: 'Save', exact: true }).click()
  const lines = async () =>
    (await sam.rows('recipe_ingredients')).filter((i) => i.recipe_id === name).map((i) => i.name)
  await expect.poll(lines).toEqual(['Beef'])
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

/** Whether a copy on this device has a space. */
const hasSpace = (page: Page, copy: string, space: string) =>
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
    [copy, space],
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
      const alex = server.as((await ids(page.request)).Alex!)
      await open(page, 'Alex', '/#/settings')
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
        'the same person': () => choice(page).getByRole('button', { name: 'Alex' }).click(),
      }
      for (const [way, close] of Object.entries(ways)) {
        await test.step(way, async () => {
          await ask(page, 'Alex')
          // The app goes on under it.
          const { space } = await alex.list(unique(`While asking, ${way}`))
          await page.evaluate(() => window.dispatchEvent(new Event('online')))
          await expect.poll(() => hasSpace(page, 'block', space)).toBe(true)
          await close()
          await expect(choice(page)).toHaveCount(0)
          await expect(draft).toHaveValue('12.5')
          expect(page.url()).toBe(url)
        })
      }
      expect(await page.evaluate(() => 'marked' in window)).toBe(true)
      // What is written afterwards still arrives.
      await page.getByRole('radio', { name: '12-hour' }).click()
      await alex.waitFor('settings', (row) => row.id === 'timeFormat' && row.value === '12h')
      await alex.set('timeFormat', '24h')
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

    const main = (page: Page) => page.locator('main.content:visible')
    /** What the rail or the phone's menu offers. */
    async function pages(page: Page): Promise<string[]> {
      if (size === 'desktop') {
        const rail = page.getByRole('navigation', { name: 'Apps' }).getByRole('button')
        const names = await rail.evaluateAll((all) => all.map((b) => b.getAttribute('aria-label')!))
        // Between the logo and the account.
        return names.slice(1, -1)
      }
      await button(page, 'Menu').click()
      const names = await page.getByRole('menu').locator('.cm-label').allTextContents()
      await page.keyboard.press('Escape')
      return names
    }

    test('someone else has their own pages and none of the owner’s', async ({ page, server }) => {
      const sam = server.as((await ids(page.request)).Sam!)
      await sam.set('home', 'reports')
      try {
        await open(page, 'Sam')
        // Their stored home is a page they do not have.
        await expect(page).toHaveURL(/#\/today$/)
        await expect(main(page)).toHaveClass(/view-home/)
        const shared = ['Overview', 'Calendar', 'Folders']
        expect(await pages(page)).toEqual(
          size === 'desktop'
            ? [...shared, 'Sports', 'Settings']
            : [...shared, 'Timer', 'Sports', 'Routines', 'Settings'],
        )
        for (const at of ['budget', 'reports', 'library', 'library/read', 'desk/Q-1']) {
          await page.goto(`/#/${at}`)
          await expect(page).toHaveURL(/#\/today$/)
          await expect(main(page)).toHaveClass(/view-home/)
        }

        await button(page, 'Search').click()
        await page.getByRole('textbox', { name: 'Search' }).fill('go to')
        const results = page.getByRole('listbox', { name: 'Results' })
        await expect(results.getByText('Go to Calendar')).toBeVisible()
        await expect(results.getByText(/Go to (Budget|Reports|Library|Desk)/)).toHaveCount(0)
        await page.keyboard.press('Escape')

        await page.goto('/#/settings/labour')
        const settings = main(page).getByRole('region')
        await expect(settings.first()).toBeVisible()
        await expect(settings.locator('h2')).toHaveText([
          'Account',
          'Appearance',
          'Calendar and time',
          'Sync',
        ])
        const home = main(page).getByRole('button', { name: /^Home / })
        await expect(home).toContainText('Overview')
        await home.click()
        await expect(page.getByRole('option', { name: 'Calendar' })).toBeVisible()
        const owners = page.getByRole('option', { name: /^(Budget|Reports|Library|Desk)$/ })
        await expect(owners).toHaveCount(0)
        await page.keyboard.press('Escape')

        // A time entry says nothing of money.
        const { list } = await sam.list(unique('Plain'))
        const item = await sam.task(list, unique('Plain task'))
        await page.goto(`/#/folders/list/${list}/task/${item}`)
        await page.locator('.tt2-value').click()
        await expect(page.getByRole('button', { name: 'Save', exact: true })).toBeVisible()
        await expect(page.getByRole('switch', { name: 'Billable' })).toHaveCount(0)
        await page.keyboard.press('Escape')

        // What was stored stays, and nothing of the owner's pages was made for them.
        expect((await sam.rows('settings')).find((r) => r.id === 'home')?.value).toBe('reports')
        expect(await sam.rows('report_cards')).toEqual([])
        expect(await sam.rows('budget_settings')).toEqual([])
      } finally {
        await sam.set('home', 'overview')
      }
    })

    test('the phone bar keeps the logo in the middle', async ({ page }) => {
      test.skip(size !== 'phone', 'the desktop has a rail')
      await open(page, 'Sam')
      const bar = page.getByRole('navigation', { name: 'Apps' })
      await expect(bar.getByRole('button')).toHaveCount(5)
      const logo = (await bar.getByRole('button', { name: /^Block, open/ }).boundingBox())!
      expect(Math.abs(logo.x + logo.width / 2 - 375 / 2)).toBeLessThan(1)
      await button(page, 'Menu').click()
      await page.getByRole('menuitem', { name: 'Routines' }).click()
      await expect(page.getByRole('dialog', { name: 'Routines' })).toBeVisible()
      await page.keyboard.press('Escape')
      await expect(page.getByRole('dialog', { name: 'Routines' })).toHaveCount(0)
      await expect(main(page)).toHaveClass(/view-home/)
    })

    test('the Desk is the owner’s, and gone after a switch', async ({ page }) => {
      const id = await ids(page.request)
      const agents = { Authorization: `Bearer ${process.env.BLOCK_AGENT_TOKEN}` }
      const since = new Date().toISOString()
      const question = {
        ...{ id: 'Q-1', topic: 'Colour', question: 'Which colour?', context: '', options: [] },
        ...{ kind: 'approve', content: null, repo: 'app', priority: 'normal', since },
        ...{ status: 'queued', decision: null },
      }
      const put = await page.request.put('/api/agent/desk', {
        headers: agents,
        data: { asks: [question], agents: [], name: 'My Desk' },
      })
      expect(put.status(), 'needs the token of the stack, see scripts/smoke.sh').toBe(204)
      const as = (who: string) => ({ headers: { 'X-Block-Person': id[who]! } })
      expect((await page.request.get('/api/desk', as('Alex'))).status()).toBe(200)
      const refused = [
        await page.request.get('/api/desk', as('Sam')),
        await page.request.post('/api/desk/press', { ...as('Sam'), data: { id: 'Q-1' } }),
      ]
      for (const reply of refused) {
        expect(reply.status()).toBe(403)
        expect(await reply.json()).toEqual({ error: 'owner' })
      }
      expect((await page.request.get('/api/desk', { headers: agents })).status()).toBe(409)

      await open(page, 'Alex')
      await expect.poll(() => pages(page)).toContain('My Desk')
      expect(await pages(page)).toContain('Library')
      await page.goto('/#/desk')
      await expect(main(page).getByText('Which colour?')).toBeVisible()
      const asked: string[] = []
      page.on('request', (r) => r.url().includes('/api/desk') && asked.push(r.url()))
      await ask(page, 'Alex')
      await choice(page).getByRole('button', { name: 'Sam' }).click()
      await expect(account(page, 'Sam')).toBeVisible()
      asked.length = 0
      await expect(page).toHaveURL(/#\/today$/)
      expect(await pages(page)).not.toContain('My Desk')
      await expect(page.locator('.dk-mark')).toHaveCount(0)
      expect(asked).toEqual([])
    })

    test('the choice of person shows their pictures', async ({ page }) => {
      const id = await ids(page.request)
      const headers = { 'X-Block-Person': id.Kim! }
      const picture = await page.evaluate(() => {
        const canvas = document.createElement('canvas')
        canvas.width = canvas.height = 64
        canvas.getContext('2d')!.fillRect(0, 0, 64, 64)
        return canvas.toDataURL('image/png').split(',')[1]!
      })
      const set = await page.request.put('/api/me/picture', {
        headers,
        data: Buffer.from(picture, 'base64'),
      })
      expect(set.status()).toBe(200)
      try {
        await open(page, 'Sam')
        await ask(page, 'Sam')
        const kim = choice(page).getByRole('button', { name: 'Kim' }).locator('img')
        await expect(kim).toBeVisible()
        expect(await kim.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBe(64)
        await expect(choice(page).getByRole('button', { name: 'Alex' })).toHaveText('AAlex')
      } finally {
        expect((await page.request.delete('/api/me/picture', { headers })).status()).toBe(200)
      }
    })
  })
}

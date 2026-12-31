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
    await expect(page.getByRole('button', { name: `Account of ${from}` })).toBeVisible()
    await page.getByRole('button', { name: 'Log out' }).click()
    await expect(choice).toBeVisible()
    await page.getByRole('button', { name: to, exact: true }).click()
    await expect(page.getByRole('button', { name: `Account of ${to}` })).toBeVisible()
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

const sizes = {
  desktop: { viewport: { width: 1440, height: 900 } },
  phone: { viewport: { width: 375, height: 812 }, hasTouch: true, isMobile: true },
}
for (const [size, use] of Object.entries(sizes)) {
  test.describe(`the account on a ${size}`, () => {
    test.use(use)
    const account = (page: Page, name: string) =>
      page.getByRole('button', { name: `Account of ${name}` })
    const choice = (page: Page) => page.getByRole('main').filter({ hasText: 'Who is using Block?' })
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
    /** Logs out from the menu, which asks who is next. */
    async function ask(page: Page, name: string) {
      await account(page, name).click()
      await page.getByRole('menuitem', { name: 'Log out' }).click()
      await expect(choice(page)).toBeVisible()
    }

    test('logging out takes everything off the screen', async ({ page }) => {
      await open(page, 'Alex', '/#/settings/labour')
      await expect(page.getByText('Hourly rate', { exact: true })).toBeVisible()
      await ask(page, 'Alex')
      await expect(page.getByText('Hourly rate', { exact: true })).toHaveCount(0)
      await expect(account(page, 'Alex')).toHaveCount(0)
      await expect(button(page, 'Cancel')).toHaveCount(0)
      await page.keyboard.press('Escape')
      await expect(choice(page)).toBeVisible()
      // The same person may come back.
      await button(page, 'Alex').click()
      await expect(account(page, 'Alex')).toBeVisible()
      await expect(page.getByText('Hourly rate', { exact: true })).toBeVisible()
    })

    test('logging out sends what was not sent', async ({ page, server }) => {
      const sam = server.as((await ids(page.request)).Sam!)
      await sam.set('weekStart', 1)
      await open(page, 'Sam', '/#/settings/calendar')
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
        const profile = size === 'desktop' ? 'Profile' : 'Settings'
        await account(page, 'Sam').click()
        await expect(page.getByRole('menu').getByRole('menuitem')).toHaveText([profile, 'Log out'])
        await expect(page.locator('.cm-who, .ui-sheet').first()).toContainText('Sam')
        await page.getByRole('menuitem', { name: profile }).click()
        // A phone comes to the list first.
        if (size === 'phone') await page.locator('.st-link', { hasText: 'Account' }).click()
        const name = page.getByRole('region', { name: 'Account' }).getByLabel('Name')
        await name.fill('alex')
        await name.press('Enter')
        await expect(page.getByText('Someone else has that name')).toBeVisible()
        await expect(name).toHaveValue('Sam')
        await name.fill('Samuel')
        await name.press('Enter')
        await expect(account(page, 'Samuel')).toBeVisible()
        await ask(page, 'Samuel')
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
            ? [...shared, 'Customize', 'Settings']
            : [...shared, 'Timer', 'Routines', 'Customize bar'],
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
        await expect(page.getByRole('button', { name: 'Log out' })).toBeVisible()
        await expect(page.locator('.st-nav .st-link')).toHaveText([
          /^Account/,
          /^Appearance/,
          /^Calendar and time/,
          /^Sync/,
          'Log out',
        ])
        await page.goto('/#/settings/appearance')
        const home = main(page).getByRole('button', { name: /^Home (?!on)/ })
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
      await bar.getByRole('button', { name: 'Routines' }).click()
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

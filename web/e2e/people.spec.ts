import { expect, test, unique } from './block'

/** Several people, one install (BLOCK_PEOPLE=alex:Alex,sam:Sam,kim:Kim), each with own data. */
test('each person has data of their own, chosen on the device', async ({ page, server }) => {
  const { people } = (await (await page.request.get('/api/auth/session')).json()) as {
    people?: unknown[]
  }
  expect(people, 'needs a stack with BLOCK_PEOPLE=alex:Alex,sam:Sam,kim:Kim').toHaveLength(3)
  const alexSpace = unique('Alex')
  const samSpace = unique('Sam')
  await server.as('alex').list(alexSpace)
  await server.as('sam').list(samSpace)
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
    await expect(choice).toHaveCount(0)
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
  const kim = server.as('kim')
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

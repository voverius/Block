import { expect, test, unique } from './block'

/** Two people, one install (BLOCK_PEOPLE=alex:Alex,sam:Sam): each sees only their own data. */
test('each person has data of their own, chosen on the device', async ({ page, server }) => {
  const { people } = (await (await page.request.get('/api/auth/session')).json()) as {
    people?: unknown[]
  }
  expect(people, 'needs a stack with BLOCK_PEOPLE=alex:Alex,sam:Sam').toHaveLength(2)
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

import type { Page } from '@playwright/test'
import { expect, test } from './block'

const main = (page: Page) => page.locator('main.content:visible')
const at = new Date(Date.now() - 5 * 60_000).toISOString()

/** Answers for a Desk that this server does not have. */
async function withDesk(page: Page) {
  const agent = (id: string, kind: string, parent: string | null) => ({
    ...{ id, kind, parent, role: kind, who: `The ${id}`, state: 'work' },
    ...{ doing: 'Reading files', since: at, web: 'https://claude.ai/code/x' },
  })
  const ask = {
    ...{ id: 'Q-1', topic: 'Colour', question: 'Which colour?', context: 'For the **header**.' },
    ...{ kind: 'choose', content: null, repo: 'app', priority: 'blocking', since: at },
    ...{ status: 'queued', decision: null as object | null },
    options: [
      { key: 'red', label: 'Red' },
      { key: 'blue', label: 'Blue', recommended: true },
    ],
  }
  const thread = {
    ...{ id: 't', project: 'Garden', title: 'Plan the beds', state: 'review', doing: '' },
    ...{ question: 'Is the plan right?', context: '', quiet: false },
    ...{
      url: 'https://claude.ai/code/project/p?thread=t',
      since: Date.parse(at),
      heard: Date.parse(at),
    },
  }
  const seen = { stale: false, presses: [] as Record<string, unknown>[], threads: [thread] }
  await page.route(/\/api\/desk(\?.*)?$/, (route) => {
    const agents = [agent('lead', 'lead', null), agent('pm', 'pm', 'lead')]
    const state = { asks: [ask], agents, name: 'My Desk' }
    return route.fulfill({
      json: { on: true, stale: seen.stale, age_ms: 100, state, threads: seen.threads },
    })
  })
  await page.route('**/api/desk/press', (route) => {
    const press = route.request().postDataJSON() as Record<string, unknown>
    seen.presses.push(press)
    ask.decision = { verdict: press.verdict, label: press.label, at: new Date().toISOString() }
    return route.fulfill({ json: { ok: true } })
  })
  return seen
}

test('a question is answered on the Desk, which says when it is old', async ({ page }) => {
  const seen = await withDesk(page)
  await page.goto('/#/desk/Q-1')
  const desk = main(page)
  const width = () => page.evaluate(() => document.documentElement.scrollWidth - innerWidth)
  await desk.getByRole('button', { name: 'Show agents' }).click()
  await expect(desk.getByRole('link', { name: /The pm/ })).toBeVisible()
  await expect(page.getByRole('heading', { name: 'My Desk' })).toBeVisible()
  await expect(desk.getByRole('group', { name: 'Under Garden' })).toContainText('Plan the beds')
  await expect(desk.getByText('Is the plan right?')).toBeVisible()
  expect(await width()).toBe(0)

  seen.threads = [] // done
  await desk.getByRole('button', { name: 'Blue' }).click()
  await desk.getByRole('button', { name: 'Undo' }).click()
  await desk.getByRole('button', { name: 'Blue' }).click()
  await expect(desk.getByText('Nothing needs you')).toBeVisible()
  await expect.poll(() => seen.presses.length, { timeout: 10_000 }).toBe(1)
  expect(seen.presses[0]).toMatchObject({ id: 'Q-1', verdict: 'blue', since: at })

  seen.stale = true
  await expect(desk.getByText(/^Your computer does not answer/)).toBeVisible()
  await expect(desk.getByText('Nothing needs you')).toHaveCount(0)
})

test('a session that ended takes the questions off the Desk and says so', async ({
  page,
  errors,
}) => {
  await withDesk(page)
  await page.goto('/#/desk')
  const desk = main(page)
  await expect(desk.getByText('Which colour?')).toBeVisible()
  await page.route(/\/api\/desk(\?.*)?$/, (route) =>
    route.fulfill({ status: 401, json: { error: 'sign in required' } }),
  )
  await expect(desk.getByText('You are signed out. Sign in to see the Desk.')).toBeVisible()
  await expect(desk.getByText('Which colour?')).toHaveCount(0)
  await expect(desk.getByText(/your computer/i)).toHaveCount(0)
  await expect(page.locator('.dk-mark')).toHaveCount(0)
  // The browser logs the refused request itself.
  errors.splice(0, errors.length, ...errors.filter((e) => !e.includes('401')))
})

test('an install without a Desk shows no trace of it', async ({ page }) => {
  await page.goto('/#/today')
  await expect(main(page)).toBeVisible()
  await expect(page.getByRole('button', { name: 'Desk' })).toHaveCount(0)
})

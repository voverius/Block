import { expect, test, unique } from './block'

test('an all-day task shows only from Tasks or Recurring', async ({ page, server }) => {
  const { space, list } = await server.list(unique('Fixed'))
  const inOther = unique('Elsewhere')
  const inTasks = unique('Chore')
  await page.goto('/#/calendar')
  const tasks = await server.waitFor(
    'containers',
    (row) => row.parent_id === space && row.name === 'Tasks',
  )
  await server.waitFor('containers', (row) => row.parent_id === space && row.name === 'Recurring')
  const day = new Date()
  const at = Date.UTC(day.getFullYear(), day.getMonth(), day.getDate()) - 3_600_000
  const dates = { due_at: at, due_has_time: 0 }
  await server.task(list, inOther, dates)
  await server.task(tasks.id as string, inTasks, dates)
  await page.reload()
  const calendar = page.locator('.cal-wrap:visible')
  await expect(calendar.getByText(inTasks)).toBeVisible()
  await expect(calendar.getByText(inOther)).toHaveCount(0)
})

test('the two lists of a space cannot be renamed or deleted', async ({ page, server }) => {
  const { space } = await server.list(unique('Kept'))
  await page.goto('/#/folders')
  const { id } = await server.waitFor(
    'containers',
    (row) => row.parent_id === space && row.name === 'Tasks',
  )
  await page.goto(`/#/folders/list/${id as string}`)
  await page.goto('/#/folders')
  const tree = page.getByRole('navigation', { name: 'Folders' })
  const row = tree.locator('.row.active')
  await expect(row).toBeVisible()
  await row.click({ button: 'right' })
  await expect(page.getByRole('menuitem', { name: 'Statuses…' })).toBeVisible()
  for (const name of ['Rename', 'Archive', 'Delete'])
    await expect(page.getByRole('menuitem', { name })).toHaveCount(0)
})

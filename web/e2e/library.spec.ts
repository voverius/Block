import type { Page } from '@playwright/test'
import { expect, test, unique } from './block'

const main = (page: Page) => page.locator('main.content:visible')

test('a run sent by an agent shows up, and the queue reaches the server', async ({
  page,
  request,
  server,
}) => {
  const [first, second, film] = [unique('First'), unique('Second'), unique('Film')]
  const book = (t: string, gr: number) => ({ id: t, t, a: 'Ann', st: 'owned', au: true, gr, n: 9 })
  const sent = await request.put('/api/agent/library/books?allow_shrink=true', {
    data: { catalogue: { a: { books: [book(first, 4.6), book(second, 4.5)] } } },
  })
  expect(await sent.json()).toMatchObject({ added: 2 })
  const films = [{ id: film, t: film, ty: 'm', gr: 8.1, n: 9000, wl: 1 }]
  await request.put('/api/agent/library/films?allow_shrink=true', { data: films })

  await page.goto('/#/library/books')
  await main(page)
    .getByRole('button', { name: `Add ${first} to your queue` })
    .click()
  await main(page)
    .getByRole('button', { name: `Add ${second} to your queue` })
    .click()
  await main(page).getByRole('button', { name: 'For you' }).click()
  await expect(page).toHaveURL(/#\/library$/)
  const queue = main(page).locator('section', { hasText: 'Your queue' }).locator('.lb-name')
  await expect(queue).toHaveText([first, second])
  await main(page)
    .getByRole('button', { name: `Move ${second}: drag` })
    .press('ArrowUp')
  await expect(queue).toHaveText([second, first])
  const grip = await main(page)
    .getByRole('button', { name: `Move ${second}: drag` })
    .boundingBox()
  await page.mouse.move(grip!.x + 10, grip!.y + 20)
  await page.mouse.down()
  await page.mouse.move(grip!.x + 10, grip!.y + 300, { steps: 5 })
  await page.mouse.up()
  await expect(queue).toHaveText([first, second])
  const at = async (id: string) =>
    (await server.waitFor('title_marks', (row) => row.title_id === id)).queue_pos as number
  await expect.poll(async () => (await at(first)) < (await at(second))).toBe(true)

  await main(page).getByRole('button', { name: 'TV', exact: true }).click()
  await main(page).getByRole('button', { name: 'Worth getting' }).click()
  await main(page)
    .getByRole('button', { name: `${film} is not for me` })
    .click()
  await expect(main(page).getByText(film)).toHaveCount(0)
  await page.getByRole('button', { name: /^Undo/ }).last().click()
  await expect(main(page).getByText(film)).toBeVisible()
})

test('Read shows the stars and the review of each finished book', async ({ page, request }) => {
  const [liked, other] = [unique('Liked'), unique('Other')]
  const read = (t: string, my: number, dr: string) => ({ id: t, t, a: 'Ann', st: 'read', my, dr })
  await request.put('/api/agent/library/books?allow_shrink=true', {
    data: {
      catalogue: { a: { books: [read(liked, 5, '2021-03-04'), read(other, 2, '2020-01-02')] } },
    },
  })
  const review = 'Slow start, great end.'
  await request.patch('/api/agent/library/facts', { data: { facts: [{ id: liked, review }] } })

  await page.goto('/#/library')
  await main(page).getByRole('button', { name: 'Read', exact: true }).click()
  await expect(page).toHaveURL(/#\/library\/read$/)
  const card = main(page).locator('.lb-card', { hasText: liked })
  await expect(card).toContainText('2021-03-04')
  await expect(card).toContainText(review)
  await main(page).getByPlaceholder('Search titles').fill(liked)
  await expect(main(page).locator('.lb-card')).toHaveCount(1)
})
